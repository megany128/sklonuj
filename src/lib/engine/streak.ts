import { writable, get } from 'svelte/store';
import type { SupabaseClient } from '@supabase/supabase-js';
import { practiceDate } from '../utils/practice-week';
import { isRecord } from '../utils/is-record';

export const STREAK_STORAGE_KEY = 'sklonuj_streak';

export interface StreakData {
	currentStreak: number;
	longestStreak: number;
	lastPracticeDate: string; // YYYY-MM-DD
}

const DEFAULT_STREAK: StreakData = {
	currentStreak: 0,
	longestStreak: 0,
	lastPracticeDate: ''
};

function isValidStreakData(value: unknown): value is StreakData {
	if (!isRecord(value)) return false;
	const obj = value;
	return (
		typeof obj['currentStreak'] === 'number' &&
		typeof obj['longestStreak'] === 'number' &&
		typeof obj['lastPracticeDate'] === 'string'
	);
}

function loadFromStorage(): StreakData {
	if (typeof window === 'undefined') return { ...DEFAULT_STREAK };

	try {
		const raw = localStorage.getItem(STREAK_STORAGE_KEY);
		if (raw === null) return { ...DEFAULT_STREAK };

		const parsed: unknown = JSON.parse(raw);
		if (isValidStreakData(parsed)) return parsed;
		return { ...DEFAULT_STREAK };
	} catch {
		return { ...DEFAULT_STREAK };
	}
}

export const streak = writable<StreakData>(loadFromStorage());

if (typeof window !== 'undefined') {
	streak.subscribe((value) => {
		try {
			localStorage.setItem(STREAK_STORAGE_KEY, JSON.stringify(value));
		} catch {
			// localStorage may be unavailable or full; silently ignore
		}
	});
}

/** The practice day before `dateStr` (YYYY-MM-DD). */
function dayBefore(dateStr: string): string {
	const t = Date.parse(`${dateStr}T00:00:00Z`);
	if (Number.isNaN(t)) return '';
	return new Date(t - 86_400_000).toISOString().slice(0, 10);
}

/**
 * The streak to show: the stored count while it is still alive (last practice
 * today or yesterday), 0 once a day has been missed. The stored count itself
 * only drops at the next practice, so without this the flame would keep
 * showing a streak that has already ended. `today` is the practice day
 * (`practiceDate()`), the same day `recordPractice` files practice under.
 */
export function displayedStreak(state: StreakData, today: string = practiceDate()): number {
	if (!state.lastPracticeDate) return 0;
	// ">=" rather than "===": dates saved before the streak moved to the
	// practice day were local calendar days and can be a day ahead of it.
	return state.lastPracticeDate >= dayBefore(today) ? state.currentStreak : 0;
}

/**
 * Record today's practice on this device. The account copy is written by the
 * batched `/api/sync` call (see `getStreakForSync`), not from here.
 */
export function recordPractice(): void {
	const today = practiceDate();
	const current = get(streak);

	// Already recorded today (or under a local calendar day that is ahead of
	// the practice day, from before the two were the same) — no-op.
	if (current.lastPracticeDate >= today) return;

	// Consecutive day — increment; a gap — back to 1.
	const newCurrentStreak =
		current.lastPracticeDate === dayBefore(today) ? current.currentStreak + 1 : 1;

	streak.set({
		currentStreak: newCurrentStreak,
		longestStreak: Math.max(current.longestStreak, newCurrentStreak),
		lastPracticeDate: today
	});
}

/**
 * The streak as the batched `/api/sync` body carries it (`streak`), or null
 * when nothing has been practised yet and there is nothing to save.
 */
export function getStreakForSync(): StreakData | null {
	const current = get(streak);
	if (!current.lastPracticeDate) return null;
	return {
		currentStreak: current.currentStreak,
		longestStreak: current.longestStreak,
		lastPracticeDate: current.lastPracticeDate
	};
}

/**
 * Combine this device's streak with the account's, for one and the same
 * learner: the side that practised later is the live streak (on the same day,
 * the higher count), and the longest streak is the best either side has seen.
 */
