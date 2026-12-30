// Pure rules for /api/sync: what a signed-in client may store and how an
// incoming payload is combined with the stored row. Kept apart from the
// handler so they can be tested without a database.
import type { DeckProgress } from '$lib/engine/deck-progress';
import { MAX_CELL_CLOCK_SKEW_MS, MAX_CELL_SCHEDULE_KEYS } from '$lib/engine/spacing';
import type { CellSchedule } from '$lib/types';
import { isRecord } from '$lib/utils/is-record';
import { practiceDate } from '$lib/utils/practice-week';

export interface ScoreEntry {
	attempts: number;
	correct: number;
}

export type ScoresRecord = Record<string, ScoreEntry>;

export function isScoreEntry(value: unknown): value is ScoreEntry {
	if (!isRecord(value)) return false;
	const attempts = value['attempts'];
	const correct = value['correct'];
	return (
		typeof attempts === 'number' &&
		typeof correct === 'number' &&
		Number.isFinite(attempts) &&
		Number.isFinite(correct) &&
		attempts >= 0 &&
		correct >= 0 &&
		attempts <= 1_000_000 &&
		correct <= 1_000_000 &&
		correct <= attempts
	);
}

/**
 * Merges the scores a client sent into the stored ones, key by key: the entry
 * with more attempts wins (more correct answers on a tie), and keys only the
 * stored row has are kept. Attempts only ever grow on a device, so the entry
 * with more of them is the newer one; a tab that has been open since before
 * another device practised can therefore no longer wind the account back by
 * uploading its old totals wholesale.
 *
 * `stored` is whatever the column holds; malformed entries in it are dropped
 * one by one rather than poisoning the merge.
 */
export function mergeScoreRecords(stored: unknown, incoming: ScoresRecord): ScoresRecord {
	const merged: ScoresRecord = {};
	if (isRecord(stored)) {
		for (const [key, value] of Object.entries(stored)) {
			if (isScoreEntry(value)) merged[key] = { attempts: value.attempts, correct: value.correct };
		}
	}
	for (const [key, value] of Object.entries(incoming)) {
		const prev = merged[key];
		if (
			prev === undefined ||
			value.attempts > prev.attempts ||
			(value.attempts === prev.attempts && value.correct > prev.correct)
		) {
			merged[key] = { attempts: value.attempts, correct: value.correct };
		}
	}
	return merged;
}

/** The later of two `last_session` timestamps; empty or unparsable ones lose. */
export function laterSession(stored: unknown, incoming: string): string {
	if (typeof stored !== 'string' || stored === '') return incoming;
	if (incoming === '') return stored;
	const storedMs = Date.parse(stored);
	const incomingMs = Date.parse(incoming);
	if (Number.isNaN(storedMs)) return incoming;
	return storedMs > incomingMs ? stored : incoming;
}

// ---------------------------------------------------------------------------
// Practice sessions
// ---------------------------------------------------------------------------

/**
 * Ceiling on a single day's questions, the same as the guest leaderboard
 * endpoint's: anything above is not a learner but a script trying to top the
 * weekly board.
 */
export const MAX_QUESTIONS_PER_DAY = 5_000;
/**
 * How far a session's date may sit from the server's practice day. The client
 * files answers under the same practice day, so this only has to absorb a
 * request in flight across the rollover and a slightly wrong clock — never a
 * backfilled week.
 */
export const MAX_SESSION_DATE_DRIFT_DAYS = 2;

const DAY_MS = 86_400_000;

/** UTC midnight of a YYYY-MM-DD date in ms, or NaN if it is not a real date. */
export function parseDateOnly(value: string): number {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return Number.NaN;
	const ms = Date.parse(`${value}T00:00:00Z`);
	if (Number.isNaN(ms)) return Number.NaN;
	// Date.parse rolls 2026-02-31 over to March; a real date round-trips.
	return new Date(ms).toISOString().slice(0, 10) === value ? ms : Number.NaN;
}

/** Whole days from the server's practice day to `dateOnly` (negative = past); NaN if unparsable. */
function daysFromPracticeDay(dateOnly: string, now: Date): number {
	return (parseDateOnly(dateOnly) - parseDateOnly(practiceDate(now))) / DAY_MS;
}

