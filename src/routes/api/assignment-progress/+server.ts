import { json } from '@sveltejs/kit';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Resend } from 'resend';
import { resolveUserEmails } from '$lib/server/auth-users';
import { escapeHtml } from '$lib/server/escape-html';
import { loadAssignmentConfig } from '$lib/server/student-assignments';
import {
	createAdminClient,
	createMailer,
	runInBackground
} from '../../classes/class-notify.server';
import type { RequestHandler } from './$types';

/**
 * Largest request body accepted. A legitimate request is one answer plus, from
 * older clients, up to 20 recent mistakes: a few kilobytes.
 */
const MAX_BODY_BYTES = 32 * 1024;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_CASE_KEYS: ReadonlySet<string> = new Set([
	'nom',
	'gen',
	'dat',
	'acc',
	'voc',
	'loc',
	'ins'
]);
const VALID_NUMBER_KEYS: ReadonlySet<string> = new Set(['sg', 'pl']);

/** Longest value kept for each string field of a stored mistake. */
const MISTAKE_FIELD_LIMITS = {
	word: 100,
	expectedForm: 200,
	givenAnswer: 200,
	case: 20,
	number: 20,
	sentence: 500,
	drillType: 40,
	correctParadigm: 40,
	userParadigm: 40,
	correctCase: 20,
	userCase: 20,
	prompt: 500
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface AssignmentMistake {
	word: string;
	expectedForm: string;
	givenAnswer: string;
	case: string;
	number: string;
	sentence?: string;
	drillType?: string;
	correctParadigm?: string;
	userParadigm?: string;
	correctCase?: string;
	userCase?: string | null;
	paradigmCorrect?: boolean;
	caseCorrect?: boolean | null;
	formCorrect?: boolean;
	prompt?: string;
}

/**
 * One client-reported mistake, reduced to the known fields with every string
 * clipped to its limit. Null when the required fields are missing.
 */
function parseMistake(m: unknown): AssignmentMistake | null {
	if (
		!isRecord(m) ||
		typeof m.word !== 'string' ||
		typeof m.expectedForm !== 'string' ||
		typeof m.givenAnswer !== 'string' ||
		typeof m.case !== 'string' ||
		typeof m.number !== 'string'
	) {
		return null;
	}
	const L = MISTAKE_FIELD_LIMITS;
	const entry: AssignmentMistake = {
		word: m.word.slice(0, L.word),
		expectedForm: m.expectedForm.slice(0, L.expectedForm),
		givenAnswer: m.givenAnswer.slice(0, L.givenAnswer),
		case: m.case.slice(0, L.case),
		number: m.number.slice(0, L.number)
	};
	if (typeof m.sentence === 'string') entry.sentence = m.sentence.slice(0, L.sentence);
	if (typeof m.drillType === 'string') entry.drillType = m.drillType.slice(0, L.drillType);
	if (typeof m.correctParadigm === 'string') {
		entry.correctParadigm = m.correctParadigm.slice(0, L.correctParadigm);
	}
	if (typeof m.userParadigm === 'string') {
		entry.userParadigm = m.userParadigm.slice(0, L.userParadigm);
	}
	if (typeof m.correctCase === 'string') entry.correctCase = m.correctCase.slice(0, L.correctCase);
	if (typeof m.userCase === 'string') entry.userCase = m.userCase.slice(0, L.userCase);
	else if (m.userCase === null) entry.userCase = null;
	if (typeof m.paradigmCorrect === 'boolean') entry.paradigmCorrect = m.paradigmCorrect;
	if (typeof m.caseCorrect === 'boolean') entry.caseCorrect = m.caseCorrect;
	else if (m.caseCorrect === null) entry.caseCorrect = null;
	if (typeof m.formCorrect === 'boolean') entry.formCorrect = m.formCorrect;
	if (typeof m.prompt === 'string') entry.prompt = m.prompt.slice(0, L.prompt);
	return entry;
}

/**
 * The newest valid mistake in `recentMistakes`, or null.
 *
 * At most one mistake is recorded per answer. Current clients send only what
 * they have not sent yet; older ones resend their whole recent list (up to 20)
 * with every answer, which used to be appended wholesale and filled the stored
 * list with repeats. The database function skips the entry when it is already
 * the last one stored, so a resent list adds nothing.
 */
function newestMistake(recentMistakes: unknown): AssignmentMistake | null {
	if (!Array.isArray(recentMistakes)) return null;
	for (let i = recentMistakes.length - 1; i >= 0 && i >= recentMistakes.length - 20; i--) {
		const parsed = parseMistake(recentMistakes[i]);
		if (parsed) return parsed;
	}
	return null;
}

export const GET: RequestHandler = async ({ locals, url }) => {
	const user = locals.user;
	if (!user) {
		return json({ error: 'Not authenticated' }, { status: 401 });
	}

	const assignmentId = url.searchParams.get('assignmentId');
	if (!assignmentId) {
		return json({ error: 'assignmentId query parameter is required' }, { status: 400 });
	}

	const result = await loadAssignmentConfig(locals.supabase, user.id, assignmentId);
	if (!result.ok) {
		return json({ error: result.error }, { status: result.status });
	}
	return json(result.config);
};

export const POST: RequestHandler = async ({ request, locals, url, platform }) => {
	const user = locals.user;
	if (!user) {
		return json({ error: 'Not authenticated' }, { status: 401 });
	}

	const origin = request.headers.get('origin');
	if (!origin || origin !== url.origin) {
		return json({ error: 'Forbidden: origin mismatch' }, { status: 403 });
	}

	const contentType = request.headers.get('content-type');
	if (!contentType || !contentType.includes('application/json')) {
		return json({ error: 'Content-Type must be application/json' }, { status: 400 });
	}

	const declaredLength = Number(request.headers.get('content-length') ?? '0');
	if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
		return json({ error: 'Request body too large' }, { status: 413 });
	}

	let body: unknown;
	try {
		const text = await request.text();
		// Each UTF-16 code unit is at least one byte, so this never under-counts.
		if (text.length > MAX_BODY_BYTES) {
			return json({ error: 'Request body too large' }, { status: 413 });
		}
		body = JSON.parse(text);
	} catch {
		return json({ error: 'Invalid JSON' }, { status: 400 });
	}

	if (!isRecord(body)) {
		return json({ error: 'Request body must be a JSON object' }, { status: 400 });
	}

	const assignmentId = body['assignmentId'];
	const correct = body['correct'];
	const caseKey = body['caseKey'];
	const numberKey = body['numberKey'];

	if (typeof assignmentId !== 'string' || assignmentId.length === 0) {
		return json({ error: 'assignmentId is required and must be a string' }, { status: 400 });
	}
	if (!UUID_PATTERN.test(assignmentId)) {
		return json({ error: 'Assignment not found' }, { status: 404 });
	}

	if (typeof correct !== 'boolean') {
		return json({ error: 'correct is required and must be a boolean' }, { status: 400 });
	}

	// Unknown keys are dropped rather than rejected: the answer still counts
	// toward the totals, it just is not attributed to a case.
	const validCaseKey = typeof caseKey === 'string' && VALID_CASE_KEYS.has(caseKey) ? caseKey : null;
	const validNumberKey =
		typeof numberKey === 'string' && VALID_NUMBER_KEYS.has(numberKey) ? numberKey : null;

	// One atomic call (migration 043): membership check, counters, per-case
	// scores, the mistake and completion, all under the row's lock.
	const { data: recorded, error: recordError } = await locals.supabase.rpc(
		'record_assignment_answer',
		{
			p_assignment_id: assignmentId,
			p_correct: correct,
			p_case_key: validCaseKey,
			p_number_key: validNumberKey,
			p_mistake: newestMistake(body['recentMistakes'])
		}
	);

	if (recordError) {
		switch (recordError.code) {
			case 'P0002':
				return json({ error: 'Assignment not found' }, { status: 404 });
			case '42501':
				return json({ error: 'You are not a member of this class' }, { status: 403 });
			case '28000':
				return json({ error: 'Not authenticated' }, { status: 401 });
			case '22023':
				return json({ error: 'Invalid request' }, { status: 400 });
			default:
				console.error('assignment-progress: record_assignment_answer failed', recordError);
				return json({ error: 'Failed to update assignment progress' }, { status: 500 });
		}
	}

	const result: unknown = recorded;
	if (
		!isRecord(result) ||
		typeof result.questions_attempted !== 'number' ||
		typeof result.questions_correct !== 'number'
	) {
		console.error('assignment-progress: unexpected record_assignment_answer result', result);
		return json({ error: 'Failed to update assignment progress' }, { status: 500 });
	}

	// If this answer completed the assignment for this student, the whole class
	// may now be done: check, and email the teacher, after the response.
	if (result.just_completed === true && typeof result.class_id === 'string') {
		const classId = result.class_id;
		runInBackground(platform, 'all-completed teacher notification', () =>
			notifyTeacherIfAllCompleted(url.origin, classId, assignmentId)
		);
	}

	// Flat response matching what the frontend expects
	return json({
		questions_attempted: result.questions_attempted,
		questions_correct: result.questions_correct,
		completed_at: typeof result.completed_at === 'string' ? result.completed_at : null
	});
};

