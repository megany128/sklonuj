<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { slide } from 'svelte/transition';
	import { get } from 'svelte/store';
	import { getSupabaseBrowserClient } from '$lib/supabase';
	import { progress } from '$lib/engine/progress';
	import {
		clearLocalUserState,
		localDataOwner,
		markAccountHoldsLocalProgress,
		progressFromSavedRow,
		reconcileProgressForUser,
		reconcileProgressOnLoad
	} from '$lib/components/local-user-state';
	import {
		MAX_CELL_CLOCK_SKEW_MS,
		MAX_CELL_SCHEDULE_KEYS,
		sanitizeCellSchedule
	} from '$lib/engine/spacing';
	import {
		syncBadgesToSupabase,
		loadBadgesFromSupabase,
		recomputeProgressBasedBadges
	} from '$lib/engine/achievements';
	import { syncStreakToSupabase, loadStreakFromSupabase } from '$lib/engine/streak';
	import { syncMistakesToSupabase, loadMistakesFromSupabase } from '$lib/engine/mistakes';
	import { getGuestSessions, clearGuestSessions } from '$lib/engine/guest-sessions';
	import { isMissingFunctionError, syncDeckProgress } from '$lib/engine/deck-progress';
	import { progressSyncPayload } from '$lib/engine/sync-delta';
	import { syncProgressArgs } from './api/sync/sync-rules';
	import { clearGuestId } from '$lib/engine/guest-id';
	import { addPracticeDays } from '$lib/engine/achievements';
	import type { SupabaseClient } from '@supabase/supabase-js';
	import type { Progress, CaseScore, CellSchedule, Difficulty } from '$lib/types';
	import '../app.css';
	import { initPostHog } from '$lib/posthog';
	import posthog from '$lib/posthog';
	import { lingofableUrl } from '$lib/lingofable/links';
	import DisplayNamePromptModal from '$lib/components/ui/DisplayNamePromptModal.svelte';

	let { children } = $props();

	// Prompt logged-in users to set a display name when their profile row has
	// none. Skip on /auth (signup is mid-flow) and /profile (the page already
	// has a name editor — modal would just overlap it).
	let needsDisplayNamePrompt = $derived.by(() => {
		const u = page.data.user;
		if (!u) return false;
		const name = u.display_name;
		if (typeof name === 'string' && name.trim().length > 0) return false;
		const path = page.url.pathname;
		if (path.startsWith('/auth') || path.startsWith('/profile')) return false;
		return true;
	});

	/** Track the last merged user ID to prevent duplicate merge operations on repeated SIGNED_IN events. */
	let lastMergedUserId: string | null = null;
	/** Track the last user ID whose badges/streaks were synced, to dedupe across onMount and SIGNED_IN. */
	let badgeStreakSyncedUserId: string | null = null;
	/** In-flight badge/streak sync promise, so concurrent callers await the same work. */
	let badgeStreakSyncInFlight: Promise<void> | null = null;

	async function syncBadgesAndStreaks(
		client: ReturnType<typeof getSupabaseBrowserClient>,
		userId: string,
		localIsOwnedByUser: boolean
	): Promise<void> {
		if (badgeStreakSyncedUserId === userId) return;
		if (badgeStreakSyncInFlight) {
			await badgeStreakSyncInFlight;
			if (badgeStreakSyncedUserId === userId) return;
		}
		badgeStreakSyncInFlight = (async () => {
			try {
				// Each load below says whether the local copy now mirrors the
				// account's. When it does, pushing it straight back would rewrite
				// the same rows on every page load, so the push is only the
				// fallback for a load that got nothing.
				// `localIsOwnedByUser`: the local streak and badges are this learner's
				// (or a guest's being adopted) and are kept alongside the account's;
				// another account's leftovers were cleared before this ran.
				const opts = { localIsOwnedByUser };
				const badgesLoaded = await loadBadgesFromSupabase(client, userId, opts);
				// Backfill context-free badges (centurion, case_cracker, etc.) from
				// server-loaded progress so badges aren't lost when localStorage was
				// empty / cleared but progress lives on the server.
				const lastSession = get(progress).lastSession;
				const proxy = lastSession ? `${lastSession}T00:00:00.000Z` : undefined;
				recomputeProgressBasedBadges(client, proxy);
				if (!badgesLoaded) await syncBadgesToSupabase(client);
				if (!(await loadStreakFromSupabase(client, opts))) await syncStreakToSupabase(client);
				if (!(await loadMistakesFromSupabase(client, userId))) {
					await syncMistakesToSupabase(client, userId);
				}
				await syncDeckProgress(client);
				badgeStreakSyncedUserId = userId;
			} catch (err) {
				console.error('Error syncing badges/streaks:', err);
			} finally {
				badgeStreakSyncInFlight = null;
			}
		})();
		await badgeStreakSyncInFlight;
	}

	/**
	 * Upload guest-mode per-day session data captured before sign-up so the
	 * heatmap and streak reflect activity that happened while logged out.
	 * Clears the local cache after a successful POST.
	 */
	async function uploadGuestSessions(): Promise<string[]> {
		const sessions = getGuestSessions();
		if (sessions.length === 0) return [];
		try {
			const res = await fetch('/api/sync', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ sessions })
			});
			if (!res.ok) {
				console.error('Failed to upload guest sessions:', res.status);
				return [];
			}
			const dates = sessions.map((s) => s.sessionDate);
			clearGuestSessions();
			addPracticeDays(dates);
			// The same activity now lives under the user's own id, so retire the
			// guest identity: delete its leaderboard rows (cookie-keyed) and forget
			// the id so nothing is counted twice and a later sign-out starts fresh.
			try {
				const res = await fetch('/api/leaderboard/guest', { method: 'DELETE' });
				if (!res.ok) console.error('Failed to retire guest leaderboard rows:', res.status);
			} catch (err) {
				console.error('Error retiring guest leaderboard rows:', err);
			}
			clearGuestId();
			return dates;
		} catch (err) {
			console.error('Error uploading guest sessions:', err);
			return [];
		}
	}

	/**
	 * Pull recent `practice_sessions` dates from Supabase and merge into the
	 * local practice-days set so Week Warrior's day-streak check works for
	 * users whose history lives on the server (e.g. fresh device login).
	 */
	async function loadServerPracticeDays(client: SupabaseClient, userId: string): Promise<void> {
		try {
			const { data, error } = await client
				.from('practice_sessions')
				.select('session_date')
				.eq('user_id', userId)
				.order('session_date', { ascending: false })
				.limit(60);
			if (error) {
				console.error('Failed to load practice_sessions for streak:', error);
				return;
			}
			if (!Array.isArray(data)) return;
			const dates: string[] = [];
			for (const row of data) {
				if (!isRecord(row)) continue;
				const sessionDate = row.session_date;
				if (typeof sessionDate === 'string') {
					dates.push(sessionDate);
				}
			}
			addPracticeDays(dates);
		} catch (err) {
			console.error('Error loading server practice days:', err);
		}
	}

	/** Offline detection */
	let isOffline = $state(false);

	function isRecord(v: unknown): v is Record<string, unknown> {
		return typeof v === 'object' && v !== null && !Array.isArray(v);
	}

	const DIFFICULTY_SET: ReadonlySet<string> = new Set<string>(['A1', 'A2', 'B1', 'B2']);
	function isDifficulty(value: unknown): value is Difficulty {
		return typeof value === 'string' && DIFFICULTY_SET.has(value);
	}

	/** Validate that an unknown value is a Record<string, CaseScore>. */
	function isValidScoresRecord(value: unknown): value is Record<string, CaseScore> {
		if (!isRecord(value)) return false;
		for (const v of Object.values(value)) {
			if (
				!isRecord(v) ||
				!('attempts' in v) ||
				!('correct' in v) ||
				typeof v.attempts !== 'number' ||
				typeof v.correct !== 'number'
			) {
				return false;
			}
		}
		return true;
	}

	/** Safely parse remote Supabase row into a Progress object, returning null on invalid data. */
	function parseRemoteProgress(row: Record<string, unknown>): Progress | null {
		const level = row.level;
		if (!isDifficulty(level)) return null;

		const caseScores = row.case_scores ?? {};
		const paradigmScores = row.paradigm_scores ?? {};
		const lemmaScoresRaw = row.lemma_scores ?? {};
		const cellScheduleRaw = row.cell_schedule ?? {};
		const lastSession = row.last_session;
		const longestAnswerStreak = row.longest_answer_streak;

		if (!isValidScoresRecord(caseScores)) return null;
		if (!isValidScoresRecord(paradigmScores)) return null;
		const lemmaScores = isValidScoresRecord(lemmaScoresRaw) ? lemmaScoresRaw : {};
		// Per-entry: one bad cell must not blank the schedule that the login
		// merge then writes back over the remote row.
		const cellSchedule: CellSchedule = sanitizeCellSchedule(cellScheduleRaw);
		if (typeof row.user_id !== 'string') return null;

		return {
			level,
			caseScores,
			paradigmScores,
			lemmaScores,
			cellSchedule,
			lastSession: typeof lastSession === 'string' ? lastSession : '',
			longestStreak: typeof longestAnswerStreak === 'number' ? longestAnswerStreak : 0
		};
	}

	/**
	 * Merge local cells into the stored schedule per cell (the more recently
	 * attempted state wins) through merge_cell_schedule (migration 039). It
	 * runs under a row lock, so a sync from another tab or device can't
	 * overwrite what this one learned, and re-applies the same skew and size
	 * guards as /api/sync against the database clock. Failures are logged:
	 * the progress store's own debounced sync sends the schedule again.
	 */
	async function mergeRemoteCells(client: SupabaseClient, local: CellSchedule): Promise<void> {
		const { error } = await client.rpc('merge_cell_schedule', {
			p_incoming: local,
			p_limit: MAX_CELL_SCHEDULE_KEYS,
			p_skew_ms: MAX_CELL_CLOCK_SKEW_MS
		});
		if (error) {
			console.error('Failed to merge cell schedule; will retry on next sync:', error);
		}
	}

	/**
	 * Save a reconciled progress to the account's row. Only called when the
	 * reconcile produced something the row does not already hold, so an
	 * ordinary page load writes nothing. `known` is the row the reconcile
	 * started from, or null when the account has none yet.
	 *
	 * The save is a merge under the row lock (sync_progress, migration 047)
	 * of just the scores and cells the row lacks, never a write of whole
	 * columns: a device that is practising at this moment has synced answers
	 * since the row was read, and it sends each change only once, so
	 * overwriting them here would lose them.
	 */
	async function persistReconciledProgress(
		client: SupabaseClient,
		userId: string,
		merged: Progress,
		known: Progress | null
	): Promise<void> {
		const { error: mergeError } = await client.rpc(
			'sync_progress',
			syncProgressArgs(progressSyncPayload(merged, known), null, null)
		);
		if (!mergeError) {
			markAccountHoldsLocalProgress(userId);
			return;
		}
		if (!isMissingFunctionError(mergeError)) {
			console.error(
				'Failed to save reconciled progress; the next sync sends it again:',
				mergeError
			);
			return;
		}

		// A database without sync_progress: write the columns, then the cells
		// through their own locked merge.
		const row = {
			level: merged.level,
			case_scores: merged.caseScores,
			paradigm_scores: merged.paradigmScores,
			lemma_scores: merged.lemmaScores,
			last_session: merged.lastSession,
			longest_answer_streak: merged.longestStreak,
			updated_at: new Date().toISOString()
		};
		const { error } =
			known !== null
				? await client.from('user_progress').update(row).eq('user_id', userId)
				: await client
						.from('user_progress')
						.upsert({ user_id: userId, ...row }, { onConflict: 'user_id' });
		if (error) {
			console.error('Failed to save reconciled progress; the next sync sends it again:', error);
		} else {
			markAccountHoldsLocalProgress(userId);
		}
		await mergeRemoteCells(client, merged.cellSchedule ?? {});
	}

	/** Forget the previous learner on this device and in this component's own bookkeeping. */
	function forgetLocalUser(): void {
		lastMergedUserId = null;
		badgeStreakSyncedUserId = null;
		clearLocalUserState();
		posthog.reset();
	}

	// The server-provided user, as last seen. When it goes from one account to
	// none or to another (a sign-out or switch this tab learns of through its
	// data, not through an auth event), the local copy is the previous
	// learner's and must go before anything can merge it. `undefined` until
	// the first run, so a plain page load clears nothing here.
	let seenServerUserId: string | null | undefined = undefined;
	$effect(() => {
		const current = page.data.user?.id ?? null;
		const previous = seenServerUserId;
		seenServerUserId = current;
		if (previous === undefined || previous === null || previous === current) return;
		if (current !== null) {
			// The auth handler may already have reconciled the new account.
			if (lastMergedUserId !== current) forgetLocalUser();
			return;
		}
		// Prerendered pages carry no user in their data even for a signed-in
		// visitor, so "no user" is only believed once this browser has no
		// session either.
		void getSupabaseBrowserClient()
			.auth.getSession()
			.then(({ data }: { data: { session: unknown } }) => {
				if (data.session === null && seenServerUserId === null) forgetLocalUser();
			});
	});

	onMount(() => {
		initPostHog();

		// Offline detection
		isOffline = !navigator.onLine;
		const goOffline = () => (isOffline = true);
		const goOnline = () => (isOffline = false);
		window.addEventListener('offline', goOffline);
		window.addEventListener('online', goOnline);

		const pageData = page.data;
		const serverProgress = progressFromSavedRow(pageData.savedProgress);
		if (pageData.user && serverProgress) {
			const initSupabase = getSupabaseBrowserClient();
			const mergedUserId = pageData.user.id;

			// The one place local and account progress meet on a page load (the
			// home page asks for the same reconcile just before, for its first
			// question, and gets this outcome). Guest data is adopted, the
			// learner's own copy is reconciled, another account's is discarded.
			const outcome = reconcileProgressOnLoad(mergedUserId, serverProgress);
			// Most loads change nothing: skip the row update and the RPC then.
			if (outcome.needsWrite) {
				void persistReconciledProgress(
					initSupabase,
					mergedUserId,
					outcome.progress,
					serverProgress
				);
			}
			lastMergedUserId = mergedUserId;
			posthog.identify(mergedUserId);

			// Sync badges and streaks on initial page load for logged-in users.
			// Guarded by badgeStreakSyncedUserId so the SIGNED_IN auth handler
			// below doesn't race this path on a fresh sign-in.
			void syncBadgesAndStreaks(initSupabase, mergedUserId, outcome.localIsOwnedByUser);

			// Upload any guest-mode per-day session data captured before sign-up
			// (heatmap / streak fix) and seed the local practice-days set from
			// recent practice_sessions on the server.
			void (async () => {
				const userIdForSessions = pageData.user?.id;
				if (!userIdForSessions) return;
				await uploadGuestSessions();
				await loadServerPracticeDays(initSupabase, userIdForSessions);
			})();
		}

		const supabase = getSupabaseBrowserClient();

		// The user the server data was loaded for. Server loads are re-run only
		// when an auth event says someone else is signed in now (or no one):
		// INITIAL_SESSION for the same state and TOKEN_REFRESHED change nothing
		// the server would answer differently, and re-running every load on each
		// of them cost every guest page view a second leaderboard query.
		let loadedForUserId: string | null = pageData.user?.id ?? null;

		const {
			data: { subscription }
		} = supabase.auth.onAuthStateChange(
			async (_event: string, session: { user?: { id: string } } | null) => {
				const sessionUserId = session?.user?.id ?? null;
				const isSignIn =
					_event === 'SIGNED_IN' || (_event === 'INITIAL_SESSION' && sessionUserId !== null);
				// Only treat an explicit SIGNED_OUT as sign-out. INITIAL_SESSION
				// without a user fires on every guest page load and must NOT
				// clobber guest-mode localStorage progress.
				const isSignOut = _event === 'SIGNED_OUT';

				if (isSignIn && sessionUserId !== null && sessionUserId !== lastMergedUserId) {
					const userId = sessionUserId;
					try {
						const { data: remoteData, error: selectError } = await supabase
							.from('user_progress')
							.select('*')
							.maybeSingle();

						const remoteProgress =
							!selectError && isRecord(remoteData) ? parseRemoteProgress(remoteData) : null;
						// A row that could not be read or understood is never
						// overwritten from here; a missing row gets the local copy.
						const rowUnreadable =
							selectError !== null || (isRecord(remoteData) && remoteProgress === null);
						if (selectError) {
							console.error('Failed to fetch remote progress:', selectError);
						} else if (rowUnreadable) {
							console.error('Remote progress data has unexpected shape, skipping merge');
						}

						// Guest data is adopted (mergeProgress), the learner's own copy
						// reconciled, and data stamped with another account discarded
						// along with that account's streak, badges and mistakes.
						const outcome = reconcileProgressForUser(userId, remoteProgress);
						lastMergedUserId = userId;
						if (outcome.needsWrite && !rowUnreadable) {
							await persistReconciledProgress(supabase, userId, outcome.progress, remoteProgress);
						}

						posthog.identify(userId);

						// Sync badges and streaks with Supabase (merge local + remote).
						// Deduped against onMount's initial sync via badgeStreakSyncedUserId.
						await syncBadgesAndStreaks(supabase, userId, outcome.localIsOwnedByUser);

						// Upload guest-mode session data (heatmap accuracy) and seed
						// the local practice-days set so Week Warrior's day-streak
						// check works on a fresh device login.
						await uploadGuestSessions();
						await loadServerPracticeDays(supabase, userId);
					} catch (err) {
						console.error('Error during SIGNED_IN progress sync:', err);
					}
				}

				if (isSignOut) {
					forgetLocalUser();
				} else if (
					_event === 'INITIAL_SESSION' &&
					sessionUserId === null &&
					!page.data.user &&
					localDataOwner() !== null
				) {
					// Neither the server nor this client has a session, yet the local data is stamped with an account: its
					// owner signed out through the form (a full page load, so no
					// SIGNED_OUT ever fired here) or the session ran out. It must not
					// be left for the next person, nor be adopted as guest data.
					forgetLocalUser();
				}

				// Refresh server data only when who is signed in actually changed.
				// An INITIAL_SESSION without a user says nothing the server (which
				// read the cookie itself) does not already know.
				const tellsWhoIsSignedIn =
					_event === 'SIGNED_IN' ||
					_event === 'SIGNED_OUT' ||
					(_event === 'INITIAL_SESSION' && sessionUserId !== null);
				if (tellsWhoIsSignedIn && sessionUserId !== loadedForUserId) {
					loadedForUserId = sessionUserId;
					// Guard against the router not being ready during
					// INITIAL_SESSION, which fires in onMount.
					try {
						invalidateAll();
					} catch {
						// Router not yet initialized; safe to ignore.
					}
				}
			}
		);

		return () => {
			subscription.unsubscribe();
			window.removeEventListener('offline', goOffline);
			window.removeEventListener('online', goOnline);
		};
	});
