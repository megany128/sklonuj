import type { Progress, CaseScore, Difficulty } from '../types';
import { STORAGE_KEY, isValidProgress } from './progress';
import { mergeCellSchedules, sanitizeCellSchedule } from './spacing';

export function loadProgressFromLocalStorage(): Progress | null {
	if (typeof window === 'undefined') return null;

	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return null;
		const parsed: unknown = JSON.parse(raw);
		if (!isValidProgress(parsed)) return null;
		parsed.paradigmScores ??= {};
		parsed.lemmaScores ??= {};
		parsed.cellSchedule = sanitizeCellSchedule(parsed.cellSchedule);
		if (typeof parsed.longestStreak !== 'number') {
			parsed.longestStreak = 0;
		}
		return parsed;
	} catch {
		return null;
	}
}

function mergeScores(
	local: Record<string, CaseScore>,
	remote: Record<string, CaseScore>
): Record<string, CaseScore> {
	const merged: Record<string, CaseScore> = { ...remote };

	for (const key of Object.keys(local)) {
		const l = local[key];
		const r = merged[key];
		if (r) {
			// Take the maximum of each field independently so that data from
			// neither side is silently discarded. This prevents data loss when
			// a user practices on two devices.
			const attempts = Math.max(l.attempts, r.attempts);
			merged[key] = {
				attempts,
				correct: Math.min(Math.max(l.correct, r.correct), attempts)
			};
		} else {
			merged[key] = { ...l };
		}
	}

	return merged;
}

const LEVEL_ORDER: Difficulty[] = ['A1', 'A2', 'B1', 'B2'];

function higherLevel(a: Difficulty, b: Difficulty): Difficulty {
	return LEVEL_ORDER.indexOf(a) >= LEVEL_ORDER.indexOf(b) ? a : b;
}

function laterSession(a: string, b: string): string {
	if (!a) return b;
	if (!b) return a;
	return a > b ? a : b;
}

export function mergeProgress(local: Progress, remote: Progress): Progress {
	return {
		level: higherLevel(local.level, remote.level),
		caseScores: mergeScores(local.caseScores, remote.caseScores),
		paradigmScores: mergeScores(local.paradigmScores ?? {}, remote.paradigmScores ?? {}),
		lemmaScores: mergeScores(local.lemmaScores ?? {}, remote.lemmaScores ?? {}),
		cellSchedule: mergeCellSchedules(local.cellSchedule ?? {}, remote.cellSchedule ?? {}),
		lastSession: laterSession(local.lastSession, remote.lastSession),
		longestStreak: Math.max(local.longestStreak ?? 0, remote.longestStreak ?? 0)
	};
}

function scoresEqual(a: Record<string, CaseScore>, b: Record<string, CaseScore>): boolean {
	const keys = Object.keys(a);
	if (keys.length !== Object.keys(b).length) return false;
	for (const key of keys) {
		const x = a[key];
		const y = b[key];
		if (y === undefined || x.attempts !== y.attempts || x.correct !== y.correct) return false;
	}
	return true;
}

/**
 * Whether two copies of a learner's progress hold the same thing: level, the
 * three score maps, the spacing schedule and the longest answer streak.
 * `lastSession` is left out, it is a date stamp and not progress. Lets the
 * layout skip writing the account row back when a merge changed nothing.
 */
export function progressEquals(a: Progress, b: Progress): boolean {
	if (a.level !== b.level) return false;
	if ((a.longestStreak ?? 0) !== (b.longestStreak ?? 0)) return false;
	if (!scoresEqual(a.caseScores, b.caseScores)) return false;
	if (!scoresEqual(a.paradigmScores ?? {}, b.paradigmScores ?? {})) return false;
	if (!scoresEqual(a.lemmaScores ?? {}, b.lemmaScores ?? {})) return false;
	const cellsA = a.cellSchedule ?? {};
	const cellsB = b.cellSchedule ?? {};
	const cellKeys = Object.keys(cellsA);
	if (cellKeys.length !== Object.keys(cellsB).length) return false;
	for (const key of cellKeys) {
		const x = cellsA[key];
		const y = cellsB[key];
		if (y === undefined || x.last !== y.last || x.box !== y.box || x.streak !== y.streak) {
			return false;
		}
	}
	return true;
}

/** Per key the entry with more attempts; on a tie the account's. */
function moreAttempted(
	local: Record<string, CaseScore>,
	server: Record<string, CaseScore>
): Record<string, CaseScore> {
	const out: Record<string, CaseScore> = { ...server };
	for (const [key, l] of Object.entries(local)) {
		const s = out[key];
		if (s === undefined || l.attempts > s.attempts) out[key] = { ...l };
	}
	return out;
}

function hasNoScores(p: Progress): boolean {
	return (
		Object.keys(p.caseScores).length === 0 &&
		Object.keys(p.paradigmScores ?? {}).length === 0 &&
		Object.keys(p.lemmaScores ?? {}).length === 0
	);
}

/**
 * Bring a returning learner's device in line with their account, when the
 * local copy is already theirs (not guest data, which `mergeProgress` adopts).
 *
 * `mergeProgress` is max-wins on everything, so running it on every page load
 * undid whatever another device had deliberately lowered: a level moved down
 * came back up, and "Reset progress" was refilled from this device's copy.
 * Here the account decides the level, and an account with no scores at all
 * is taken as it is when it has held this device's progress before
 * (`accountHasHeldLocal`, the default): the row was reset elsewhere. When it
 * never has, the empty row is just a new account whose first answers were
 * never uploaded (offline, failed sync), and the local copy stands. Otherwise
 * each score keeps the copy with more attempts, so answers this device has
 * not uploaded yet survive, and the schedule is merged per cell, latest
 * attempt first.
 */
export function reconcileReturningUser(
	local: Progress,
	server: Progress,
	opts: { accountHasHeldLocal: boolean } = { accountHasHeldLocal: true }
): Progress {
	if (hasNoScores(server)) return opts.accountHasHeldLocal ? server : local;
	return {
		level: server.level,
		caseScores: moreAttempted(local.caseScores, server.caseScores),
		paradigmScores: moreAttempted(local.paradigmScores ?? {}, server.paradigmScores ?? {}),
		lemmaScores: moreAttempted(local.lemmaScores ?? {}, server.lemmaScores ?? {}),
		cellSchedule: mergeCellSchedules(local.cellSchedule ?? {}, server.cellSchedule ?? {}),
		lastSession: laterSession(local.lastSession, server.lastSession),
		longestStreak: Math.max(local.longestStreak ?? 0, server.longestStreak ?? 0)
	};
}
