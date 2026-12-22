import { describe, expect, it } from 'vitest';
import {
	addAnswer,
	mergeStreaks,
	parseDayCounts,
	parseRemoteProgress,
	parseRemoteStreak,
	pruneDayCounts
} from './sync-merge';

describe('parseRemoteProgress', () => {
	it('reads a user_progress row', () => {
		const parsed = parseRemoteProgress({
			level: 'A2',
			case_scores: { acc_sg: { attempts: 4, correct: 3 } },
			paradigm_scores: {},
			lemma_scores: null,
			cell_schedule: { 'n:žena:acc:sg': { box: 2, last: 1000, streak: 2 }, junk: 5 },
			last_session: '2026-12-01T10:00:00.000Z',
			longest_answer_streak: 9
		});
		expect(parsed?.level).toBe('A2');
		expect(parsed?.caseScores.acc_sg).toEqual({ attempts: 4, correct: 3 });
		expect(parsed?.lemmaScores).toEqual({});
		expect(Object.keys(parsed?.cellSchedule ?? {})).toEqual(['n:žena:acc:sg']);
		expect(parsed?.longestStreak).toBe(9);
	});

	it('refuses a row that is not progress', () => {
		expect(parseRemoteProgress(null)).toBeNull();
		expect(parseRemoteProgress({ level: 'C2', case_scores: {} })).toBeNull();
	});
});

describe('parseRemoteStreak', () => {
	it('reads the streak columns', () => {
		expect(
			parseRemoteStreak({ current_streak: 5, longest_streak: 8, last_practice_date: '2026-12-20' })
		).toEqual({ currentStreak: 5, longestStreak: 8, lastPracticeDate: '2026-12-20' });
	});

	it('is null for an account that has never practised', () => {
		expect(
			parseRemoteStreak({ current_streak: 0, longest_streak: 0, last_practice_date: null })
		).toBeNull();
	});
});

describe('mergeStreaks', () => {
	const none = { currentStreak: 0, longestStreak: 0, lastPracticeDate: '' };

	it('joins a website run that ended yesterday to a phone run that began today', () => {
		expect(
			mergeStreaks(
				{ currentStreak: 1, longestStreak: 1, lastPracticeDate: '2026-12-22' },
				{ currentStreak: 5, longestStreak: 5, lastPracticeDate: '2026-12-21' }
			)
		).toEqual({ currentStreak: 6, longestStreak: 6, lastPracticeDate: '2026-12-22' });
	});

	it('does not double-count days both devices saw', () => {
		expect(
			mergeStreaks(
				{ currentStreak: 3, longestStreak: 3, lastPracticeDate: '2026-12-22' },
				{ currentStreak: 4, longestStreak: 10, lastPracticeDate: '2026-12-21' }
			)
		).toEqual({ currentStreak: 5, longestStreak: 10, lastPracticeDate: '2026-12-22' });
	});

	it('keeps the later run when there is a gap between them', () => {
		expect(
			mergeStreaks(
				{ currentStreak: 2, longestStreak: 2, lastPracticeDate: '2026-12-22' },
				{ currentStreak: 7, longestStreak: 7, lastPracticeDate: '2026-12-10' }
			)
		).toEqual({ currentStreak: 2, longestStreak: 7, lastPracticeDate: '2026-12-22' });
	});

	it('takes whichever side has a streak at all', () => {
		const remote = { currentStreak: 4, longestStreak: 6, lastPracticeDate: '2026-12-21' };
		expect(mergeStreaks(none, remote)).toEqual(remote);
		expect(mergeStreaks(none, none)).toEqual(none);
	});
});

describe('practice-day counts', () => {
	it('drops malformed days', () => {
		expect(
			parseDayCounts({
				'2026-12-22': { attempted: 10, correct: 8 },
				'2026-12-21': { attempted: 2, correct: 5 },
				yesterday: { attempted: 1, correct: 1 }
			})
		).toEqual({ '2026-12-22': { attempted: 10, correct: 8, cases: {} } });
	});

	it('keeps only the newest days', () => {
		const counts = {
			'2026-12-20': { attempted: 1, correct: 1 },
			'2026-12-22': { attempted: 3, correct: 1 },
			'2026-12-21': { attempted: 2, correct: 1 }
		};
		expect(Object.keys(pruneDayCounts(counts, 2))).toEqual(['2026-12-21', '2026-12-22']);
	});

	it('adds an answer to the day and to its case', () => {
		const one = addAnswer(undefined, true, 'acc');
		const two = addAnswer(one, false, 'acc');
		expect(addAnswer(two, true, 'gen')).toEqual({
			attempted: 3,
			correct: 2,
			cases: { acc: { attempted: 2, correct: 1 }, gen: { attempted: 1, correct: 1 } }
		});
	});

	it('keeps per-case counts through storage and drops malformed ones', () => {
		expect(
			parseDayCounts({
				'2026-12-22': {
					attempted: 2,
					correct: 1,
					cases: { acc: { attempted: 2, correct: 1 }, gen: { attempted: 1, correct: 4 } }
				}
			})
		).toEqual({
			'2026-12-22': { attempted: 2, correct: 1, cases: { acc: { attempted: 2, correct: 1 } } }
		});
	});
});
