/**
 * Weekly practice summary cron endpoint.
 *
 * Invoked hourly by `.github/workflows/cron-weekly-summary.yml` (in practice
 * every few hours: GitHub delays scheduled runs). A user is due when one of
 * their preferred day + hour slots (stored in UTC) has started and has not
 * been answered by a send; a slot stays open for two more days, so a late
 * trigger or the daily limit delays a summary instead of dropping it. The
 * rules live in `./schedule.ts`.
 *
 * Two limits keep the volume inside the email provider's daily quota:
 *   - Only users who practised in the last 28 days (or signed up in that
 *     time) are written to. Everyone is opted in by default, so without this
 *     most of each run was "you didn't practise" to long-gone accounts.
 *   - At most `WEEKLY_SUMMARY_DAILY_LIMIT` summaries go out per rolling 24
 *     hours (default 60), most recently active users first; the rest are
 *     held for a later run.
 *
 * The limit is read before sending and only stamped after, so two runs at
 * once could both spend the same room. The workflow's `concurrency` group
 * runs them one at a time; keep it if the trigger ever moves.
 *
 * Sends a personalised summary via Resend with:
 *   - Total exercises completed this week
 *   - Overall accuracy
 *   - Weakest cases to focus on
 *   - Level-appropriate encouragement
 *
 * A user whose progress, sessions or address could not be read this run is
 * counted as failed and left unstamped, so a later run sends the real
 * summary — never a "you didn't practise this week" built from a failed
 * query. Emails go out through Resend's batch endpoint, 100 per request.
 */
import { json } from '@sveltejs/kit';
import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { env } from '$env/dynamic/public';
import { env as privateEnv } from '$env/dynamic/private';
import { buildUnsubscribeUrl } from '$lib/server/email-unsubscribe';
import { chunk, resolveUserEmails } from '$lib/server/auth-users';
import { escapeHtml } from '$lib/server/escape-html';
import { isRecord } from '$lib/utils/is-record';
import {
	IN_FILTER_CHUNK,
	fetchAllRows,
	sendKeyedEmailBatches,
	toRecordArray,
	type KeyedEmail
} from '../cron-helpers';
import {
	ACTIVE_WINDOW_DAYS,
	COOLDOWN_MS,
	DAILY_WINDOW_MS,
	applyDailyLimit,
	countSendsInWindow,
	dateDaysAgo,
	isRecentlyActive,
	isSummaryDue,
	openSlotWeekdays,
	parseDailyLimit,
	type RecentSend
} from './schedule';
import type { RequestHandler } from './$types';

interface EligibleUser {
	id: string;
	display_name: string | null;
	/** When the account was created, or null if the value could not be read. */
	createdAt: Date | null;
}

/** A due, active user with an address, ready to be ranked against the daily limit. */
interface Candidate {
	id: string;
	display_name: string | null;
	email: string;
	lastPracticeDate: string | null;
}

