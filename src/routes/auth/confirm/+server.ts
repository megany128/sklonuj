import { redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { safeRedirectPath } from '$lib/server/safe-redirect';
import type { RequestHandler } from './$types';
import type { EmailOtpType } from '@supabase/supabase-js';

const EMAIL_OTP_TYPES: readonly EmailOtpType[] = [
	'signup',
	'invite',
	'magiclink',
	'recovery',
	'email_change',
	'email'
];

function toEmailOtpType(value: string | null): EmailOtpType | null {
	return EMAIL_OTP_TYPES.find((t) => t === value) ?? null;
}

export const GET: RequestHandler = async ({ url, locals }) => {
	const token_hash = url.searchParams.get('token_hash');
	const type = toEmailOtpType(url.searchParams.get('type'));

	if (!token_hash || !type) {
		redirect(303, `${resolve('/auth')}?error=missing_token`);
	}

	const { error } = await locals.supabase.auth.verifyOtp({ token_hash, type });

	if (error) {
		console.error('Email confirmation error:', error.message);
		redirect(303, `${resolve('/auth')}?error=${encodeURIComponent(error.message)}`);
	}

	if (type === 'recovery') {
		redirect(303, `${resolve('/auth')}?recovery=true`);
	}

	const returnTo = safeRedirectPath(url.searchParams.get('returnTo'), url.origin);
	if (returnTo !== null) {
		redirect(303, returnTo);
	}

	redirect(303, resolve('/'));
};
