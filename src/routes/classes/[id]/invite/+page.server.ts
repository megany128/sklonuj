import { fail } from '@sveltejs/kit';
import type { Resend, CreateBatchEmailOptions } from 'resend';
import { escapeHtml } from '$lib/server/escape-html';
import { createMailer, sendEmailBatches } from '../../class-notify.server';
import type { Actions, PageServerLoad } from './$types';

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

interface InvitationRow {
	id: string;
	email: string;
	status: string;
	createdAt: string;
	expiresAt: string;
}

export const load: PageServerLoad = async ({ locals, parent }) => {
	const { classData, role } = await parent();

	if (role !== 'teacher') {
		return { invitations: [] };
	}

	const supabase = locals.supabase;

	const { data: invitations, error: invitationsError } = await supabase
		.from('class_invitations')
		.select('id, email, status, created_at, expires_at')
		.eq('class_id', classData.id)
		.order('created_at', { ascending: false });

	if (invitationsError) {
		console.error('/classes/[id]/invite: failed to load invitations', invitationsError);
	}

	const parsed: InvitationRow[] = [];
	if (Array.isArray(invitations)) {
		for (const inv of invitations) {
			if (
				isRecord(inv) &&
				typeof inv.id === 'string' &&
				typeof inv.email === 'string' &&
				typeof inv.status === 'string' &&
				typeof inv.created_at === 'string' &&
				typeof inv.expires_at === 'string'
			) {
				parsed.push({
					id: inv.id,
					email: inv.email,
					status: inv.status,
					createdAt: inv.created_at,
					expiresAt: inv.expires_at
				});
			}
		}
	}

	return { invitations: parsed };
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** How long an invitation stays valid once sent. */
const INVITATION_LIFETIME_MS = 30 * MS_PER_DAY;
/**
 * A pending invitation younger than this is left alone; an older one is sent
 * again when the teacher re-enters the address (the first email may have been
 * missed or filtered, and there is no other way to resend it).
 */
const RESEND_AFTER_MS = MS_PER_DAY;
/** Invitation emails one teacher may send, across all their classes, in any 24 hours. */
const MAX_INVITATIONS_PER_DAY = 100;

interface InvitationEmailContext {
	resend: Resend;
	fromAddress: string;
	teacherName: string;
	className: string;
	joinLink: string;
}

/**
 * Resolves everything shared by every invitation email (class name, join
 * link, teacher display name) with two queries, once per request, instead of
 * once per recipient. Returns null when email sending is not configured or
 * the class could not be loaded.
 */
async function buildInvitationEmailContext(
	supabase: App.Locals['supabase'],
	classId: string,
	userId: string,
	userEmail: string | undefined,
	requestUrl: string
): Promise<InvitationEmailContext | null> {
	const mailer = createMailer();
	if (!mailer) return null;

	const [{ data: classInfo }, { data: profile }] = await Promise.all([
		supabase.from('classes').select('name, class_code').eq('id', classId).single(),
		supabase.from('profiles').select('display_name').eq('id', userId).maybeSingle()
	]);

	if (
		!isRecord(classInfo) ||
		typeof classInfo.name !== 'string' ||
		typeof classInfo.class_code !== 'string'
	) {
		return null;
	}

	const teacherName =
		isRecord(profile) && typeof profile.display_name === 'string'
			? profile.display_name
			: (userEmail ?? 'Your teacher');

	const origin = new URL(requestUrl).origin;
	const joinLink = `${origin}/classes/join?code=${encodeURIComponent(classInfo.class_code)}`;

	return {
		resend: mailer.resend,
		fromAddress: mailer.fromAddress,
		teacherName,
		className: classInfo.name,
		joinLink
	};
}

function buildInvitationEmail(
	ctx: InvitationEmailContext,
	recipientEmail: string
): CreateBatchEmailOptions {
	const { fromAddress } = ctx;
	// The class name and the teacher's display name are free text typed by the
	// teacher; escape them (and the link) before they go into the HTML body.
	const teacherName = escapeHtml(ctx.teacherName);
	const className = escapeHtml(ctx.className);
	const joinLink = escapeHtml(ctx.joinLink);
	return {
		from: fromAddress,
		to: [recipientEmail],
		subject: `You've been invited to join ${ctx.className} on Skloňuj`,
		html: `
			<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
				<h2>You've been invited to a class!</h2>
				<p><strong>${teacherName}</strong> has invited you to join <strong>${className}</strong> on Skloňuj.</p>
				<p>Click the link below to join:</p>
				<p>
					<a href="${joinLink}" style="display: inline-block; padding: 12px 24px; background-color: #4f46e5; color: white; text-decoration: none; border-radius: 8px;">
						Join Class
					</a>
				</p>
				<p style="color: #6b7280; font-size: 14px;">Or copy and paste this link into your browser:</p>
				<p style="color: #6b7280; font-size: 14px;">${joinLink}</p>
			</div>
		`
	};
}

/**
 * How many invitations this teacher has sent in the last 24 hours, across all
 * their classes, or null if that could not be determined. `created_at` is
 * refreshed whenever an invitation is sent again, so it is "last sent at".
 */
async function countRecentInvitations(
	supabase: App.Locals['supabase'],
	teacherId: string
): Promise<number | null> {
	const { data: classRows, error: classesError } = await supabase
		.from('classes')
		.select('id')
		.eq('teacher_id', teacherId);
	if (classesError) {
		console.error("/classes/[id]/invite: failed to load the teacher's classes", classesError);
		return null;
	}

	const classIds: string[] = [];
	if (Array.isArray(classRows)) {
		for (const row of classRows) {
			if (isRecord(row) && typeof row.id === 'string') classIds.push(row.id);
		}
	}
	if (classIds.length === 0) return 0;

	const since = new Date(Date.now() - MS_PER_DAY).toISOString();
	const { count, error: countError } = await supabase
		.from('class_invitations')
		.select('id', { count: 'exact', head: true })
		.in('class_id', classIds)
		.gte('created_at', since);
	if (countError) {
		console.error('/classes/[id]/invite: failed to count recent invitations', countError);
		return null;
	}
	return count ?? 0;
}

/** Invitations are already saved by the time this runs; failed chunks are logged. */
async function sendInvitations(resend: Resend, emails: CreateBatchEmailOptions[]): Promise<void> {
	await sendEmailBatches(resend, emails, 'class invitation');
}

export const actions: Actions = {
	default: async ({ request, locals, params }) => {
		const user = locals.user;
		if (!user) return fail(401, { message: 'Not authenticated' });

		const supabase = locals.supabase;
		const classId = params.id;

		// Verify caller is the teacher of this class
		const { data: classData, error: classError } = await supabase
			.from('classes')
			.select('teacher_id')
			.eq('id', classId)
			.single();

		if (
			classError ||
			!isRecord(classData) ||
			typeof classData.teacher_id !== 'string' ||
			classData.teacher_id !== user.id
		) {
			return fail(403, { message: 'Only the teacher can send invitations.' });
		}

		const formData = await request.formData();
		const rawEmails = (formData.get('emails') ?? '').toString();

		// Parse comma or newline-separated emails
		const emails = rawEmails
			.split(/[,\n]+/)
			.map((e) => e.trim().toLowerCase())
			.filter((e) => e.length > 0);

		if (emails.length === 0) {
			return fail(400, { message: 'Please enter at least one email address.' });
		}

		if (emails.length > 50) {
			return fail(400, { message: 'You can invite at most 50 students at a time.' });
		}

		// Validate all emails
		const invalidEmails: string[] = [];
		for (const email of emails) {
			if (!EMAIL_REGEX.test(email) || email.length > 200) {
				invalidEmails.push(email);
			}
		}

		if (invalidEmails.length > 0) {
			return fail(400, {
				message: `Invalid email${invalidEmails.length > 1 ? 's' : ''}: ${invalidEmails.join(', ')}`
			});
		}

		let sent = 0;
		let alreadyPending = 0;
		let failed = 0;

		// The same address pasted twice: the first occurrence creates the
		// invitation, so every later occurrence reports as "already pending",
		// exactly as the previous one-at-a-time processing did.
		const uniqueEmails: string[] = [];
		const seen = new Set<string>();
		for (const email of emails) {
			if (seen.has(email)) {
				alreadyPending++;
				continue;
			}
			seen.add(email);
			uniqueEmails.push(email);
		}

		// One round-trip: load every existing invitation for these addresses.
		const { data: existingRows, error: existingError } = await supabase
			.from('class_invitations')
			.select('email, status, created_at, expires_at')
			.eq('class_id', classId)
			.in('email', uniqueEmails);

		interface ExistingInvitation {
			status: string;
			sentAt: number;
			expiresAt: number;
		}
		const existingByEmail = new Map<string, ExistingInvitation>();
		if (Array.isArray(existingRows)) {
			for (const row of existingRows) {
				if (isRecord(row) && typeof row.email === 'string' && typeof row.status === 'string') {
					existingByEmail.set(row.email, {
						status: row.status,
						sentAt: typeof row.created_at === 'string' ? new Date(row.created_at).getTime() : NaN,
						expiresAt: typeof row.expires_at === 'string' ? new Date(row.expires_at).getTime() : NaN
					});
				}
			}
		}

		// Partition in memory. Skipped: students who already accepted, and
		// invitations sent within the last day. (Re)sent: new addresses, expired
		// invitations, and pending ones older than a day or past their expiry,
		// which used to be reported as "already pending" forever with no way to
		// send them again. All of those go through a single upsert keyed on the
		// UNIQUE(class_id, email) constraint from migration 005.
		const emailsToSend: string[] = [];
		const nowMs = Date.now();
		if (existingError) {
			// Without knowing which invitations exist we cannot safely (re)create any.
			console.error('/classes/[id]/invite: failed to load existing invitations', existingError);
			failed += uniqueEmails.length;
		} else {
			for (const email of uniqueEmails) {
				const existing = existingByEmail.get(email);
				if (existing?.status === 'accepted') {
					alreadyPending++;
					continue;
				}
				if (existing?.status === 'pending') {
					// An unreadable timestamp counts as stale, so the invitation is re-sent.
					const sentRecently = nowMs - existing.sentAt < RESEND_AFTER_MS;
					const stillValid = existing.expiresAt > nowMs;
					if (sentRecently && stillValid) {
						alreadyPending++;
						continue;
					}
				}
				emailsToSend.push(email);
			}
		}

		// Cap what one teacher can send in a day: the form is otherwise a way to
		// send email from our domain to arbitrary addresses, 50 at a time.
		if (emailsToSend.length > 0) {
			const recentCount = await countRecentInvitations(supabase, user.id);
			if (recentCount === null) {
				return fail(500, { message: 'Failed to send invitations. Please try again.' });
			}
			const remaining = Math.max(0, MAX_INVITATIONS_PER_DAY - recentCount);
			if (emailsToSend.length > remaining) {
				return fail(429, {
					message:
						remaining === 0
							? `You've reached the limit of ${MAX_INVITATIONS_PER_DAY} invitations in 24 hours. Please try again tomorrow, or share the class code instead.`
							: `You can send ${remaining} more invitation${remaining === 1 ? '' : 's'} today (the limit is ${MAX_INVITATIONS_PER_DAY} in 24 hours). Remove some addresses, or share the class code instead.`
				});
			}
		}

		if (emailsToSend.length > 0) {
			const sentAt = new Date(nowMs).toISOString();
			const expiresAt = new Date(nowMs + INVITATION_LIFETIME_MS).toISOString();
			const { error: upsertError } = await supabase.from('class_invitations').upsert(
				emailsToSend.map((email) => ({
					class_id: classId,
					email,
					status: 'pending',
					// Refreshed on every send: it is what the resend rule and the
					// daily cap above measure from.
					created_at: sentAt,
					expires_at: expiresAt
				})),
				{ onConflict: 'class_id,email' }
			);

			if (upsertError) {
				console.error('/classes/[id]/invite: failed to save invitations', upsertError);
				failed += emailsToSend.length;
				emailsToSend.length = 0;
			} else {
				sent += emailsToSend.length;
			}
		}

		// Send invitation emails via Resend's batch endpoint
		if (emailsToSend.length > 0) {
			const ctx = await buildInvitationEmailContext(
				supabase,
				classId,
				user.id,
				user.email,
				request.url
			);
			if (ctx) {
				await sendInvitations(
					ctx.resend,
					emailsToSend.map((email) => buildInvitationEmail(ctx, email))
				);
			}
		}

		const parts: string[] = [];
		if (sent > 0) parts.push(`${sent} invitation${sent === 1 ? '' : 's'} sent`);
		if (alreadyPending > 0) parts.push(`${alreadyPending} already pending`);
		if (failed > 0) parts.push(`${failed} failed`);

		if (sent === 0 && failed > 0) {
			return fail(500, { message: `Failed to send invitations. ${parts.join(', ')}.` });
		}

		return { success: true, message: parts.join(', ') + '.' };
	}
};