function parseDate(value: unknown): Date | null {
	if (typeof value !== 'string') return null;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

function isWeekdayList(value: unknown): value is number[] {
	return Array.isArray(value) && value.every((d) => typeof d === 'number');
}

interface ProgressRow {
	level: string;
	case_scores: Record<string, unknown>;
}

interface SessionRow {
	user_id: string;
	session_date: string;
	questions_attempted: number;
	questions_correct: number;
}

// Maps, not object literals: the keys looked up come from stored JSON, and a
// key such as "constructor" must not find something on Object.prototype.
const CASE_LABELS: ReadonlyMap<string, string> = new Map([
	['nom', 'Nominative'],
	['gen', 'Genitive'],
	['dat', 'Dative'],
	['acc', 'Accusative'],
	['voc', 'Vocative'],
	['loc', 'Locative'],
	['ins', 'Instrumental']
]);

const DEFAULT_ENCOURAGEMENT =
	"You're building a solid foundation — keep it up and you'll be ready for plural forms and more complex sentences soon!";

const LEVEL_ENCOURAGEMENT: ReadonlyMap<string, string> = new Map([
	['A1', DEFAULT_ENCOURAGEMENT],
	[
		'A2',
		"You're making great progress with plurals and harder vocabulary. Consistent practice at this stage really pays off!"
	],
	[
		'B1',
		"You're tackling advanced patterns now. A few more sessions and even native speakers will be impressed!"
	],
	[
		'B2',
		"You're at an advanced level — regular practice will help you master even the trickiest exceptions."
	]
]);

function computeWeeklyStats(sessions: SessionRow[]) {
	let totalAttempts = 0;
	let totalCorrect = 0;
	for (const s of sessions) {
		totalAttempts += s.questions_attempted;
		totalCorrect += s.questions_correct;
	}
	return {
		totalAttempts,
		overallAccuracy: totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : 0
	};
}

/** The (at most two) known cases with the lowest accuracy, as display labels. */
function computeWeakestCases(caseScores: Record<string, unknown>): string[] {
	const aggregated = new Map<string, { attempts: number; correct: number }>();

	for (const [key, score] of Object.entries(caseScores)) {
		if (!isRecord(score)) continue;
		const { attempts, correct } = score;
		if (typeof attempts !== 'number' || typeof correct !== 'number') continue;
		// Keys are `<case>` or `<case>_<number>`; anything else is not a case.
		const label = CASE_LABELS.get(key.split('_')[0]);
		if (label === undefined) continue;
		const total = aggregated.get(label) ?? { attempts: 0, correct: 0 };
		total.attempts += attempts;
		total.correct += correct;
		aggregated.set(label, total);
	}

	return Array.from(aggregated.entries())
		.filter(([, v]) => v.attempts >= 3)
		.sort(([, a], [, b]) => a.correct / a.attempts - b.correct / b.attempts)
		.slice(0, 2)
		.map(([label]) => label);
}

/**
 * `name` is user-supplied and escaped here; `weakestCases` are labels from
 * `CASE_LABELS`; the URLs are built by this server.
 */
function buildEmailHtml(
	name: string,
	weeklyStats: { totalAttempts: number; overallAccuracy: number },
	weakestCases: string[],
	level: string,
	siteOrigin: string,
	unsubscribeUrl: string
): string {
	const encouragement = LEVEL_ENCOURAGEMENT.get(level) ?? DEFAULT_ENCOURAGEMENT;

	const statsSection =
		weeklyStats.totalAttempts > 0
			? `
				<p style="color:#5a5a5a;font-size:15px;line-height:1.6;">This week you completed <strong style="color:#0c0f00;">${weeklyStats.totalAttempts} exercises</strong> with an accuracy of <strong style="color:#0c0f00;">${weeklyStats.overallAccuracy}%</strong>.</p>
				${weakestCases.length > 0 ? `<p style="margin-top:8px;color:#5a5a5a;font-size:14px;">Suggested focus: <strong style="color:#0c0f00;">${weakestCases.map(escapeHtml).join(', ')}</strong></p>` : ''}
			`
			: `<p style="color:#5a5a5a;font-size:15px;line-height:1.6;">You didn&rsquo;t practice this week &mdash; no worries! Even a quick 5-minute session helps keep your Czech sharp.</p>`;

	return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#fbf6f3;font-family:system-ui,-apple-system,sans-serif;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fbf6f3;">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="520" cellpadding="0" cellspacing="0" style="max-width:520px;width:100%;">

	<!-- Header -->
	<tr><td style="padding:0 0 24px;text-align:center;">
		<span style="font-size:16px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase;color:#0c0f00;">SKLOŇUJ</span>
	</td></tr>

	<!-- Card -->
	<tr><td style="background:#ffffff;border:1px solid #e8e3e0;border-radius:16px;padding:32px;">
		<p style="margin:0 0 16px;font-size:18px;font-weight:600;color:#0c0f00;">Your weekly summary</p>
		<p style="margin:0 0 16px;color:#5a5a5a;font-size:15px;">Hi ${escapeHtml(name)},</p>
		${statsSection}
		<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;">
		<tr><td style="background:#fbf6f3;border-radius:10px;padding:14px 18px;">
			<p style="margin:0;color:#5a5a5a;font-size:14px;line-height:1.5;">💡 ${encouragement}</p>
		</td></tr>
		</table>
		<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:24px;">
		<tr><td style="background:#0c0f00;border-radius:10px;">
			<a href="${escapeHtml(siteOrigin)}" style="display:inline-block;padding:12px 28px;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;">Practice now</a>
		</td></tr>
		</table>
	</td></tr>

	<!-- Footer -->
	<tr><td style="padding:24px 0 0;text-align:center;">
		<p style="margin:0;font-size:12px;color:#949494;line-height:1.5;">
			<a href="${escapeHtml(siteOrigin)}/profile" style="color:#949494;text-decoration:underline;">Manage preferences</a>
			&nbsp;&middot;&nbsp;
			<a href="${escapeHtml(unsubscribeUrl)}" style="color:#949494;text-decoration:underline;">Unsubscribe</a>
		</p>
	</td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;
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

	const resendApiKey = privateEnv.RESEND_API_KEY;
	if (!resendApiKey) {
		return json({ error: 'Email service is not configured' }, { status: 500 });
	}

	const adminClient = createClient(supabaseUrl, serviceRoleKey);
	const resend = new Resend(resendApiKey);
	const fromAddress = privateEnv.RESEND_FROM_EMAIL ?? 'Sklonuj <noreply@sklonuj.com>';

	const now = new Date();
	const currentDayUtc = now.getUTCDay(); // 0 = Sunday
	const currentHourUtc = now.getUTCHours();
	const cooldownStart = new Date(now.getTime() - COOLDOWN_MS);
	const dailyLimit = parseDailyLimit(privateEnv.WEEKLY_SUMMARY_DAILY_LIMIT);

	// Users with a slot that may still be open (today or a catch-up day) and
	// no send inside the cooldown. Whether a slot really is due depends on its
	// hour and the last send, which `isSummaryDue` settles per user.
	let profiles: EligibleUser[];
	try {
		const rows = await fetchAllRows('profiles', (from, to) =>
			adminClient
				.from('profiles')
				.select(
					'id, display_name, reminder_days, reminder_hour_utc, last_weekly_email_at, created_at'
				)
				.eq('email_reminders', true)
				.overlaps('reminder_days', openSlotWeekdays(now))
				.or(`last_weekly_email_at.is.null,last_weekly_email_at.lt.${cooldownStart.toISOString()}`)
				.order('id')
				.range(from, to)
		);
		profiles = [];
		for (const p of rows) {
			if (typeof p.id !== 'string') continue;
			if (typeof p.display_name !== 'string' && p.display_name !== null) continue;
			if (!isWeekdayList(p.reminder_days) || typeof p.reminder_hour_utc !== 'number') continue;
			const createdAt = parseDate(p.created_at);
			const due = isSummaryDue(
				{
					reminderDays: p.reminder_days,
					reminderHourUtc: p.reminder_hour_utc,
					lastSentAt: parseDate(p.last_weekly_email_at),
					createdAt
				},
				now
			);
			if (!due) continue;
			profiles.push({ id: p.id, display_name: p.display_name, createdAt });
		}
	} catch (err: unknown) {
		console.error('weekly-summary: failed to query profiles', err);
		return json({ error: 'Failed to query profiles' }, { status: 500 });
	}

	if (profiles.length === 0) {
		console.log(
			`weekly-summary: day=${currentDayUtc} hour=${currentHourUtc} eligible=0 (no users matched filter)`
		);
		return json({
			ok: true,
			eligible: 0,
			sent: 0,
			failed: 0,
			without_email: 0,
			skipped_inactive: 0,
			held_for_daily_limit: 0
		});
	}

	const weekStartStr = dateDaysAgo(now, 7);
	const activeSinceStr = dateDaysAgo(now, ACTIVE_WINDOW_DAYS);

	// Practice days over the active window, a chunk of users at a time: the
	// last seven days are the summary, the whole window says who is still
	// active. If a read fails for a chunk, its users are set aside: an empty
	// result from a failed query looks exactly like "didn't practise", and
	// must be neither emailed as that nor counted as inactive.
	const sessionsByUser = new Map<string, SessionRow[]>();
	const unreadableUsers = new Set<string>();

	for (const ids of chunk(
		profiles.map((p) => p.id),
		IN_FILTER_CHUNK
	)) {
		try {
			// Up to a row per user per day: page past the 1,000-row cap.
			const sessionRows = await fetchAllRows('practice_sessions', (from, to) =>
				adminClient
					.from('practice_sessions')
					.select('user_id, session_date, questions_attempted, questions_correct')
					.in('user_id', ids)
					.gte('session_date', activeSinceStr)
					.order('user_id')
					.order('session_date')
					.range(from, to)
			);
			for (const r of sessionRows) {
				if (
					typeof r.user_id !== 'string' ||
					typeof r.session_date !== 'string' ||
					typeof r.questions_attempted !== 'number' ||
					typeof r.questions_correct !== 'number'
				) {
					continue;
				}
				const existing = sessionsByUser.get(r.user_id) ?? [];
				existing.push({
					user_id: r.user_id,
					session_date: r.session_date,
					questions_attempted: r.questions_attempted,
					questions_correct: r.questions_correct
				});
				sessionsByUser.set(r.user_id, existing);
			}
		} catch (err: unknown) {
			console.error(
				`weekly-summary: failed to query practice_sessions for ${ids.length} users`,
				err
			);
			for (const id of ids) unreadableUsers.add(id);
		}
	}

	/** The latest practice day inside the active window, or null. Rows arrive oldest first. */
	const lastPracticeDate = (userId: string): string | null =>
		sessionsByUser.get(userId)?.at(-1)?.session_date ?? null;

	// Drop users who have gone quiet. They are not stamped: the day they
	// practise again while a slot is open, they are due again.
	const readableProfiles = profiles.filter((p) => !unreadableUsers.has(p.id));
	const activeProfiles = readableProfiles.filter((p) =>
		isRecentlyActive(lastPracticeDate(p.id), p.createdAt, now)
	);
	const skippedInactive = readableProfiles.length - activeProfiles.length;

	// Email addresses for exactly the users who can be sent a summary. The
	// lookup leaves out ids it could not resolve; when it resolves nobody, or
	// throws, it failed and the whole run is retried.
	let emailByUser: Map<string, string>;
	try {
		emailByUser = await resolveUserEmails(
			adminClient,
			activeProfiles.map((p) => p.id)
		);
	} catch (err: unknown) {
		console.error('weekly-summary: failed to resolve user emails', err);
		return json({ error: 'Failed to resolve user emails' }, { status: 500 });
	}
	if (activeProfiles.length > 0 && emailByUser.size === 0) {
		console.error(`weekly-summary: no email resolved for ${activeProfiles.length} users`);
		return json({ error: 'Failed to resolve user emails' }, { status: 500 });
	}

	const candidates: Candidate[] = [];
	let withoutEmail = 0;
	for (const profile of activeProfiles) {
		const email = emailByUser.get(profile.id);
		if (!email) {
			withoutEmail++;
			continue;
		}
		candidates.push({
			id: profile.id,
			display_name: profile.display_name,
			email,
			lastPracticeDate: lastPracticeDate(profile.id)
		});
	}

	// The daily limit, counted from the summaries stamped in the last 24 hours.
	// Without a count the run cannot know how much room is left, so it stops
	// rather than risk the account's whole daily quota.
	let sentInWindow = 0;
	if (candidates.length > 0) {
		const windowStart = new Date(now.getTime() - DAILY_WINDOW_MS).toISOString();
		try {
			const rows = await fetchAllRows('profiles', (from, to) =>
				adminClient
					.from('profiles')
					.select('id, reminder_days, last_weekly_email_at')
					.gt('last_weekly_email_at', windowStart)
					.order('id')
					.range(from, to)
			);
			const recent: RecentSend[] = [];
			for (const r of rows) {
				const sentAt = parseDate(r.last_weekly_email_at);
				if (sentAt === null) continue;
				// An unreadable schedule is counted as one that can repeat.
				const reminderDayCount = isWeekdayList(r.reminder_days) ? r.reminder_days.length : 7;
				recent.push({ sentAt, reminderDayCount });
			}
			sentInWindow = countSendsInWindow(recent, now);
		} catch (err: unknown) {
			console.error('weekly-summary: failed to count recent sends', err);
			return json({ error: 'Failed to count recent sends' }, { status: 500 });
		}
	}
	const { send, held } = applyDailyLimit(candidates, dailyLimit, sentInWindow);
	if (held.length > 0) {
		console.warn(
			`weekly-summary: daily limit of ${dailyLimit} reached (${sentInWindow} sent in the last 24h); holding ${held.length} summaries for a later run`
		);
	}

	// Level and case scores, for the users being sent to only. A failed read
	// sets its users aside like a failed session read does.
	const progressByUser = new Map<string, ProgressRow>();
	for (const ids of chunk(
		send.map((c) => c.id),
		IN_FILTER_CHUNK
	)) {
		// At most one row per user, so a chunk never needs paging.
		const { data, error } = await adminClient
			.from('user_progress')
			.select('user_id, level, case_scores')
			.in('user_id', ids);
		if (error) {
			console.error(`weekly-summary: failed to query user_progress for ${ids.length} users`, error);
			for (const id of ids) unreadableUsers.add(id);
			continue;
		}
		for (const r of toRecordArray(data)) {
			if (typeof r.user_id !== 'string' || typeof r.level !== 'string') continue;
			if (!isRecord(r.case_scores)) continue;
			progressByUser.set(r.user_id, { level: r.level, case_scores: r.case_scores });
		}
	}

	// Build one email per user, keyed by profile id.
	const queue: KeyedEmail[] = [];
	for (const candidate of send) {
		if (unreadableUsers.has(candidate.id)) continue;

		const progress = progressByUser.get(candidate.id);
		const weeklyStats = computeWeeklyStats(
			(sessionsByUser.get(candidate.id) ?? []).filter((s) => s.session_date >= weekStartStr)
		);
		const unsubscribeUrl = await buildUnsubscribeUrl(siteOrigin, candidate.id, cronSecret);

		queue.push({
			key: candidate.id,
			email: {
				from: fromAddress,
				to: [candidate.email],
				subject:
					weeklyStats.totalAttempts > 0
						? `Your weekly Skloňuj summary — ${weeklyStats.overallAccuracy}% accuracy`
						: 'Your weekly Skloňuj reminder — time to practice!',
				html: buildEmailHtml(
					candidate.display_name ?? 'there',
					weeklyStats,
					computeWeakestCases(progress?.case_scores ?? {}),
					progress?.level ?? 'A1',
					siteOrigin,
					unsubscribeUrl
				),
				headers: {
					'List-Unsubscribe': `<${unsubscribeUrl}>`,
					'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
				}
			}
		});
	}

	const outcome = await sendKeyedEmailBatches(resend, queue, 'weekly-summary');
	const sentProfileIds = queue.map((job) => job.key).filter((id) => !outcome.failedKeys.has(id));

	// Update last_weekly_email_at for everyone who was actually sent an email,
	// in one batched update (chunked to keep the `.in()` list URL-safe). The
	// stamp is also what the daily limit counts.
	for (const ids of chunk(sentProfileIds, IN_FILTER_CHUNK)) {
		const { error: stampError } = await adminClient
			.from('profiles')
			.update({ last_weekly_email_at: now.toISOString() })
			.in('id', ids);
		if (stampError) {
			console.error('weekly-summary: failed to update last_weekly_email_at', stampError);
		}
	}

	const failed = outcome.failed + unreadableUsers.size;
	console.log(
		`weekly-summary: day=${currentDayUtc} hour=${currentHourUtc} eligible=${profiles.length} sent=${outcome.sent} failed=${failed} unreadable=${unreadableUsers.size} without_email=${withoutEmail} skipped_inactive=${skippedInactive} held_for_daily_limit=${held.length}`
	);

	return json({
		ok: failed === 0,
		eligible: profiles.length,
		sent: outcome.sent,
		failed,
		without_email: withoutEmail,
		skipped_inactive: skippedInactive,
		held_for_daily_limit: held.length
	});
};
