/**
 * Assignment reminder cron endpoint.
 *
 * Invoked by `.github/workflows/cron.yml` on a schedule of every 6 hours
 * (at 00:00, 06:00, 12:00, and 18:00 UTC).
 *
 * Authentication is performed via an `Authorization: Bearer $CRON_SECRET`
 * header; requests without a matching secret are rejected with 401.
 *
 * The endpoint sends two classes of reminders:
 *   1. 3-day reminders — assignments due in > 24h and <= 3 days, gated by
 *      `assignments.reminder_3day_sent`.
 *   2. 1-day reminders — assignments due in >= now and <= 24h, gated by
 *      `assignments.reminder_sent`.
 *
 * Coalescing: within a single run, an assignment can only match one of the
 * two windows because the `due_date` filters are disjoint, so no student
 * will receive both a 3-day and a 1-day reminder for the same assignment
 * in the same invocation. Across runs, an assignment that was reminded at
 * the 3-day mark will later cross into the 1-day window and trigger a
 * separate 1-day reminder — that is the intended sequential behavior, and
 * the per-assignment `reminder_3day_sent` / `reminder_sent` flags ensure
 * each reminder type is sent at most once per assignment.
 *
 * Query shape: all supporting data (classes, memberships, assignment
 * progress, opted-in profiles, auth emails) is fetched ONCE for every due
 * assignment across both windows and grouped in memory. Roster and progress
 * reads are paged, so a run is never cut off at PostgREST's 1,000-row cap.
 *
 * Delivery: every reminder of the run goes out through Resend's batch
 * endpoint, 100 per request, one request at a time. An assignment's flag is
 * set only when all of its emails were accepted, or when it genuinely has
 * nobody to remind (everyone finished or opted out). If recipients exist but
 * their addresses could not be resolved, or a batch failed, the flag stays
 * unset and the next run (six hours later, still inside the window) tries
 * again.
 */
import { json } from '@sveltejs/kit';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { env } from '$env/dynamic/public';
import { env as privateEnv } from '$env/dynamic/private';
import { chunk, resolveUserEmails } from '$lib/server/auth-users';
import { escapeHtml } from '$lib/server/escape-html';
import {
	BatchQueryError,
	IN_FILTER_CHUNK,
	fetchAllRows,
	sendKeyedEmailBatches,
	subjectLine,
	toRecordArray,
	type KeyedEmail
} from '../cron-helpers';
import type { RequestHandler } from './$types';

interface ValidAssignment {
	id: string;
	title: string;
	class_id: string;
}

function toValidAssignments(rows: readonly Record<string, unknown>[]): ValidAssignment[] {
	const out: ValidAssignment[] = [];
	for (const a of rows) {
		if (typeof a.id === 'string' && typeof a.title === 'string' && typeof a.class_id === 'string') {
			out.push({ id: a.id, title: a.title, class_id: a.class_id });
		}
	}
	return out;
}

/**
 * Fetch `id, name` for every class id in one pass (chunked `.in()`).
 * Returns `classId -> name`.
 */
async function fetchClassNames(
	adminClient: SupabaseClient,
	classIds: readonly string[]
): Promise<Map<string, string>> {
	const nameById = new Map<string, string>();
	for (const ids of chunk(classIds, IN_FILTER_CHUNK)) {
		const { data, error } = await adminClient.from('classes').select('id, name').in('id', ids);
		if (error) throw new BatchQueryError('classes', error);
		for (const c of toRecordArray(data)) {
			if (typeof c.id === 'string' && typeof c.name === 'string') {
				nameById.set(c.id, c.name);
			}
		}
	}
	return nameById;
}

interface Recipients {
	/** Addresses to remind. */
	emails: string[];
	/**
	 * Students who should be reminded but whose address could not be
	 * resolved. When this is everyone, the lookup failed rather than the
	 * assignment having nobody to remind.
	 */
	unresolved: number;
}

