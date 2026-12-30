import { get, writable } from 'svelte/store';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '$env/dynamic/public';
import { track } from './analytics';
import { isRecord } from '$lib/utils/is-record';
import { practiceDate } from '$lib/utils/practice-week';
import {
	clearBadges,
	loadBadgesFromSupabase,
	syncBadgesToSupabase
} from '$lib/engine/achievements';
import { isMissingFunctionError } from '$lib/engine/deck-progress';
import { progress, resetProgress } from '$lib/engine/progress';
import { mergeProgress } from '$lib/engine/progress-merge';
import { MAX_CELL_CLOCK_SKEW_MS, MAX_CELL_SCHEDULE_KEYS } from '$lib/engine/spacing';
import { progressSyncPayload } from '$lib/engine/sync-delta';
import { clearStreak, streak, type StreakData } from '$lib/engine/streak';
import type { Progress } from '$lib/types';
import { Browser } from '@capacitor/browser';
import { SignInWithApple } from '@capacitor-community/apple-sign-in';
import { dayLogs } from './days';
import { isNative } from './native';
import { scheduleBackup } from './persist';
import {
	addAnswer,
	mergeStreaks,
	parseDayCounts,
	parseRemoteProgress,
	parseRemoteStreak,
	pruneDayCounts,
	type DayCounts
} from './sync-merge';

/**
 * Optional sync with a sklonuj.com account. The app never needs it: with no
 * account signed in, nothing here touches the network. Signed in, the phone
 * and the account are merged (never overwritten) at launch, when the app
 * comes back to the front, after each review and on request.
 */

const ACCOUNT_KEY = 'sklonuj_app_account';
const COUNTS_KEY = 'sklonuj_app_practice_days';
const AUTH_STORAGE_KEY = 'sklonuj_app_auth';
const KEEP_COUNT_DAYS = 14;

export interface Account {
	/** Signed-in address, or null when the phone is on its own. */
	email: string | null;
	/** The account this phone's progress was last merged with. */
	userId: string | null;
	lastSyncedAt: number | null;
}

export type SyncStatus =
	| { state: 'idle' }
	| { state: 'syncing' }
	| { state: 'error'; message: string };

const NO_ACCOUNT: Account = { email: null, userId: null, lastSyncedAt: null };

function loadAccount(): Account {
	if (typeof localStorage === 'undefined') return { ...NO_ACCOUNT };
	try {
		const raw: unknown = JSON.parse(localStorage.getItem(ACCOUNT_KEY) ?? 'null');
		if (!isRecord(raw)) return { ...NO_ACCOUNT };
		return {
			email: typeof raw.email === 'string' ? raw.email : null,
			userId: typeof raw.userId === 'string' ? raw.userId : null,
			lastSyncedAt: typeof raw.lastSyncedAt === 'number' ? raw.lastSyncedAt : null
		};
	} catch {
		return { ...NO_ACCOUNT };
	}
}

export const account = writable<Account>(loadAccount());
export const syncStatus = writable<SyncStatus>({ state: 'idle' });

if (typeof localStorage !== 'undefined') {
	account.subscribe((value) => {
		try {
			localStorage.setItem(ACCOUNT_KEY, JSON.stringify(value));
		} catch {
			// Storage full: the session itself still lives in the auth client.
		}
	});
}

/** False in a build made without the website's public Supabase settings. */
export const syncAvailable = Boolean(env.PUBLIC_SUPABASE_URL && env.PUBLIC_SUPABASE_ANON_KEY);

let clientPromise: Promise<SupabaseClient> | null = null;

/** The client is loaded on first use, so an app with no account never loads it. */
function client(): Promise<SupabaseClient> {
	clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) => {
		const url = env.PUBLIC_SUPABASE_URL;
		const key = env.PUBLIC_SUPABASE_ANON_KEY;
		if (!url || !key) throw new Error('Sync is not set up in this build');
		return createClient(url, key, {
			auth: {
				persistSession: true,
				autoRefreshToken: true,
				detectSessionInUrl: false,
				// Google sign-in comes back with a one-time code, not tokens in a URL.
				flowType: 'pkce',
				storageKey: AUTH_STORAGE_KEY
			}
		});
	});
	return clientPromise;
}

// --- Practice-day counts ---------------------------------------------------
// The website files answers under its own "practice day" (not the phone's
// calendar day), and class dashboards and the leaderboard read those rows.

