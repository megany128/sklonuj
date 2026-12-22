import { isRecord } from '$lib/utils/is-record';
import { isValidProgress, isValidScoresRecord } from '$lib/engine/progress';
import { sanitizeCellSchedule } from '$lib/engine/spacing';
import type { StreakData } from '$lib/engine/streak';
import type { Progress } from '$lib/types';

/**
 * The pure half of account sync: reading what the server sent and deciding
 * what two copies of the same learner add up to. No network in here.
 */

/** A `user_progress` row as the engine's `Progress`, or null if it is not one. */
export function parseRemoteProgress(row: unknown): Progress | null {
	if (!isRecord(row)) return null;
	const candidate = {
		level: row.level,
		caseScores: row.case_scores,
		paradigmScores: isValidScoresRecord(row.paradigm_scores) ? row.paradigm_scores : {},
		lemmaScores: isValidScoresRecord(row.lemma_scores) ? row.lemma_scores : {},
		cellSchedule: sanitizeCellSchedule(row.cell_schedule),
		lastSession: typeof row.last_session === 'string' ? row.last_session : '',
		longestStreak: typeof row.longest_answer_streak === 'number' ? row.longest_answer_streak : 0
	};
	return isValidProgress(candidate) ? candidate : null;
}

/** The streak columns of a `user_progress` row. */
export function parseRemoteStreak(row: unknown): StreakData | null {
	if (!isRecord(row)) return null;
	const last = row.last_practice_date;
	const current = row.current_streak;
	const longest = row.longest_streak;
	if (typeof last !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(last)) return null;
	return {
		currentStreak: typeof current === 'number' && current > 0 ? Math.trunc(current) : 0,
		longestStreak: typeof longest === 'number' && longest > 0 ? Math.trunc(longest) : 0,
		lastPracticeDate: last
	};
}

const DAY_MS = 86_400_000;

/** A `YYYY-MM-DD` date as a day number, so dates can be subtracted. */
function dayNumber(date: string): number {
	return Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
}

/**
 * Two devices each keep their own day streak. A streak is a run of days
 * ending on `lastPracticeDate`; if the two runs touch or overlap they are one
 * run (five days on the website up to yesterday plus today on the phone is
 * six), otherwise the later run is the current one.
 */
export function mergeStreaks(local: StreakData, remote: StreakData): StreakData {
	const longestSoFar = Math.max(local.longestStreak, remote.longestStreak);
	const localLive = local.currentStreak > 0 && local.lastPracticeDate !== '';
	const remoteLive = remote.currentStreak > 0 && remote.lastPracticeDate !== '';
	if (!localLive && !remoteLive) {
		return { currentStreak: 0, longestStreak: longestSoFar, lastPracticeDate: '' };
	}
	if (!localLive || !remoteLive) {
		const only = localLive ? local : remote;
		return { ...only, longestStreak: Math.max(longestSoFar, only.currentStreak) };
	}

	const [earlier, later] =
		dayNumber(local.lastPracticeDate) <= dayNumber(remote.lastPracticeDate)
			? [local, remote]
			: [remote, local];
	const earlierEnd = dayNumber(earlier.lastPracticeDate);
	const earlierStart = earlierEnd - earlier.currentStreak + 1;
	const laterEnd = dayNumber(later.lastPracticeDate);
	const laterStart = laterEnd - later.currentStreak + 1;

	const touching = laterStart <= earlierEnd + 1;
	const currentStreak = touching
		? laterEnd - Math.min(earlierStart, laterStart) + 1
		: later.currentStreak;
	return {
		currentStreak,
		longestStreak: Math.max(longestSoFar, currentStreak),
		lastPracticeDate: later.lastPracticeDate
	};
}

/** Answers on one practice day, as `practice_sessions` counts them. */
export interface DayCount {
	attempted: number;
	correct: number;
	/** The same two numbers per case (`acc`, `gen`, ...), as the website keeps them. */
	cases?: Record<string, { attempted: number; correct: number }>;
}

export type DayCounts = Record<string, DayCount>;

function parseCaseCounts(raw: unknown): Record<string, { attempted: number; correct: number }> {
	if (!isRecord(raw)) return {};
	const out: Record<string, { attempted: number; correct: number }> = {};
	for (const [key, value] of Object.entries(raw)) {
		if (!isRecord(value)) continue;
		const { attempted, correct } = value;
		if (typeof attempted !== 'number' || typeof correct !== 'number') continue;
		if (attempted < 0 || correct < 0 || correct > attempted) continue;
		out[key] = { attempted: Math.trunc(attempted), correct: Math.trunc(correct) };
	}
	return out;
}

/** One answer added to a day's count. */
export function addAnswer(day: DayCount | undefined, correct: boolean, caseKey: string): DayCount {
	const base = day ?? { attempted: 0, correct: 0 };
	const cases = { ...(base.cases ?? {}) };
	const inCase = cases[caseKey] ?? { attempted: 0, correct: 0 };
	cases[caseKey] = {
		attempted: inCase.attempted + 1,
		correct: inCase.correct + (correct ? 1 : 0)
	};
	return {
		attempted: base.attempted + 1,
		correct: base.correct + (correct ? 1 : 0),
		cases
	};
}

export function parseDayCounts(raw: unknown): DayCounts {
	if (!isRecord(raw)) return {};
	const out: DayCounts = {};
	for (const [date, value] of Object.entries(raw)) {
		if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isRecord(value)) continue;
		const { attempted, correct } = value;
		if (typeof attempted !== 'number' || typeof correct !== 'number') continue;
		if (attempted < 0 || correct < 0 || correct > attempted) continue;
		out[date] = {
			attempted: Math.trunc(attempted),
			correct: Math.trunc(correct),
			cases: parseCaseCounts(value.cases)
		};
	}
	return out;
}

/** Keep the most recent `keep` days: older ones were uploaded long ago. */
export function pruneDayCounts(counts: DayCounts, keep: number): DayCounts {
	const dates = Object.keys(counts).sort();
	return Object.fromEntries(dates.slice(-keep).map((date) => [date, counts[date]]));
}
