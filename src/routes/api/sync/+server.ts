import { json } from '@sveltejs/kit';
import { isRecord } from '$lib/utils/is-record';
import type { RequestHandler } from './$types';
import type { CellSchedule } from '$lib/types';
import { practiceDate } from '$lib/utils/practice-week';
import { isMissingFunctionError, sanitizeDeckProgress } from '$lib/engine/deck-progress';
import {
	SESSION_BATCH_SIZE,
	WEB_SOURCE,
	chunk,
	isMissingRelationError,
	mergeSession,
	parseSessionCounters,
	parseSessionRow,
	parseSourceRow,
	sanitizeSessionCaseScores,
	toRpcSessions,
	toSessionRowJson,
	webSeedSession,
	type DaySession,
	type SessionCounters
} from '$lib/server/practice-sessions';
import {
	MAX_CELL_CLOCK_SKEW_MS,
	MAX_CELL_SCHEDULE_KEYS,
	dropFutureCells,
	sanitizeCellSchedule,
	truncateCellSchedule
} from '$lib/engine/spacing';
import {
	cellsRejected,
	isScoreEntry,
	laterSession,
	mergeScoreRecords,
	mergeStreak,
	parseDateOnly,
	sessionBoundsViolation,
	syncProgressArgs,
	validateStreak,
	type Level,
	type ScoresRecord,
	type StreakPayload,
	type ValidatedProgress
} from './sync-rules';

const VALID_LEVELS: ReadonlySet<string> = new Set<string>(['A1', 'A2', 'B1', 'B2']);
// The client sends only the scores and cells that changed since its last
// sync (engine/sync-delta.ts), a few hundred bytes. The cap leaves room for a
// first upload of everything a guest practised before signing up, and for
// tabs still running the older client, which sends the whole progress.
const MAX_REQUEST_BYTES = 256 * 1024; // 256KB

function isValidLevel(value: unknown): value is Level {
	return typeof value === 'string' && VALID_LEVELS.has(value);
}

function isValidScoresRecord(value: unknown): value is ScoresRecord {
	if (!isRecord(value)) return false;
	for (const key of Object.keys(value)) {
		if (!isScoreEntry(value[key])) return false;
	}
	return true;
}

function isValidIsoDateString(value: unknown): value is string {
	if (typeof value !== 'string') return false;
	if (value === '') return true; // empty string is allowed (default)
	const d = new Date(value);
	return !isNaN(d.getTime());
}

function isValidDateOnly(value: unknown): value is string {
	return typeof value === 'string' && !Number.isNaN(parseDateOnly(value));
}

/**
 * Keep only well-formed cells under known keys with plausible timestamps,
 * and bound the count. Nothing here fails the sync: one bad entry, a fast
 * clock, an oversized schedule or a schedule that is not even an object on
 * one device must not block progress sync (scores, streak, level) from
 * every device — a non-object is treated like an absent schedule, and the
 * stored column is left alone.
 */
function validateCellSchedule(value: unknown, now: number): CellSchedule | null {
	if (!isRecord(value)) return null;
	const cells = dropFutureCells(sanitizeCellSchedule(value), now, MAX_CELL_CLOCK_SKEW_MS);
	return truncateCellSchedule(cells, MAX_CELL_SCHEDULE_KEYS);
}

type ValidatedSession = DaySession;