/**
 * Emails the teacher once when every current student of the class has
 * completed the assignment, unless the teacher turned class emails off
 * (`profiles.teacher_email_updates`).
 *
 * `all_completed_notified` is what makes it once. It is claimed with a
 * conditional update just before sending, so two students finishing together
 * cannot both send, and released again if the send fails, so the flag only
 * stays set for an email that actually went out.
 */
async function notifyTeacherIfAllCompleted(
	siteOrigin: string,
	classId: string,
	assignmentId: string
): Promise<void> {
	const mailer = createMailer();
	const adminClient = createAdminClient();
	if (!mailer || !adminClient) return;

	const [assignmentResult, classResult, membersResult, progressResult] = await Promise.all([
		adminClient
			.from('assignments')
			.select('title, class_id, all_completed_notified')
			.eq('id', assignmentId)
			.maybeSingle(),
		adminClient.from('classes').select('name, teacher_id').eq('id', classId).maybeSingle(),
		adminClient.from('class_memberships').select('student_id').eq('class_id', classId),
		adminClient
			.from('assignment_progress')
			.select('student_id, questions_attempted, questions_correct, completed_at')
			.eq('assignment_id', assignmentId)
	]);

	const queryError =
		assignmentResult.error ?? classResult.error ?? membersResult.error ?? progressResult.error;
	if (queryError) {
		throw new Error(`could not load class completion state: ${queryError.message}`);
	}

	const assignment: unknown = assignmentResult.data;
	if (
		!isRecord(assignment) ||
		typeof assignment.title !== 'string' ||
		assignment.class_id !== classId ||
		assignment.all_completed_notified !== false
	) {
		return;
	}

	const classInfo: unknown = classResult.data;
	if (
		!isRecord(classInfo) ||
		typeof classInfo.name !== 'string' ||
		typeof classInfo.teacher_id !== 'string'
	) {
		return;
	}
	const teacherId = classInfo.teacher_id;

	const studentIds: string[] = [];
	for (const m of membersResult.data ?? []) {
		if (isRecord(m) && typeof m.student_id === 'string') studentIds.push(m.student_id);
	}
	if (studentIds.length === 0) return;

	const completed = new Map<string, { attempted: number; correct: number }>();
	for (const p of progressResult.data ?? []) {
		if (isRecord(p) && typeof p.student_id === 'string' && typeof p.completed_at === 'string') {
			completed.set(p.student_id, {
				attempted: typeof p.questions_attempted === 'number' ? p.questions_attempted : 0,
				correct: typeof p.questions_correct === 'number' ? p.questions_correct : 0
			});
		}
	}
	// Only the current roster counts; rows of students who left are ignored.
	if (!studentIds.every((id) => completed.has(id))) return;

	const [profileResult, emailById] = await Promise.all([
		adminClient.from('profiles').select('teacher_email_updates').eq('id', teacherId).maybeSingle(),
		resolveUserEmails(adminClient, [teacherId])
	]);
	if (profileResult.error) {
		throw new Error(`could not load teacher email preference: ${profileResult.error.message}`);
	}
	const teacherProfile: unknown = profileResult.data;
	if (isRecord(teacherProfile) && teacherProfile.teacher_email_updates === false) return;

	const teacherEmail = emailById.get(teacherId);
	if (!teacherEmail) {
		console.error(`assignment-progress: no email found for teacher ${teacherId}`);
		return;
	}

	let totalAccuracy = 0;
	for (const id of studentIds) {
		const row = completed.get(id);
		if (row && row.attempted > 0) totalAccuracy += (row.correct / row.attempted) * 100;
	}
	const avgAccuracy = Math.round(totalAccuracy / studentIds.length);

	const { data: claimed, error: claimError } = await adminClient
		.from('assignments')
		.update({ all_completed_notified: true })
		.eq('id', assignmentId)
		.eq('all_completed_notified', false)
		.select('id')
		.maybeSingle();
	if (claimError) {
		throw new Error(`could not claim the all-completed notification: ${claimError.message}`);
	}
	// No row: another request claimed it first.
	if (!isRecord(claimed)) return;

	const email = {
		fromAddress: mailer.fromAddress,
		teacherEmail,
		siteOrigin,
		classId,
		assignmentId,
		className: classInfo.name,
		assignmentTitle: assignment.title,
		studentCount: studentIds.length,
		avgAccuracy
	};
	// This runs once, when the last student finishes, so a failed send is
	// tried again here; nothing later would retry it. The wrap-up email after
	// the due date still reports the class if both attempts fail.
	const sent =
		(await sendAllCompletedEmail(mailer.resend, email)) ||
		(await sendAllCompletedEmail(mailer.resend, email));

	if (!sent) {
		await releaseNotificationClaim(adminClient, assignmentId);
	}
}

