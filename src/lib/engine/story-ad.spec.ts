import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LINGOFABLE_STORIES, bareWord, storyForShowing } from '$lib/lingofable/stories';
import excerpts from '../../../scripts/lingofable/story-excerpts.json';
import type { Difficulty } from '$lib/types';
import {
	STORY_AD_MAX_SHOWS,
	STORY_AD_MIN_ANSWERS,
	STORY_AD_RECORD_KEY,
	declineLingofable,
	hideStoryAd,
	loadStoryAdRecord,
	localDay,
	recordStoryAdShown,
	resetStoryAdMemory,
	shouldShowStoryAd,
	storyAdDebugShowing,
	type StoryAdMoment,
	type StoryAdRecord
} from './story-ad';

const fresh: StoryAdRecord = { shows: 0, lastShown: null, hidden: false, declined: false };
const goodMoment: StoryAdMoment = {
	sessionAnswers: STORY_AD_MIN_ANSWERS,
	afterCorrectAnswer: true,
	busy: false,
	today: '2026-12-14'
};

describe('shouldShowStoryAd', () => {
	it('shows once the learner has settled in and just got one right', () => {
		expect(shouldShowStoryAd(fresh, goodMoment)).toBe(true);
	});

	it('waits for enough answers', () => {
		expect(
			shouldShowStoryAd(fresh, { ...goodMoment, sessionAnswers: STORY_AD_MIN_ANSWERS - 1 })
		).toBe(false);
	});

	it('never follows a wrong answer', () => {
		expect(shouldShowStoryAd(fresh, { ...goodMoment, afterCorrectAnswer: false })).toBe(false);
	});

	it('stays out of the way of a tour, a review, an assignment or a re-ask', () => {
		expect(shouldShowStoryAd(fresh, { ...goodMoment, busy: true })).toBe(false);
	});

	it('shows once a day at most', () => {
		const shownToday: StoryAdRecord = { ...fresh, shows: 1, lastShown: '2026-12-14' };
		expect(shouldShowStoryAd(shownToday, goodMoment)).toBe(false);
		expect(shouldShowStoryAd(shownToday, { ...goodMoment, today: '2026-12-15' })).toBe(true);
	});

	it('does not show on a day before the last showing (a clock set back)', () => {
		const record: StoryAdRecord = { ...fresh, shows: 1, lastShown: '2026-12-20' };
		expect(shouldShowStoryAd(record, goodMoment)).toBe(false);
	});

	it('stops after its last showing', () => {
		const record: StoryAdRecord = {
			...fresh,
			shows: STORY_AD_MAX_SHOWS,
			lastShown: '2026-12-01'
		};
		expect(shouldShowStoryAd(record, goodMoment)).toBe(false);
	});

	it('never shows once hidden', () => {
		expect(shouldShowStoryAd({ ...fresh, hidden: true }, goodMoment)).toBe(false);
	});
});

describe('the story ad record', () => {
	let store: Map<string, string>;

	beforeEach(() => {
		store = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => store.set(k, v)
		});
		resetStoryAdMemory();
	});
	afterEach(() => vi.unstubAllGlobals());

	it('starts empty', () => {
		expect(loadStoryAdRecord()).toEqual(fresh);
	});

	it('counts showings and remembers the day', () => {
		recordStoryAdShown('2026-12-14');
		recordStoryAdShown('2026-12-15');
		expect(loadStoryAdRecord()).toEqual({
			shows: 2,
			lastShown: '2026-12-15',
			hidden: false,
			declined: false
		});
	});

	it('keeps a dismissal across page loads', () => {
		hideStoryAd();
		resetStoryAdMemory();
		expect(loadStoryAdRecord().hidden).toBe(true);
	});

	it('following a link hides the card but leaves the strip', () => {
		hideStoryAd();
		resetStoryAdMemory();
		expect(loadStoryAdRecord()).toMatchObject({ hidden: true, declined: false });
	});

	it('a refusal hides the card and the strip, across page loads', () => {
		recordStoryAdShown('2026-12-14');
		declineLingofable();
		resetStoryAdMemory();
		expect(loadStoryAdRecord()).toEqual({
			shows: 1,
			lastShown: '2026-12-14',
			hidden: true,
			declined: true
		});
	});

	it('reads a stored refusal as hiding the card too', () => {
		store.set(STORY_AD_RECORD_KEY, JSON.stringify({ shows: 0, declined: true }));
		expect(loadStoryAdRecord()).toMatchObject({ hidden: true, declined: true });
	});

	it('still remembers within a page load when storage is blocked', () => {
		vi.stubGlobal('localStorage', {
			getItem: () => {
				throw new Error('blocked');
			},
			setItem: () => {
				throw new Error('blocked');
			}
		});
		recordStoryAdShown('2026-12-14');
		hideStoryAd();
		expect(loadStoryAdRecord()).toEqual({
			shows: 1,
			lastShown: '2026-12-14',
			hidden: true,
			declined: false
		});
	});

	it('ignores a damaged record field by field', () => {
		store.set(STORY_AD_RECORD_KEY, JSON.stringify({ shows: 'lots', lastShown: 7, hidden: true }));
		expect(loadStoryAdRecord()).toEqual({
			shows: 0,
			lastShown: null,
			hidden: true,
			declined: false
		});
		store.set(STORY_AD_RECORD_KEY, 'not json');
		expect(loadStoryAdRecord()).toEqual(fresh);
	});
});

