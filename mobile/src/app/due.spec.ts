import { describe, expect, it } from 'vitest';
import { CELL_INTERVALS_MS } from '$lib/engine/spacing';
import type { CellSchedule } from '$lib/types';
import { cellDueAt, dueCells, nextDueAt } from './due';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 22, 12);

describe('dueCells', () => {
	const schedule: CellSchedule = {
		// Box 1 (1 day), last seen 3 days ago: two intervals late.
		'n:žena:acc:sg': { last: NOW - 3 * DAY, box: 1, streak: 1 },
		// Box 3 (7 days), last seen 8 days ago: a seventh of an interval late.
		'n:hrad:gen:sg': { last: NOW - 8 * DAY, box: 3, streak: 3 },
		// Box 2 (3 days), last seen yesterday: not due.
		'n:město:loc:sg': { last: NOW - DAY, box: 2, streak: 2 }
	};

	it('lists only cells whose interval has run out, most overdue first', () => {
		expect(dueCells(schedule, NOW)).toEqual(['n:žena:acc:sg', 'n:hrad:gen:sg']);
	});

	it('counts a cell as due at the exact moment its interval ends', () => {
		const state = { last: NOW - CELL_INTERVALS_MS[1], box: 1, streak: 0 };
		expect(cellDueAt(state)).toBe(NOW);
		expect(dueCells({ 'n:pán:dat:sg': state }, NOW)).toEqual(['n:pán:dat:sg']);
		expect(dueCells({ 'n:pán:dat:sg': state }, NOW - 1)).toEqual([]);
	});

	it('leaves out cells the filter refuses', () => {
		expect(dueCells(schedule, NOW, (key) => key.includes(':gen:'))).toEqual(['n:hrad:gen:sg']);
	});

	it('looks ahead: a cell not due now is due once its interval passes', () => {
		expect(dueCells(schedule, NOW + 2 * DAY)).toContain('n:město:loc:sg');
	});

	it('treats an out-of-range box as the nearest real one', () => {
		expect(cellDueAt({ last: NOW, box: 99, streak: 0 })).toBe(NOW + CELL_INTERVALS_MS[5]);
		expect(cellDueAt({ last: NOW, box: -3, streak: 0 })).toBe(NOW + CELL_INTERVALS_MS[0]);
	});
});

describe('nextDueAt', () => {
	it('gives the soonest future due time, or null when nothing is waiting', () => {
		const schedule: CellSchedule = {
			'n:žena:acc:sg': { last: NOW - 3 * DAY, box: 1, streak: 1 },
			'n:město:loc:sg': { last: NOW - DAY, box: 2, streak: 2 },
			'n:hrad:gen:sg': { last: NOW, box: 3, streak: 3 }
		};
		expect(nextDueAt(schedule, NOW)).toBe(NOW + 2 * DAY);
		expect(nextDueAt({}, NOW)).toBeNull();
	});
});
