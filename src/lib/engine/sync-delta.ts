// What a progress sync has to carry. Pure, no dependencies beyond types.
//
// /api/sync merges every score and every spacing cell into the account's row
// key by key (more attempts wins; per cell the latest attempt wins), so a key
// the account already holds does not need sending again. A learner with a few
// thousand lemma scores used to upload all of them after every answer, and
// past the endpoint's 256 KB cap the upload was refused outright. Sending only
// what differs from what the account is known to hold keeps the request at a
// few hundred bytes whatever the size of the account.
import type { CaseScore, CellSchedule, Progress } from '$lib/types';

type Scores = Record<string, CaseScore>;

/** The `progress` field of a POST to /api/sync. */
export interface ProgressSyncPayload {
	level: Progress['level'];
	caseScores: Scores;
	paradigmScores: Scores;
	lemmaScores: Scores;
	cellSchedule: CellSchedule;
	lastSession: string;
	longestStreak: number;
}

/** The entries of `current` the account does not hold with the same numbers. */
function changedScores(current: Scores | undefined, known: Scores | undefined): Scores {
	if (current === undefined) return {};
	if (known === undefined) return current;
	const changed: Scores = {};
	for (const [key, value] of Object.entries(current)) {
		const held = known[key];
		if (
			held === value ||
			(held !== undefined && held.attempts === value.attempts && held.correct === value.correct)
		) {
			continue;
		}
		changed[key] = value;
	}
	return changed;
}

/** The cells of `current` the account does not hold in the same state. */
function changedCells(
	current: CellSchedule | undefined,
	known: CellSchedule | undefined
): CellSchedule {
	if (current === undefined) return {};
	if (known === undefined) return current;
	const changed: CellSchedule = {};
	for (const [key, value] of Object.entries(current)) {
		const held = known[key];
		if (
			held === value ||
			(held !== undefined &&
				held.last === value.last &&
				held.box === value.box &&
				held.streak === value.streak)
		) {
			continue;
		}
		changed[key] = value;
	}
	return changed;
}

/**
 * The progress to send, given what the account is known to hold: its row as
 * the server loaded it, or the progress of the last sync the server accepted.
 * `known` null means nothing is known, and everything is sent.
 *
 * `known` may be older than the account's row (another device has synced
 * since): that only sends a few keys the row already has. It must never be
 * newer, so callers set it only from the server's own data or from a sync
 * the server has confirmed.
 *
 * The level, last session and longest streak are single values and always go.
 */
export function progressSyncPayload(
	current: Progress,
	known: Progress | null
): ProgressSyncPayload {
	return {
		level: current.level,
		caseScores: changedScores(current.caseScores, known?.caseScores),
		paradigmScores: changedScores(current.paradigmScores, known?.paradigmScores),
		lemmaScores: changedScores(current.lemmaScores, known?.lemmaScores),
		cellSchedule: changedCells(current.cellSchedule, known?.cellSchedule),
		lastSession: current.lastSession,
		longestStreak: current.longestStreak
	};
}
