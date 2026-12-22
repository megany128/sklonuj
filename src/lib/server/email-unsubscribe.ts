/**
 * Signed unsubscribe links for emails, and the handler behind them.
 *
 * Links are HMAC-signed with CRON_SECRET — the same secret that authenticates
 * the cron jobs that send the emails.
 */
import { createClient } from '@supabase/supabase-js';
import { env } from '$env/dynamic/public';
import { env as privateEnv } from '$env/dynamic/private';
import { escapeHtml } from './escape-html';

export const UNSUBSCRIBE_PATH = '/api/email/unsubscribe';

/**
 * Generate an HMAC-signed unsubscribe URL for a given user.
 */
export async function buildUnsubscribeUrl(
	siteOrigin: string,
	userId: string,
	secret: string
): Promise<string> {
	const sig = await hmacSign(secret, `unsubscribe:${userId}`);
	return `${siteOrigin}${UNSUBSCRIBE_PATH}?uid=${encodeURIComponent(userId)}&sig=${sig}`;
}

/**
 * Generate an HMAC-signed unsubscribe URL for teacher class-update emails.
 * Signs a `teacher`-scoped message so the link only disables
 * `teacher_email_updates`, not the regular practice reminders.
 */
export async function buildTeacherUnsubscribeUrl(
	siteOrigin: string,
	userId: string,
	secret: string
): Promise<string> {
	const sig = await hmacSign(secret, `unsubscribe:teacher:${userId}`);
	return `${siteOrigin}${UNSUBSCRIBE_PATH}?uid=${encodeURIComponent(userId)}&type=teacher&sig=${sig}`;
}

async function hmacSign(secret: string, message: string): Promise<string> {
	const encoder = new TextEncoder();
	const key = await crypto.subtle.importKey(
		'raw',
		encoder.encode(secret),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign']
	);
	const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
	return Array.from(new Uint8Array(signature))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

/** Compares two strings without stopping at the first difference. */
function timingSafeEqual(a: string, b: string): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) {
		diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return diff === 0;
}

function htmlResponse(status: number, html: string): Response {
	return new Response(html, {
		status,
		headers: {
			'Content-Type': 'text/html; charset=utf-8',
			'Cache-Control': 'no-store',
			'Referrer-Policy': 'no-referrer'
		}
	});
}

/** `title` and `message` are fixed strings from this module; `extraHtml` is markup. */
function renderPage(title: string, message: string, extraHtml = ''): string {
	return `<!DOCTYPE html>
<html lang="en">
<head>
	<meta charset="utf-8">
	<meta name="viewport" content="width=device-width, initial-scale=1">
	<meta name="robots" content="noindex">
	<title>${escapeHtml(title)} - Skloňuj</title>
	<style>
		body { font-family: system-ui, -apple-system, sans-serif; background: #fbf6f3; color: #5a5a5a; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 16px; }
		.card { background: #fff; border: 1px solid #e8e3e0; border-radius: 16px; padding: 32px; max-width: 400px; text-align: center; }
		h1 { color: #0c0f00; font-size: 18px; margin: 0 0 8px; }
		p { font-size: 14px; line-height: 1.5; margin: 0 0 16px; }
		a { color: #0c0f00; font-weight: 600; }
		form { margin: 0 0 16px; }
		button { background: #0c0f00; color: #fff; border: 0; border-radius: 10px; padding: 12px 28px; font-size: 14px; font-weight: 600; cursor: pointer; }
	</style>
</head>
<body>
	<div class="card">
		<h1>${escapeHtml(title)}</h1>
		<p>${escapeHtml(message)}</p>
		${extraHtml}
		<a href="/">Back to Skloňuj</a>
	</div>
</body>
</html>`;
}

const INVALID_LINK = 'This unsubscribe link is invalid or expired.';

/**
 * Handles a request for an unsubscribe link: `?uid=<user_id>&sig=<hmac>` and
 * an optional `type`:
 *   - no `type` — the sig covers `unsubscribe:<uid>`; turns off
 *     `email_reminders` (weekly practice reminders).
 *   - `type=teacher` — the sig covers `unsubscribe:teacher:<uid>`; turns off
 *     `teacher_email_updates` (assignment wrap-up emails).
 * Any other `type` is an invalid link.
 *
 * GET changes nothing: it checks the link and shows a page whose button POSTs
 * to the same URL. Mail scanners and link previewers follow every link in a
 * message, so a GET that unsubscribed would do so without the reader asking.
 * POST unsubscribes — both from that button and as the RFC 8058 one-click
 * request a mailbox provider sends for the `List-Unsubscribe-Post` header.
 */
export async function handleUnsubscribeRequest(
	method: 'GET' | 'POST',
	url: URL
): Promise<Response> {
	const uid = url.searchParams.get('uid');
	const sig = url.searchParams.get('sig');
	const type = url.searchParams.get('type');

	if (!uid || !sig) {
		return htmlResponse(
			400,
			renderPage('Invalid link', 'The unsubscribe link is missing parameters.')
		);
	}
	if (type !== null && type !== 'teacher') {
		return htmlResponse(400, renderPage('Invalid link', INVALID_LINK));
	}

	const secret = privateEnv.CRON_SECRET;
	if (!secret) {
		return htmlResponse(500, renderPage('Error', 'Server configuration error.'));
	}

	const isTeacher = type === 'teacher';
	const message = isTeacher ? `unsubscribe:teacher:${uid}` : `unsubscribe:${uid}`;
	if (!timingSafeEqual(sig, await hmacSign(secret, message))) {
		return htmlResponse(403, renderPage('Invalid link', INVALID_LINK));
	}

	const what = isTeacher ? 'class update emails for teachers' : 'weekly practice reminders';

	if (method === 'GET') {
		const action = `${UNSUBSCRIBE_PATH}?uid=${encodeURIComponent(uid)}${isTeacher ? '&type=teacher' : ''}&sig=${encodeURIComponent(sig)}`;
		return htmlResponse(
			200,
			renderPage(
				'Unsubscribe?',
				`Stop receiving ${what} from Skloňuj?`,
				`<form method="POST" action="${escapeHtml(action)}"><button type="submit">Unsubscribe</button></form>`
			)
		);
	}

	const supabaseUrl = env.PUBLIC_SUPABASE_URL;
	const serviceRoleKey = privateEnv.SUPABASE_SERVICE_ROLE_KEY;
	if (!supabaseUrl || !serviceRoleKey) {
		return htmlResponse(500, renderPage('Error', 'Server configuration error.'));
	}

	const adminClient = createClient(supabaseUrl, serviceRoleKey);
	const update = isTeacher ? { teacher_email_updates: false } : { email_reminders: false };
	const { error } = await adminClient.from('profiles').update(update).eq('id', uid);
	if (error) {
		console.error('unsubscribe: failed to update profile', error);
		return htmlResponse(
			500,
			renderPage(
				'Something went wrong',
				'We couldn’t update your email preferences. Please try again in a moment, or turn the emails off from your profile.'
			)
		);
	}

	return htmlResponse(
		200,
		renderPage(
			'Unsubscribed',
			`You’ve been unsubscribed from ${what}. You can re-enable them anytime from your profile.`
		)
	);
}
