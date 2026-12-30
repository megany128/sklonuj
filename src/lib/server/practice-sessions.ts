// Pure helpers for the per-day practice counts behind /api/sync.
//
// `practice_sessions` is a derived total: one row per user per day, the sum of
// that day's `practice_session_sources` rows (one per client: 'web', 'ios').
// `record_practice_sessions` (migration 045) is the only writer of both. The
// website always reports as 'web'.

import { isRecord } from '$lib/utils/is-record';

export type SessionCaseScores = Record<string, { attempted: number; correct: number }>;

export interface SessionCounters {
	questionsAttempted: number;
	questionsCorrect: number;
	caseScores: SessionCaseScores;
}

export interface DaySession extends SessionCounters {
	sessionDate: string;
}

export interface SourceCounters extends SessionCounters {
	source: string;
}

/** The source the website reports its counts under. */
export const WEB_SOURCE = 'web';

/** Sessions per `record_practice_sessions` call; the function accepts 500. */
export const SESSION_BATCH_SIZE = 200;

const MAX_COUNT = 1_000_000;
const MAX_CASE_KEYS = 64;
const MAX_CASE_KEY_LENGTH = 64;

function isCount(value: unknown): value is number {
	return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_COUNT;
}

/**
 * Keep the well-formed entries of a client's per-case counts and drop the
 * rest, so one bad entry never fails an upload. The mirror of
 * `practice_case_scores_clean` in migration 045: whole numbers in
 * 0..1,000,000 with correct <= attempted, at most 64 keys (in key order) of
 * at most 64 characters. Anything that is not an object gives `{}`.
 */
export function sanitizeSessionCaseScores(value: unknown): SessionCaseScores {
	if (!isRecord(value)) return {};
	const out: SessionCaseScores = {};
	let kept = 0;
	for (const key of Object.keys(value).sort()) {
		if (kept >= MAX_CASE_KEYS) break;
		if (key.length < 1 || key.length > MAX_CASE_KEY_LENGTH) continue;
		const entry = value[key];
		if (!isRecord(entry)) continue;
		const attempted = entry['attempted'];
		const correct = entry['correct'];
		if (!isCount(attempted) || !isCount(correct) || correct > attempted) continue;
		out[key] = { attempted, correct };
		kept++;
	}
	return out;
}

/**
 * Merge an incoming session into an existing row by taking the per-field MAX
 * so concurrent tabs (or stale-then-fresh requests) can't shrink a day's
 * totals. Case scores present only on the existing row are kept as-is.
 * MAX is associative and commutative, so folding several same-day sessions
 * through this in any order yields the same row as applying them one by one.
 *
 * Only the fallback for a database without `record_practice_sessions` uses
 * this; the function does the same merge per source.
 */
export function mergeSession(
	existing: SessionCounters,
	incoming: SessionCounters
): SessionCounters {
	const caseScores: SessionCaseScores = { ...existing.caseScores };
	for (const [key, val] of Object.entries(incoming.caseScores)) {
		const prev = caseScores[key] ?? { attempted: 0, correct: 0 };
		caseScores[key] = {
			attempted: Math.max(val.attempted, prev.attempted),
			correct: Math.max(val.correct, prev.correct)
		};
	}
	return {
		questionsAttempted: Math.max(incoming.questionsAttempted, existing.questionsAttempted),
		questionsCorrect: Math.max(incoming.questionsCorrect, existing.questionsCorrect),
		caseScores
	};
}

