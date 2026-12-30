import { describe, expect, it } from 'vitest';
import { progressSyncPayload } from './sync-delta';
import type { Progress } from '$lib/types';

function progressWith(overrides: Partial<Progress> = {}): Progress {
	return {
		level: 'A2',
		caseScores: { acc_sg: { attempts: 10, correct: 7 }, gen_pl: { attempts: 3, correct: 1 } },
		paradigmScores: { žena_acc_sg: { attempts: 4, correct: 4 } },
		lemmaScores: {
			kniha_acc_sg: { attempts: 2, correct: 2 },
			hrad_gen_pl: { attempts: 1, correct: 0 }
		},
		cellSchedule: {
			'n:žena:acc:sg': { last: 1_700_000_000_000, box: 2, streak: 2 },
			'n:hrad:gen:pl': { last: 1_700_000_100_000, box: 0, streak: 0 }
		},
		lastSession: '2026-12-30T09:00:00.000Z',
		longestStreak: 6,
		...overrides
	};
}

describe('progressSyncPayload', () => {
	it('sends everything when nothing is known about the account', () => {
		const current = progressWith();
		expect(progressSyncPayload(current, null)).toEqual({
			level: current.level,
			caseScores: current.caseScores,
			paradigmScores: current.paradigmScores,
			lemmaScores: current.lemmaScores,
			cellSchedule: current.cellSchedule,
			lastSession: current.lastSession,
			longestStreak: current.longestStreak
		});
	});

	it('sends no scores or cells when the account holds the same progress', () => {
		// A separate copy: equal numbers count, not the same objects.
		const payload = progressSyncPayload(progressWith(), progressWith());
		expect(payload.caseScores).toEqual({});
		expect(payload.paradigmScores).toEqual({});
		expect(payload.lemmaScores).toEqual({});
		expect(payload.cellSchedule).toEqual({});
	});

	it('always carries the single values', () => {
		const payload = progressSyncPayload(
			progressWith({ level: 'B1', longestStreak: 9, lastSession: '2026-12-30T10:00:00.000Z' }),
			progressWith()
		);
		expect(payload.level).toBe('B1');
		expect(payload.longestStreak).toBe(9);
		expect(payload.lastSession).toBe('2026-12-30T10:00:00.000Z');
	});

	it('sends only the keys one answer changed', () => {
		const known = progressWith();
		const current = progressWith({
			caseScores: { ...known.caseScores, acc_sg: { attempts: 11, correct: 8 } },
			paradigmScores: { ...known.paradigmScores, žena_acc_sg: { attempts: 5, correct: 5 } },
			lemmaScores: { ...known.lemmaScores, ulice_acc_sg: { attempts: 1, correct: 1 } },
			cellSchedule: {
				...known.cellSchedule,
				'n:žena:acc:sg': { last: 1_700_000_900_000, box: 3, streak: 3 }
			}
		});
		const payload = progressSyncPayload(current, known);
		expect(payload.caseScores).toEqual({ acc_sg: { attempts: 11, correct: 8 } });
		expect(payload.paradigmScores).toEqual({ žena_acc_sg: { attempts: 5, correct: 5 } });
		expect(payload.lemmaScores).toEqual({ ulice_acc_sg: { attempts: 1, correct: 1 } });
		expect(payload.cellSchedule).toEqual({
			'n:žena:acc:sg': { last: 1_700_000_900_000, box: 3, streak: 3 }
		});
	});

	it('sends a key whose correct count alone differs, and a cell whose box alone differs', () => {
		const known = progressWith();
		const current = progressWith({
			caseScores: { ...known.caseScores, gen_pl: { attempts: 3, correct: 2 } },
			cellSchedule: {
				...known.cellSchedule,
				'n:hrad:gen:pl': { last: 1_700_000_100_000, box: 1, streak: 0 }
			}
		});
		const payload = progressSyncPayload(current, known);
		expect(payload.caseScores).toEqual({ gen_pl: { attempts: 3, correct: 2 } });
		expect(payload.cellSchedule).toEqual({
			'n:hrad:gen:pl': { last: 1_700_000_100_000, box: 1, streak: 0 }
		});
	});

	it('never sends a key only the account has', () => {
		const known = progressWith({
			lemmaScores: { ...progressWith().lemmaScores, město_loc_sg: { attempts: 8, correct: 8 } }
		});
		const payload = progressSyncPayload(progressWith(), known);
		expect(payload.lemmaScores).toEqual({});
	});

	it('sends a whole record the account row does not have at all', () => {
		const current = progressWith();
		const known: Progress = { ...progressWith(), cellSchedule: {} };
		expect(progressSyncPayload(current, known).cellSchedule).toEqual(current.cellSchedule);
	});
});
