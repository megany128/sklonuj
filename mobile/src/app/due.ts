import { CELL_INTERVALS_MS, MAX_BOX } from '$lib/engine/spacing';
import type { CellSchedule, CellState } from '$lib/types';

/** When a practised cell comes up for review again. */
export function cellDueAt(state: CellState): number {
	const box = Math.min(Math.max(Math.trunc(state.box), 0), MAX_BOX);
	return state.last + CELL_INTERVALS_MS[box];
}

/**
 * The practised cells whose interval has run out at `at`, most overdue first
 * (measured in intervals, so a 10-minute cell an hour late outranks a 7-day
 * cell a day late). `accepts` keeps only cells the learner can be asked now.
 */
export function dueCells(
	schedule: CellSchedule,
	at: number,
	accepts: (key: string) => boolean = () => true
): string[] {
	const due: { key: string; lateness: number }[] = [];
	for (const [key, state] of Object.entries(schedule)) {
		if (!accepts(key)) continue;
		const dueAt = cellDueAt(state);
		if (dueAt > at) continue;
		const interval = dueAt - state.last;
		due.push({ key, lateness: (at - dueAt) / interval });
	}
	due.sort((a, b) => b.lateness - a.lateness);
	return due.map((d) => d.key);
}

/** The earliest moment after `now` at which another accepted cell falls due. */
export function nextDueAt(
	schedule: CellSchedule,
	now: number,
	accepts: (key: string) => boolean = () => true
): number | null {
	let next: number | null = null;
	for (const [key, state] of Object.entries(schedule)) {
		if (!accepts(key)) continue;
		const dueAt = cellDueAt(state);
		if (dueAt <= now) continue;
		if (next === null || dueAt < next) next = dueAt;
	}
	return next;
}
