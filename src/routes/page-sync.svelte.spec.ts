import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isRecord } from '$lib/utils/is-record';

vi.mock('$app/state', () => ({
	page: {
		url: new URL('http://localhost:5173/'),
		params: {},
		route: { id: '/' },
		status: 200,
		error: null,
		data: { user: { id: '00000000-0000-4000-8000-000000000001', email: 'learner@example.test' } },
		form: null,
		state: {}
	},
	navigating: {
		from: null,
		to: null,
		type: null,
		willUnload: false,
		delta: 0,
		complete: Promise.resolve()
	},
	updated: { current: false, check: () => Promise.resolve(false) }
}));

vi.mock('$app/paths', () => ({
	base: '',
	assets: '',
	resolve: (path: string) => path
}));

const { default: Page } = await import('./+page.svelte');
const { render, cleanup } = await import('vitest-browser-svelte');
const { setLevel } = await import('$lib/engine/progress');

/** Bodies of every POST the page made to /api/sync, in order. */
let syncPosts: Record<string, unknown>[] = [];
/** What the stubbed endpoint answers a POST with. */
let syncReply: Record<string, unknown> = {};
const realFetch = window.fetch.bind(window);

function requestUrl(input: RequestInfo | URL): string {
	if (typeof input === 'string') return input;
	if (input instanceof URL) return input.href;
	return input.url;
}

function jsonResponse(body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { 'Content-Type': 'application/json' }
	});
}

