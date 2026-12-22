// Shared plumbing for the cron endpoints: paged reads, safe subject lines and
// batched email sending that reports which sends failed.
import type { CreateBatchEmailOptions } from 'resend';
import { isRecord } from '$lib/utils/is-record';

export function toRecordArray(value: unknown): Record<string, unknown>[] {
	if (!Array.isArray(value)) return [];
	return value.filter(isRecord);
}

/** Keep `.in()` filter lists comfortably under PostgREST URL length limits. */
export const IN_FILTER_CHUNK = 200;

/** PostgREST returns at most this many rows per request (Supabase's default `max-rows`). */
export const PAGE_SIZE = 1000;

/** A cron query that failed; `table` names what could not be read. */
export class BatchQueryError extends Error {
	constructor(
		public readonly table: string,
		cause: unknown
	) {
		super(`Failed to query ${table}`);
		this.cause = cause;
	}
}

interface QueryResult {
	data: unknown;
	error: unknown;
}

/**
 * Reads every row of a query, a page at a time. Without this a query silently
 * stops at 1,000 rows, so the students past that mark would get no reminder,
 * no snapshot and no place in a teacher's summary.
 *
 * `page(from, to)` must apply `.range(from, to)` to a query with a stable
 * `.order(...)`; otherwise pages can overlap or skip rows. Throws
 * `BatchQueryError(table)` if any page fails.
 */
export async function fetchAllRows(
	table: string,
	page: (from: number, to: number) => PromiseLike<QueryResult>,
	pageSize: number = PAGE_SIZE
): Promise<Record<string, unknown>[]> {
	const rows: Record<string, unknown>[] = [];
	for (let from = 0; ; from += pageSize) {
		const { data, error } = await page(from, from + pageSize - 1);
		if (error) throw new BatchQueryError(table, error);
		const received = Array.isArray(data) ? data.length : 0;
		rows.push(...toRecordArray(data));
		if (received < pageSize) return rows;
	}
}

const MAX_SUBJECT_LENGTH = 200;

/**
 * Makes a string safe to use as an email subject: line breaks and other
 * control characters (which could start a new header) become spaces, runs of
 * whitespace collapse, and the result is capped. Subjects are plain text, so
 * nothing is HTML-escaped here.
 */
export function subjectLine(value: string): string {
	let cleaned = '';
	for (const char of value) {
		const code = char.codePointAt(0) ?? 0;
		const isControl = code <= 0x1f || (code >= 0x7f && code <= 0x9f);
		const isLineSeparator = code === 0x2028 || code === 0x2029;
		cleaned += isControl || isLineSeparator ? ' ' : char;
	}
	cleaned = cleaned.replace(/\s+/g, ' ').trim();
	return cleaned.length > MAX_SUBJECT_LENGTH
		? `${cleaned.slice(0, MAX_SUBJECT_LENGTH - 1)}…`
		: cleaned;
}

/** Resend's batch endpoint accepts at most 100 emails per call. */
export const EMAIL_BATCH_SIZE = 100;

/** The part of the Resend client the batch sender uses. */
export interface BatchEmailClient {
	batch: {
		send(payload: CreateBatchEmailOptions[]): Promise<{ error: unknown }>;
	};
}

/** One email, tagged with what it belongs to (an assignment id, a user id). */
export interface KeyedEmail {
	key: string;
	email: CreateBatchEmailOptions;
}

export interface BatchSendOutcome {
	/** Emails Resend accepted. */
	sent: number;
	/** Emails in a batch Resend refused or that never reached it. */
	failed: number;
	/** Keys with at least one email in a failed batch. */
	failedKeys: Set<string>;
}

/**
 * Sends emails through Resend's batch endpoint: one request per 100 emails,
 * one request at a time, instead of one concurrent request per recipient
 * (which trips Resend's per-second rate limit and drops most of a class).
 *
 * The batch API accepts or refuses a whole batch, so every key with an email
 * in a refused batch is reported in `failedKeys`. Callers mark a key as
 * delivered only when it is absent from that set.
 */
export async function sendKeyedEmailBatches(
	client: BatchEmailClient,
	emails: readonly KeyedEmail[],
	logPrefix: string
): Promise<BatchSendOutcome> {
	const outcome: BatchSendOutcome = { sent: 0, failed: 0, failedKeys: new Set<string>() };
	for (let i = 0; i < emails.length; i += EMAIL_BATCH_SIZE) {
		const batch = emails.slice(i, i + EMAIL_BATCH_SIZE);
		let failure: unknown = null;
		try {
			// Resend reports API errors in `error` rather than throwing.
			const { error } = await client.batch.send(batch.map((e) => e.email));
			failure = error ?? null;
		} catch (e: unknown) {
			failure = e ?? new Error('batch send threw');
		}
		if (failure === null) {
			outcome.sent += batch.length;
			continue;
		}
		outcome.failed += batch.length;
		for (const e of batch) outcome.failedKeys.add(e.key);
		console.error(`${logPrefix}: failed to send a batch of ${batch.length} emails`, failure);
	}
	return outcome;
}
