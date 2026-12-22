import { describe, it, expect } from 'vitest';
import { mergeProgress, progressEquals, reconcileReturningUser } from './progress-merge';
import type { Progress } from '../types';

function emptyProgress(overrides: Partial<Progress> = {}): Progress {
	return {
		level: 'A1',
		caseScores: {},
		paradigmScores: {},
		lemmaScores: {},
		cellSchedule: {},
		lastSession: '',
		longestStreak: 0,
		...overrides
	};
}

describe('mergeProgress', () => {
	it('merges two empty progress objects', () => {
		const result = mergeProgress(emptyProgress(), emptyProgress());
		expect(result).toEqual(emptyProgress());
	});

	it('local has scores, remote is empty', () => {
		const local = emptyProgress({
			caseScores: { gen_sg: { attempts: 5, correct: 3 } },
			paradigmScores: { hrad_gen_sg: { attempts: 5, correct: 3 } }
		});
		const remote = emptyProgress();
		const result = mergeProgress(local, remote);

		expect(result.caseScores['gen_sg']).toEqual({ attempts: 5, correct: 3 });
		expect(result.paradigmScores['hrad_gen_sg']).toEqual({ attempts: 5, correct: 3 });
	});

	it('remote has scores, local is empty', () => {
		const local = emptyProgress();
		const remote = emptyProgress({
			caseScores: { dat_pl: { attempts: 10, correct: 7 } },
			paradigmScores: { žena_dat_pl: { attempts: 10, correct: 7 } }
		});
		const result = mergeProgress(local, remote);

		expect(result.caseScores['dat_pl']).toEqual({ attempts: 10, correct: 7 });
		expect(result.paradigmScores['žena_dat_pl']).toEqual({ attempts: 10, correct: 7 });
	});

	it('overlapping keys use Math.max for each field', () => {
		const local = emptyProgress({
			caseScores: { gen_sg: { attempts: 10, correct: 5 } },
			paradigmScores: { hrad_gen_sg: { attempts: 10, correct: 5 } }
		});
		const remote = emptyProgress({
			caseScores: { gen_sg: { attempts: 8, correct: 7 } },
			paradigmScores: { hrad_gen_sg: { attempts: 8, correct: 7 } }
		});
		const result = mergeProgress(local, remote);

		// Math.max(10,8)=10 for attempts, Math.max(5,7)=7 for correct
		expect(result.caseScores['gen_sg']).toEqual({ attempts: 10, correct: 7 });
		expect(result.paradigmScores['hrad_gen_sg']).toEqual({ attempts: 10, correct: 7 });
	});

	it('disjoint keys are all present in merged result', () => {
		const local = emptyProgress({
			caseScores: { gen_sg: { attempts: 3, correct: 2 } },
			paradigmScores: { hrad_gen_sg: { attempts: 3, correct: 2 } }
		});
		const remote = emptyProgress({
			caseScores: { dat_pl: { attempts: 7, correct: 5 } },
			paradigmScores: { žena_dat_pl: { attempts: 7, correct: 5 } }
		});
		const result = mergeProgress(local, remote);

		expect(result.caseScores['gen_sg']).toEqual({ attempts: 3, correct: 2 });
		expect(result.caseScores['dat_pl']).toEqual({ attempts: 7, correct: 5 });
		expect(result.paradigmScores['hrad_gen_sg']).toEqual({ attempts: 3, correct: 2 });
		expect(result.paradigmScores['žena_dat_pl']).toEqual({ attempts: 7, correct: 5 });
	});

	it('picks higher level', () => {
		const local = emptyProgress({ level: 'A2' });
		const remote = emptyProgress({ level: 'B1' });
		expect(mergeProgress(local, remote).level).toBe('B1');
	});

	it('picks higher level (reversed)', () => {
		const local = emptyProgress({ level: 'B2' });
		const remote = emptyProgress({ level: 'A1' });
		expect(mergeProgress(local, remote).level).toBe('B2');
	});

	it('same level returns that level', () => {
		const local = emptyProgress({ level: 'A2' });
		const remote = emptyProgress({ level: 'A2' });
		expect(mergeProgress(local, remote).level).toBe('A2');
	});

	it('picks later lastSession date', () => {
		const local = emptyProgress({ lastSession: '2024-01-15' });
		const remote = emptyProgress({ lastSession: '2024-03-01' });
		expect(mergeProgress(local, remote).lastSession).toBe('2024-03-01');
	});

	it('picks later lastSession date (reversed)', () => {
		const local = emptyProgress({ lastSession: '2024-06-01' });
		const remote = emptyProgress({ lastSession: '2024-02-01' });
		expect(mergeProgress(local, remote).lastSession).toBe('2024-06-01');
	});

	it('handles empty lastSession on one side', () => {
		const local = emptyProgress({ lastSession: '' });
		const remote = emptyProgress({ lastSession: '2024-05-10' });
		expect(mergeProgress(local, remote).lastSession).toBe('2024-05-10');
	});

	it('handles empty lastSession on both sides', () => {
		const local = emptyProgress({ lastSession: '' });
		const remote = emptyProgress({ lastSession: '' });
		expect(mergeProgress(local, remote).lastSession).toBe('');
	});

	it('handles undefined paradigmScores gracefully (backward compat)', () => {
		// Simulate old progress format without paradigmScores
		const local: Progress = {
			level: 'A1',
			caseScores: { gen_sg: { attempts: 2, correct: 1 } },
			paradigmScores: {},
			lemmaScores: {},
			cellSchedule: {},
			lastSession: '',
			longestStreak: 0
		};
		const remote = emptyProgress({
			paradigmScores: { hrad_gen_sg: { attempts: 3, correct: 2 } }
		});
		const result = mergeProgress(local, remote);
		expect(result.paradigmScores['hrad_gen_sg']).toEqual({ attempts: 3, correct: 2 });
	});

	it('full merge scenario with all fields differing', () => {
		const local: Progress = {
			level: 'A2',
			caseScores: {
				gen_sg: { attempts: 10, correct: 8 },
				acc_sg: { attempts: 5, correct: 2 }
			},
			paradigmScores: {
				hrad_gen_sg: { attempts: 10, correct: 8 }
			},
			lemmaScores: {},
			cellSchedule: {},
			lastSession: '2024-06-15',
			longestStreak: 7
		};
		const remote: Progress = {
			level: 'B1',
			caseScores: {
				gen_sg: { attempts: 12, correct: 6 },
				dat_pl: { attempts: 3, correct: 3 }
			},
			paradigmScores: {
				žena_dat_pl: { attempts: 3, correct: 3 }
			},
			lemmaScores: {},
			cellSchedule: {},
			lastSession: '2024-05-01',
			longestStreak: 4
		};
		const result = mergeProgress(local, remote);

		expect(result.level).toBe('B1');
		expect(result.lastSession).toBe('2024-06-15');
		expect(result.caseScores['gen_sg']).toEqual({ attempts: 12, correct: 8 });
		expect(result.caseScores['acc_sg']).toEqual({ attempts: 5, correct: 2 });
		expect(result.caseScores['dat_pl']).toEqual({ attempts: 3, correct: 3 });
		expect(result.paradigmScores['hrad_gen_sg']).toEqual({ attempts: 10, correct: 8 });
		expect(result.paradigmScores['žena_dat_pl']).toEqual({ attempts: 3, correct: 3 });
		expect(result.longestStreak).toBe(7);
	});

	it('takes the max longestStreak across local and remote', () => {
		const local = emptyProgress({ longestStreak: 5 });
		const remote = emptyProgress({ longestStreak: 12 });
		expect(mergeProgress(local, remote).longestStreak).toBe(12);
	});

	it('handles missing longestStreak gracefully (treats as 0)', () => {
		const local = emptyProgress();
		const remote = emptyProgress({ longestStreak: 9 });
		expect(mergeProgress(local, remote).longestStreak).toBe(9);
	});

	it('merges cellSchedule by latest attempt per cell, keeping one-sided cells', () => {
		const local = emptyProgress({
			cellSchedule: {
				'n:hrad:gen:sg': { last: 2000, box: 2, streak: 2 },
				'n:žena:dat:pl': { last: 500, box: 1, streak: 1 }
			}
		});
		const remote = emptyProgress({
			cellSchedule: {
				'n:hrad:gen:sg': { last: 1000, box: 4, streak: 4 },
				'p:já:acc:sg': { last: 900, box: 0, streak: 0 }
			}
		});
		expect(mergeProgress(local, remote).cellSchedule).toEqual({
			'n:hrad:gen:sg': { last: 2000, box: 2, streak: 2 },
			'n:žena:dat:pl': { last: 500, box: 1, streak: 1 },
			'p:já:acc:sg': { last: 900, box: 0, streak: 0 }
		});
	});

	it('treats a missing cellSchedule on either side as empty', () => {
		const withCells = emptyProgress({ cellSchedule: { k: { last: 1, box: 1, streak: 1 } } });
		const { cellSchedule: _dropped, ...legacy } = emptyProgress();
		void _dropped;
		const legacyProgress: Progress = { ...legacy, cellSchedule: {} };
		expect(mergeProgress(legacyProgress, withCells).cellSchedule).toEqual({
			k: { last: 1, box: 1, streak: 1 }
		});
		expect(mergeProgress(withCells, legacyProgress).cellSchedule).toEqual({
			k: { last: 1, box: 1, streak: 1 }
		});
	});
});

