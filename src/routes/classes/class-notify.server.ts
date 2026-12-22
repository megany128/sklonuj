/**
 * Email notifications sent from the class pages' form actions, and the two
 * small pieces they all need: a service-role client and a way to keep working
 * after the response has gone out.
 */
import { Resend, type CreateBatchEmailOptions } from 'resend';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '$env/dynamic/public';
import { env as privateEnv } from '$env/dynamic/private';
import { chunk, resolveUserEmails } from '$lib/server/auth-users';
import { escapeHtml } from '$lib/server/escape-html';

/** Resend's batch endpoint accepts at most 100 emails per call. */
const EMAIL_BATCH_SIZE = 100;
/** Keeps `.in()` filter lists well inside PostgREST's URL length limit. */
const ID_FILTER_CHUNK = 200;

const DEFAULT_FROM_ADDRESS = 'Sklonuj <noreply@sklonuj.com>';

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** A service-role Supabase client, or null when the server is not configured for one. */
export function createAdminClient(): SupabaseClient | null {
	const supabaseUrl = env.PUBLIC_SUPABASE_URL;
	const serviceRoleKey = privateEnv.SUPABASE_SERVICE_ROLE_KEY;
	if (!supabaseUrl || !serviceRoleKey) return null;
	return createClient(supabaseUrl, serviceRoleKey);
}

/** A Resend client plus the From address, or null when email is not configured. */
export function createMailer(): { resend: Resend; fromAddress: string } | null {
	const apiKey = privateEnv.RESEND_API_KEY;
	if (!apiKey) return null;
	return {
		resend: new Resend(apiKey),
		fromAddress: privateEnv.RESEND_FROM_EMAIL ?? DEFAULT_FROM_ADDRESS
	};
}

/**
 * Runs `task` without holding up the response. On Cloudflare the worker is
 * torn down once the response is sent unless the promise is handed to
 * `waitUntil`, which is why a bare un-awaited call used to drop emails.
 * Failures are logged, never thrown.
 */
export function runInBackground(
	platform: App.Platform | undefined,
	label: string,
	task: () => Promise<void>
): void {
	const pending = task().catch((err: unknown) => {
		console.error(`${label} failed`, err);
	});
	platform?.ctx.waitUntil(pending);
}

/**
 * Sends emails through Resend's batch endpoint, one API call per chunk of up
 * to 100, chunks in sequence (a burst of single sends trips Resend's
 * per-second rate limit). The batch API reports success or failure for the
 * whole chunk, so a failed chunk is logged once with its recipients.
 * Returns true only if every chunk was accepted.
 */
export async function sendEmailBatches(
	resend: Resend,
	emails: CreateBatchEmailOptions[],
	label: string
): Promise<boolean> {
	let allSent = true;
	for (const group of chunk(emails, EMAIL_BATCH_SIZE)) {
		const recipients = group.map((e) => e.to).flat();
		try {
			// Resend reports API errors in `error` rather than throwing
			const { error } = await resend.batch.send(group);
			if (error) {
				allSent = false;
				console.error(`Failed to send ${label} emails to`, recipients, error);
			}
		} catch (e) {
			allSent = false;
			console.error(`Failed to send ${label} emails to`, recipients, e);
		}
	}
	return allSent;
}

/**
 * For each class, the email addresses of its current students who have not
 * turned off email (`profiles.email_reminders`, the same switch the reminder
 * cron honours). Uses the service role: a teacher cannot read student profiles
 * or auth emails. Query failures are logged and yield no recipients for the
 * affected students rather than emailing someone who opted out.
 */
export async function loadStudentRecipients(
	adminClient: SupabaseClient,
	classIds: string[]
): Promise<Map<string, string[]>> {
	const recipientsByClass = new Map<string, string[]>();
	if (classIds.length === 0) return recipientsByClass;

	const { data: memberships, error: membershipsError } = await adminClient
		.from('class_memberships')
		.select('class_id, student_id')
		.in('class_id', classIds);
	if (membershipsError) {
		console.error('class-notify: failed to load class rosters', membershipsError);
		return recipientsByClass;
	}

	const studentIdsByClass = new Map<string, string[]>();
	const uniqueStudentIds = new Set<string>();
	if (Array.isArray(memberships)) {
		for (const m of memberships) {
			if (isRecord(m) && typeof m.class_id === 'string' && typeof m.student_id === 'string') {
				const list = studentIdsByClass.get(m.class_id) ?? [];
				list.push(m.student_id);
				studentIdsByClass.set(m.class_id, list);
				uniqueStudentIds.add(m.student_id);
			}
		}
	}
	if (uniqueStudentIds.size === 0) return recipientsByClass;

	const optedIn = new Set<string>();
	for (const group of chunk([...uniqueStudentIds], ID_FILTER_CHUNK)) {
		const { data: profiles, error: profilesError } = await adminClient
			.from('profiles')
			.select('id')
			.in('id', group)
			.eq('email_reminders', true);
		if (profilesError) {
			console.error('class-notify: failed to load email preferences', profilesError);
			continue;
		}
		if (Array.isArray(profiles)) {
			for (const p of profiles) {
				if (isRecord(p) && typeof p.id === 'string') optedIn.add(p.id);
			}
		}
	}
	if (optedIn.size === 0) return recipientsByClass;

	const emailByStudentId = await resolveUserEmails(adminClient, optedIn);

	for (const [classId, studentIds] of studentIdsByClass) {
		const emails: string[] = [];
		for (const studentId of studentIds) {
			const email = emailByStudentId.get(studentId);
			if (email) emails.push(email);
		}
		if (emails.length > 0) recipientsByClass.set(classId, emails);
	}
	return recipientsByClass;
}

