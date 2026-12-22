/**
 * Helpers for resolving auth.users rows from the server.
 *
 * Emails live in `auth.users`, which PostgREST does not expose. They are read
 * through the service-role-only `emails_for_users` function (migration 043):
 * one query for a whole batch of ids, where the auth admin API needed one
 * request per id (`getUserById`) or a scan of every user (`listUsers`).
 */
import type { SupabaseClient } from '@supabase/supabase-js';

/** Ids per `emails_for_users` call; keeps the request body small for huge batches. */
const EMAIL_LOOKUP_CHUNK = 500;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Split an array into consecutive chunks of at most `size` items.
 * Shared by callers that need to bound `.in()` filter lists or upsert payloads.
 */
export function chunk<T>(items: readonly T[], size: number): T[][] {
	if (size <= 0) throw new RangeError('chunk size must be positive');
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) {
		out.push(items.slice(i, i + size));
	}
	return out;
}

/** The one call the lookup makes; a service-role `SupabaseClient` satisfies it. */
export interface EmailLookupClient {
	rpc(
		fn: 'emails_for_users',
		args: { p_ids: string[] }
	): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface EmailLookup {
	/** `userId -> email` for every id that resolved. */
	emailById: Map<string, string>;
	/**
	 * Ids whose lookup request failed, so nothing is known about them. An id
	 * in neither collection was looked up and has no email (or no account).
	 */
	failedIds: Set<string>;
}

/**
 * Look up email addresses for exactly the given user ids, keeping "the lookup
 * failed" apart from "this user has no email". Callers that must not act on
 * half an answer (the reminder cron marks an assignment as reminded) use
 * `failedIds` to hold back; a failure is logged and never aborts the batch.
 *
 * `adminClient` must be a service-role client.
 */
export async function lookupUserEmails(
	adminClient: EmailLookupClient,
	ids: Iterable<string>
): Promise<EmailLookup> {
	const uniqueIds = Array.from(new Set(ids));
	const emailById = new Map<string, string>();
	const failedIds = new Set<string>();
	if (uniqueIds.length === 0) return { emailById, failedIds };

	const groups = chunk(uniqueIds, EMAIL_LOOKUP_CHUNK);
	const results = await Promise.all(
		groups.map(async (group): Promise<unknown[] | null> => {
			try {
				const { data, error } = await adminClient.rpc('emails_for_users', { p_ids: group });
				if (error) {
					console.error(`auth-users: emails_for_users failed for ${group.length} ids`, error);
					return null;
				}
				const rows: unknown = data;
				return Array.isArray(rows) ? rows : [];
			} catch (err) {
				console.error(`auth-users: emails_for_users threw for ${group.length} ids`, err);
				return null;
			}
		})
	);

	results.forEach((rows, index) => {
		if (rows === null) {
			for (const id of groups[index]) failedIds.add(id);
			return;
		}
		for (const row of rows) {
			if (
				isRecord(row) &&
				typeof row.id === 'string' &&
				typeof row.email === 'string' &&
				row.email.length > 0
			) {
				emailById.set(row.id, row.email);
			}
		}
	});
	return { emailById, failedIds };
}

/**
 * Resolve email addresses for exactly the given user ids.
 *
 * Returns a map of `userId -> email`. An id that does not exist, has no
 * email, or whose lookup failed is simply absent; use `lookupUserEmails`
 * when a failed lookup must be told apart from a missing address.
 *
 * `adminClient` must be a service-role client.
 */
export async function resolveUserEmails(
	adminClient: SupabaseClient,
	ids: Iterable<string>
): Promise<Map<string, string>> {
	return (await lookupUserEmails(adminClient, ids)).emailById;
}