function validateProgress(
	value: unknown
): { valid: true; data: ValidatedProgress } | { valid: false; reason: string } {
	if (!isRecord(value)) return { valid: false, reason: 'progress must be an object' };

	const level = value['level'];
	if (!isValidLevel(level))
		return { valid: false, reason: 'progress.level must be one of A1, A2, B1, B2' };

	const caseScores = value['caseScores'];
	if (!isValidScoresRecord(caseScores))
		return {
			valid: false,
			reason: 'progress.caseScores must be a record of { attempts: number, correct: number }'
		};

	const rawParadigmScores = value['paradigmScores'];
	if (rawParadigmScores !== undefined && !isValidScoresRecord(rawParadigmScores))
		return {
			valid: false,
			reason: 'progress.paradigmScores must be a record of { attempts: number, correct: number }'
		};

	const rawLemmaScores = value['lemmaScores'];
	if (rawLemmaScores !== undefined && !isValidScoresRecord(rawLemmaScores))
		return {
			valid: false,
			reason: 'progress.lemmaScores must be a record of { attempts: number, correct: number }'
		};

	// cellSchedule is optional for backwards compatibility (older clients omit
	// it). Absent means "don't touch the stored schedule", never "clear it".
	const rawCellSchedule = value['cellSchedule'];
	const cellSchedule: CellSchedule | null =
		rawCellSchedule === undefined ? null : validateCellSchedule(rawCellSchedule, Date.now());

	const lastSession = value['lastSession'];
	if (!isValidIsoDateString(lastSession))
		return { valid: false, reason: 'progress.lastSession must be a valid ISO date string' };

	const paradigmScores = isValidScoresRecord(rawParadigmScores) ? rawParadigmScores : {};
	const lemmaScores = isValidScoresRecord(rawLemmaScores) ? rawLemmaScores : {};

	// longestStreak is optional for backwards compatibility; default to 0.
	const rawLongestStreak = value['longestStreak'];
	let longestStreak = 0;
	if (rawLongestStreak !== undefined) {
		if (
			typeof rawLongestStreak !== 'number' ||
			!Number.isFinite(rawLongestStreak) ||
			rawLongestStreak < 0 ||
			rawLongestStreak > 1_000_000
		) {
			return {
				valid: false,
				reason: 'progress.longestStreak must be a non-negative number <= 1,000,000'
			};
		}
		longestStreak = rawLongestStreak;
	}

	return {
		valid: true,
		data: {
			level,
			caseScores,
			paradigmScores,
			lemmaScores,
			cellSchedule,
			lastSession,
			longestStreak
		}
	};
}

function validateSession(
	value: unknown
): { valid: true; data: ValidatedSession } | { valid: false; reason: string } {
	if (!isRecord(value)) return { valid: false, reason: 'session must be an object' };

	const sessionDate = value['sessionDate'];
	if (!isValidDateOnly(sessionDate))
		return { valid: false, reason: 'session.sessionDate must be a YYYY-MM-DD date string' };

	const questionsAttempted = value['questionsAttempted'];
	if (
		typeof questionsAttempted !== 'number' ||
		!Number.isInteger(questionsAttempted) ||
		questionsAttempted < 0 ||
		questionsAttempted > 1_000_000
	)
		return {
			valid: false,
			reason: 'session.questionsAttempted must be a non-negative whole number <= 1,000,000'
		};

	const questionsCorrect = value['questionsCorrect'];
	if (
		typeof questionsCorrect !== 'number' ||
		!Number.isInteger(questionsCorrect) ||
		questionsCorrect < 0 ||
		questionsCorrect > 1_000_000 ||
		questionsCorrect > questionsAttempted
	)
		return {
			valid: false,
			reason:
				'session.questionsCorrect must be a non-negative whole number <= 1,000,000 and <= questionsAttempted'
		};

	// A malformed entry is dropped, never a reason to refuse the day's counts.
	const caseScores = sanitizeSessionCaseScores(value['caseScores']);

	return {
		valid: true,
		data: {
			sessionDate,
			questionsAttempted,
			questionsCorrect,
			caseScores
		}
	};
}

/**
 * Record the website's running totals for one or more practice days.
 *
 * `record_practice_sessions` (migration 045) merges each into the caller's
 * 'web' row for that day by per-field MAX, so a repeated or stale upload
 * changes nothing, then rewrites the day's `practice_sessions` row as the sum
 * over every source (website + iOS app), all under a per-user lock.
 *
 * A database that does not have the function yet gets the old
 * read-merge-upsert of the total row instead; the function credits such
 * direct writes to 'web' once it exists, so either deploy order is safe.
 * Returns an error message on failure, or null on success.
 */
