import { describe, expect, it } from 'vitest';
import {
	SESSION_BATCH_SIZE,
	chunk,
	isMissingRelationError,
	mergeSession,
	parseSessionRow,
	parseSourceRow,
	sanitizeSessionCaseScores,
	toRpcSessions,
	toSessionRowJson,
	webSeedSession,
	type SessionCounters,
	type SourceCounters
} from './practice-sessions';

function counters(
	questionsAttempted: number,
	questionsCorrect: number,
	caseScores: SessionCounters['caseScores'] = {}
): SessionCounters {
	return { questionsAttempted, questionsCorrect, caseScores };
}

function source(
	name: string,
	questionsAttempted: number,
	questionsCorrect: number,
	caseScores: SessionCounters['caseScores'] = {}
): SourceCounters {
	return { source: name, questionsAttempted, questionsCorrect, caseScores };
}

describe('sanitizeSessionCaseScores', () => {
	it('keeps well-formed entries and drops the rest', () => {
		expect(
			sanitizeSessionCaseScores({
				acc: { attempted: 3, correct: 2 },
				negative: { attempted: -1, correct: 0 },
				over: { attempted: 2, correct: 3 },
				fraction: { attempted: 1.5, correct: 1 },
				text: { attempted: '2', correct: 1 },
				missing: { attempted: 2 },
				huge: { attempted: 1_000_001, correct: 1 },
				string: 'x',
				nothing: null,
				'': { attempted: 1, correct: 1 }
			})
		).toEqual({ acc: { attempted: 3, correct: 2 } });
	});

	it('copies only the two counts', () => {
		expect(sanitizeSessionCaseScores({ gen: { attempted: 1, correct: 1, extra: true } })).toEqual({
			gen: { attempted: 1, correct: 1 }
		});
	});

	it('gives an empty record for anything that is not an object', () => {
		expect(sanitizeSessionCaseScores(undefined)).toEqual({});
		expect(sanitizeSessionCaseScores(null)).toEqual({});
		expect(sanitizeSessionCaseScores([1, 2])).toEqual({});
		expect(sanitizeSessionCaseScores('acc')).toEqual({});
	});

	it('keeps at most 64 keys, in key order, and none longer than 64 characters', () => {
		const many: Record<string, unknown> = { ['x'.repeat(65)]: { attempted: 1, correct: 1 } };
		for (let i = 0; i < 70; i++) {
			many[`k${String(i).padStart(3, '0')}`] = { attempted: 1, correct: 1 };
		}
		const kept = Object.keys(sanitizeSessionCaseScores(many));
		expect(kept).toHaveLength(64);
		expect(kept[0]).toBe('k000');
		expect(kept[63]).toBe('k063');
	});
});

describe('mergeSession', () => {
	it('takes the larger of each field and of each case count', () => {
		const merged = mergeSession(
			counters(10, 4, { acc: { attempted: 6, correct: 1 }, gen: { attempted: 4, correct: 3 } }),
			counters(8, 7, { acc: { attempted: 5, correct: 4 }, dat: { attempted: 2, correct: 2 } })
		);
		expect(merged).toEqual(
			counters(10, 7, {
				acc: { attempted: 6, correct: 4 },
				gen: { attempted: 4, correct: 3 },
				dat: { attempted: 2, correct: 2 }
			})
		);
	});

	it('is unchanged by a repeated upload', () => {
		const stored = counters(5, 3, { acc: { attempted: 5, correct: 3 } });
		expect(mergeSession(stored, stored)).toEqual(stored);
	});
});

describe('parseSessionRow / parseSourceRow', () => {
	it('narrows a stored row', () => {
		expect(
			parseSessionRow({
				session_date: '2026-12-22',
				questions_attempted: 4,
				questions_correct: 3,
				case_scores: { acc: { attempted: 4, correct: 3 } }
			})
		).toEqual({
			sessionDate: '2026-12-22',
			...counters(4, 3, { acc: { attempted: 4, correct: 3 } })
		});
		expect(parseSourceRow({ source: 'ios', questions_attempted: 2, questions_correct: 1 })).toEqual(
			source('ios', 2, 1)
		);
	});

	it('survives nulls and junk', () => {
		expect(parseSessionRow(null)).toEqual({ sessionDate: '', ...counters(0, 0) });
		expect(
			parseSessionRow({ session_date: 5, questions_attempted: '4', case_scores: null })
		).toEqual({ sessionDate: '', ...counters(0, 0) });
		expect(parseSourceRow({ source: null, questions_attempted: -3 })).toEqual(source('', 0, 0));
	});
});