async function answerOneQuestion(): Promise<void> {
	render(Page);
	const skip = page.getByRole('button', { name: 'Skip', exact: true });
	await expect.element(skip).toBeInTheDocument();
	await skip.click();
	// The answer is recorded once the feedback replaces the Skip button.
	await expect.element(skip).not.toBeInTheDocument();
}

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('signed-in sync batching', () => {
	beforeEach(() => {
		cleanup();
		localStorage.clear();
		localStorage.setItem('sklonuj_onboarded', '1');
		localStorage.setItem(
			'sklonuj_seen_cards',
			JSON.stringify(['gen', 'dat', 'acc', 'voc', 'loc', 'ins'].map((c) => `case:${c}`))
		);
		// Only typed-answer questions, so there is always a Skip button
		// (case identification has none).
		const typedOnly = {
			selectedCases: ['nom', 'gen', 'dat', 'acc', 'voc', 'loc', 'ins'],
			selectedDrillTypes: ['form_production'],
			numberMode: 'sg',
			contentMode: 'nouns',
			wordMode: 'nouns'
		};
		localStorage.setItem('sklonuj_settings', JSON.stringify(typedOnly));
		localStorage.setItem('sklonuj_level_settings', JSON.stringify({ A1: typedOnly }));
		setLevel('A1');
		syncPosts = [];
		// The endpoint's answer once sync_progress (migration 047) is installed.
		syncReply = { ok: true, progressMerged: true, cellsRejected: false };
		vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			const url = requestUrl(input);
			if (!url.includes('/api/sync')) return realFetch(input, init);
			if (init?.method !== 'POST') return Promise.resolve(jsonResponse({ todaySession: null }));
			const parsed: unknown = typeof init.body === 'string' ? JSON.parse(init.body) : null;
			if (isRecord(parsed)) syncPosts.push(parsed);
			return Promise.resolve(jsonResponse(syncReply));
		});
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it('holds an answer back, then sends progress and session in one request', async () => {
		await answerOneQuestion();

		// The old code sent two requests one second after the answer.
		await wait(2500);
		expect(syncPosts).toHaveLength(0);

		await expect.poll(() => syncPosts.length, { timeout: 12_000 }).toBe(1);
		const body = syncPosts[0];
		expect(isRecord(body['progress'])).toBe(true);
		const session = body['session'];
		expect(isRecord(session) && session['questionsAttempted']).toBe(1);

		// Nothing more is pending, so nothing more is sent.
		await wait(1500);
		expect(syncPosts).toHaveLength(1);
	}, 30_000);

	it('sends the pending answer at once when the tab is closed', async () => {
		await answerOneQuestion();
		expect(syncPosts).toHaveLength(0);

		window.dispatchEvent(new Event('pagehide'));
		expect(syncPosts).toHaveLength(1);
		expect(isRecord(syncPosts[0]['progress'])).toBe(true);
		expect(isRecord(syncPosts[0]['session'])).toBe(true);

		// The timer was cancelled with the flush: no second copy later.
		window.dispatchEvent(new Event('pagehide'));
		expect(syncPosts).toHaveLength(1);
	});

	/** Progress the account has never been told about: fifty lemma scores. */
	function seedUnsyncedProgress(): void {
		const lemmaScores: Record<string, { attempts: number; correct: number }> = {};
		for (let i = 0; i < 50; i++) lemmaScores[`slovo${i}_acc_sg`] = { attempts: 2, correct: 1 };
		localStorage.setItem(
			'sklonuj_progress',
			JSON.stringify({
				level: 'A1',
				caseScores: { acc_sg: { attempts: 100, correct: 50 } },
				paradigmScores: {},
				lemmaScores,
				cellSchedule: {},
				lastSession: '2026-12-01T10:00:00.000Z',
				longestStreak: 0
			})
		);
		window.dispatchEvent(new StorageEvent('storage', { key: 'sklonuj_progress' }));
	}

	/** Two answers, each flushed at once; returns the `progress` of both requests. */
	async function syncTwoAnswers(): Promise<Record<string, unknown>[]> {
		await answerOneQuestion();
		window.dispatchEvent(new Event('pagehide'));
		expect(syncPosts).toHaveLength(1);

		// The reply has to land before the page knows what the account holds.
		await wait(50);
		await page.getByRole('button', { name: 'Next question' }).click();
		const skip = page.getByRole('button', { name: 'Skip', exact: true });
		await expect.element(skip).toBeInTheDocument();
		await skip.click();
		await expect.element(skip).not.toBeInTheDocument();
		window.dispatchEvent(new Event('pagehide'));
		expect(syncPosts).toHaveLength(2);

		return syncPosts.map((post) => {
			const sent = post['progress'];
			return isRecord(sent) ? sent : {};
		});
	}

	function keyCount(value: unknown): number {
		return isRecord(value) ? Object.keys(value).length : -1;
	}

	/** How many spacing cells this device holds (two answers can land in one cell). */
	function localCellCount(): number {
		const stored: unknown = JSON.parse(localStorage.getItem('sklonuj_progress') ?? '{}');
		return isRecord(stored) ? keyCount(stored['cellSchedule']) : -1;
	}

	it('sends everything once, then only what the next answer changed', async () => {
		seedUnsyncedProgress();
		const [first, second] = await syncTwoAnswers();

		expect(keyCount(first['lemmaScores'])).toBeGreaterThanOrEqual(50);
		// One answer touches one lemma key, one case key and one cell.
		expect(keyCount(second['lemmaScores'])).toBeLessThanOrEqual(1);
		expect(keyCount(second['caseScores'])).toBe(1);
		expect(keyCount(second['cellSchedule'])).toBe(1);
		expect(second['level']).toBe('A1');
	});

	it('keeps sending everything while the server stores it without the row lock', async () => {
		// The answer of a database that does not have sync_progress yet.
		syncReply = { ok: true };
		seedUnsyncedProgress();
		const [first, second] = await syncTwoAnswers();

		expect(keyCount(first['lemmaScores'])).toBeGreaterThanOrEqual(50);
		expect(keyCount(second['lemmaScores'])).toBeGreaterThanOrEqual(50);
		expect(keyCount(second['cellSchedule'])).toBe(localCellCount());
	});

	it('resends cells the server turned away, but not the scores it kept', async () => {
		syncReply = { ok: true, progressMerged: true, cellsRejected: true };
		seedUnsyncedProgress();
		const [, second] = await syncTwoAnswers();

		expect(keyCount(second['lemmaScores'])).toBeLessThanOrEqual(1);
		// Every cell goes again: the first answer's was not accepted.
		expect(localCellCount()).toBeGreaterThanOrEqual(1);
		expect(keyCount(second['cellSchedule'])).toBe(localCellCount());
	});

	it('sends the pending answer when the page is left for another route', async () => {
		await answerOneQuestion();
		expect(syncPosts).toHaveLength(0);

		cleanup();
		expect(syncPosts).toHaveLength(1);
	});
});
