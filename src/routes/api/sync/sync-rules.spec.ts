import { describe, expect, it } from 'vitest';
import {
	MAX_QUESTIONS_PER_DAY,
	MAX_STREAK_DAYS,
	mergeScoreRecords,
	mergeStreak,
	parseDateOnly,
	sessionBoundsViolation,
	validateStreak
} from './sync-rules';

// 12:00 UTC on Wednesday 2026-12-16: practice day and UTC day agree.
const NOW = new Date('2026-12-16T12:00:00Z');

describe('mergeScoreRecords', () => {
	it('keeps the entry with more attempts, key by key', () => {
		const stored = {
			acc_sg: { attempts: 10, correct: 7 },
			gen_sg: { attempts: 3, correct: 1 }
		};
		const incoming = {
			acc_sg: { attempts: 4, correct: 4 },
			gen_sg: { attempts: 5, correct: 2 }
		};
		expect(mergeScoreRecords(stored, incoming)).toEqual({
			acc_sg: { attempts: 10, correct: 7 },
			gen_sg: { attempts: 5, correct: 2 }
		});
	});

	it('keeps stored keys a stale client does not have, and adds new ones', () => {
		const stored = { dat_pl: { attempts: 2, correct: 2 } };
		const incoming = { loc_sg: { attempts: 1, correct: 0 } };
		expect(mergeScoreRecords(stored, incoming)).toEqual({
			dat_pl: { attempts: 2, correct: 2 },
			loc_sg: { attempts: 1, correct: 0 }
		});
	});

	it('breaks a tie on attempts with the higher correct count', () => {
		const stored = { nom_sg: { attempts: 5, correct: 2 } };
		expect(mergeScoreRecords(stored, { nom_sg: { attempts: 5, correct: 4 } })).toEqual({
			nom_sg: { attempts: 5, correct: 4 }
		});
		expect(mergeScoreRecords(stored, { nom_sg: { attempts: 5, correct: 1 } })).toEqual(stored);
	});

	it('drops malformed stored entries one by one and survives a missing column', () => {
		const stored = {
			ok: { attempts: 2, correct: 1 },
			impossible: { attempts: 1, correct: 9 },
			junk: 'x'
		};
		expect(mergeScoreRecords(stored, {})).toEqual({ ok: { attempts: 2, correct: 1 } });
		expect(mergeScoreRecords(null, { a: { attempts: 1, correct: 1 } })).toEqual({
			a: { attempts: 1, correct: 1 }
		});
		expect(mergeScoreRecords([1, 2], {})).toEqual({});
	});

	it('gives the same result whichever side arrives first', () => {
		const a = { x: { attempts: 3, correct: 1 }, y: { attempts: 1, correct: 1 } };
		const b = { x: { attempts: 2, correct: 2 }, z: { attempts: 4, correct: 0 } };
		expect(mergeScoreRecords(a, b)).toEqual(mergeScoreRecords(b, a));
	});
});

describe('parseDateOnly', () => {
	it('accepts real dates only', () => {
		expect(parseDateOnly('2026-12-16')).toBe(Date.UTC(2026, 11, 16));
		expect(parseDateOnly('2026-02-31')).toBeNaN();
		expect(parseDateOnly('2026-13-01')).toBeNaN();
		expect(parseDateOnly('2026-12-16T00:00:00Z')).toBeNaN();
		expect(parseDateOnly('')).toBeNaN();
	});
});

describe('sessionBoundsViolation', () => {
	const session = (sessionDate: string, attempted = 20, correct = 15) => ({
		sessionDate,
		questionsAttempted: attempted,
		questionsCorrect: correct
	});

	it('accepts today and a little drift either side', () => {
		for (const date of ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']) {
			expect(sessionBoundsViolation(session(date), NOW, false)).toBeNull();
		}
	});

	it('measures from the practice day, which starts at 05:00 UTC', () => {
		// 03:00 UTC on the 16th is still practice day the 15th.
		const earlyMorning = new Date('2026-12-16T03:00:00Z');
		expect(sessionBoundsViolation(session('2026-12-13'), earlyMorning, false)).toBeNull();
		expect(sessionBoundsViolation(session('2026-12-18'), earlyMorning, false)).not.toBeNull();
	});

	it('rejects a backfilled or future-dated session', () => {
		expect(sessionBoundsViolation(session('2026-12-13'), NOW, false)).toMatch(/days old/);
		expect(sessionBoundsViolation(session('2026-12-19'), NOW, false)).toMatch(/future/);
		expect(sessionBoundsViolation(session('2026-02-31'), NOW, false)).toMatch(/real date/);
	});

	it('rejects more questions than a learner answers in a day', () => {
		expect(
			sessionBoundsViolation(session('2026-12-16', MAX_QUESTIONS_PER_DAY, 0), NOW, false)
		).toBeNull();
		expect(
			sessionBoundsViolation(session('2026-12-16', MAX_QUESTIONS_PER_DAY + 1, 0), NOW, false)
		).toMatch(/questions/);
	});

	it('lets guest history be old, but not oversized or in the future', () => {
		expect(sessionBoundsViolation(session('2026-09-01'), NOW, true)).toBeNull();
		expect(sessionBoundsViolation(session('2026-12-19'), NOW, true)).toMatch(/future/);
		expect(
			sessionBoundsViolation(session('2026-09-01', MAX_QUESTIONS_PER_DAY + 1, 1), NOW, true)
		).toMatch(/questions/);
	});
});

