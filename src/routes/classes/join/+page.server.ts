import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '../class-notify.server';
import type { Actions, PageServerLoad } from './$types';

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Class codes are exactly six characters (CHECK constraint, migration 005). */
const CODE_LENGTH = 6;

function normalizeCode(raw: string): string {
	return raw.trim().toUpperCase();
}

type ClassLookup =
	| { status: 'found'; id: string; name: string; teacherId: string; archived: boolean }
	| { status: 'not_found' }
	| { status: 'error' };

/**
 * Looks a class up by its code with the service role: RLS hides classes from
 * people who are not in them yet, and knowing the code is what entitles
 * someone to see the class's name and join it.
 */
async function findClassByCode(adminClient: SupabaseClient, code: string): Promise<ClassLookup> {
	const { data, error } = await adminClient
		.from('classes')
		.select('id, teacher_id, name, archived')
		.eq('class_code', code)
		.maybeSingle();

	if (error) {
		console.error('/classes/join: class lookup failed', error);
		return { status: 'error' };
	}
	const row: unknown = data;
	if (!isRecord(row) || typeof row.id !== 'string' || typeof row.teacher_id !== 'string') {
		return { status: 'not_found' };
	}
	return {
		status: 'found',
		id: row.id,
		name: typeof row.name === 'string' ? row.name : '',
		teacherId: row.teacher_id,
		archived: row.archived === true
	};
}

export const load: PageServerLoad = async ({ locals, url }) => {
	const user = locals.user;
	if (!user) {
		const returnTo = `/classes/join${url.search}`;
		redirect(303, `${resolve('/auth')}?returnTo=${encodeURIComponent(returnTo)}`);
	}
	const code = normalizeCode(url.searchParams.get('code') ?? '');

	// A link with a code (from an invitation email) asks for confirmation; it
	// never joins by itself. A GET must not change anything: link scanners and
	// prefetching follow links too, and an <img> on another site could otherwise
	// enrol a signed-in visitor in someone's class.
	if (code.length !== CODE_LENGTH) {
		return { code, pendingClass: null, codeMessage: null };
	}

	const adminClient = createAdminClient();
	if (!adminClient) {
		console.warn(
			'/classes/join: SUPABASE_SERVICE_ROLE_KEY or PUBLIC_SUPABASE_URL is not configured; joining a class is disabled'
		);
		return { code, pendingClass: null, codeMessage: null };
	}

	const found = await findClassByCode(adminClient, code);
	if (found.status === 'error') {
		return { code, pendingClass: null, codeMessage: null };
	}
	if (found.status === 'not_found') {
		return {
			code,
			pendingClass: null,
			codeMessage: 'No class found with that code. Please check and try again.'
		};
	}
	if (found.archived) {
		return { code, pendingClass: null, codeMessage: 'This class has been archived.' };
	}
	if (found.teacherId === user.id) {
		redirect(303, resolve(`/classes/${found.id}`));
	}

	const { data: existing, error: existingError } = await adminClient
		.from('class_memberships')
		.select('id')
		.eq('class_id', found.id)
		.eq('student_id', user.id)
		.maybeSingle();
	if (existingError) {
		console.error('/classes/join: membership lookup failed', existingError);
	} else if (isRecord(existing)) {
		redirect(303, resolve(`/classes/${found.id}`));
	}

	return { code, pendingClass: { name: found.name }, codeMessage: null };
};

export const actions: Actions = {
	default: async ({ request, locals }) => {
		const user = locals.user;
		if (!user) return fail(401, { message: 'Not authenticated' });

		const formData = await request.formData();
		const code = normalizeCode((formData.get('code') ?? '').toString());

		if (code.length !== CODE_LENGTH) {
			return fail(400, { message: 'Class code must be exactly 6 characters.', code });
		}

		const adminClient = createAdminClient();
		if (!adminClient) {
			return fail(500, { message: 'Server configuration error.', code });
		}

		const found = await findClassByCode(adminClient, code);
		if (found.status === 'error') {
			return fail(500, { message: 'Failed to look up class. Please try again.', code });
		}
		if (found.status === 'not_found') {
			return fail(404, {
				message: 'No class found with that code. Please check and try again.',
				code
			});
		}
		if (found.archived) {
			return fail(400, { message: 'This class has been archived.', code });
		}
		if (found.teacherId === user.id) {
			return fail(400, { message: 'You are the teacher of this class.', code });
		}

		// The membership is inserted with the service role, and only here, after
		// the code check. Students have no INSERT policy on class_memberships
		// (migration 043), so nobody can enrol by calling the REST API directly
		// with a class id they were never given a code for. `student_id` is always
		// the signed-in user.
		const { error: joinError } = await adminClient.from('class_memberships').insert({
			class_id: found.id,
			student_id: user.id
		});

		if (joinError) {
			// UNIQUE(class_id, student_id): already a member (possibly joined in another tab).
			if (joinError.code === '23505') {
				return fail(400, { message: 'You are already a member of this class.', code });
			}
			console.error('/classes/join: failed to insert membership', joinError);
			return fail(500, { message: 'Failed to join class. Please try again.', code });
		}

		// If there's a pending invitation for this user's email, mark it accepted
		// (invitations are stored lowercased). The student has joined either way.
		const [invitationResult, profileResult] = await Promise.all([
			user.email
				? adminClient
						.from('class_invitations')
						.update({ status: 'accepted' })
						.eq('class_id', found.id)
						.eq('email', user.email.toLowerCase())
						.eq('status', 'pending')
				: null,
			adminClient.from('profiles').select('display_name').eq('id', user.id).maybeSingle()
		]);
		if (invitationResult?.error) {
			console.error('/classes/join: failed to mark invitation accepted', invitationResult.error);
		}
		if (profileResult.error) {
			console.error('/classes/join: failed to load profile', profileResult.error);
		}

		const profileData: unknown = profileResult.data;
		const hasName =
			isRecord(profileData) &&
			typeof profileData.display_name === 'string' &&
			profileData.display_name.trim().length > 0;

		const redirectUrl = hasName
			? `${resolve('/classes')}?joined=${encodeURIComponent(found.name)}`
			: `${resolve('/classes')}?joined=${encodeURIComponent(found.name)}&needsName=true`;

		redirect(303, redirectUrl);
	}
};
