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

/**
 * Resolve email addresses for exactly the given user ids.
 *
 * Returns a map of `userId -> email`. An id that does not exist or has no
 * email is simply absent. A failed lookup is logged (so it can be told apart
 * from "no email") and the addresses found by the other chunks are still
 * returned: one failure never aborts the batch.
 *
 * `adminClient` must be a service-role client.
 */
export async function resolveUserEmails(
	adminClient: SupabaseClient,
	ids: Iterable<string>
): Promise<Map<string, string>> {
	const uniqueIds = Array.from(new Set(ids));
	const emailById = new Map<string, string>();
	if (uniqueIds.length === 0) return emailById;

	const groups = chunk(uniqueIds, EMAIL_LOOKUP_CHUNK);
	const results = await Promise.all(
		groups.map(async (group) => {
			try {
				const { data, error } = await adminClient.rpc('emails_for_users', { p_ids: group });
				if (error) {
					console.error(`auth-users: emails_for_users failed for ${group.length} ids`, error);
					return [];
				}
				const rows: unknown = data;
				return Array.isArray(rows) ? rows : [];
			} catch (err) {
				console.error(`auth-users: emails_for_users threw for ${group.length} ids`, err);
				return [];
			}
		})
	);

	for (const rows of results) {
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
	}
	return emailById;
}