/**
 * Resolve, for every due assignment, the emails of enrolled students who
 * (a) have not completed it and (b) have `email_reminders` enabled.
 *
 * Memberships, progress and profiles are each fetched in one batched, paged
 * pass covering all assignments, then grouped in memory. Returns
 * `assignmentId -> Recipients`. Throws `BatchQueryError` when a query fails
 * or when no address at all could be resolved for the students to remind.
 */
async function getRecipientsByAssignment(
	adminClient: SupabaseClient,
	assignments: readonly ValidAssignment[]
): Promise<Map<string, Recipients>> {
	const recipientsByAssignment = new Map<string, Recipients>();
	if (assignments.length === 0) return recipientsByAssignment;

	const classIds = Array.from(new Set(assignments.map((a) => a.class_id)));
	const assignmentIds = assignments.map((a) => a.id);

	// 1. All class members for every class with a due assignment
	const membersByClass = new Map<string, string[]>();
	for (const ids of chunk(classIds, IN_FILTER_CHUNK)) {
		const rows = await fetchAllRows('class_memberships', (from, to) =>
			adminClient
				.from('class_memberships')
				.select('class_id, student_id')
				.in('class_id', ids)
				.order('class_id')
				.order('student_id')
				.range(from, to)
		);
		for (const m of rows) {
			if (typeof m.class_id !== 'string' || typeof m.student_id !== 'string') continue;
			const list = membersByClass.get(m.class_id) ?? [];
			list.push(m.student_id);
			membersByClass.set(m.class_id, list);
		}
	}

	// 2. Students who have already completed any of the due assignments
	const completedByAssignment = new Map<string, Set<string>>();
	for (const ids of chunk(assignmentIds, IN_FILTER_CHUNK)) {
		const rows = await fetchAllRows('assignment_progress', (from, to) =>
			adminClient
				.from('assignment_progress')
				.select('assignment_id, student_id, completed_at')
				.in('assignment_id', ids)
				.not('completed_at', 'is', null)
				.order('assignment_id')
				.order('student_id')
				.range(from, to)
		);
		for (const p of rows) {
			if (typeof p.assignment_id !== 'string' || typeof p.student_id !== 'string') continue;
			if (typeof p.completed_at !== 'string') continue;
			const set = completedByAssignment.get(p.assignment_id) ?? new Set<string>();
			set.add(p.student_id);
			completedByAssignment.set(p.assignment_id, set);
		}
	}

	// Incomplete members per assignment (membership order preserved)
	const incompleteByAssignment = new Map<string, string[]>();
	const allIncompleteIds = new Set<string>();
	for (const assignment of assignments) {
		const members = membersByClass.get(assignment.class_id) ?? [];
		const completed = completedByAssignment.get(assignment.id) ?? new Set<string>();
		const incomplete = members.filter((id) => !completed.has(id));
		incompleteByAssignment.set(assignment.id, incomplete);
		for (const id of incomplete) allIncompleteIds.add(id);
	}

	// 3. Of those, the students who have opted in to email reminders
	const eligibleIds = new Set<string>();
	for (const ids of chunk(Array.from(allIncompleteIds), IN_FILTER_CHUNK)) {
		const { data, error } = await adminClient
			.from('profiles')
			.select('id')
			.in('id', ids)
			.eq('email_reminders', true);
		if (error) throw new BatchQueryError('profiles', error);
		for (const p of toRecordArray(data)) {
			if (typeof p.id === 'string') eligibleIds.add(p.id);
		}
	}

	// 4. Auth emails for exactly the eligible ids. The lookup leaves out ids it
	// could not resolve, so "nobody resolved" means it failed, not that there
	// is nobody to remind.
	let emailById: Map<string, string>;
	try {
		emailById = await resolveUserEmails(adminClient, eligibleIds);
	} catch (err: unknown) {
		throw new BatchQueryError('auth users', err);
	}
	if (eligibleIds.size > 0 && emailById.size === 0) {
		throw new BatchQueryError(
			'auth users',
			new Error(`no email resolved for ${eligibleIds.size} students`)
		);
	}

	for (const assignment of assignments) {
		const incomplete = incompleteByAssignment.get(assignment.id) ?? [];
		const emails: string[] = [];
		let unresolved = 0;
		for (const studentId of incomplete) {
			if (!eligibleIds.has(studentId)) continue;
			const email = emailById.get(studentId);
			if (email) emails.push(email);
			else unresolved++;
		}
		recipientsByAssignment.set(assignment.id, { emails, unresolved });
	}

	return recipientsByAssignment;
}