describe('chunk / toRpcSessions', () => {
	it('splits into batches the function accepts', () => {
		expect(SESSION_BATCH_SIZE).toBeLessThanOrEqual(500);
		expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
		expect(chunk([], 2)).toEqual([]);
	});

	it("uses the function's column names", () => {
		expect(
			toRpcSessions([
				{ sessionDate: '2026-12-22', ...counters(3, 2, { acc: { attempted: 3, correct: 2 } }) }
			])
		).toEqual([
			{
				session_date: '2026-12-22',
				questions_attempted: 3,
				questions_correct: 2,
				case_scores: { acc: { attempted: 3, correct: 2 } }
			}
		]);
	});
});

describe('isMissingRelationError', () => {
	it('recognises a missing table from PostgREST and from Postgres', () => {
		expect(isMissingRelationError({ code: 'PGRST205' })).toBe(true);
		expect(isMissingRelationError({ code: '42P01' })).toBe(true);
		expect(isMissingRelationError({ code: '42501' })).toBe(false);
		expect(isMissingRelationError({})).toBe(false);
	});
});

describe('webSeedSession', () => {
	it('is null when nothing is recorded for the day', () => {
		expect(webSeedSession(null, [])).toBeNull();
	});

	it("is the website's own row, not the day's total, once the phone has practised", () => {
		const web = source('web', 10, 7, { acc: { attempted: 10, correct: 7 } });
		const ios = source('ios', 10, 9, { acc: { attempted: 10, correct: 9 } });
		const total = counters(20, 16, { acc: { attempted: 20, correct: 16 } });
		expect(webSeedSession(total, [ios, web])).toEqual(
			counters(10, 7, { acc: { attempted: 10, correct: 7 } })
		);
	});

	it('is null when only the phone has practised, so the website counts from zero', () => {
		expect(webSeedSession(counters(10, 9), [source('ios', 10, 9)])).toBeNull();
	});

	it('is the whole total on a day written before the per-source rows existed', () => {
		const total = counters(8, 6, { ins: { attempted: 8, correct: 6 } });
		expect(webSeedSession(total, [])).toEqual(total);
	});

	it('adds what an old client wrote straight into the total to the website share', () => {
		// web 15 + ios 10 = 25 stored; an old tab then pushed the total to 28.
		const web = source('web', 15, 11, { acc: { attempted: 9, correct: 6 } });
		const ios = source('ios', 10, 9, { acc: { attempted: 5, correct: 5 } });
		const total = counters(28, 22, { acc: { attempted: 17, correct: 13 } });
		expect(webSeedSession(total, [web, ios])).toEqual(
			counters(18, 13, { acc: { attempted: 12, correct: 8 } })
		);
	});

	it('credits a legacy total to the website even when only the phone has a row', () => {
		expect(webSeedSession(counters(12, 10), [source('ios', 4, 4)])).toEqual(counters(8, 6));
	});

	it('ignores a total that is behind its sources (the 5000-a-day cap)', () => {
		const web = source('web', 4000, 3500);
		const ios = source('ios', 4000, 3900);
		expect(webSeedSession(counters(5000, 4625), [web, ios])).toEqual(counters(4000, 3500));
	});

	it('falls back to the website row when the total row is missing', () => {
		expect(webSeedSession(null, [source('web', 3, 2)])).toEqual(counters(3, 2));
	});

	it('never seeds more correct than attempted', () => {
		const seed = webSeedSession(counters(5, 5), [source('web', 4, 1), source('ios', 1, 0)]);
		expect(seed).toEqual(counters(4, 4));
	});
});

describe('toSessionRowJson', () => {
	it('answers in the shape the client has always read', () => {
		expect(toSessionRowJson(null)).toBeNull();
		expect(toSessionRowJson(counters(2, 1, { acc: { attempted: 2, correct: 1 } }))).toEqual({
			questions_attempted: 2,
			questions_correct: 1,
			case_scores: { acc: { attempted: 2, correct: 1 } }
		});
	});
});