async function recordSessions(
	supabase: App.Locals['supabase'],
	userId: string,
	sessions: readonly ValidatedSession[]
): Promise<string | null> {
	if (sessions.length === 0) return null;

	// One call at a time: they queue on the same per-user lock anyway.
	for (const batch of chunk(sessions, SESSION_BATCH_SIZE)) {
		const { error } = await supabase.rpc('record_practice_sessions', {
			p_source: WEB_SOURCE,
			p_sessions: toRpcSessions(batch)
		});
		if (!error) continue;
		if (isMissingFunctionError(error)) {
			// Redoing a batch the function already took is harmless (MAX).
			return upsertSessionTotals(supabase, userId, sessions);
		}
		console.error('sync: failed to record practice sessions', error);
		return 'Failed to upsert practice session';
	}
	return null;
}

/**
 * Before migration 045 only: merge each session into the stored row for the
 * same date (per-field MAX) and upsert it. Batched: one select per 200
 * distinct dates and one upsert per 200 rows.
 * Never call this while `record_practice_sessions` exists: the total row is
 * then derived from the per-source rows and must not be written directly.
 */
async function upsertSessionTotals(
	supabase: App.Locals['supabase'],
	userId: string,
	sessions: readonly ValidatedSession[]
): Promise<string | null> {
	const dates = [...new Set(sessions.map((s) => s.sessionDate))];

	const selectResults = await Promise.all(
		chunk(dates, SESSION_BATCH_SIZE).map((dateChunk) =>
			supabase
				.from('practice_sessions')
				.select('session_date, questions_attempted, questions_correct, case_scores')
				.eq('user_id', userId)
				.in('session_date', dateChunk)
		)
	);

	// Fold every incoming session for a date into the existing row (if any).
	const mergedByDate = new Map<string, SessionCounters>();
	for (const { data, error } of selectResults) {
		if (error) return 'Failed to upsert practice session';
		for (const raw of data ?? []) {
			const row = parseSessionRow(raw);
			if (row.sessionDate !== '') mergedByDate.set(row.sessionDate, row);
		}
	}
	for (const session of sessions) {
		const existing = mergedByDate.get(session.sessionDate);
		mergedByDate.set(session.sessionDate, existing ? mergeSession(existing, session) : session);
	}

	const updatedAt = new Date().toISOString();
	const rows = [...mergedByDate.entries()].map(([sessionDate, merged]) => ({
		user_id: userId,
		session_date: sessionDate,
		questions_attempted: merged.questionsAttempted,
		questions_correct: merged.questionsCorrect,
		case_scores: merged.caseScores,
		updated_at: updatedAt
	}));

	const upsertResults = await Promise.all(
		chunk(rows, SESSION_BATCH_SIZE).map((rowChunk) =>
			supabase.from('practice_sessions').upsert(rowChunk, { onConflict: 'user_id,session_date' })
		)
	);
	for (const { error } of upsertResults) {
		if (error) return 'Failed to upsert practice session';
	}
	return null;
}

const PROGRESS_MERGE_COLUMNS =
	'longest_answer_streak, last_session, case_scores, paradigm_scores, lemma_scores';
const STREAK_MERGE_COLUMNS = 'current_streak, longest_streak, last_practice_date';

interface ProgressOutcome {
	/** A message for a 500, or null when everything that had to be stored was. */
	error: string | null;
	deckSaved: boolean;
	/**
	 * True when `sync_progress` stored it, merged under the row lock. The
	 * older path can still lose a score to a sync from another device landing
	 * in the same few milliseconds, which only a later full upload repairs,
	 * so the client is told which one it got.
	 */
	merged: boolean;
}

/**
 * How long a database without `sync_progress` (migration 047) is taken at
 * its word before the function is tried again, so every sync before the
 * migration does not pay for a call that is known to fail.
 */
const SYNC_PROGRESS_RETRY_MS = 5 * 60_000;
let syncProgressMissingUntil = 0;

/**
 * Everything that lives on the user's `user_progress` row: scores, level,
 * streaks, the spacing schedule and deck totals, in one call.
 *
 * Nothing is written wholesale from the client. A tab that has been open
 * since before another device practised sends stale totals, so every field
 * is combined with the stored row: scores per key (more attempts wins), the
 * streaks by MAX / latest practice date, `last_session` by the later time,
 * the schedule per cell and the deck totals per deck. `sync_progress` does
 * all of it under one row lock and writes only the columns that change, so
 * a client may send just the keys that changed since its last sync.
 *
 * A database that does not have the function yet gets the same merges the
 * old way, in four requests (`syncUserProgressInSteps`).
 */
