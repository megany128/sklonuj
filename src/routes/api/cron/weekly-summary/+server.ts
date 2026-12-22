/**
 * Weekly practice summary cron endpoint.
 *
 * Invoked hourly by `.github/workflows/cron-weekly-summary.yml`.
 * Finds users whose preferred reminder day + hour (stored in UTC) match
 * the current UTC day + hour, and who haven't received an email in the
 * last 6 days (guard against duplicate sends).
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
	BatchQueryError,
	IN_FILTER_CHUNK,
	fetchAllRows,
	sendKeyedEmailBatches,
	toRecordArray,
	type KeyedEmail
} from '../cron-helpers';
import type { RequestHandler } from './$types';

interface EligibleUser {
	id: string;
	display_name: string | null;
}

interface ProgressRow {
	level: string;
	case_scores: Record<string, unknown>;
}

interface SessionRow {
	user_id: string;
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
	// 20-hour cooldown supports daily-cadence users without double-sending
	// within the same UTC day. Long enough to skip the same-day catch-up window;
	// short enough that consecutive scheduled days both fire.
	const cooldownStart = new Date(now.getTime() - 20 * 60 * 60 * 1000);

	let profiles: EligibleUser[];
	try {
		const rows = await fetchAllRows('profiles', (from, to) =>
			adminClient
				.from('profiles')
				.select('id, display_name')
				.eq('email_reminders', true)
				.contains('reminder_days', [currentDayUtc])
				.lte('reminder_hour_utc', currentHourUtc)
				.or(`last_weekly_email_at.is.null,last_weekly_email_at.lt.${cooldownStart.toISOString()}`)
				.order('id')
				.range(from, to)
		);
		profiles = [];
		for (const p of rows) {
			if (typeof p.id !== 'string') continue;
			if (typeof p.display_name === 'string' || p.display_name === null) {
				profiles.push({ id: p.id, display_name: p.display_name });
			}
		}
	} catch (err: unknown) {
		console.error('weekly-summary: failed to query profiles', err);
		return json({ error: 'Failed to query profiles' }, { status: 500 });
	}

	if (profiles.length === 0) {
		console.log(
			`weekly-summary: day=${currentDayUtc} hour=${currentHourUtc} eligible=0 (no users matched filter)`
		);
		return json({ ok: true, eligible: 0, sent: 0, failed: 0 });
	}

	const weekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
	const weekStartStr = weekStart.toISOString().slice(0, 10);

	// Progress and this week's sessions, a chunk of users at a time. If either
	// read fails for a chunk, its users are set aside: an empty result from a
	// failed query looks exactly like "didn't practise", and must not be
	// emailed as that.
	const progressByUser = new Map<string, ProgressRow>();
	const sessionsByUser = new Map<string, SessionRow[]>();
	const unreadableUsers = new Set<string>();

	for (const ids of chunk(
		profiles.map((p) => p.id),
		IN_FILTER_CHUNK
	)) {
		try {
			const [progressResult, sessionRows] = await Promise.all([
				// At most one row per user, so a chunk never needs paging.
				adminClient.from('user_progress').select('user_id, level, case_scores').in('user_id', ids),
				// Up to eight rows per user: page past the 1,000-row cap.
				fetchAllRows('practice_sessions', (from, to) =>
					adminClient
						.from('practice_sessions')
						.select('user_id, questions_attempted, questions_correct')
						.in('user_id', ids)
						.gte('session_date', weekStartStr)
						.order('user_id')
						.order('session_date')
						.range(from, to)
				)
			]);
			if (progressResult.error) throw new BatchQueryError('user_progress', progressResult.error);

			for (const r of toRecordArray(progressResult.data)) {
				if (typeof r.user_id !== 'string' || typeof r.level !== 'string') continue;
				if (!isRecord(r.case_scores)) continue;
				progressByUser.set(r.user_id, { level: r.level, case_scores: r.case_scores });
			}
			for (const r of sessionRows) {
				if (
					typeof r.user_id !== 'string' ||
					typeof r.questions_attempted !== 'number' ||
					typeof r.questions_correct !== 'number'
				) {
					continue;
				}
				const existing = sessionsByUser.get(r.user_id) ?? [];
				existing.push({
					user_id: r.user_id,
					questions_attempted: r.questions_attempted,
					questions_correct: r.questions_correct
				});
				sessionsByUser.set(r.user_id, existing);
			}
		} catch (err: unknown) {
			const table = err instanceof BatchQueryError ? err.table : 'practice data';
			console.error(`weekly-summary: failed to query ${table} for ${ids.length} users`, err);
			for (const id of ids) unreadableUsers.add(id);
		}
	}

	const readableProfiles = profiles.filter((p) => !unreadableUsers.has(p.id));

	// Email addresses for exactly the users who can be sent a summary. The
	// lookup leaves out ids it could not resolve; when it resolves nobody, or
	// throws, it failed and the whole run is retried.
	let emailByUser: Map<string, string>;
	try {
		emailByUser = await resolveUserEmails(
			adminClient,
			readableProfiles.map((p) => p.id)
		);
	} catch (err: unknown) {
		console.error('weekly-summary: failed to resolve user emails', err);
		return json({ error: 'Failed to resolve user emails' }, { status: 500 });
	}
	if (readableProfiles.length > 0 && emailByUser.size === 0) {
		console.error(`weekly-summary: no email resolved for ${readableProfiles.length} users`);
		return json({ error: 'Failed to resolve user emails' }, { status: 500 });
	}

	// Build one email per user, keyed by profile id.
	const queue: KeyedEmail[] = [];
	let withoutEmail = 0;
	for (const profile of readableProfiles) {
		const userEmail = emailByUser.get(profile.id);
		if (!userEmail) {
			withoutEmail++;
			continue;
		}

		const progress = progressByUser.get(profile.id);
		const weeklyStats = computeWeeklyStats(sessionsByUser.get(profile.id) ?? []);
		const unsubscribeUrl = await buildUnsubscribeUrl(siteOrigin, profile.id, cronSecret);

		queue.push({
			key: profile.id,
			email: {
				from: fromAddress,
				to: [userEmail],
				subject:
					weeklyStats.totalAttempts > 0
						? `Your weekly Skloňuj summary — ${weeklyStats.overallAccuracy}% accuracy`
						: 'Your weekly Skloňuj reminder — time to practice!',
				html: buildEmailHtml(
					profile.display_name ?? 'there',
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
	// in one batched update (chunked to keep the `.in()` list URL-safe).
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
		`weekly-summary: day=${currentDayUtc} hour=${currentHourUtc} eligible=${profiles.length} sent=${outcome.sent} failed=${failed} unreadable=${unreadableUsers.size} without_email=${withoutEmail}`
	);

	return json({
		ok: failed === 0,
		eligible: profiles.length,
		sent: outcome.sent,
		failed,
		without_email: withoutEmail
	});
};
