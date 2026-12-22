import {
	checkAndAwardBadges,
	getAllBadges,
	recordPracticeDay,
	type BadgeDefinition,
	type BadgeWithStatus
} from '$lib/engine/achievements';

/**
 * The website's achievements, earned in the app by the same rules. The app
 * drills nouns only, so the adjective ones are shown only to someone who
 * already earned them on the website and synced.
 */
const WEBSITE_ONLY_PREFIX = 'adjective_';

/** Answers since the app was opened: the website's "one session". */
let answersThisVisit = 0;

export function visibleBadges(): BadgeWithStatus[] {
	return getAllBadges().filter((b) => b.earned || !b.id.startsWith(WEBSITE_ONLY_PREFIX));
}

/** Call after each graded answer; returns the achievements it just earned. */
export function awardAfterAnswer(opts: { correct: boolean; run: number }): BadgeDefinition[] {
	answersThisVisit++;
	recordPracticeDay();
	return checkAndAwardBadges({
		wasCorrect: opts.correct,
		streak: opts.run,
		sessionQuestionCount: answersThisVisit,
		now: new Date()
	});
}