function storedCount(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Narrow the count columns of an untyped Supabase row. */
export function parseSessionCounters(row: unknown): SessionCounters {
	if (!isRecord(row)) return { questionsAttempted: 0, questionsCorrect: 0, caseScores: {} };
	return {
		questionsAttempted: storedCount(row['questions_attempted']),
		questionsCorrect: storedCount(row['questions_correct']),
		caseScores: sanitizeSessionCaseScores(row['case_scores'])
	};
}

/** Narrow an untyped `practice_sessions` row; `sessionDate` is '' when absent. */
export function parseSessionRow(row: unknown): DaySession {
	const sessionDate = isRecord(row) ? row['session_date'] : undefined;
	return {
		sessionDate: typeof sessionDate === 'string' ? sessionDate : '',
		...parseSessionCounters(row)
	};
}

/** Narrow an untyped `practice_session_sources` row; `source` is '' when absent. */
export function parseSourceRow(row: unknown): SourceCounters {
	const source = isRecord(row) ? row['source'] : undefined;
	return { source: typeof source === 'string' ? source : '', ...parseSessionCounters(row) };
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}

export interface RpcSession {
	session_date: string;
	questions_attempted: number;
	questions_correct: number;
	case_scores: SessionCaseScores;
}

/** The `p_sessions` argument of `record_practice_sessions`. */
export function toRpcSessions(sessions: readonly DaySession[]): RpcSession[] {
	return sessions.map((session) => ({
		session_date: session.sessionDate,
		questions_attempted: session.questionsAttempted,
		questions_correct: session.questionsCorrect,
		case_scores: session.caseScores
	}));
}

/** PostgREST / Postgres codes for "this table does not exist". */
const MISSING_RELATION_CODES: ReadonlySet<string> = new Set(['PGRST205', '42P01']);

/** True for the error a database gives before migration 045 has created the table. */
export function isMissingRelationError(error: { code?: string }): boolean {
	return error.code !== undefined && MISSING_RELATION_CODES.has(error.code);
}

/**
 * What the website should start today's running count from.
 *
 * The web client seeds its count from the server when the page loads and then
 * uploads that count, plus new answers, as the 'web' source. Seeding it with
 * the day's total would hand it the phone's answers, which it would upload
 * again as its own: 10 on the web and 10 on the phone would become web 20 +
 * ios 10. So the seed is the 'web' row only.
 *
 * Plus one thing: whatever the total holds beyond the sum of its sources.
 * That part was written directly by code from before migration 045 (a deploy
 * gap) and `record_practice_sessions` will credit it to 'web' on the next
 * upload, so the client has to count from there or its first answers would
 * vanish under that credit. A day with no source rows at all is the plain
 * case of this: the whole total is the website's.
 *
 * Returns null when the website has nothing recorded for the day.
 */
export function webSeedSession(
	total: SessionCounters | null,
	sources: readonly SourceCounters[]
): SessionCounters | null {
	const web = sources.find((row) => row.source === WEB_SOURCE) ?? null;
	if (total === null) return web === null ? null : withoutSource(web);

	let sumAttempted = 0;
	let sumCorrect = 0;
	const sumCases: SessionCaseScores = {};
	for (const row of sources) {
		sumAttempted += row.questionsAttempted;
		sumCorrect += row.questionsCorrect;
		for (const [key, val] of Object.entries(row.caseScores)) {
			const prev = sumCases[key] ?? { attempted: 0, correct: 0 };
			sumCases[key] = {
				attempted: prev.attempted + val.attempted,
				correct: prev.correct + val.correct
			};
		}
	}

	const extraAttempted = Math.max(total.questionsAttempted - sumAttempted, 0);
	const extraCorrect = Math.max(total.questionsCorrect - sumCorrect, 0);
	const caseScores: SessionCaseScores = { ...(web?.caseScores ?? {}) };
	let extraCases = false;
	for (const [key, val] of Object.entries(total.caseScores)) {
		const summed = sumCases[key] ?? { attempted: 0, correct: 0 };
		const attempted = Math.max(val.attempted - summed.attempted, 0);
		if (attempted === 0) continue;
		const correct = Math.max(val.correct - summed.correct, 0);
		const prev = caseScores[key] ?? { attempted: 0, correct: 0 };
		caseScores[key] = {
			attempted: prev.attempted + attempted,
			correct: Math.min(prev.correct + correct, prev.attempted + attempted)
		};
		extraCases = true;
	}

	if (web === null && extraAttempted === 0 && extraCorrect === 0 && !extraCases) return null;

	const questionsAttempted = (web?.questionsAttempted ?? 0) + extraAttempted;
	return {
		questionsAttempted,
		questionsCorrect: Math.min((web?.questionsCorrect ?? 0) + extraCorrect, questionsAttempted),
		caseScores
	};
}

function withoutSource(row: SourceCounters): SessionCounters {
	return {
		questionsAttempted: row.questionsAttempted,
		questionsCorrect: row.questionsCorrect,
		caseScores: row.caseScores
	};
}

/** The row shape `GET /api/sync` has always answered with. */
export interface SessionRowJson {
	questions_attempted: number;
	questions_correct: number;
	case_scores: SessionCaseScores;
}

export function toSessionRowJson(session: SessionCounters | null): SessionRowJson | null {
	if (session === null) return null;
	return {
		questions_attempted: session.questionsAttempted,
		questions_correct: session.questionsCorrect,
		case_scores: session.caseScores
	};
}
