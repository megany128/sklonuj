import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { createClient } from '@supabase/supabase-js';
import { env } from '$env/dynamic/public';
import { env as privateEnv } from '$env/dynamic/private';
import { isMissingRelationError } from '$lib/server/practice-sessions';
import type { Actions, PageServerLoad } from './$types';

interface ProfileData {
	display_name: string | null;
	created_at: string;
	email_reminders: boolean;
	reminder_days: number[];
	reminder_hour_utc: number;
	teacher_email_updates: boolean;
}

interface ScoreEntry {
	attempts: number;
	correct: number;
}

interface ProgressData {
	level: string;
	case_scores: Record<string, ScoreEntry>;
	paradigm_scores: Record<string, ScoreEntry>;
	last_session: string;
	longest_answer_streak: number;
}

interface SessionData {
	session_date: string;
	questions_attempted: number;
	questions_correct: number;
	case_scores: Record<string, { attempted: number; correct: number }> | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isProfileData(v: unknown): v is ProfileData {
	if (!isRecord(v)) return false;
	return (
		(typeof v.display_name === 'string' || v.display_name === null) &&
		typeof v.created_at === 'string' &&
		typeof v.email_reminders === 'boolean' &&
		Array.isArray(v.reminder_days) &&
		v.reminder_days.every((d) => typeof d === 'number') &&
		typeof v.reminder_hour_utc === 'number' &&
		typeof v.teacher_email_updates === 'boolean'
	);
}

function isProgressData(v: unknown): v is ProgressData {
	if (!isRecord(v)) return false;
	if (
		typeof v.level !== 'string' ||
		typeof v.case_scores !== 'object' ||
		v.case_scores === null ||
		typeof v.paradigm_scores !== 'object' ||
		v.paradigm_scores === null
	) {
		return false;
	}
	// last_session and longest_answer_streak are tolerated when missing so older
	// rows still validate; the caller normalises to safe defaults.
	if (v.last_session !== undefined && typeof v.last_session !== 'string') {
		return false;
	}
	if (v.longest_answer_streak !== undefined && typeof v.longest_answer_streak !== 'number') {
		return false;
	}
	return true;
}

function isSessionArray(v: unknown): v is SessionData[] {
	if (!Array.isArray(v)) return false;
	return v.every(
		(item) =>
			isRecord(item) &&
			typeof item.session_date === 'string' &&
			typeof item.questions_attempted === 'number' &&
			typeof item.questions_correct === 'number'
	);
}

export const load: PageServerLoad = async ({ locals }) => {
	const user = locals.user;
	if (!user) {
		return { profile: null, progress: null, sessions: [], isTeacher: false, loadError: null };
	}

	const supabase = locals.supabase;

	const sixMonthsAgo = Date.now() - 180 * 24 * 60 * 60 * 1000;
	const sixMonthsAgoStr = new Date(sixMonthsAgo).toISOString().slice(0, 10);

	const [profileResult, progressResult, sessionsResult, classCountResult] = await Promise.all([
		supabase
			.from('profiles')
			.select(
				'display_name, created_at, email_reminders, reminder_days, reminder_hour_utc, teacher_email_updates'
			)
			.eq('id', user.id)
			.maybeSingle(),
		supabase
			.from('user_progress')
			.select('level, case_scores, paradigm_scores, last_session, longest_answer_streak')
			.eq('user_id', user.id)
			.maybeSingle(),
		supabase
			.from('practice_sessions')
			.select('session_date, questions_attempted, questions_correct, case_scores')
			.eq('user_id', user.id)
			.gte('session_date', sixMonthsAgoStr)
			.order('session_date', { ascending: true }),
		supabase.from('classes').select('id', { head: true, count: 'exact' }).eq('teacher_id', user.id)
	]);

	const errors: string[] = [];

	if (profileResult.error) {
		errors.push(`Profile: ${profileResult.error.message}`);
	}
	if (progressResult.error) {
		errors.push(`Progress: ${progressResult.error.message}`);
	}
	if (sessionsResult.error) {
		errors.push(`Sessions: ${sessionsResult.error.message}`);
	}
	if (classCountResult.error) {
		errors.push(`Classes: ${classCountResult.error.message}`);
	}

	const profile = isProfileData(profileResult.data) ? profileResult.data : null;
	const rawProgress = isProgressData(progressResult.data) ? progressResult.data : null;
	const progress: ProgressData | null = rawProgress
		? {
				level: rawProgress.level,
				case_scores: rawProgress.case_scores,
				paradigm_scores: rawProgress.paradigm_scores,
				last_session: typeof rawProgress.last_session === 'string' ? rawProgress.last_session : '',
				longest_answer_streak:
					typeof rawProgress.longest_answer_streak === 'number'
						? rawProgress.longest_answer_streak
						: 0
			}
		: null;
	const rawSessions = isSessionArray(sessionsResult.data) ? sessionsResult.data : [];
	// Normalize case_scores for rows that predate the column
	const sessions = rawSessions.map((s) => {
		const cs = s.case_scores;
		const normalizedCs: Record<string, { attempted: number; correct: number }> =
			cs !== null ? cs : {};
		return { ...s, case_scores: normalizedCs };
	});

	const isTeacher = (classCountResult.count ?? 0) > 0;

	return {
		profile,
		progress,
		sessions,
		isTeacher,
		loadError: errors.length > 0 ? errors.join('; ') : null
	};
};

export const actions: Actions = {
	updateName: async ({ request, locals }) => {
		const user = locals.user;
		if (!user) return fail(401, { message: 'Not authenticated' });

		const formData = await request.formData();
		const raw = formData.get('display_name');
		const name = typeof raw === 'string' ? raw.trim().slice(0, 50) || null : null;

		const { error } = await locals.supabase
			.from('profiles')
			.update({ display_name: name })
			.eq('id', user.id);

		if (error) return fail(500, { message: 'Failed to update name' });

		return { success: true };
	},

	resetProgress: async ({ locals }) => {
		const user = locals.user;
		if (!user) return fail(401, { message: 'Not authenticated' });

		const supabaseUrl = env.PUBLIC_SUPABASE_URL;
		const serviceRoleKey = privateEnv.SUPABASE_SERVICE_ROLE_KEY;

		if (!supabaseUrl || !serviceRoleKey) {
			return fail(500, { message: 'Server configuration error' });
		}

		const adminClient = createClient(supabaseUrl, serviceRoleKey);

		// Reset progress first — if this fails, sessions are still intact
		const { error: progressError } = await adminClient
			.from('user_progress')
			.update({
				level: 'A1',
				case_scores: {},
				paradigm_scores: {},
				lemma_scores: {},
				cell_schedule: {},
				last_session: '',
				longest_answer_streak: 0,
				current_streak: 0,
				longest_streak: 0,
				last_practice_date: null
			})
			.eq('user_id', user.id);

		if (progressError) return fail(500, { message: 'Failed to reset progress' });

		// Delete the per-client counts first (migration 045): the day totals in
		// practice_sessions are their sum, and rows left here would bring the
		// old numbers back with the next upload. A database from before that
		// migration has no such table, which is fine.
		const { error: sourcesError } = await adminClient
			.from('practice_session_sources')
			.delete()
			.eq('user_id', user.id);

		if (sourcesError && !isMissingRelationError(sourcesError)) {
			return fail(500, { message: 'Failed to delete practice sessions' });
		}

		// Delete practice sessions (a trigger clears any per-client rows an
		// upload slipped in since the delete above)
		const { error: sessionsError } = await adminClient
			.from('practice_sessions')
			.delete()
			.eq('user_id', user.id);

		if (sessionsError) return fail(500, { message: 'Failed to delete practice sessions' });

		// Delete badges
		const { error: badgesError } = await adminClient
			.from('user_badges')
			.delete()
			.eq('user_id', user.id);

		if (badgesError) return fail(500, { message: 'Failed to delete badges' });

		// Delete mistakes
		const { error: mistakesError } = await adminClient
			.from('user_mistakes')
			.delete()
			.eq('user_id', user.id);

		if (mistakesError) return fail(500, { message: 'Failed to delete mistakes' });

		return { success: true };
	},

	updateEmailPreferences: async ({ request, locals }) => {
		const user = locals.user;
		if (!user) return fail(401, { message: 'Not authenticated' });

		const formData = await request.formData();
		const emailReminders = formData.get('email_reminders') === 'true';
		const reminderDaysRaw = formData.get('reminder_days');
		const reminderHourUtcRaw = Number(formData.get('reminder_hour_utc'));

		const parsedDays =
			typeof reminderDaysRaw === 'string'
				? reminderDaysRaw
						.split(',')
						.map((s) => s.trim())
						.filter((s) => s !== '')
						.map((s) => Number(s))
						.filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
				: [];
		const dedupedDays = Array.from(new Set(parsedDays)).sort((a, b) => a - b);
		const reminderDays = dedupedDays.length > 0 ? dedupedDays.slice(0, 7) : [1];

		const reminderHourUtc =
			Number.isInteger(reminderHourUtcRaw) && reminderHourUtcRaw >= 0 && reminderHourUtcRaw <= 23
				? reminderHourUtcRaw
				: 14;

		const update: {
			email_reminders: boolean;
			reminder_days: number[];
			reminder_day: number;
			reminder_hour_utc: number;
			teacher_email_updates?: boolean;
		} = {
			email_reminders: emailReminders,
			reminder_days: reminderDays,
			reminder_day: reminderDays[0],
			reminder_hour_utc: reminderHourUtc
		};

		// Only clobber the teacher opt-in flag when the form actually posts it —
		// forms rendered for non-teachers (and older cached forms) omit the field.
		const teacherEmailUpdatesRaw = formData.get('teacher_email_updates');
		if (teacherEmailUpdatesRaw !== null) {
			update.teacher_email_updates = teacherEmailUpdatesRaw === 'true';
		}

		const { error } = await locals.supabase.from('profiles').update(update).eq('id', user.id);

		if (error) return fail(500, { message: 'Failed to update email preferences' });

		return { success: true };
	},

	deleteAccount: async ({ locals }) => {
		const user = locals.user;
		if (!user) return fail(401, { message: 'Not authenticated' });

		const supabaseUrl = env.PUBLIC_SUPABASE_URL;
		const serviceRoleKey = privateEnv.SUPABASE_SERVICE_ROLE_KEY;

		if (!supabaseUrl || !serviceRoleKey) {
			return fail(500, { message: 'Server configuration error' });
		}

		// Use service role client to delete the user from auth
		// All related data (profiles, user_progress, user_settings, practice_sessions)
		// will be cascade-deleted via ON DELETE CASCADE foreign keys
		const adminClient = createClient(supabaseUrl, serviceRoleKey);
		const { error } = await adminClient.auth.admin.deleteUser(user.id);

		if (error) {
			console.error('Failed to delete user:', error.message);
			return fail(500, { message: 'Failed to delete account' });
		}

		// Sign out and clear auth cookies. signOut() may fail since the user
		// no longer exists, but we call it primarily to clear the local cookies
		// so they don't linger as invalid tokens on subsequent requests.
		const signOutResult = await locals.supabase.auth.signOut();
		if (signOutResult.error) {
			console.warn('signOut after deleteUser failed (expected):', signOutResult.error.message);
		}

		redirect(303, resolve('/'));
	}
};
