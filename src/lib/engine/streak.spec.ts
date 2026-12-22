import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
	clearStreak,
	displayedStreak,
	getStreakForSync,
	loadStreakFromSupabase,
	mergeStreaks,
	recordPractice,
	streak,
	type StreakData
} from './streak';

const s = (currentStreak: number, longestStreak: number, lastPracticeDate: string): StreakData => ({
	currentStreak,
	longestStreak,
	lastPracticeDate
});

describe('displayedStreak', () => {
	it('shows the streak while the last practice was today or yesterday', () => {
		expect(displayedStreak(s(5, 9, '2026-03-10'), '2026-03-10')).toBe(5);
		expect(displayedStreak(s(5, 9, '2026-03-09'), '2026-03-10')).toBe(5);
		// Across a month boundary.
		expect(displayedStreak(s(3, 3, '2026-02-28'), '2026-03-01')).toBe(3);
	});

	it('shows 0 once a day has been missed, or before any practice', () => {
		expect(displayedStreak(s(5, 9, '2026-03-08'), '2026-03-10')).toBe(0);
		expect(displayedStreak(s(0, 0, ''), '2026-03-10')).toBe(0);
	});

	it('keeps a streak dated by a local calendar day that runs ahead of the practice day', () => {
		expect(displayedStreak(s(5, 9, '2026-03-11'), '2026-03-10')).toBe(5);
	});
});

describe('mergeStreaks', () => {
	it('keeps the side that practised later, with the best longest streak', () => {
		expect(mergeStreaks(s(4, 4, '2026-03-10'), s(2, 12, '2026-03-08'))).toEqual(
			s(4, 12, '2026-03-10')
		);
		expect(mergeStreaks(s(1, 20, '2026-03-01'), s(7, 7, '2026-03-10'))).toEqual(
			s(7, 20, '2026-03-10')
		);
	});

	it('on the same day keeps the higher count', () => {
		expect(mergeStreaks(s(3, 3, '2026-03-10'), s(8, 8, '2026-03-10'))).toEqual(
			s(8, 8, '2026-03-10')
		);
		expect(mergeStreaks(s(8, 8, '2026-03-10'), s(3, 3, '2026-03-10'))).toEqual(
			s(8, 8, '2026-03-10')
		);
	});

	it('takes the account copy when this device has none', () => {
		expect(mergeStreaks(s(0, 0, ''), s(6, 10, '2026-03-09'))).toEqual(s(6, 10, '2026-03-09'));
	});
});

describe('recordPractice', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		clearStreak();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('counts by practice day (05:00 UTC), not by calendar midnight', () => {
		vi.setSystemTime(new Date('2026-03-10T12:00:00Z'));
		recordPractice();
		expect(get(streak)).toEqual(s(1, 1, '2026-03-10'));
		// 03:00 UTC on the 11th is still practice day the 10th.
		vi.setSystemTime(new Date('2026-03-11T03:00:00Z'));
		recordPractice();
		expect(get(streak)).toEqual(s(1, 1, '2026-03-10'));
		vi.setSystemTime(new Date('2026-03-11T06:00:00Z'));
		recordPractice();
		expect(get(streak)).toEqual(s(2, 2, '2026-03-11'));
	});

	it('starts again at 1 after a missed day and keeps the longest', () => {
		streak.set(s(6, 6, '2026-03-07'));
		vi.setSystemTime(new Date('2026-03-10T12:00:00Z'));
		recordPractice();
		expect(get(streak)).toEqual(s(1, 6, '2026-03-10'));
	});

	it('leaves alone a streak dated ahead of the practice day', () => {
		streak.set(s(6, 6, '2026-03-11'));
		vi.setSystemTime(new Date('2026-03-10T12:00:00Z'));
		recordPractice();
		expect(get(streak)).toEqual(s(6, 6, '2026-03-11'));
	});
});

describe('getStreakForSync', () => {
	it('is null before any practice and the store value after', () => {
		clearStreak();
		expect(getStreakForSync()).toBeNull();
		streak.set(s(2, 5, '2026-03-10'));
		expect(getStreakForSync()).toEqual(s(2, 5, '2026-03-10'));
	});
});

describe('loadStreakFromSupabase', () => {
	/** A real client whose one query answers with `row`. */
	function clientWith(row: Record<string, unknown> | null): SupabaseClient {
		return createClient('http://localhost', 'anon-key', {
			auth: { persistSession: false, autoRefreshToken: false },
			global: {
				fetch: async () =>
					new Response(JSON.stringify(row === null ? [] : [row]), {
						status: 200,
						headers: { 'Content-Type': 'application/json' }
					})
			}
		});
	}
	const remoteRow = {
		current_streak: 2,
		longest_streak: 12,
		last_practice_date: '2026-03-08'
	};

	it('replaces another account’s leftover streak with the account’s', async () => {
		streak.set(s(4, 4, '2026-03-10'));
		expect(await loadStreakFromSupabase(clientWith(remoteRow))).toBe(true);
		expect(get(streak)).toEqual(s(2, 12, '2026-03-08'));
	});

	it('keeps the learner’s own later streak and asks for a push', async () => {
		streak.set(s(4, 4, '2026-03-10'));
		expect(await loadStreakFromSupabase(clientWith(remoteRow), { localIsOwnedByUser: true })).toBe(
			false
		);
		expect(get(streak)).toEqual(s(4, 12, '2026-03-10'));
	});

	it('reports nothing to push when the account already matches', async () => {
		streak.set(s(1, 3, '2026-03-01'));
		expect(await loadStreakFromSupabase(clientWith(remoteRow), { localIsOwnedByUser: true })).toBe(
			true
		);
		expect(get(streak)).toEqual(s(2, 12, '2026-03-08'));
	});

	it('returns false and keeps the local streak when the account has no row', async () => {
		streak.set(s(4, 4, '2026-03-10'));
		expect(await loadStreakFromSupabase(clientWith(null), { localIsOwnedByUser: true })).toBe(
			false
		);
		expect(get(streak)).toEqual(s(4, 4, '2026-03-10'));
	});
});
