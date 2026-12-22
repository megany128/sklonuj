import { afterEach, describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import type { DrillQuestion, Progress } from '$lib/types';
import type { MistakeRecord } from '$lib/engine/mistakes';
import { progress } from '$lib/engine/progress';
import { nounMistakeKeys } from './mistakes';
import {
	SESSION_LENGTH,
	activeRules,
	chapterChoices,
	chapterRules,
	createSession,
	levelRules
} from './session';
import { DEFAULT_SETTINGS, parseSettings, settings } from './settings';

const empty: Progress = {
	level: 'A1',
	caseScores: {},
	paradigmScores: {},
	lemmaScores: {},
	cellSchedule: {},
	lastSession: '',
	longestStreak: 0
};

function seeded(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 1664525 + 1013904223) % 4294967296;
		return s / 4294967296;
	};
}

function ask(session: ReturnType<typeof createSession>): DrillQuestion[] {
	const asked: DrillQuestion[] = [];
	for (let guard = 0; guard < 100; guard++) {
		const next = session.next();
		if (next === null) break;
		asked.push(next.question);
		session.record({
			question: next.question,
			userAnswer: '',
			correct: true,
			nearMiss: false,
			retry: next.retry
		});
	}
	return asked;
}

afterEach(() => {
	settings.set({ ...DEFAULT_SETTINGS });
	progress.set({ ...empty });
});

describe('a textbook chapter', () => {
	const all = [...chapterChoices('kzk1'), ...chapterChoices('kzk2')];

	it('takes the place of the level', () => {
		progress.set({ ...empty, level: 'B2' });
		expect(activeRules({ ...empty, level: 'B2' }).label).toBe('B2');
		settings.set({
			...DEFAULT_SETTINGS,
			chapter: { book: 'kzk1', chapter: 'kzk1_01' },
			followBook: true
		});

		const rules = activeRules({ ...empty, level: 'B2' });
		expect(rules.label).toBe('Lekce 1');
		expect(rules.cases).toEqual(['nom']);
		expect(rules.plural).toBe('none');
		// Back on levels, the lesson is remembered but not followed.
		settings.set({ ...get(settings), followBook: false });
		expect(activeRules({ ...empty, level: 'B2' }).label).toBe('B2');
		expect(get(settings).chapter).toEqual({ book: 'kzk1', chapter: 'kzk1_01' });
	});

	it('uses the words of the chapter and of every earlier one', () => {
		const first = chapterRules({ book: 'kzk1', chapter: 'kzk1_01' });
		const fifth = chapterRules({ book: 'kzk1', chapter: 'kzk1_05' });
		const firstWords = new Set(first?.chapterWords?.map((w) => w.lemma));
		const fifthWords = new Set(fifth?.chapterWords?.map((w) => w.lemma));
		expect(firstWords.size).toBeGreaterThan(0);
		expect(fifthWords.size).toBeGreaterThan(firstWords.size);
		for (const lemma of firstWords) expect(fifthWords.has(lemma)).toBe(true);
	});

	it('is unknown for an id that is not in the book', () => {
		expect(chapterRules({ book: 'kzk1', chapter: 'kzk2_01' })).toBeNull();
	});

	it('fills a whole review in every chapter, with its own words and cases only', () => {
		for (const choice of all) {
			settings.set({ ...DEFAULT_SETTINGS, chapter: choice.selection, followBook: true });
			const rules = chapterRules(choice.selection);
			const lemmas = new Set(rules?.chapterWords?.map((w) => w.lemma));
			const session = createSession(SESSION_LENGTH, Date.now(), seeded(11));
			const asked = ask(session);
			expect(asked, choice.selection.chapter).toHaveLength(SESSION_LENGTH);
			for (const q of asked) {
				expect(lemmas.has(q.word.lemma), `${choice.selection.chapter}: ${q.word.lemma}`).toBe(true);
				expect(choice.cases, `${choice.selection.chapter}: ${q.case}`).toContain(q.case);
				if (rules?.plural === 'none') expect(q.number).toBe('sg');
				// One case leaves nothing to choose between.
				if (choice.cases.length < 2) expect(q.drillType).not.toBe('case_identification');
			}
		}
	});

	it('survives a round trip through stored settings, and a bad one is dropped', () => {
		const stored = parseSettings({ chapter: { book: 'kzk2', chapter: 'kzk2_03' } });
		expect(stored.chapter).toEqual({ book: 'kzk2', chapter: 'kzk2_03' });
		expect(parseSettings({ chapter: { book: 'kzk1', chapter: 'nope' } }).chapter).toBeNull();
		expect(parseSettings({}).analytics).toBe(true);
		expect(parseSettings({ analytics: false }).analytics).toBe(false);
	});
});

describe('a round of mistakes', () => {
	const miss = (lemma: string, targetCase: MistakeRecord['targetCase']): MistakeRecord => ({
		lemma,
		translation: '',
		targetCase,
		targetNumber: 'sg',
		userAnswer: '',
		correctAnswer: '',
		drillType: 'form_production',
		timestamp: '2026-12-22T00:00:00.000Z',
		wordCategory: 'noun'
	});

	it('lists each missed noun form once, newest first, and no other word class', () => {
		const keys = nounMistakeKeys([
			miss('žena', 'acc'),
			miss('hrad', 'gen'),
			miss('žena', 'acc'),
			{ ...miss('mladý', 'acc'), wordCategory: 'adjective' }
		]);
		expect(keys.map((k) => `${k.lemma}:${k.targetCase}`)).toEqual(['žena:acc', 'hrad:gen']);
	});

	it('asks exactly the missed forms, and nothing else', () => {
		const keys = nounMistakeKeys([miss('žena', 'acc'), miss('hrad', 'gen'), miss('město', 'loc')]);
		const session = createSession(SESSION_LENGTH, Date.now(), seeded(3), keys);
		expect(session.total).toBe(3);
		const asked = ask(session);
		expect(asked.map((q) => `${q.word.lemma}:${q.case}:${q.number}`)).toEqual([
			'žena:acc:sg',
			'hrad:gen:sg',
			'město:loc:sg'
		]);
		expect(asked.every((q) => q.drillType !== 'case_identification')).toBe(true);
	});

	it('skips a word that is no longer in the bank', () => {
		const keys = nounMistakeKeys([miss('není-takové-slovo', 'acc'), miss('žena', 'dat')]);
		expect(createSession(SESSION_LENGTH, Date.now(), seeded(3), keys).total).toBe(1);
	});

	it('leaves free practice alone', () => {
		expect(levelRules('A1').chapterWords).toBeNull();
	});
});