function loadCounts(): DayCounts {
	try {
		return parseDayCounts(JSON.parse(localStorage.getItem(COUNTS_KEY) ?? 'null'));
	} catch {
		return {};
	}
}

/** Call for every graded answer, signed in or not, so a later sign-in can upload it. */
export function countAnswer(correct: boolean, caseKey: string): void {
	const counts = loadCounts();
	const day = practiceDate();
	counts[day] = addAnswer(counts[day], correct, caseKey);
	try {
		localStorage.setItem(COUNTS_KEY, JSON.stringify(pruneDayCounts(counts, KEEP_COUNT_DAYS)));
	} catch {
		// Storage full: the day's count is lost, the progress itself is not.
	}
}

async function pushDayCounts(supabase: SupabaseClient): Promise<void> {
	const counts = loadCounts();
	const dates = Object.keys(counts);
	if (dates.length === 0) return;

	// The phone has its own row per day; the server adds it to the website's.
	const { error: rpcError } = await supabase.rpc('record_practice_sessions', {
		p_source: 'ios',
		p_sessions: Object.entries(counts).map(([date, count]) => ({
			session_date: date,
			questions_attempted: count.attempted,
			questions_correct: count.correct,
			case_scores: count.cases ?? {}
		}))
	});
	if (rpcError !== null && !isMissingFunctionError(rpcError)) throw new Error(rpcError.message);

	// Before migration 045 the phone uploads no counts at all: a day written
	// straight into the shared row would be taken for the website's and then
	// counted a second time. They wait here (14 days) for the function.
}

// --- The sync itself -------------------------------------------------------

function friendly(e: unknown): string {
	if (typeof navigator !== 'undefined' && !navigator.onLine) return 'You are offline.';
	const message = e instanceof Error ? e.message : '';
	if (/fetch|network|load failed/i.test(message)) return 'Could not reach sklonuj.com.';
	return message === '' ? 'Sync failed.' : message;
}

/**
 * The older way to store a sync, for a database without sync_progress: the
 * columns in one write, then the schedule through its own merge, which is
 * never written wholesale (migration 039).
 */
async function storeInSteps(
	supabase: SupabaseClient,
	userId: string,
	merged: Progress,
	mergedStreak: StreakData
): Promise<void> {
	const { error: writeError } = await supabase.from('user_progress').upsert(
		{
			user_id: userId,
			level: merged.level,
			case_scores: merged.caseScores,
			paradigm_scores: merged.paradigmScores,
			lemma_scores: merged.lemmaScores,
			last_session: merged.lastSession,
			longest_answer_streak: merged.longestStreak,
			current_streak: mergedStreak.currentStreak,
			longest_streak: mergedStreak.longestStreak,
			last_practice_date: mergedStreak.lastPracticeDate || null,
			updated_at: new Date().toISOString()
		},
		{ onConflict: 'user_id' }
	);
	if (writeError) throw new Error(writeError.message);

	const { error: cellError } = await supabase.rpc('merge_cell_schedule', {
		p_incoming: merged.cellSchedule,
		p_limit: MAX_CELL_SCHEDULE_KEYS,
		p_skew_ms: MAX_CELL_CLOCK_SKEW_MS
	});
	if (cellError) throw new Error(cellError.message);
}

let running: Promise<boolean> | null = null;

