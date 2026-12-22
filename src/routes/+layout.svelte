<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { slide } from 'svelte/transition';
	import { get } from 'svelte/store';
	import { getSupabaseBrowserClient } from '$lib/supabase';
	import { mergeProgress, loadProgressFromLocalStorage } from '$lib/engine/progress-merge';
	import { progress, STORAGE_USER_KEY, resetProgress } from '$lib/engine/progress';
	import {
		MAX_CELL_CLOCK_SKEW_MS,
		MAX_CELL_SCHEDULE_KEYS,
		sanitizeCellSchedule
	} from '$lib/engine/spacing';
	import {
		syncBadgesToSupabase,
		loadBadgesFromSupabase,
		recomputeProgressBasedBadges,
		clearBadges
	} from '$lib/engine/achievements';
	import { syncStreakToSupabase, loadStreakFromSupabase, clearStreak } from '$lib/engine/streak';
	import {
		syncMistakesToSupabase,
		loadMistakesFromSupabase,
		clearMistakes
	} from '$lib/engine/mistakes';
	import { getGuestSessions, clearGuestSessions } from '$lib/engine/guest-sessions';
	import { clearDeckProgress, syncDeckProgress } from '$lib/engine/deck-progress';
	import { clearGuestId } from '$lib/engine/guest-id';
	import { clearMasteryCelebrations } from '$lib/engine/mastery-celebrations';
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
		userId: string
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
				const badgesLoaded = await loadBadgesFromSupabase(client, userId);
				// Backfill context-free badges (centurion, case_cracker, etc.) from
				// server-loaded progress so badges aren't lost when localStorage was
				// empty / cleared but progress lives on the server.
				const lastSession = get(progress).lastSession;
				const proxy = lastSession ? `${lastSession}T00:00:00.000Z` : undefined;
				recomputeProgressBasedBadges(client, proxy);
				if (!badgesLoaded) await syncBadgesToSupabase(client);
				if (!(await loadStreakFromSupabase(client))) await syncStreakToSupabase(client);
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

	function clearProgress(): void {
		resetProgress();
		clearStreak();
		clearMistakes();
		clearBadges();
		clearMasteryCelebrations();
		clearDeckProgress();
	}

	onMount(() => {
		initPostHog();

		// Offline detection
		isOffline = !navigator.onLine;
		const goOffline = () => (isOffline = true);
		const goOnline = () => (isOffline = false);
		window.addEventListener('offline', goOffline);
		window.addEventListener('online', goOnline);

		const pageData = page.data;
		const spRaw = pageData.savedProgress;
		const spLevel = spRaw?.level;
		if (pageData.user && spRaw && isDifficulty(spLevel)) {
			const serverProgress: Progress = {
				level: spLevel,
				caseScores: spRaw.case_scores,
				paradigmScores: spRaw.paradigm_scores,
				lemmaScores: spRaw.lemma_scores ?? {},
				cellSchedule: spRaw.cell_schedule,
				lastSession: spRaw.last_session,
				longestStreak: spRaw.longest_answer_streak ?? 0
			};
			const localProgress = loadProgressFromLocalStorage();
			const storedUserId = localStorage.getItem(STORAGE_USER_KEY);
			const isOrphanedFromOtherUser =
				storedUserId !== null && storedUserId !== '' && storedUserId !== pageData.user.id;

			const initSupabase = getSupabaseBrowserClient();

			const mergedUserId = pageData.user.id;

			if (localProgress && hasAnyProgress(localProgress) && !isOrphanedFromOtherUser) {
				// Merge local guest progress with server progress
				const merged = mergeProgress(localProgress, serverProgress);
				progress.set(merged);
				// Persist the merged result back to Supabase so the guest-accumulated
				// case/paradigm scores are not lost on the next sign-in from another
				// device. The SIGNED_IN auth handler below is short-circuited by
				// lastMergedUserId, so this onMount branch must push the merge itself.
				// If the update fails, retry via upsert on the next drill result by
				// leaving the in-memory store dirty — the progress store's own
				// debounced sync will pick it up.
				void (async () => {
					const { error: mergeUpdateError } = await initSupabase
						.from('user_progress')
						.update({
							level: merged.level,
							case_scores: merged.caseScores,
							paradigm_scores: merged.paradigmScores,
							lemma_scores: merged.lemmaScores,
							last_session: merged.lastSession,
							longest_answer_streak: merged.longestStreak,
							updated_at: new Date().toISOString()
						})
						.eq('user_id', mergedUserId);
					await mergeRemoteCells(initSupabase, merged.cellSchedule);
					if (mergeUpdateError) {
						console.error(
							'Failed to persist merged guest progress; will retry on next sync:',
							mergeUpdateError
						);
						// Nudge the store so its debounced syncToSupabase re-flushes with the merge.
						progress.set(merged);
					}
				})();
			} else {
				progress.set(serverProgress);
				// Local data belongs to a different user — discard it so badges,
				// streaks, and mistakes from the previous account don't bleed into
				// this one. syncBadgesAndStreaks below will then load clean server
				// data (empty for a brand-new account).
				if (isOrphanedFromOtherUser) {
					clearStreak();
					clearMistakes();
					clearBadges();
					clearMasteryCelebrations();
					clearDeckProgress();
				}
			}
			localStorage.setItem(STORAGE_USER_KEY, pageData.user.id);
			lastMergedUserId = pageData.user.id;
			posthog.identify(pageData.user.id);

			// Sync badges and streaks on initial page load for logged-in users.
			// Guarded by badgeStreakSyncedUserId so the SIGNED_IN auth handler
			// below doesn't race this path on a fresh sign-in.
			void syncBadgesAndStreaks(initSupabase, pageData.user.id);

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

		const {
			data: { subscription }
		} = supabase.auth.onAuthStateChange(
			async (_event: string, session: { user?: { id: string } } | null) => {
				const isSignIn =
					_event === 'SIGNED_IN' || (_event === 'INITIAL_SESSION' && !!session?.user);
				// Only treat an explicit SIGNED_OUT as sign-out. INITIAL_SESSION
				// without a user fires on every guest page load and must NOT
				// clobber guest-mode localStorage progress.
				const isSignOut = _event === 'SIGNED_OUT';

				if (isSignIn) {
					const userId = session?.user?.id ?? '';
					if (!userId || userId === lastMergedUserId) return;

					try {
						const storedUserId = localStorage.getItem(STORAGE_USER_KEY);
						const localProgress = loadProgressFromLocalStorage();

						// If localStorage progress belongs to a different signed-in user,
						// discard it so the new account doesn't inherit someone else's stats.
						const isOrphanedFromOtherUser =
							storedUserId !== null && storedUserId !== '' && storedUserId !== userId;

						const usableLocalProgress =
							localProgress && hasAnyProgress(localProgress) && !isOrphanedFromOtherUser
								? localProgress
								: null;

						const { data: remoteData, error: selectError } = await supabase
							.from('user_progress')
							.select('*')
							.maybeSingle();

						if (selectError) {
							console.error('Failed to fetch remote progress:', selectError);
						} else if (usableLocalProgress && remoteData) {
							// Both local and remote exist — merge them
							const remoteProgress = isRecord(remoteData) ? parseRemoteProgress(remoteData) : null;

							if (remoteProgress) {
								const merged = mergeProgress(usableLocalProgress, remoteProgress);

								const { error: updateError } = await supabase
									.from('user_progress')
									.update({
										level: merged.level,
										case_scores: merged.caseScores,
										paradigm_scores: merged.paradigmScores,
										lemma_scores: merged.lemmaScores,
										last_session: merged.lastSession,
										longest_answer_streak: merged.longestStreak,
										updated_at: new Date().toISOString()
									})
									.eq('user_id', userId);
								await mergeRemoteCells(supabase, merged.cellSchedule);

								if (updateError) {
									console.error('Failed to update merged progress:', updateError);
								}

								progress.set(merged);
							} else {
								console.error('Remote progress data has unexpected shape, skipping merge');
							}
						} else if (usableLocalProgress) {
							// Guest progress exists but no remote row — upload it
							const { error: insertError } = await supabase.from('user_progress').upsert(
								{
									user_id: userId,
									level: usableLocalProgress.level,
									case_scores: usableLocalProgress.caseScores,
									paradigm_scores: usableLocalProgress.paradigmScores,
									lemma_scores: usableLocalProgress.lemmaScores,
									last_session: usableLocalProgress.lastSession,
									longest_answer_streak: usableLocalProgress.longestStreak,
									updated_at: new Date().toISOString()
								},
								{ onConflict: 'user_id' }
							);

							if (insertError) {
								console.error('Failed to upload local progress:', insertError);
							}
							// The row exists from the auth trigger even before the upsert, so
							// the cells go through the same locked per-cell merge as every
							// other write rather than a wholesale column write.
							await mergeRemoteCells(supabase, usableLocalProgress.cellSchedule);

							progress.set(usableLocalProgress);
						} else if (remoteData) {
							// No usable local progress — load from Supabase
							const parsed = isRecord(remoteData) ? parseRemoteProgress(remoteData) : null;
							if (parsed) {
								progress.set(parsed);
							} else {
								console.error('Remote progress data has unexpected shape, using defaults');
								clearProgress();
							}
						} else {
							// New user, no local guest progress — start fresh
							clearProgress();
						}

						localStorage.setItem(STORAGE_USER_KEY, userId);
						lastMergedUserId = userId;
						posthog.identify(userId);

						// Sync badges and streaks with Supabase (merge local + remote).
						// Deduped against onMount's initial sync via badgeStreakSyncedUserId.
						await syncBadgesAndStreaks(supabase, userId);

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
					lastMergedUserId = null;
					badgeStreakSyncedUserId = null;
					localStorage.removeItem(STORAGE_USER_KEY);
					clearProgress();
					posthog.reset();
				}

				// Refresh server data (user session) — guard against router not
				// being ready during INITIAL_SESSION which fires in onMount.
				try {
					invalidateAll();
				} catch {
					// Router not yet initialized; safe to ignore.
				}
			}
		);

		return () => {
			subscription.unsubscribe();
			window.removeEventListener('offline', goOffline);
			window.removeEventListener('online', goOnline);
		};
	});

	function hasAnyProgress(p: {
		caseScores: Record<string, unknown>;
		paradigmScores?: Record<string, unknown>;
	}): boolean {
		return Object.keys(p.caseScores).length > 0;
	}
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