type ReminderKind = '3day' | '1day';
const KINDS: readonly ReminderKind[] = ['3day', '1day'];

const REMINDER_KINDS: Record<
	ReminderKind,
	{ flag: 'reminder_3day_sent' | 'reminder_sent'; heading: string; when: string }
> = {
	'3day': { flag: 'reminder_3day_sent', heading: 'Assignment Due in 3 Days', when: 'in 3 days' },
	'1day': { flag: 'reminder_sent', heading: 'Assignment Due Tomorrow', when: 'tomorrow' }
};

/** The reminder for one assignment; the same body goes to every recipient. */
function buildReminder(
	kind: ReminderKind,
	assignment: ValidAssignment,
	className: string,
	siteOrigin: string
): { subject: string; html: string } {
	const { heading, when } = REMINDER_KINDS[kind];
	const title = escapeHtml(assignment.title);
	const safeClassName = escapeHtml(className);
	const assignmentUrl = `${siteOrigin}/classes/${encodeURIComponent(assignment.class_id)}/assignments/${encodeURIComponent(assignment.id)}`;
	return {
		subject: subjectLine(
			`Reminder: Assignment "${assignment.title}" for ${className} is due ${when}`
		),
		html: `
			<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
				<h2>${heading}</h2>
				<p>This is a reminder that the assignment <strong>&quot;${title}&quot;</strong> for <strong>${safeClassName}</strong> is due ${when}.</p>
				<p>Make sure to complete it before the deadline!</p>
				<p>
					<a href="${escapeHtml(assignmentUrl)}" style="display: inline-block; padding: 12px 24px; background-color: #4f46e5; color: white; text-decoration: none; border-radius: 8px;">
						Go to Assignment
					</a>
				</p>
				<p style="margin-top: 24px; font-size: 12px; color: #666;">
					<a href="${escapeHtml(siteOrigin)}/profile" style="color: #666;">Manage email preferences</a> &middot;
					You're receiving this because you're enrolled in ${safeClassName}
				</p>
			</div>
		`
	};
}