async function runSync(): Promise<boolean> {
	const supabase = await client();
	const { data: sessionData } = await supabase.auth.getSession();
	const user = sessionData.session?.user;
	if (!user) {
		// The session ran out (a password change, a long time away).
		account.update((a) => ({ ...a, email: null }));
		throw new Error('Signed out. Sign in again to keep syncing.');
	}

	// Progress from a different account must not be merged into this one: the
	// phone takes the new account's progress instead. Mirrors the website.
	const previous = get(account).userId;
	if (previous !== null && previous !== user.id) {
		resetProgress();
		clearStreak();
		clearBadges();
		dayLogs.set({});
		localStorage.removeItem(COUNTS_KEY);
		account.update((a) => ({ ...a, userId: user.id }));
	}

	const { data: row, error } = await supabase.from('user_progress').select('*').maybeSingle();
	if (error) throw new Error(error.message);

	// Merged and stored in one step, with no await in between, so an answer
	// given while the request was in flight is part of the merge.
	const remote = parseRemoteProgress(row);
	if (remote !== null) progress.update((local) => mergeProgress(local, remote));
	const merged = get(progress);

	const remoteStreak = parseRemoteStreak(row);
	if (remoteStreak !== null) streak.update((local) => mergeStreaks(local, remoteStreak));
	const mergedStreak = get(streak);

	// Stored as one merge under the row lock (sync_progress, migration 047),
	// carrying only what the row lacks. The website sends each change once, so
	// writing whole columns from here could undo an answer it synced after
	// the row was read.
	const delta = progressSyncPayload(merged, remote);
	const { error: mergeError } = await supabase.rpc('sync_progress', {
		p_progress: {
			level: delta.level,
			case_scores: delta.caseScores,
			paradigm_scores: delta.paradigmScores,
			lemma_scores: delta.lemmaScores,
			last_session: delta.lastSession,
			longest_answer_streak: delta.longestStreak
		},
		p_streak:
			mergedStreak.lastPracticeDate === ''
				? null
				: {
						current_streak: mergedStreak.currentStreak,
						longest_streak: mergedStreak.longestStreak,
						last_practice_date: mergedStreak.lastPracticeDate
					},
		p_cells: delta.cellSchedule,
		p_cell_limit: MAX_CELL_SCHEDULE_KEYS,
		p_skew_ms: MAX_CELL_CLOCK_SKEW_MS
	});
	if (mergeError !== null) {
		if (!isMissingFunctionError(mergeError)) throw new Error(mergeError.message);
		await storeInSteps(supabase, user.id, merged, mergedStreak);
	}

	// Achievements: merged both ways.
	// The phone's badges are this learner's own, so they are kept beside the
	// account's; a push follows only when the phone added one.
	const badgesInStep = await loadBadgesFromSupabase(supabase, user.id, {
		localIsOwnedByUser: true
	});
	if (!badgesInStep) await syncBadgesToSupabase(supabase);

	await pushDayCounts(supabase);

	account.set({
		email: user.email ?? get(account).email,
		userId: user.id,
		lastSyncedAt: Date.now()
	});
	scheduleBackup();
	return true;
}

/** Merge the phone with the account now. Resolves false if it could not. */
export function syncNow(): Promise<boolean> {
	if (!syncAvailable || get(account).email === null) return Promise.resolve(false);
	running ??= (async () => {
		syncStatus.set({ state: 'syncing' });
		try {
			await runSync();
			syncStatus.set({ state: 'idle' });
			return true;
		} catch (e: unknown) {
			syncStatus.set({ state: 'error', message: friendly(e) });
			return false;
		} finally {
			running = null;
		}
	})();
	return running;
}

/** Where a sign-in that leaves the app comes back to. */
const OAUTH_RETURN = 'com.sklonuj.app://auth';
/** The website finishes an email confirmation; the app then signs in. */
const CONFIRM_RETURN = 'https://sklonuj.com/auth/callback';
const APP_BUNDLE_ID = 'com.sklonuj.app';

/** Once a session exists: remember who, then merge. Null when it all worked. */
async function finishSignIn(
	email: string | null | undefined,
	method: 'email' | 'google' | 'apple'
): Promise<string | null> {
	track('signed_in', { method });
	account.update((a) => ({ ...a, email: email ?? a.email ?? 'Signed in' }));
	const ok = await syncNow();
	const status = get(syncStatus);
	return ok ? null : status.state === 'error' ? status.message : 'Sync failed.';
}

/** Returns null when signed in and synced, otherwise what went wrong. */
export async function signIn(email: string, password: string): Promise<string | null> {
	if (!syncAvailable) return 'Sync is not set up in this build.';
	try {
		const supabase = await client();
		const { data, error } = await supabase.auth.signInWithPassword({ email, password });
		if (error) {
			if (/invalid login/i.test(error.message)) {
				return 'That email and password do not match an account.';
			}
			if (/not confirmed/i.test(error.message)) {
				return 'Confirm your email first: open the link we sent you.';
			}
			return friendly(error);
		}
		return await finishSignIn(data.user.email ?? email, 'email');
	} catch (e: unknown) {
		return friendly(e);
	}
}

export type SignUpResult =
	| { state: 'signed-in' }
	/** The account exists once the link in the email is opened. */
	| { state: 'confirm-email' }
	| { state: 'failed'; message: string };