export interface SessionTotals {
	sessionDate: string;
	questionsAttempted: number;
	questionsCorrect: number;
}

/**
 * Why a well-formed session must not be stored, or null if it may be.
 *
 * `allowPast` is for the one-off upload of practice recorded as a guest
 * before sign-up, which is legitimately older than two days; the per-day
 * ceiling and the ban on future dates still apply to it.
 */
export function sessionBoundsViolation(
	session: SessionTotals,
	now: Date,
	allowPast: boolean
): string | null {
	if (
		session.questionsAttempted > MAX_QUESTIONS_PER_DAY ||
		session.questionsCorrect > MAX_QUESTIONS_PER_DAY
	) {
		return `more than ${MAX_QUESTIONS_PER_DAY} questions in one day`;
	}
	const days = daysFromPracticeDay(session.sessionDate, now);
	if (Number.isNaN(days)) return 'sessionDate is not a real date';
	if (days > MAX_SESSION_DATE_DRIFT_DAYS) return 'sessionDate is in the future';
	if (!allowPast && days < -MAX_SESSION_DATE_DRIFT_DAYS) {
		return `sessionDate is more than ${MAX_SESSION_DATE_DRIFT_DAYS} days old`;
	}
	return null;
}

// ---------------------------------------------------------------------------
// Day streak
// ---------------------------------------------------------------------------

export const MAX_STREAK_DAYS = 100_000;

export interface StreakPayload {
	currentStreak: number;
	longestStreak: number;
	lastPracticeDate: string;
}

function isStreakCount(value: unknown): value is number {
	return (
		typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_STREAK_DAYS
	);
}

/**
 * Validates the optional `streak` field. A malformed one is an error. One
 * with nothing to store yet (no practice date) or dated more than a day ahead
 * of the server (a device with a fast clock; local dates run at most 14 hours
 * ahead of UTC) is valid but yields `null`, meaning "leave the stored streak
 * alone" — like a fast clock in the spacing schedule, it must not block the
 * rest of the sync.
 */
export function validateStreak(
	value: unknown,
	now: Date
): { valid: true; data: StreakPayload | null } | { valid: false; reason: string } {
	if (!isRecord(value)) return { valid: false, reason: 'streak must be an object' };

	const currentStreak = value['currentStreak'];
	const longestStreak = value['longestStreak'];
	if (!isStreakCount(currentStreak) || !isStreakCount(longestStreak)) {
		return {
			valid: false,
			reason: `streak.currentStreak and streak.longestStreak must be integers in 0..${MAX_STREAK_DAYS}`
		};
	}

	const lastPracticeDate = value['lastPracticeDate'];
	if (lastPracticeDate === '' || lastPracticeDate === null || lastPracticeDate === undefined) {
		return { valid: true, data: null };
	}
	if (typeof lastPracticeDate !== 'string') {
		return { valid: false, reason: 'streak.lastPracticeDate must be a YYYY-MM-DD date string' };
	}
	const practised = parseDateOnly(lastPracticeDate);
	if (Number.isNaN(practised)) {
		return { valid: false, reason: 'streak.lastPracticeDate must be a YYYY-MM-DD date string' };
	}
	const utcToday = parseDateOnly(now.toISOString().slice(0, 10));
	if (practised - utcToday > DAY_MS) return { valid: true, data: null };

	return {
		valid: true,
		data: {
			currentStreak,
			// A streak can't be longer than the longest one.
			longestStreak: Math.max(longestStreak, currentStreak),
			lastPracticeDate
		}
	};
}

export interface StreakColumns {
	current_streak?: number;
	longest_streak?: number;
	last_practice_date?: string;
}

function storedCount(value: unknown): number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}

/**
 * The streak columns to write given the stored row (null if there is none)
 * and an incoming streak. Empty when nothing should change.
 *
 * The current streak and its date move only forwards: they are taken from
 * the client when its last practice date is on or after the stored one (on
 * the same date the longer current streak wins, so a device that restarted
 * its count at 1 can't undo another's). The longest streak is the MAX of
 * both, whichever side is newer.
 */