async function releaseNotificationClaim(
	adminClient: SupabaseClient,
	assignmentId: string
): Promise<void> {
	const { error } = await adminClient
		.from('assignments')
		.update({ all_completed_notified: false })
		.eq('id', assignmentId);
	if (error) {
		console.error(
			`assignment-progress: could not release the all-completed claim for ${assignmentId}`,
			error
		);
	}
}

interface AllCompletedEmail {
	fromAddress: string;
	teacherEmail: string;
	siteOrigin: string;
	classId: string;
	assignmentId: string;
	className: string;
	assignmentTitle: string;
	studentCount: number;
	avgAccuracy: number;
}

/** Returns whether Resend accepted the email. Every interpolated value is escaped. */
async function sendAllCompletedEmail(resend: Resend, email: AllCompletedEmail): Promise<boolean> {
	const assignmentLink = escapeHtml(
		`${email.siteOrigin}/classes/${encodeURIComponent(email.classId)}/assignments/${encodeURIComponent(email.assignmentId)}`
	);
	const profileLink = escapeHtml(`${email.siteOrigin}/profile`);
	const className = escapeHtml(email.className);
	const assignmentTitle = escapeHtml(email.assignmentTitle);
	const studentCount = escapeHtml(String(email.studentCount));
	const avgAccuracy = escapeHtml(String(email.avgAccuracy));

	try {
		const { error } = await resend.emails.send({
			from: email.fromAddress,
			to: [email.teacherEmail],
			subject: `All students completed: ${email.assignmentTitle} — ${email.className}`,
			html: `
				<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
					<h2>All Students Have Completed an Assignment!</h2>
					<p>Every student in <strong>${className}</strong> has finished <strong>${assignmentTitle}</strong>.</p>
					<table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
						<tr>
							<td style="padding: 8px 0; color: #6b7280;">Students</td>
							<td style="padding: 8px 0; font-weight: bold;">${studentCount}</td>
						</tr>
						<tr>
							<td style="padding: 8px 0; color: #6b7280;">Average Accuracy</td>
							<td style="padding: 8px 0; font-weight: bold;">${avgAccuracy}%</td>
						</tr>
					</table>
					<p>
						<a href="${assignmentLink}" style="display: inline-block; padding: 12px 24px; background-color: #4f46e5; color: white; text-decoration: none; border-radius: 8px;">
							View Assignment Details
						</a>
					</p>
					<p style="color: #6b7280; font-size: 14px;">Or copy and paste this link into your browser:</p>
					<p style="color: #6b7280; font-size: 14px;">${assignmentLink}</p>
					<p style="margin-top: 24px; font-size: 12px; color: #666;">
						<a href="${profileLink}" style="color: #666;">Manage email preferences</a> &middot;
						You're receiving this as the teacher of ${className}
					</p>
				</div>
			`
		});
		if (error) {
			console.error('assignment-progress: all-completed email was rejected', error);
			return false;
		}
		return true;
	} catch (err) {
		console.error('assignment-progress: all-completed email failed to send', err);
		return false;
	}
}