</script>

<div class="flex min-h-screen flex-col">
	{#if isOffline}
		<div
			transition:slide={{ duration: 200 }}
			class="bg-warning-background px-4 py-2 text-center text-xs font-medium text-warning-text"
		>
			You're offline — practice still works, but progress won't sync or count toward assignments
		</div>
	{/if}
	<div class="flex-1">{@render children()}</div>

	<footer class="py-6 text-center text-xs text-darker-subtitle">
		<div class="flex items-center justify-center gap-3">
			<a href={resolve('/about')} class="transition-colors hover:text-text-default">About</a>
			<span aria-hidden="true">·</span>
			<a href={resolve('/contact')} class="transition-colors hover:text-text-default">Contact</a>
			<span aria-hidden="true">·</span>
			<a href={resolve('/privacy')} class="transition-colors hover:text-text-default"
				>Privacy Policy</a
			>
		</div>
		<div class="mt-1.5 font-medium">Skloňuj</div>
		<div class="mt-1.5">
			From the same maker:
			<!-- eslint-disable svelte/no-navigation-without-resolve -- an external link, built by lingofableUrl -->
			<a
				href={lingofableUrl('/czech-stories', 'footer')}
				target="_blank"
				rel="noopener"
				onclick={() => posthog.capture('lingofable_ad_clicked', { placement: 'footer' })}
				class="underline underline-offset-2 transition-colors hover:text-text-default"
				>Lingofable, stories in Czech</a
			>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		</div>
	</footer>
</div>

{#if needsDisplayNamePrompt}
	<DisplayNamePromptModal />
{/if}