/**
 * A due date for an email body. The server cannot know each recipient's time
 * zone, so emails state the time in UTC and say so; the linked page shows it
 * in the reader's own zone.
 */
function formatDueDateForEmail(dueDate: string): string {
	return `${new Date(dueDate).toLocaleDateString('en-US', {
		timeZone: 'UTC',
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	})} UTC`;
}

export interface AssignmentNotice {
	/** A newly created assignment, or an edit the teacher chose to announce. */
	kind: 'new' | 'updated';
	/** Site origin for links, e.g. `https://sklonuj.com`. */
	origin: string;
	title: string;
	description: string;
	dueDate: string | null;
	/** Only meaningful for `updated`: labels the date "New Due Date". */
	dueDateChanged: boolean;
	/** One entry per class the assignment exists in. */
	targets: Array<{ classId: string; assignmentId: string }>;
}

/** The email for one student in one class. Every interpolated value is escaped. */
export function buildAssignmentNoticeEmail(
	notice: AssignmentNotice,
	fromAddress: string,
	recipient: string,
	className: string,
	target: { classId: string; assignmentId: string }
): CreateBatchEmailOptions {
	const heading = notice.kind === 'new' ? 'New Assignment' : 'Assignment Updated';
	const intro =
		notice.kind === 'new'
			? 'A new assignment has been posted in'
			: 'An assignment has been updated in';
	const assignmentLink = `${notice.origin}/classes/${encodeURIComponent(target.classId)}/assignments/${encodeURIComponent(target.assignmentId)}`;
	const safeLink = escapeHtml(assignmentLink);
	const safeTitle = escapeHtml(notice.title);
	const safeClassName = escapeHtml(className);
	const descriptionHtml = notice.description ? `<p>${escapeHtml(notice.description)}</p>` : '';
	const dueLabel = notice.kind === 'updated' && notice.dueDateChanged ? 'New Due Date' : 'Due';
	const dueDateHtml = notice.dueDate
		? `<p><strong>${dueLabel}:</strong> ${escapeHtml(formatDueDateForEmail(notice.dueDate))}</p>`
		: '';

	return {
		from: fromAddress,
		to: [recipient],
		subject: `${heading}: ${notice.title} - ${className}`,
		html: `
			<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
				<h2>${heading}: ${safeTitle}</h2>
				<p>${intro} <strong>${safeClassName}</strong>.</p>
				${descriptionHtml}
				${dueDateHtml}
				<p>
					<a href="${safeLink}" style="display: inline-block; padding: 12px 24px; background-color: #4f46e5; color: white; text-decoration: none; border-radius: 8px;">
						View Assignment
					</a>
				</p>
				<p style="color: #6b7280; font-size: 14px;">Or copy and paste this link into your browser:</p>
				<p style="color: #6b7280; font-size: 14px;">${safeLink}</p>
				<p style="margin-top: 24px; font-size: 12px; color: #666;">
					<a href="${escapeHtml(`${notice.origin}/profile`)}" style="color: #666;">Manage email preferences</a> &middot;
					You're receiving this because you're enrolled in ${safeClassName}
				</p>
			</div>
		`
	};
}

/**
 * Emails the students of every target class about an assignment. Does nothing
 * (with a warning) when email or the service role is not configured. Meant to
 * be run through `runInBackground`.
 */
export async function notifyStudentsOfAssignment(notice: AssignmentNotice): Promise<void> {
	if (notice.targets.length === 0) return;

	const mailer = createMailer();
	const adminClient = createAdminClient();
	if (!mailer || !adminClient) {
		console.warn(
			'class-notify: RESEND_API_KEY or SUPABASE_SERVICE_ROLE_KEY is not configured; assignment emails were not sent'
		);
		return;
	}

	const classIds = notice.targets.map((t) => t.classId);
	const [recipientsByClass, classNamesResult] = await Promise.all([
		loadStudentRecipients(adminClient, classIds),
		adminClient.from('classes').select('id, name').in('id', classIds)
	]);
	if (recipientsByClass.size === 0) return;

	if (classNamesResult.error) {
		console.error('class-notify: failed to load class names', classNamesResult.error);
	}
	const classNameById = new Map<string, string>();
	if (Array.isArray(classNamesResult.data)) {
		for (const row of classNamesResult.data) {
			if (isRecord(row) && typeof row.id === 'string' && typeof row.name === 'string') {
				classNameById.set(row.id, row.name);
			}
		}
	}

	const sends: CreateBatchEmailOptions[] = [];
	for (const target of notice.targets) {
		const className = classNameById.get(target.classId) ?? 'your class';
		for (const email of recipientsByClass.get(target.classId) ?? []) {
			sends.push(buildAssignmentNoticeEmail(notice, mailer.fromAddress, email, className, target));
		}
	}

	await sendEmailBatches(
		mailer.resend,
		sends,
		notice.kind === 'new' ? 'new-assignment' : 'assignment-updated'
	);
}