describe('progressEquals', () => {
	const full = (): Progress =>
		emptyProgress({
			level: 'A2',
			caseScores: { gen_sg: { attempts: 5, correct: 3 } },
			paradigmScores: { hrad_gen_sg: { attempts: 5, correct: 3 } },
			lemmaScores: { hrad_gen_sg: { attempts: 2, correct: 1 } },
			cellSchedule: { 'n:hrad:gen:sg': { last: 1000, box: 2, streak: 2 } },
			longestStreak: 7
		});

	it('is true for equal copies, whatever the key order or lastSession', () => {
		expect(progressEquals(emptyProgress(), emptyProgress())).toBe(true);
		expect(progressEquals(full(), { ...full(), lastSession: '2026-01-01' })).toBe(true);
		const a = emptyProgress({
			caseScores: { gen_sg: { attempts: 1, correct: 1 }, dat_sg: { attempts: 2, correct: 0 } }
		});
		const b = emptyProgress({
			caseScores: { dat_sg: { attempts: 2, correct: 0 }, gen_sg: { attempts: 1, correct: 1 } }
		});
		expect(progressEquals(a, b)).toBe(true);
	});

	it('is false when any tracked part differs', () => {
		const base = full();
		expect(progressEquals(base, { ...full(), level: 'B1' })).toBe(false);
		expect(progressEquals(base, { ...full(), longestStreak: 8 })).toBe(false);
		expect(
			progressEquals(base, { ...full(), caseScores: { gen_sg: { attempts: 6, correct: 3 } } })
		).toBe(false);
		expect(progressEquals(base, { ...full(), paradigmScores: {} })).toBe(false);
		expect(
			progressEquals(base, {
				...full(),
				lemmaScores: { ...full().lemmaScores, žena_gen_sg: { attempts: 1, correct: 1 } }
			})
		).toBe(false);
		expect(
			progressEquals(base, {
				...full(),
				cellSchedule: { 'n:hrad:gen:sg': { last: 1000, box: 3, streak: 2 } }
			})
		).toBe(false);
		expect(progressEquals(base, { ...full(), cellSchedule: {} })).toBe(false);
	});
});

