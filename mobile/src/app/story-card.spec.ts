import { describe, expect, it } from 'vitest';
import type { StoryAdRecord } from '$lib/engine/story-ad';
import { storyCardFits, type StoryCardMoment } from './story-card';

const fresh: StoryAdRecord = { shows: 0, lastShown: null, hidden: false, declined: false };
const calm: StoryCardMoment = {
	today: '2026-12-22',
	reviewsDone: 2,
	celebrating: false,
	askingReminder: false
};

describe('storyCardFits', () => {
	it('comes up on a calm summary from the second review on', () => {
		expect(storyCardFits(fresh, calm)).toBe(true);
		expect(storyCardFits(fresh, { ...calm, reviewsDone: 1 })).toBe(false);
	});

	it('stays out of the way of a celebration and of the reminder question', () => {
		expect(storyCardFits(fresh, { ...calm, celebrating: true })).toBe(false);
		expect(storyCardFits(fresh, { ...calm, askingReminder: true })).toBe(false);
	});

	it('shows once a day', () => {
		expect(storyCardFits({ ...fresh, shows: 1, lastShown: '2026-12-22' }, calm)).toBe(false);
		expect(storyCardFits({ ...fresh, shows: 1, lastShown: '2026-12-21' }, calm)).toBe(true);
	});

	it('stops after three showings, and for good once hidden', () => {
		expect(storyCardFits({ ...fresh, shows: 3, lastShown: '2026-12-01' }, calm)).toBe(false);
		expect(storyCardFits({ ...fresh, hidden: true }, calm)).toBe(false);
	});
});