async function syncUserProgress(
	supabase: App.Locals['supabase'],
	userId: string,
	progress: ValidatedProgress | null,
	streak: StreakPayload | null,
	deckProgress: ReturnType<typeof sanitizeDeckProgress>
): Promise<ProgressOutcome> {
	const hasDecks = Object.keys(deckProgress).length > 0;
	if (progress === null && streak === null && !hasDecks) {
		return { error: null, deckSaved: false, merged: true };
	}
	if (Date.now() >= syncProgressMissingUntil) {
		const { error } = await supabase.rpc(
			'sync_progress',
			syncProgressArgs(progress, streak, hasDecks ? deckProgress : null)
		);
		if (!error) return { error: null, deckSaved: hasDecks, merged: true };
		if (!isMissingFunctionError(error)) {
			console.error('sync: sync_progress failed', error);
			return { error: 'Failed to update user progress', deckSaved: false, merged: false };
		}
		syncProgressMissingUntil = Date.now() + SYNC_PROGRESS_RETRY_MS;
	}
	return syncUserProgressInSteps(supabase, userId, progress, streak, deckProgress);
}

/**
 * Before migration 047 only: one read and one upsert for scores, level and
 * streaks, then the spacing schedule and deck totals, each merged by its own
 * row-locking function. The read and the upsert are two statements, so two
 * syncs landing within the same few milliseconds can still interleave; what
 * this closes is the minutes-to-days window of a stale tab.
 */
async function syncUserProgressInSteps(
	supabase: App.Locals['supabase'],
	userId: string,
	progress: ValidatedProgress | null,
	streak: StreakPayload | null,
	deckProgress: ReturnType<typeof sanitizeDeckProgress>
): Promise<ProgressOutcome> {
	if (progress !== null || streak !== null) {
		const columns = [
			...(progress !== null ? [PROGRESS_MERGE_COLUMNS] : []),
			...(streak !== null ? [STREAK_MERGE_COLUMNS] : [])
		].join(', ');
		const { data, error: existingError } = await supabase
			.from('user_progress')
			.select(columns)
			.eq('user_id', userId)
			.maybeSingle();
		if (existingError) {
			// Without the stored row the upsert could wind the account back;
			// fail instead — the client retries on its next result.
			return { error: 'Failed to read existing user progress', deckSaved: false, merged: false };
		}
		const existing: unknown = data;
		const stored = isRecord(existing) ? existing : null;

		const row: Record<string, unknown> = {};
		if (progress !== null) {
			const storedLongest = stored?.['longest_answer_streak'];
			row['level'] = progress.level;
			row['case_scores'] = mergeScoreRecords(stored?.['case_scores'], progress.caseScores);
			row['paradigm_scores'] = mergeScoreRecords(
				stored?.['paradigm_scores'],
				progress.paradigmScores
			);
			row['lemma_scores'] = mergeScoreRecords(stored?.['lemma_scores'], progress.lemmaScores);
			row['last_session'] = laterSession(stored?.['last_session'], progress.lastSession);
			row['longest_answer_streak'] =
				typeof storedLongest === 'number' && storedLongest > progress.longestStreak
					? storedLongest
					: progress.longestStreak;
		}
		if (streak !== null) {
			Object.assign(row, mergeStreak(stored, streak));
		}

		// A streak that changes nothing, sent on its own, needs no write.
		if (Object.keys(row).length > 0) {
			// The spacing schedule and the deck totals are deliberately not part
			// of this upsert: each is merged into the stored row by its own
			// function below, under a row lock, so two tabs or devices syncing
			// at once can't overwrite each other's cells or decks.
			const { error: updateError } = await supabase
				.from('user_progress')
				.upsert(
					{ user_id: userId, ...row, updated_at: new Date().toISOString() },
					{ onConflict: 'user_id' }
				);
			if (updateError) {
				return { error: 'Failed to update user progress', deckSaved: false, merged: false };
			}
		}
	}

	// Both functions need the row the upsert above creates on a first sync, so
	// they run after it — but not after each other.
	const cellSchedule = progress?.cellSchedule ?? null;
	const hasDecks = Object.keys(deckProgress).length > 0;
	const [cellResult, deckResult] = await Promise.all([
		// Per cell the more recently attempted state wins (migration 039); a
		// client that omits the field leaves the column alone. The function
		// re-applies the skew and size guards against the database clock.
		cellSchedule !== null
			? supabase.rpc('merge_cell_schedule', {
					p_incoming: cellSchedule,
					p_limit: MAX_CELL_SCHEDULE_KEYS,
					p_skew_ms: MAX_CELL_CLOCK_SKEW_MS
				})
			: null,
		// Deck totals: merged per deck under a row lock (migration 041). They
		// are a nicety, so nothing here fails the sync: a malformed payload was
		// dropped by the sanitizer, and a database where the function isn't
		// installed yet is skipped. The response says whether they were stored
		// (`deckSaved`), because the client stops resending totals it believes
		// the account already has.
		hasDecks ? supabase.rpc('merge_deck_progress', { p_incoming: deckProgress }) : null
	]);

	let deckSaved = false;
	if (deckResult !== null) {
		deckSaved = !deckResult.error;
		if (deckResult.error && !isMissingFunctionError(deckResult.error)) {
			console.error('sync: failed to merge deck progress', deckResult.error);
		}
	}
	if (cellResult !== null && cellResult.error) {
		return { error: 'Failed to merge cell schedule', deckSaved, merged: false };
	}
	return { error: null, deckSaved, merged: false };
}