describe('validateStreak', () => {
	const valid = { currentStreak: 4, longestStreak: 9, lastPracticeDate: '2026-12-16' };

	it('accepts a well-formed streak', () => {
		expect(validateStreak(valid, NOW)).toEqual({ valid: true, data: valid });
	});

	it('rejects anything but bounded non-negative integers', () => {
		for (const bad of [-1, 1.5, MAX_STREAK_DAYS + 1, '3', null, Number.NaN]) {
			expect(validateStreak({ ...valid, currentStreak: bad }, NOW).valid).toBe(false);
			expect(validateStreak({ ...valid, longestStreak: bad }, NOW).valid).toBe(false);
		}
		expect(validateStreak({ ...valid, currentStreak: MAX_STREAK_DAYS }, NOW).valid).toBe(true);
		expect(validateStreak('streak', NOW).valid).toBe(false);
		expect(validateStreak([valid], NOW).valid).toBe(false);
	});

	it('rejects a date that is not a real YYYY-MM-DD date', () => {
		for (const bad of ['16/12/2026', '2026-02-31', '2026-12-16T10:00:00Z', 20261216]) {
			expect(validateStreak({ ...valid, lastPracticeDate: bad }, NOW).valid).toBe(false);
		}
	});

	it('allows the local date to be a day ahead of UTC, and ignores anything later', () => {
		expect(validateStreak({ ...valid, lastPracticeDate: '2026-12-17' }, NOW)).toEqual({
			valid: true,
			data: { ...valid, lastPracticeDate: '2026-12-17' }
		});
		expect(validateStreak({ ...valid, lastPracticeDate: '2026-12-18' }, NOW)).toEqual({
			valid: true,
			data: null
		});
	});

	it('treats a streak with no practice date yet as nothing to store', () => {
		expect(
			validateStreak({ currentStreak: 0, longestStreak: 0, lastPracticeDate: '' }, NOW)
		).toEqual({ valid: true, data: null });
	});

	it('never reports a longest streak shorter than the current one', () => {
		const result = validateStreak({ ...valid, currentStreak: 12, longestStreak: 3 }, NOW);
		expect(result).toEqual({
			valid: true,
			data: { ...valid, currentStreak: 12, longestStreak: 12 }
		});
	});
});

describe('mergeStreak', () => {
	const stored = { current_streak: 5, longest_streak: 20, last_practice_date: '2026-12-15' };

	it('writes everything when there is no stored row', () => {
		expect(
			mergeStreak(null, { currentStreak: 2, longestStreak: 3, lastPracticeDate: '2026-12-16' })
		).toEqual({ current_streak: 2, longest_streak: 3, last_practice_date: '2026-12-16' });
	});

	it('moves the current streak forward for a later practice date', () => {
		expect(
			mergeStreak(stored, { currentStreak: 6, longestStreak: 6, lastPracticeDate: '2026-12-16' })
		).toEqual({ current_streak: 6, last_practice_date: '2026-12-16' });
	});

	it('accepts a streak that restarted at 1 on a later date', () => {
		expect(
			mergeStreak(stored, { currentStreak: 1, longestStreak: 20, lastPracticeDate: '2026-12-20' })
		).toEqual({ current_streak: 1, last_practice_date: '2026-12-20' });
	});

	it('ignores a stale device, except for a longer longest streak', () => {
		expect(
			mergeStreak(stored, { currentStreak: 9, longestStreak: 9, lastPracticeDate: '2026-12-01' })
		).toEqual({});
		expect(
			mergeStreak(stored, { currentStreak: 2, longestStreak: 31, lastPracticeDate: '2026-12-01' })
		).toEqual({ longest_streak: 31 });
	});

	it('keeps the longer current streak on the same date', () => {
		expect(
			mergeStreak(stored, { currentStreak: 1, longestStreak: 1, lastPracticeDate: '2026-12-15' })
		).toEqual({});
		expect(
			mergeStreak(stored, { currentStreak: 6, longestStreak: 6, lastPracticeDate: '2026-12-15' })
		).toEqual({ current_streak: 6 });
	});

	it('treats null or malformed stored columns as empty', () => {
		expect(
			mergeStreak(
				{ current_streak: null, longest_streak: null, last_practice_date: null },
				{ currentStreak: 1, longestStreak: 1, lastPracticeDate: '2026-12-16' }
			)
		).toEqual({ current_streak: 1, longest_streak: 1, last_practice_date: '2026-12-16' });
	});
});
