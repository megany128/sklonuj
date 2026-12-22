import { STORY_AD_MAX_SHOWS, type StoryAdRecord } from '$lib/engine/story-ad';

/**
 * When the Lingofable story card may sit on a review's summary. The website's
 * card takes a question's place; here it waits for the end of a review, so it
 * never interrupts one. The record of showings is the website's own
 * (`engine/story-ad.ts`): once a day, a few times in all, never again once
 * the learner opens the stories or hides the card.
 */

/** Reviews finished on this phone, this one included, before the card comes up. */
export const STORY_CARD_MIN_REVIEWS = 2;

export interface StoryCardMoment {
	/** Local day, YYYY-MM-DD. */
	today: string;
	/** Reviews finished in the days the phone remembers, counting this one. */
	reviewsDone: number;
	/** The summary is already celebrating a milestone or an achievement. */
	celebrating: boolean;
	/** The summary is asking the one-time reminder question. */
	askingReminder: boolean;
}

export function storyCardFits(record: StoryAdRecord, moment: StoryCardMoment): boolean {
	if (record.hidden || record.shows >= STORY_AD_MAX_SHOWS) return false;
	if (record.lastShown !== null && record.lastShown >= moment.today) return false;
	if (moment.celebrating || moment.askingReminder) return false;
	return moment.reviewsDone >= STORY_CARD_MIN_REVIEWS;
}