export const GET: RequestHandler = async ({ locals }) => {
	const user = locals.user;
	if (!user) {
		return json({ error: 'Not authenticated' }, { status: 401 });
	}

	// The same practice day the client files its answers under.
	const today = practiceDate();
	const [totalResult, sourcesResult] = await Promise.all([
		locals.supabase
			.from('practice_sessions')
			.select('questions_attempted, questions_correct, case_scores')
			.eq('user_id', user.id)
			.eq('session_date', today)
			.maybeSingle(),
		locals.supabase
			.from('practice_session_sources')
			.select('source, questions_attempted, questions_correct, case_scores')
			.eq('user_id', user.id)
			.eq('session_date', today)
	]);

	if (totalResult.error) {
		return json({ error: 'Failed to fetch today session' }, { status: 500 });
	}
	const total = totalResult.data === null ? null : parseSessionCounters(totalResult.data);

	// Before migration 045 there are no per-source rows and the website is the
	// only client, so the total is its own count.
	if (sourcesResult.error && isMissingRelationError(sourcesResult.error)) {
		return json({ todaySession: toSessionRowJson(total), todayTotal: toSessionRowJson(total) });
	}
	if (sourcesResult.error) {
		// Falling back to the total here could hand the client the phone's
		// answers to upload again as its own; it starts from zero instead and
		// the per-source MAX keeps what is stored.
		return json({ error: 'Failed to fetch today session' }, { status: 500 });
	}

	// `todaySession` is what the client seeds its running count from, so it is
	// the website's own share of the day, never the phone's (see
	// webSeedSession). `todayTotal` is the whole day across clients.
	const sources = (sourcesResult.data ?? []).map(parseSourceRow);
	return json({
		todaySession: toSessionRowJson(webSeedSession(total, sources)),
		todayTotal: toSessionRowJson(total)
	});
};