export const POST: RequestHandler = async ({ request, url }) => {
	const siteOrigin = url.origin;
	const authHeader = request.headers.get('authorization');
	const cronSecret = privateEnv.CRON_SECRET;

	if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
		return json({ error: 'Unauthorized' }, { status: 401 });
	}

	const supabaseUrl = env.PUBLIC_SUPABASE_URL;
	const serviceRoleKey = privateEnv.SUPABASE_SERVICE_ROLE_KEY;

	if (!supabaseUrl || !serviceRoleKey) {
		return json({ error: 'Supabase configuration missing' }, { status: 500 });
	}

	const adminClient = createClient(supabaseUrl, serviceRoleKey);

	const resendApiKey = privateEnv.RESEND_API_KEY;
	if (!resendApiKey) {
		return json({ error: 'Email service is not configured' }, { status: 500 });
	}

	const resend = new Resend(resendApiKey);
	const fromAddress = privateEnv.RESEND_FROM_EMAIL ?? 'Sklonuj <noreply@sklonuj.com>';

	const now = new Date();
	const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);
	const in3Days = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);

	// Everything the run needs, for BOTH windows, in one batched pass. A failed
	// query aborts the run rather than marking assignments as reminded with
	// zero recipients.
	const dueByKind: Record<ReminderKind, ValidAssignment[]> = { '3day': [], '1day': [] };
	let classNameById: Map<string, string>;
	let recipientsByAssignment: Map<string, Recipients>;
	try {
		// 3-day reminders: due within 3 days but more than 1 day away.
		dueByKind['3day'] = toValidAssignments(
			await fetchAllRows('assignments', (from, to) =>
				adminClient
					.from('assignments')
					.select('id, title, class_id')
					.eq('reminder_3day_sent', false)
					.gt('due_date', in24Hours.toISOString())
					.lte('due_date', in3Days.toISOString())
					.order('id')
					.range(from, to)
			)
		);
		// 1-day reminders: due within 24 hours.
		dueByKind['1day'] = toValidAssignments(
			await fetchAllRows('assignments', (from, to) =>
				adminClient
					.from('assignments')
					.select('id, title, class_id')
					.eq('reminder_sent', false)
					.gte('due_date', now.toISOString())
					.lte('due_date', in24Hours.toISOString())
					.order('id')
					.range(from, to)
			)
		);

		const allDueAssignments = [...dueByKind['3day'], ...dueByKind['1day']];
		classNameById = await fetchClassNames(
			adminClient,
			Array.from(new Set(allDueAssignments.map((a) => a.class_id)))
		);
		recipientsByAssignment = await getRecipientsByAssignment(adminClient, allDueAssignments);
	} catch (err) {
		const table = err instanceof BatchQueryError ? err.table : 'reminder data';
		console.error(`reminders: failed to query ${table}`, err);
		return json({ error: `Failed to query ${table}` }, { status: 500 });
	}

	// Build every email of the run, keyed by `<kind>:<assignment id>` (the
	// windows are disjoint, so an assignment appears under one kind only).
	const queue: KeyedEmail[] = [];
	/** Assignments whose flag may be set once their emails are accepted. */
	const toMark: Array<{ key: string; kind: ReminderKind; assignmentId: string }> = [];
	let unresolvedAssignments = 0;

	for (const kind of KINDS) {
		for (const assignment of dueByKind[kind]) {
			const className = classNameById.get(assignment.class_id);
			if (className === undefined) continue;

			const recipients = recipientsByAssignment.get(assignment.id) ?? { emails: [], unresolved: 0 };
			const key = `${kind}:${assignment.id}`;

			if (recipients.emails.length === 0 && recipients.unresolved > 0) {
				// There are students to remind, but none of their addresses
				// resolved: a lookup problem, not "no recipients". Leave the
				// flag unset so the next run retries.
				unresolvedAssignments++;
				console.error(
					`reminders: no email resolved for ${recipients.unresolved} students of assignment ${assignment.id}; will retry`
				);
				continue;
			}

			const { subject, html } = buildReminder(kind, assignment, className, siteOrigin);
			for (const recipientEmail of recipients.emails) {
				queue.push({ key, email: { from: fromAddress, to: [recipientEmail], subject, html } });
			}
			// With no recipients at all (everyone finished or opted out) there
			// is nothing to send and the flag is set straight away.
			toMark.push({ key, kind, assignmentId: assignment.id });
		}
	}

	const outcome = await sendKeyedEmailBatches(resend, queue, 'reminders');

	// Set the flag for every assignment whose emails were all accepted.
	const deliveredIds: Record<ReminderKind, string[]> = { '3day': [], '1day': [] };
	for (const entry of toMark) {
		if (!outcome.failedKeys.has(entry.key)) deliveredIds[entry.kind].push(entry.assignmentId);
	}
	let flagUpdatesFailed = 0;
	for (const kind of KINDS) {
		const flag = REMINDER_KINDS[kind].flag;
		for (const ids of chunk(deliveredIds[kind], IN_FILTER_CHUNK)) {
			const { error } = await adminClient
				.from('assignments')
				.update({ [flag]: true })
				.in('id', ids);
			if (error) {
				// The emails went out but the flag didn't stick: the next run
				// will send these again. Loud, because that means duplicates.
				flagUpdatesFailed += ids.length;
				console.error(`reminders: failed to set ${flag} for ${ids.length} assignments`, error);
			}
		}
	}

	return json({
		ok: outcome.failed === 0 && unresolvedAssignments === 0 && flagUpdatesFailed === 0,
		reminders_sent: outcome.sent,
		reminders_failed: outcome.failed,
		assignments_awaiting_retry: outcome.failedKeys.size + unresolvedAssignments,
		flag_updates_failed: flagUpdatesFailed
	});
};