export async function signUp(email: string, password: string): Promise<SignUpResult> {
	if (!syncAvailable) return { state: 'failed', message: 'Sync is not set up in this build.' };
	try {
		const supabase = await client();
		const { data, error } = await supabase.auth.signUp({
			email,
			password,
			options: { emailRedirectTo: CONFIRM_RETURN }
		});
		if (error) return { state: 'failed', message: friendly(error) };
		if (data.session === null) return { state: 'confirm-email' };
		const failure = await finishSignIn(data.user?.email ?? email, 'email');
		return failure === null ? { state: 'signed-in' } : { state: 'failed', message: failure };
	} catch (e: unknown) {
		return { state: 'failed', message: friendly(e) };
	}
}

/**
 * Google signs in on Google's own page, in the system browser sheet (Google
 * refuses sign-in inside an app's web view). The page hands back to the app
 * through `com.sklonuj.app://auth`, which `completeOAuth` finishes.
 */
export async function signInWithGoogle(): Promise<string | null> {
	if (!syncAvailable) return 'Sync is not set up in this build.';
	try {
		const supabase = await client();
		const { data, error } = await supabase.auth.signInWithOAuth({
			provider: 'google',
			options: {
				redirectTo: isNative ? OAUTH_RETURN : `${window.location.origin}/account`,
				skipBrowserRedirect: true
			}
		});
		if (error) return friendly(error);
		if (isNative) await Browser.open({ url: data.url, presentationStyle: 'popover' });
		else window.location.assign(data.url);
		return null;
	} catch (e: unknown) {
		return friendly(e);
	}
}

/** True for a link that is the return leg of a sign-in. */
export function isOAuthReturn(url: string): boolean {
	return url.startsWith(OAUTH_RETURN) || /[?&]code=/.test(url);
}

/** Finish a sign-in that came back as a link. Null when signed in and synced. */
export async function completeOAuth(url: string): Promise<string | null> {
	try {
		const params = new URL(url).searchParams;
		if (isNative) await Browser.close().catch(() => {});
		const refused = params.get('error_description') ?? params.get('error');
		if (refused !== null) return refused;
		const code = params.get('code');
		if (code === null) return 'Sign-in did not finish.';
		const supabase = await client();
		const { data, error } = await supabase.auth.exchangeCodeForSession(code);
		if (error) return friendly(error);
		return await finishSignIn(data.user.email, 'google');
	} catch (e: unknown) {
		return friendly(e);
	}
}

function hex(bytes: Uint8Array): string {
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Apple's own sheet. Null when signed in, or when the learner closed the sheet. */
export async function signInWithApple(): Promise<string | null> {
	if (!syncAvailable) return 'Sync is not set up in this build.';
	if (!isNative) return 'Sign in with Apple works in the iPhone app.';
	try {
		// Apple is given the hash of a one-time value and Supabase the value
		// itself, so a token captured elsewhere cannot be replayed here.
		const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
		const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce));
		let token: string;
		try {
			const { response } = await SignInWithApple.authorize({
				clientId: APP_BUNDLE_ID,
				redirectURI: CONFIRM_RETURN,
				scopes: 'email name',
				nonce: hex(new Uint8Array(digest))
			});
			token = response.identityToken;
		} catch {
			// Closing the sheet is a decision, not an error to show.
			return null;
		}
		const supabase = await client();
		const { data, error } = await supabase.auth.signInWithIdToken({
			provider: 'apple',
			token,
			nonce
		});
		if (error) return friendly(error);
		return await finishSignIn(data.user?.email, 'apple');
	} catch (e: unknown) {
		return friendly(e);
	}
}

/** Stops syncing. Progress stays on the phone and in the account. */
export async function signOut(): Promise<void> {
	account.update((a) => ({ ...a, email: null }));
	syncStatus.set({ state: 'idle' });
	try {
		const supabase = await client();
		await supabase.auth.signOut({ scope: 'local' });
	} catch (e: unknown) {
		console.error('sign out failed', e);
	}
}

/**
 * Delete the account and everything stored under it on sklonuj.com
 * (migration 046). What is on the phone stays. Null when it is gone.
 */
export async function deleteAccount(): Promise<string | null> {
	try {
		const supabase = await client();
		const { error } = await supabase.rpc('delete_own_account');
		if (error) {
			return isMissingFunctionError(error)
				? 'Deleting is not available yet. Delete the account on sklonuj.com, under Profile.'
				: friendly(error);
		}
		await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
		// A later account is a new one: nothing here belongs to "another" account.
		account.set({ ...NO_ACCOUNT });
		syncStatus.set({ state: 'idle' });
		return null;
	} catch (e: unknown) {
		return friendly(e);
	}
}