export function mergeStreak(stored: unknown, incoming: StreakPayload): StreakColumns {
	const row = isRecord(stored) ? stored : {};
	const storedDateRaw = row['last_practice_date'];
	const storedDate =
		typeof storedDateRaw === 'string' && !Number.isNaN(parseDateOnly(storedDateRaw))
			? storedDateRaw
			: null;
	const storedCurrent = storedCount(row['current_streak']);
	const storedLongest = storedCount(row['longest_streak']);

	const columns: StreakColumns = {};
	const longest = Math.max(storedLongest, incoming.longestStreak);
	if (stored === null || longest !== storedLongest) columns.longest_streak = longest;

	// YYYY-MM-DD strings order the same way as the dates they name.
	if (storedDate === null || incoming.lastPracticeDate > storedDate) {
		columns.current_streak = incoming.currentStreak;
		columns.last_practice_date = incoming.lastPracticeDate;
	} else if (incoming.lastPracticeDate === storedDate && incoming.currentStreak > storedCurrent) {
		columns.current_streak = incoming.currentStreak;
	}
	return columns;
}

// ---------------------------------------------------------------------------
// The one-call sync (migration 047)
// ---------------------------------------------------------------------------

export type Level = 'A1' | 'A2' | 'B1' | 'B2';

/** A `progress` payload that passed validation. */
export interface ValidatedProgress {
	level: Level;
	caseScores: ScoresRecord;
	paradigmScores: ScoresRecord;
	lemmaScores: ScoresRecord;
	/** null when the client sent no schedule: leave the stored column untouched. */
	cellSchedule: CellSchedule | null;
	lastSession: string;
	longestStreak: number;
}

/**
 * True when some of the cells a client sent were not stored: malformed,
 * under an unknown key, or stamped too far ahead of the server clock (a
 * device with a fast clock). The sync still succeeds, so the response says so
 * and the client keeps those cells pending instead of taking them as saved.
 * `raw` is the `cellSchedule` field as sent, `accepted` what validation kept.
 */
export function cellsRejected(raw: unknown, accepted: CellSchedule | null): boolean {
	if (raw === undefined) return false;
	if (!isRecord(raw) || accepted === null) return true;
	return Object.keys(accepted).length < Object.keys(raw).length;
}

export interface SyncProgressArgs {
	p_progress: {
		level: Level;
		case_scores: ScoresRecord;
		paradigm_scores: ScoresRecord;
		lemma_scores: ScoresRecord;
		last_session: string;
		longest_answer_streak: number;
	} | null;
	p_streak: {
		current_streak: number;
		longest_streak: number;
		last_practice_date: string;
	} | null;
	p_cells: CellSchedule | null;
	p_decks: DeckProgress | null;
	p_cell_limit: number;
	p_skew_ms: number;
}

/**
 * The arguments of `sync_progress`, which merges all of it into the caller's
 * row under one lock. A null argument leaves its columns alone; the function
 * applies the same rules as `mergeScoreRecords`, `laterSession` and
 * `mergeStreak` above, and re-applies the schedule's clock-skew and size
 * guards against the database clock.
 */
export function syncProgressArgs(
	progress: ValidatedProgress | null,
	streak: StreakPayload | null,
	decks: DeckProgress | null
): SyncProgressArgs {
	return {
		p_progress:
			progress === null
				? null
				: {
						level: progress.level,
						case_scores: progress.caseScores,
						paradigm_scores: progress.paradigmScores,
						lemma_scores: progress.lemmaScores,
						last_session: progress.lastSession,
						longest_answer_streak: progress.longestStreak
					},
		p_streak:
			streak === null
				? null
				: {
						current_streak: streak.currentStreak,
						longest_streak: streak.longestStreak,
						last_practice_date: streak.lastPracticeDate
					},
		p_cells: progress?.cellSchedule ?? null,
		p_decks: decks,
		p_cell_limit: MAX_CELL_SCHEDULE_KEYS,
		p_skew_ms: MAX_CELL_CLOCK_SKEW_MS
	};
}