describe('the script that hides a declined strip before first paint', () => {
	const shell = readFileSync('src/app.html', 'utf8');
	const theme = readFileSync('src/lib/lingofable/theme.css', 'utf8');
	const page = readFileSync('src/routes/+page.svelte', 'utf8');

	it('reads the same record, and the same flag, as this module', () => {
		expect(shell).toContain(`localStorage.getItem('${STORY_AD_RECORD_KEY}')`);
		expect(shell).toContain('.declined === true');
	});

	it('marks the page with the class the stylesheet hides the strip under', () => {
		expect(shell).toContain("classList.add('lingofable-declined')");
		expect(theme).toMatch(/\.lingofable-declined \.lingofable-strip-slot \{\s*display: none;/);
		expect(page).toContain('class="lingofable-strip-slot ');
	});
});

describe('storyAdDebugShowing', () => {
	it('is off without the switch', () => {
		expect(storyAdDebugShowing(null)).toBeNull();
	});

	it('is on with a bare ?storyad, and takes a story number', () => {
		expect(storyAdDebugShowing('')).toBe(0);
		expect(storyAdDebugShowing('2')).toBe(2);
		expect(storyAdDebugShowing('nonsense')).toBe(0);
		expect(storyAdDebugShowing('-3')).toBe(0);
	});
});

describe('localDay', () => {
	it('formats the local date', () => {
		expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
	});
});

describe('Lingofable stories', () => {
	const levels: Difficulty[] = ['A1', 'A2', 'B1', 'B2'];
	const stories = levels.flatMap((level) => LINGOFABLE_STORIES[level]);

	it('has stories for every level, filed under their own level', () => {
		for (const level of levels) {
			expect(LINGOFABLE_STORIES[level].length).toBeGreaterThan(0);
			expect(LINGOFABLE_STORIES[level].every((s) => s.level === level)).toBe(true);
		}
	});

	it('gives every word a meaning', () => {
		for (const story of stories) {
			expect(story.words.length).toBeGreaterThan(0);
			expect(story.words.every((w) => w.text.trim() !== '' && w.meaning.trim() !== '')).toBe(true);
		}
	});

	it('marks a few words in every story as likely new, never most of them', () => {
		for (const story of stories) {
			const marked = story.words.filter((w) => w.likelyNew === true).length;
			expect(marked, story.id).toBeGreaterThan(0);
			expect(marked, story.id).toBeLessThanOrEqual(story.words.length / 2);
		}
	});

	it("matches Lingofable's own export word for word", () => {
		const exported = new Map(excerpts.stories.map((s) => [s.id, s]));
		for (const story of stories) {
			const source = exported.get(story.id);
			expect(source, story.id).toBeDefined();
			expect(story.words.map((w) => w.text).join(' ')).toBe(
				source?.sentences.map((s) => s.text).join(' ')
			);
			expect(story.czechTitle).toBe(source?.titleCs);
			expect(story.minutes).toBe(source?.readMinutes);
			expect(story.level).toBe(source?.level);
		}
	});

	it('brings a different story each showing, then goes round again', () => {
		const shown = [0, 1, 2].map((n) => storyForShowing('A2', n).id);
		expect(new Set(shown).size).toBe(LINGOFABLE_STORIES.A2.length);
		expect(storyForShowing('A2', LINGOFABLE_STORIES.A2.length).id).toBe(shown[0]);
		expect(storyForShowing('A2', -1).id).toBe(shown[0]);
	});

	it('strips the punctuation around a word', () => {
		expect(bareWord('„To')).toBe('To');
		expect(bareWord('kolo,“')).toBe('kolo');
		expect(bareWord('zvonek.')).toBe('zvonek');
	});
});