export function mergeStreaks(local: StreakData, remote: StreakData): StreakData {
	const localWins =
		local.lastPracticeDate > remote.lastPracticeDate ||
		(local.lastPracticeDate === remote.lastPracticeDate &&
			local.currentStreak > remote.currentStreak);
	const live = localWins ? local : remote;
	return {
		currentStreak: live.currentStreak,
		longestStreak: Math.max(local.longestStreak, remote.longestStreak, live.currentStreak),
		lastPracticeDate: live.lastPracticeDate
	};
}

/**
 * Reset streak to defaults in localStorage and the in-memory store.
 */
export function clearStreak(): void {
	streak.set({ ...DEFAULT_STREAK });
}

/**
 * Push the current localStorage streak values to `user_progress`.
 */
export async function syncStreakToSupabase(supabase: SupabaseClient): Promise<void> {
	const current = get(streak);
	if (current.currentStreak === 0 && current.longestStreak === 0 && !current.lastPracticeDate) {
		return;
	}

	const { data: userData } = await supabase.auth.getUser();
	const userId = userData?.user?.id;
	if (!userId) return;

	const { error } = await supabase.from('user_progress').upsert(
		{
			user_id: userId,
			current_streak: current.currentStreak,
			longest_streak: current.longestStreak,
			last_practice_date: current.lastPracticeDate || null
		},
		{ onConflict: 'user_id' }
	);

	if (error) {
		console.error('Failed to sync streak to Supabase:', error);
	}
}

/**
 * Load streak data from `user_progress` into the local streak.
 *
 * With `localIsOwnedByUser` the local streak is this learner's own (or guest
 * practice being adopted at sign-up), so the two are combined with
 * `mergeStreaks`: a streak earned on this device since the last save is not
 * thrown away for the account's older copy. Without it the local streak is
 * another account's leftover and the account's copy replaces it.
 *
 * Returns true when the account's row already matches the result, so there
 * is nothing to push; false when the local side added something, or nothing
 * was loaded (error, no row yet, unexpected shape), so the caller pushes.
 */
export async function loadStreakFromSupabase(
	supabase: SupabaseClient,
	opts?: { localIsOwnedByUser: boolean }
): Promise<boolean> {
	const { data, error } = await supabase
		.from('user_progress')
		.select('current_streak, longest_streak, last_practice_date')
		.maybeSingle();

	if (error) {
		console.error('Failed to load streak from Supabase:', error);
		return false;
	}

	if (!data) return false;

	interface StreakRow {
		current_streak: number | null;
		longest_streak: number | null;
		last_practice_date: string | null;
	}

	function isStreakRow(value: unknown): value is StreakRow {
		if (!isRecord(value)) return false;
		const obj = value;
		const currentStreakOk =
			obj['current_streak'] === null || typeof obj['current_streak'] === 'number';
		const longestStreakOk =
			obj['longest_streak'] === null || typeof obj['longest_streak'] === 'number';
		const lastPracticeDateOk =
			obj['last_practice_date'] === null || typeof obj['last_practice_date'] === 'string';
		return currentStreakOk && longestStreakOk && lastPracticeDateOk;
	}

	if (!isStreakRow(data)) {
		console.warn('Unexpected shape for user_progress streak row; skipping remote merge.');
		return false;
	}

	const remote: StreakData = {
		currentStreak: data.current_streak ?? 0,
		longestStreak: data.longest_streak ?? 0,
		lastPracticeDate: data.last_practice_date ?? ''
	};

	if (opts?.localIsOwnedByUser !== true) {
		// Stale local data from another account must not leak across users on
		// the same device: the account's copy replaces it.
		streak.set(remote);
		return true;
	}

	const merged = mergeStreaks(get(streak), remote);
	streak.set(merged);
	return (
		merged.currentStreak === remote.currentStreak &&
		merged.longestStreak === remote.longestStreak &&
		merged.lastPracticeDate === remote.lastPracticeDate
	);
}