export const POST: RequestHandler = async ({ request, locals, url }) => {
	const user = locals.user;
	if (!user) {
		return json({ error: 'Not authenticated' }, { status: 401 });
	}

	// Origin validation (CSRF protection)
	const origin = request.headers.get('origin');
	if (!origin || origin !== url.origin) {
		return json({ error: 'Forbidden: origin mismatch' }, { status: 403 });
	}

	// Content-Type check
	const contentType = request.headers.get('content-type');
	if (!contentType || !contentType.includes('application/json')) {
		return json({ error: 'Content-Type must be application/json' }, { status: 400 });
	}

	// Request size limit (checked after reading body; Content-Length header is untrusted)
	const rawText = await request.text();
	if (rawText.length > MAX_REQUEST_BYTES) {
		return json({ error: 'Request body too large' }, { status: 413 });
	}

	let body: unknown;
	try {
		body = JSON.parse(rawText);
	} catch {
		return json({ error: 'Invalid JSON' }, { status: 400 });
	}

	if (!isRecord(body)) {
		return json({ error: 'Request body must be a JSON object' }, { status: 400 });
	}

	const now = new Date();

	// --- Validate the whole payload before writing anything -----------------

	let progress: ValidatedProgress | null = null;
	if (body['progress'] !== undefined) {
		const progressResult = validateProgress(body['progress']);
		if (!progressResult.valid) {
			return json({ error: progressResult.reason }, { status: 400 });
		}
		progress = progressResult.data;
	}

	// Day streak: optional, at the top level or inside `progress`. A client
	// that omits it leaves the stored streak columns alone.
	let streak: StreakPayload | null = null;
	const rawProgress = body['progress'];
	const rawStreak = body['streak'] ?? (isRecord(rawProgress) ? rawProgress['streak'] : undefined);
	if (rawStreak !== undefined && rawStreak !== null) {
		const streakResult = validateStreak(rawStreak, now);
		if (!streakResult.valid) {
			return json({ error: streakResult.reason }, { status: 400 });
		}
		streak = streakResult.data;
	}

	// Sessions: today's running totals (`session`) and/or the practice a new
	// account recorded as a guest before sign-up (`sessions`). A malformed
	// entry fails the request; a well-formed one outside the bounds the guest
	// leaderboard endpoint enforces (5,000 questions a day, a date near
	// today) is left out instead, so that a device with a wrong clock still
	// gets its progress saved. Both lists go through one upsert, which folds
	// same-day entries together into this client's `web` share.
	const sessionsToStore: ValidatedSession[] = [];
	let sessionsSkipped = 0;

	if (body['session'] !== undefined) {
		const sessionResult = validateSession(body['session']);
		if (!sessionResult.valid) {
			return json({ error: sessionResult.reason }, { status: 400 });
		}
		const violation = sessionBoundsViolation(sessionResult.data, now, false);
		if (violation === null) {
			sessionsToStore.push(sessionResult.data);
		} else {
			sessionsSkipped++;
			console.warn(`sync: session for ${user.id} not stored: ${violation}`);
		}
	}

	if (body['sessions'] !== undefined) {
		const rawSessions = body['sessions'];
		if (!Array.isArray(rawSessions)) {
			return json({ error: 'sessions must be an array' }, { status: 400 });
		}
		// Cap batch size to keep request bounded and reject obviously bogus input.
		if (rawSessions.length > 1000) {
			return json({ error: 'sessions array too large (max 1000)' }, { status: 400 });
		}
		for (let i = 0; i < rawSessions.length; i++) {
			const sessionResult = validateSession(rawSessions[i]);
			if (!sessionResult.valid) {
				return json({ error: `sessions[${i}]: ${sessionResult.reason}` }, { status: 400 });
			}
			// Guest history is older than two days by nature, so only the
			// daily ceiling and the ban on future dates apply to it.
			if (sessionBoundsViolation(sessionResult.data, now, true) === null) {
				sessionsToStore.push(sessionResult.data);
			} else {
				sessionsSkipped++;
			}
		}
	}

	const deckProgress = sanitizeDeckProgress(body['deckProgress']);

	// --- Write. The user_progress row and the practice_sessions rows don't
	// depend on each other, so the two run side by side. ----------------------

	const [progressOutcome, sessionFailure] = await Promise.all([
		syncUserProgress(locals.supabase, user.id, progress, streak, deckProgress),
		recordSessions(locals.supabase, user.id, sessionsToStore)
	]);

	const failure = progressOutcome.error ?? sessionFailure;
	if (failure !== null) {
		return json({ error: failure }, { status: 500 });
	}

	// `progressMerged` and `cellsRejected` tell the client how much of what it
	// sent the account now holds for good: it stops resending scores only
	// after a locked merge, and cells only when none of them was turned away.
	const rawProgressBody = body['progress'];
	return json({
		ok: true,
		deckSaved: progressOutcome.deckSaved,
		sessionsSkipped,
		progressMerged: progressOutcome.merged,
		cellsRejected:
			progress !== null &&
			isRecord(rawProgressBody) &&
			cellsRejected(rawProgressBody['cellSchedule'], progress.cellSchedule)
	});
};