describe('reconcileReturningUser', () => {
	it('keeps the account level even when the device has a higher one', () => {
		const local = emptyProgress({
			level: 'B1',
			caseScores: { gen_sg: { attempts: 5, correct: 3 } }
		});
		const server = emptyProgress({
			level: 'A2',
			caseScores: { gen_sg: { attempts: 5, correct: 3 } }
		});
		expect(reconcileReturningUser(local, server).level).toBe('A2');
	});

	it('returns a reset account unchanged instead of refilling it from the device', () => {
		const local = emptyProgress({
			level: 'B2',
			caseScores: { gen_sg: { attempts: 50, correct: 40 } },
			paradigmScores: { hrad_gen_sg: { attempts: 50, correct: 40 } },
			lemmaScores: { hrad_gen_sg: { attempts: 9, correct: 9 } },
			cellSchedule: { 'n:hrad:gen:sg': { last: 1000, box: 4, streak: 4 } },
			longestStreak: 30
		});
		const server = emptyProgress({ level: 'A1' });
		expect(reconcileReturningUser(local, server)).toBe(server);
	});

	it('keeps the device copy when the empty account has never held it', () => {
		// A new account's row starts empty; answers given before any sync
		// reached it (offline, failed request) are not a reset to honour.
		const local = emptyProgress({
			caseScores: { gen_sg: { attempts: 4, correct: 3 } }
		});
		const server = emptyProgress({ level: 'A1' });
		expect(reconcileReturningUser(local, server, { accountHasHeldLocal: false })).toBe(local);
	});

	it('keeps, per score, the copy with more attempts', () => {
		const local = emptyProgress({
			caseScores: {
				gen_sg: { attempts: 12, correct: 6 },
				dat_sg: { attempts: 2, correct: 2 },
				acc_sg: { attempts: 1, correct: 1 }
			},
			lemmaScores: { hrad_gen_sg: { attempts: 3, correct: 1 } }
		});
		const server = emptyProgress({
			caseScores: {
				gen_sg: { attempts: 10, correct: 9 },
				dat_sg: { attempts: 4, correct: 1 },
				loc_sg: { attempts: 7, correct: 7 }
			},
			lemmaScores: { hrad_gen_sg: { attempts: 3, correct: 3 } }
		});
		const result = reconcileReturningUser(local, server);
		expect(result.caseScores).toEqual({
			gen_sg: { attempts: 12, correct: 6 },
			dat_sg: { attempts: 4, correct: 1 },
			acc_sg: { attempts: 1, correct: 1 },
			loc_sg: { attempts: 7, correct: 7 }
		});
		// A tie goes to the account.
		expect(result.lemmaScores).toEqual({ hrad_gen_sg: { attempts: 3, correct: 3 } });
	});

	it('merges the schedule per cell and keeps the best streak', () => {
		const local = emptyProgress({
			caseScores: { gen_sg: { attempts: 1, correct: 1 } },
			cellSchedule: {
				'n:hrad:gen:sg': { last: 2000, box: 1, streak: 1 },
				'n:žena:gen:sg': { last: 500, box: 3, streak: 3 }
			},
			longestStreak: 4,
			lastSession: '2026-05-02'
		});
		const server = emptyProgress({
			caseScores: { gen_sg: { attempts: 1, correct: 1 } },
			cellSchedule: {
				'n:hrad:gen:sg': { last: 1000, box: 2, streak: 2 },
				'n:žena:gen:sg': { last: 900, box: 0, streak: 0 }
			},
			longestStreak: 9,
			lastSession: '2026-05-01'
		});
		const result = reconcileReturningUser(local, server);
		expect(result.cellSchedule).toEqual({
			'n:hrad:gen:sg': { last: 2000, box: 1, streak: 1 },
			'n:žena:gen:sg': { last: 900, box: 0, streak: 0 }
		});
		expect(result.longestStreak).toBe(9);
		expect(result.lastSession).toBe('2026-05-02');
	});

	it('is a no-op for progressEquals when both sides already agree', () => {
		const same = (): Progress =>
			emptyProgress({
				level: 'A2',
				caseScores: { gen_sg: { attempts: 5, correct: 3 } },
				cellSchedule: { 'n:hrad:gen:sg': { last: 1000, box: 2, streak: 2 } }
			});
		expect(progressEquals(reconcileReturningUser(same(), same()), same())).toBe(true);
	});
});
