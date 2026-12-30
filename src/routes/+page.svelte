<script lang="ts">
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import Trophy from '@lucide/svelte/icons/trophy';
	import Flame from '@lucide/svelte/icons/flame';
	import Target from '@lucide/svelte/icons/target';
	import Brain from '@lucide/svelte/icons/brain';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import RefreshCcw from '@lucide/svelte/icons/refresh-ccw';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import Settings from '@lucide/svelte/icons/settings';
	import X from '@lucide/svelte/icons/x';
	import WhatsNewBanner from '$lib/components/ui/WhatsNewBanner.svelte';
	import {
		activeAnnouncement,
		dismissAnnouncement,
		type Announcement
	} from '$lib/engine/announcements';
	import NotebookText from '@lucide/svelte/icons/notebook-text';
	import Star from '@lucide/svelte/icons/star';
	import BadgeCheck from '@lucide/svelte/icons/badge-check';
	import ArrowUpCircle from '@lucide/svelte/icons/arrow-up-circle';
	import Confetti from '$lib/components/ui/Confetti.svelte';
	import { slide, fly, fade, scale } from 'svelte/transition';
	import { onMount, untrack } from 'svelte';
	import { dev } from '$app/environment';
	import { get } from 'svelte/store';
	import { afterNavigate, beforeNavigate, goto, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type {
		AdjectiveEntry,
		Case,
		ContentMode,
		AdjectiveGenderKey,
		Difficulty,
		DrillQuestion,
		DrillResult,
		DrillSettings,
		DrillType,
		FocusTopic,
		MultiStepQuestion,
		MultiStepResult,
		Number_,
		PronounEntry,
		Progress,
		WordEntry,
		WordMode,
		SentenceTemplate
	} from '$lib/types';
	import {
		ALL_ADJECTIVE_GENDER_KEYS,
		ALL_CASES,
		LEVEL_ORDER,
		ALL_DRILL_TYPES,
		CASE_LABELS,
		CASE_COLORS,
		CASE_HEX,
		CASE_INDEX,
		isCase,
		isParadigm
	} from '$lib/types';
	import {
		CHAPTER_STORAGE_KEY,
		chapterSelectionsEqual,
		isChapterSelection,
		parseChapterSelection,
		serializeChapterSelection,
		type ChapterSelection
	} from '$lib/engine/chapter-selection';

	import {
		loadWordBank,
		loadTemplates,
		generateFormProduction,
		generateCaseIdentification,
		generateSentenceDrill,
		generateMultiStepQuestion,
		getCandidates,
		pickWeightedTemplate,
		checkAnswer,
		weightedRandom,
		hasValidForm,
		canVocative,
		applyPrepositionVoicing,
		templateTakesWord,
		casesWithContent,
		lockedCasesForLevel,
		type CurriculumLevel
	} from '$lib/engine/drill';
	import {
		levelDefaultSettings,
		lockedContentForLevel,
		type GatedContent
	} from '$lib/engine/level-settings';
	import {
		progress,
		recordResult,
		recordMultiStepResult,
		setLevel,
		getAllCaseStrengths,
		getCombinedCaseStrength,
		pickWeightedCase,
		updateLongestStreak
	} from '$lib/engine/progress';
	import { hasMasteryCelebrated, markMasteryCelebrated } from '$lib/engine/mastery-celebrations';
	import {
		markAccountHoldsLocalProgress,
		onBeforeSignOut,
		onLocalUserStateCleared,
		progressFromSavedRow,
		reconcileProgressOnLoad,
		trackPendingSync
	} from '$lib/components/local-user-state';
	import {
		adjectiveCellsByCase,
		cachedPoolSize,
		nounCellsByCase,
		pronounCellsByCase
	} from '$lib/engine/cell-pools';
	import { filterParadigmNotes } from '$lib/utils/filter-paradigm-note';
	import { focusDef, focusFromSlug, focusUnlocked, templatesForFocus } from '$lib/engine/focus';
	import {
		demonstrativeLemmas,
		pickDeterminerQuestion,
		reviewDeterminerQuestion
	} from '$lib/engine/determiners';
	import {
		DECK_CELL_TARGET,
		deckCellKey,
		deckCompletion,
		deckProgress as savedDeckProgress,
		loadDeckProgress,
		recordDeckAnswer
	} from '$lib/engine/deck-progress';
	import { deckCells } from '$lib/engine/decks';
	import { deckSourceTemplates } from '$lib/engine/deck-sources';
	import {
		availableSteps,
		lessonStatus,
		STEP_TARGET,
		finishedIntro,
		loadLessonState,
		planLesson,
		saveIntro,
		stepCard,
		stepReached,
		type DeckIntroState,
		type LessonState,
		type LessonStep
	} from '$lib/engine/deck-lessons';
	import { pickPronounDeckQuestion } from '$lib/engine/pronoun-deck';
	import { loadDeckReturnChapter, saveDeckReturnChapter } from '$lib/engine/deck-return';
	import { declensionNoteForSlot } from '$lib/utils/declension-note-slot';
	import { paradigmRuleApplies } from '$lib/utils/paradigm-endings';
	import { capitalizeSentence } from '$lib/utils/sentence-case';
	import { getStreakForSync, recordPractice } from '$lib/engine/streak';
	import { progressSyncPayload } from '$lib/engine/sync-delta';
	import {
		loadPronounBank,
		loadPronounTemplates,
		generatePronounFormProduction,
		generatePronounSentenceDrill,
		hasBarePronounForm,
		getPronounCandidates,
		weightedRandomPronoun,
		makePlaceholderWord
	} from '$lib/engine/pronoun-drill';
	import {
		getAdjectiveCandidates,
		filterAdjectivesByTemplate,
		weightedRandomAdjective,
		loadAdjectiveTemplates,
		generateAdjectiveSentenceDrill,
		generateAdjectiveFormProduction,
		getAdjectiveGenderKey,
		getAdjectiveForm,
		getAllAdjectiveAcceptedForms,
		adjectiveMatchesNoun,
		nounTakesAdjectives,
		adjectiveAllowedInNumber
	} from '$lib/engine/adjective-drill';
	import {
		speak,
		isTTSAvailable,
		onCzechVoiceReady,
		warmUpVoices,
		loadAudioIndex,
		playCorrectSound,
		playStreakSound
	} from '$lib/audio';
	import { addMistake, getUniqueMistakeKeys } from '$lib/engine/mistakes';
	import { enqueueRetry, takeDueRetry, type RetryItem } from '$lib/engine/retry-queue';
	import type { LockedCase } from '$lib/components/case-pill-bar';
	import {
		createChapterWordIndex,
		GENERAL_WORDS_FROM_CHAPTER_INDEX,
		pickChapterPool,
		splitChapterPools,
		type ChapterPools
	} from '$lib/engine/chapter-words';
	import { recordGuestSessionActivity, getTodayGuestSession } from '$lib/engine/guest-sessions';
	import { getOrCreateGuestId } from '$lib/engine/guest-id';
	import { generateAlias } from '$lib/engine/leaderboard-alias';
	import paradigmsData from '$lib/data/paradigms.json';
	import curriculumData from '$lib/data/curriculum.json';

	import type { KzkChaptersConfig, KzkChapter } from '$lib/types';
	import kzkChaptersData from '$lib/data/kzk_chapters.json';

	import CasePillBar from '$lib/components/CasePillBar.svelte';
	import CasePillBarSkeleton from '$lib/components/CasePillBarSkeleton.svelte';
	import PracticeScopeSelector from '$lib/components/PracticeScopeSelector.svelte';
	import DrillSettings_ from '$lib/components/DrillSettings.svelte';
	import DrillCard from '$lib/components/DrillCard.svelte';
	import MultiStepCard from '$lib/components/MultiStepCard.svelte';
	import LearningCard from '$lib/components/LearningCard.svelte';
	import LingofableStoryCard from '$lib/components/LingofableStoryCard.svelte';
	import LingofableStrip from '$lib/components/LingofableStrip.svelte';
	import { storyForShowing, type LingofableStory } from '$lib/lingofable/stories';
	import {
		declineLingofable,
		hideStoryAd,
		loadStoryAdRecord,
		localDay,
		recordStoryAdShown,
		shouldShowStoryAd,
		storyAdDebugShowing
	} from '$lib/engine/story-ad';
	import {
		caseIntroCard,
		deckIntroCard,
		isStruggling,
		loadSeenCards,
		markCardSeen,
		struggleCard,
		struggleKey,
		withStruggleAnswer,
		type LearningCardModel,
		type Miss
	} from '$lib/engine/learning-cards';
	import { agreeingNoun } from '$lib/engine/agreeing-noun';
	import ReferenceSidebar from '$lib/components/ReferenceSidebar.svelte';

	import NavBar from '$lib/components/ui/NavBar.svelte';
	import MilestoneToast from '$lib/components/ui/MilestoneToast.svelte';
	import AuthModal from '$lib/components/ui/AuthModal.svelte';
	import GuidedTour from '$lib/components/ui/GuidedTour.svelte';
	import {
		checkAndAwardBadges,
		recordPracticeDay,
		type BadgeCheckContext
	} from '$lib/engine/achievements';
	import { getSupabaseBrowserClient } from '$lib/supabase';
	import LeaderboardBanner from '$lib/components/ui/LeaderboardBanner.svelte';

	const kzkChapters: KzkChaptersConfig = kzkChaptersData as KzkChaptersConfig;

	import { tweened } from 'svelte/motion';
	import { cubicOut } from 'svelte/easing';
	import posthog from '$lib/posthog';
	import { BADGE_ICONS, BADGE_COLORS } from '$lib/data/badge-icons';
	import type { Component } from 'svelte';
	import { practiceDate } from '$lib/utils/practice-week';

	let user = $derived(page.data.user);

	// Sync to Supabase via server API (browser client auth is unreliable).
	// Progress, today's session and deck totals travel in one request, sent at
	// most once per SYNC_INTERVAL_MS: every request wakes the whole database
	// stack, which on the smallest Supabase instance is paged out to disk, so
	// a request per answer was spending its disk budget. Whatever is pending
	// is flushed when the tab is hidden or closed and when the page is left.
	const SYNC_INTERVAL_MS = 10_000;
	let syncTimer: ReturnType<typeof setTimeout> | null = null;
	let progressDirty = false;
	let sessionDirty = false;
	/** Deck totals as last accepted by the server, so unchanged totals are not resent. */
	let syncedDeckJson: string | null = null;
	/**
	 * What the account is known to hold: its row as the server loaded it, then
	 * the progress of each sync the server accepted. Only what differs from it
	 * is sent (see progressSyncPayload); null sends everything.
	 */
	let accountProgress: Progress | null = null;
	/** Order of the sync `accountProgress` came from, so a late reply can't wind it back. */
	let accountProgressSeq = 0;
	let syncSeq = 0;
	/** Bumped when the queue is dropped: replies to older requests no longer count. */
	let syncGeneration = 0;

	// Browsers cap keepalive request bodies at 64 KiB and reject bigger ones
	// before they leave the page. A sync carries only what changed, so it is
	// far below that; the one that can pass it is a first upload of a large
	// guest history, which goes without keepalive rather than never at all.
	const KEEPALIVE_BODY_LIMIT = 60 * 1024;
	function fitsKeepalive(body: string): boolean {
		return new Blob([body]).size <= KEEPALIVE_BODY_LIMIT;
	}

	/**
	 * Send everything that changed since the last sync in one request. Past
	 * the keepalive cap the request may not survive an unload; the previous
	 * flush is at most SYNC_INTERVAL_MS old, and the next visit sends whatever
	 * the account's row still lacks, so that is an acceptable best effort.
	 */
	function flushSync(): void {
		if (syncTimer) {
			clearTimeout(syncTimer);
			syncTimer = null;
		}
		if (!user || (!progressDirty && !sessionDirty)) return;

		const payload: Record<string, unknown> = {};
		let deckJson: string | null = null;
		let sentSnapshot: Progress | null = null;
		if (progressDirty) {
			const current: Progress = get(progress);
			payload['progress'] = progressSyncPayload(current, accountProgress);
			sentSnapshot = current;
			const deck = loadDeckProgress();
			const json = JSON.stringify(deck);
			if (json !== syncedDeckJson) {
				payload['deckProgress'] = deck;
				deckJson = json;
			}
		}
		// The totals go out under the practice day they were counted on, which
		// after 05:00 UTC is no longer today's.
		const sessionDate = todayDate;
		if (sessionDirty) {
			payload['session'] = {
				sessionDate,
				questionsAttempted: todayAttempted,
				questionsCorrect: todayCorrect,
				caseScores: todayCaseScores
			};
		}
		// The day streak rides along: recordPractice only updates this device.
		const streakForSync = getStreakForSync();
		if (streakForSync !== null) payload['streak'] = streakForSync;
		const sentProgress = progressDirty;
		const sentSession = sessionDirty;
		progressDirty = false;
		sessionDirty = false;
		rollTodayCounters();

		const body = JSON.stringify(payload);
		// keepalive lets the request complete through navigation and unload
		// so the server doesn't see the connection get aborted mid-flight.
		const syncedUserId = user.id;
		const seq = ++syncSeq;
		const generation = syncGeneration;
		const request = fetch('/api/sync', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			keepalive: fitsKeepalive(body),
			body
		})
			.then(async (res) => {
				if (!res.ok) throw new Error(`sync failed: ${res.status}`);
				if (sentProgress) markAccountHoldsLocalProgress(syncedUserId);
				const parsed: unknown = await res.json().catch(() => null);
				const reply = isRecord(parsed) ? parsed : {};
				if (sentSnapshot !== null && generation === syncGeneration && seq > accountProgressSeq) {
					if (reply['progressMerged'] !== true) {
						// Stored without the row lock (a database that lacks
						// sync_progress): a sync from another device at the same
						// moment can still overwrite a score, and only a full
						// upload repairs that, so keep sending everything.
						accountProgress = null;
					} else if (reply['cellsRejected'] === true) {
						// Some cells were turned away (this device's clock runs
						// ahead of the server's): the scores are held, the cells
						// stay pending and go again with the next sync.
						accountProgress = {
							...sentSnapshot,
							cellSchedule: accountProgress?.cellSchedule ?? {}
						};
					} else {
						// The account now holds this snapshot (the server merges,
						// so it holds at least this much): later syncs send only
						// what differs.
						accountProgress = sentSnapshot;
					}
					accountProgressSeq = seq;
				}
				// A failed deck merge doesn't fail the sync, so only the
				// server's word that it stored them retires these totals.
				if (deckJson !== null && reply['deckSaved'] === true) syncedDeckJson = deckJson;
			})
			.catch(() => {
				// Leave it for the next flush; the next answer schedules one. Totals
				// of a practice day that has since ended were reset with the day
				// and can no longer be resent.
				progressDirty ||= sentProgress;
				sessionDirty ||= sentSession && todayDate === sessionDate;
			});
		// Pages that read what this writes (the profile) wait for it.
		trackPendingSync(request);
	}

	/** Forget what was queued: it was built from data that is no longer this user's. */
	function dropPendingSync(): void {
		if (syncTimer) {
			clearTimeout(syncTimer);
			syncTimer = null;
		}
		progressDirty = false;
		sessionDirty = false;
		syncedDeckJson = null;
		// Nothing is known about the next learner's account yet.
		accountProgress = null;
		accountProgressSeq = syncSeq;
		syncGeneration++;
	}

	function scheduleSync(): void {
		if (!user || syncTimer) return;
		syncTimer = setTimeout(flushSync, SYNC_INTERVAL_MS);
	}

	function scheduleSyncToSupabase(): void {
		if (!user) return;
		progressDirty = true;
		scheduleSync();
	}

	// Practice session tracking (per-day upsert). The three counters are
	// absolute totals for one practice day, `todayDate`; they start over when
	// the practice day changes (see rollTodayCounters) instead of piling
	// yesterday's answers onto today's row.
	type SessionCaseScores = Record<string, { attempted: number; correct: number }>;
	let todayAttempted = $state(0);
	let todayCorrect = $state(0);
	let todayCaseScores = $state<SessionCaseScores>({});
	let todayDate = practiceDate();
	let guestSyncTimer: ReturnType<typeof setTimeout> | null = null;
	// Anonymous leaderboard identity (localStorage + cookie, see $lib/engine/guest-id).
	// Set once in the init effect; null while signed in or before hydration.
	let guestId = $state<string | null>(null);
	/** Whose row is "you" on the global leaderboard: the account, else the guest id. */
	let viewerId = $derived(user?.id ?? guestId);

	function getTodayDate(): string {
		// The practice day (it starts at 05:00 UTC), shared with the server.
		return practiceDate();
	}

	function scheduleSessionSync(): void {
		if (!user) return;
		sessionDirty = true;
		scheduleSync();
	}

	/**
	 * Guest counterpart of the session sync: push today's cumulative totals
	 * (from the localStorage guest-session record) to the guest leaderboard
	 * table. The server merges per-field MAX, so resends are harmless.
	 */
	function flushGuestSessionSync(): void {
		if (!guestSyncTimer) return;
		clearTimeout(guestSyncTimer);
		guestSyncTimer = null;
		const today = getTodayGuestSession();
		if (user || today === null) return;
		fetch('/api/leaderboard/guest', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			keepalive: true,
			body: JSON.stringify({
				sessionDate: today.sessionDate,
				questionsAttempted: today.questionsAttempted,
				questionsCorrect: today.questionsCorrect
			})
		}).catch(() => {});
	}

	function scheduleGuestSessionSync(): void {
		if (user || guestId === null || guestSyncTimer) return;
		guestSyncTimer = setTimeout(flushGuestSessionSync, SYNC_INTERVAL_MS);
	}

	function resetTodayCounters(): void {
		todayAttempted = 0;
		todayCorrect = 0;
		todayCaseScores = {};
		todayDate = getTodayDate();
	}

	/** Start the counters over once the practice day they belong to has ended. */
	function rollTodayCounters(): void {
		if (getTodayDate() !== todayDate) resetTodayCounters();
	}

	function recordSessionActivity(correct: boolean, caseKey?: string): void {
		if (getTodayDate() !== todayDate) {
			// Yesterday's unsent totals go out under yesterday's date first;
			// the flush then starts the counters over (a guest has none to send).
			if (user && sessionDirty) flushSync();
			rollTodayCounters();
		}
		todayAttempted++;
		if (correct) todayCorrect++;
		if (caseKey) {
			const existing = todayCaseScores[caseKey] ?? { attempted: 0, correct: 0 };
			existing.attempted++;
			if (correct) existing.correct++;
			todayCaseScores = { ...todayCaseScores, [caseKey]: existing };
		}
		if (user) {
			scheduleSessionSync();
		} else {
			// Track guest activity per-day in localStorage so it can be uploaded
			// to `practice_sessions` after sign-up (heatmap + Week Warrior badge),
			// and mirror today's totals to the guest leaderboard table.
			recordGuestSessionActivity(correct, caseKey);
			scheduleGuestSessionSync();
		}
	}

	function isSessionCaseScores(value: unknown): value is SessionCaseScores {
		if (!isRecord(value)) return false;
		return Object.values(value).every(
			(v) => isRecord(v) && typeof v.attempted === 'number' && typeof v.correct === 'number'
		);
	}

	/**
	 * Fetch the account's totals for today and count on from them. The reply
	 * can arrive after the learner has already answered, so it never replaces
	 * the counters: what was answered since the request left is added on top.
	 * Answers from before it (a guest who just signed in) are already in the
	 * guest-session upload, which the server merges by MAX, so they count as
	 * the floor and not as extra.
	 */
	function loadTodaySession(): void {
		if (!user) return;
		rollTodayCounters();
		const forUserId = user.id;
		const forDate = todayDate;
		const before = {
			attempted: todayAttempted,
			correct: todayCorrect,
			// Entries are copied: recording an answer updates them in place, and
			// this must stay what the counters were when the request left.
			caseScores: Object.fromEntries(
				Object.entries(todayCaseScores).map(([key, score]) => [key, { ...score }])
			)
		};
		// Load via server API to avoid browser client auth issues
		fetch('/api/sync')
			.then((res) => res.json())
			.then((data: unknown) => {
				// A reply for another day or another account is of no use.
				if (user?.id !== forUserId || todayDate !== forDate) return;
				const session = isRecord(data) ? data.todaySession : null;
				if (!isRecord(session)) return;
				const serverAttempted = session.questions_attempted;
				const serverCorrect = session.questions_correct;
				if (typeof serverAttempted !== 'number' || typeof serverCorrect !== 'number') return;
				todayAttempted =
					Math.max(serverAttempted, before.attempted) + (todayAttempted - before.attempted);
				todayCorrect = Math.max(serverCorrect, before.correct) + (todayCorrect - before.correct);
				const serverCases = isSessionCaseScores(session.case_scores) ? session.case_scores : {};
				const merged: SessionCaseScores = {};
				const keys = new Set([...Object.keys(serverCases), ...Object.keys(todayCaseScores)]);
				for (const key of keys) {
					const server = serverCases[key] ?? { attempted: 0, correct: 0 };
					const then = before.caseScores[key] ?? { attempted: 0, correct: 0 };
					const now = todayCaseScores[key] ?? then;
					merged[key] = {
						attempted:
							Math.max(server.attempted, then.attempted) + (now.attempted - then.attempted),
						correct: Math.max(server.correct, then.correct) + (now.correct - then.correct)
					};
				}
				todayCaseScores = merged;
			})
			.catch(() => {});
	}

	// Signing in or out without leaving the page (the auth modal, another
	// tab): nothing queued for the previous user may reach the new one, and
	// the new account's totals for today have to be fetched before counting on.
	// The first run is the page load, which the init below already covers.
	let countersUserId: string | null | undefined = undefined;
	$effect(() => {
		const current = user?.id ?? null;
		const previous = countersUserId;
		countersUserId = current;
		if (previous === undefined || previous === current) return;
		untrack(() => {
			dropPendingSync();
			// A guest's answers today stay as the floor (see loadTodaySession);
			// another account's do not carry over.
			if (previous !== null) resetTodayCounters();
			if (current !== null) loadTodaySession();
		});
	});

	interface ParadigmEntry {
		id: string;
		name: string;
		gender: string;
		animate: boolean;
		exampleLemma: string;
		whyNotes: Record<string, string>;
	}

	const paradigms: ParadigmEntry[] = paradigmsData;
	const curriculum: Record<string, CurriculumLevel> = curriculumData;

	const SETTINGS_STORAGE_KEY = 'sklonuj_settings';
	const LEVEL_SETTINGS_STORAGE_KEY = 'sklonuj_level_settings';
	function getDefaultSettings(): DrillSettings {
		return {
			selectedCases: ALL_CASES,
			selectedDrillTypes: [
				'form_production',
				'case_identification',
				'sentence_fill_in',
				'multi_step'
			],
			numberMode: 'both',
			contentMode: 'both',
			wordMode: 'both'
		};
	}

	function isValidDrillSettings(value: unknown): value is DrillSettings {
		if (!isRecord(value)) return false;
		const obj = value;
		if (!Array.isArray(obj.selectedCases) || obj.selectedCases.length === 0) return false;
		if (!Array.isArray(obj.selectedDrillTypes) || obj.selectedDrillTypes.length === 0) return false;
		if (obj.numberMode !== 'sg' && obj.numberMode !== 'pl' && obj.numberMode !== 'both')
			return false;
		if (
			obj.contentMode !== undefined &&
			obj.contentMode !== 'nouns' &&
			obj.contentMode !== 'pronouns' &&
			obj.contentMode !== 'both'
		)
			return false;
		if (
			obj.wordMode !== undefined &&
			obj.wordMode !== 'nouns' &&
			obj.wordMode !== 'adjectives' &&
			obj.wordMode !== 'both'
		)
			return false;
		if (obj.includeDemonstratives !== undefined && typeof obj.includeDemonstratives !== 'boolean')
			return false;
		if (!obj.selectedCases.every((c: unknown) => isCaseValue(c))) return false;
		if (!obj.selectedDrillTypes.every((dt: unknown) => isDrillType(dt))) {
			// Some drill types may be legacy (e.g. adjective_agreement) - filter them
			const filtered = obj.selectedDrillTypes.filter((dt: unknown) => isDrillType(dt));
			if (filtered.length === 0) return false;
			obj.selectedDrillTypes = filtered;
		}
		return true;
	}

	function saveSettingsToStorage(settings: DrillSettings): void {
		if (typeof window === 'undefined') return;
		try {
			localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
		} catch {
			// localStorage may be unavailable
		}
	}

	function loadLevelSettings(): Partial<Record<Difficulty, DrillSettings>> {
		if (typeof window === 'undefined') return {};
		try {
			const raw = localStorage.getItem(LEVEL_SETTINGS_STORAGE_KEY);
			if (raw === null) return {};
			const parsed: unknown = JSON.parse(raw);
			if (!isRecord(parsed)) return {};
			const out: Partial<Record<Difficulty, DrillSettings>> = {};
			for (const lvl of LEVEL_ORDER) {
				const entry = parsed[lvl];
				if (isValidDrillSettings(entry)) out[lvl] = { ...entry, selectedCases: ALL_CASES };
			}
			return out;
		} catch {
			return {};
		}
	}

	function saveLevelSettings(): void {
		if (typeof window === 'undefined') return;
		try {
			localStorage.setItem(LEVEL_SETTINGS_STORAGE_KEY, JSON.stringify(levelSettingsMap));
		} catch {
			// localStorage may be unavailable
		}
	}

	// Restore a level's saved config, or fall back to its curriculum defaults.
	function applyLevelSettings(level: Difficulty): void {
		const saved = levelSettingsMap[level];
		drillSettings = saved
			? { ...saved, selectedCases: ALL_CASES }
			: {
					...levelDefaultSettings(
						level,
						drillSettings.selectedDrillTypes ?? getDefaultSettings().selectedDrillTypes
					),
					// The Ten, ta, to choice carries over (it only applies where unlocked).
					includeDemonstratives: drillSettings.includeDemonstratives
				};
	}

	let currentProgress = $state(get(progress));
	let currentLevel: Difficulty = $derived(currentProgress.level);
	let drillSettings: DrillSettings = $state(getDefaultSettings());
	// When settings pin a single drill type, the pre-question skeleton can match
	// that card's layout; with several types the first card is a random draw.
	let pinnedDrillType = $derived<DrillType | null>(
		drillSettings.selectedDrillTypes.length === 1 ? drillSettings.selectedDrillTypes[0] : null
	);
	// Per-level settings memory: a level auto-enables its curriculum defaults
	// until the user customizes it, after which that level's config is restored.
	let levelSettingsMap: Partial<Record<Difficulty, DrillSettings>> = $state({});
	let question: DrillQuestion | null = $state(null);
	let multiStepQuestion: MultiStepQuestion | null = $state(null);
	let lastResult: DrillResult | null = $state(null);
	let paradigmNotes: Record<string, string> | null = $state(null);
	let submitted = $state(false);
	let initialized = $state(false);
	let wordsLoading = $state(true);
	let ttsAvailable = $state(false);
	let autoplayAudio = $state(true);
	let hasInteracted = $state(false);
	let sessionCount = $state(0);
	let signupPromptDismissed = $state(false);
	// The "what's new" banner, read from storage on mount (null on the server).
	let announcement: Announcement | null = $state(null);
	let announcementShownLogged = false;
	let authModalOpen = $state(false);
	let authModalInitialMode = $derived<'login' | 'signup' | 'forgot' | 'welcome'>(
		page.url.searchParams.get('modal') === 'welcome' ? 'welcome' : 'login'
	);

	// Auto-open modal when ?modal= query param is present (dev builds only)
	$effect(() => {
		if (dev && page.url.searchParams.has('modal')) {
			authModalOpen = true;
		}
	});

	// Simulate achievement toast when ?toast=achievement is present (dev builds only)
	let devToastShown = $state(false);
	$effect(() => {
		if (dev && !devToastShown && page.url.searchParams.get('toast') === 'achievement') {
			devToastShown = true;
			addToast('First Steps — Achievement unlocked!', '', {
				icon: BADGE_ICONS['first_steps'],
				iconColor: BADGE_COLORS['first_steps'],
				// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() is used inside the template literal
				onClick: () => goto(`${resolve('/profile')}?tab=achievements`)
			});
		}
	});
	let showOnboarding = $state(true);

	const practiceOnboardingSteps = [
		{
			target: null,
			title: 'Welcome to Skloňuj!',
			text: 'Master Czech noun declension with interactive drills across all 7 cases. Let\u2019s take a quick look around.'
		},
		{
			target: 'case-pills',
			text: 'Pick a case to focus on, or let Skloňuj choose your weakest one.'
		},
		{
			target: 'mode-selector',
			text: 'Practice at your CEFR level, or follow the Krok za krokem textbook chapter by chapter.'
		},
		{
			target: 'ref-sidebar',
			text: 'Tap here anytime to look up declension tables and case rules.'
		},
		{
			target: 'settings',
			text: 'Configure drill types, number, and content.'
		},
		{
			target: 'decks-link',
			text: 'Want to drill one grammar topic \u2014 Kam? Kde? Odkud?, verbs that pick the case, or a single noun pattern \u2014 on its own? Open Decks.'
		},
		{
			target: 'classes-link',
			text: 'If you\u2019re part of a class, find your assignments and track your progress here.'
		}
	];

	// Assignment mode
	let assignmentId = $state<string | null>(null);
	interface AssignmentInfo {
		title: string;
		classId: string;
		selectedCases: string[];
		selectedDrillTypes: string[];
		numberMode: 'sg' | 'pl' | 'both';
		contentMode: string;
		includeAdjectives?: boolean;
		contentLevel: string | null;
		targetQuestions: number;
		attempted: number;
		correct: number;
		completedAt: string | null;
	}
	let assignmentInfo = $state<AssignmentInfo | null>(null);
	// Starts true when the URL already carries ?assignment= — the effect below
	// sets it on mount anyway, and matching it here keeps SSR output identical
	// to the first client paint (loading row instead of the assignments panel).
	let assignmentLoading = $state(page.url.searchParams.get('assignment') !== null);
	// Drill card skeleton: before init, while banks load, and while an
	// assignment config is being fetched (no question exists yet in any case).
	let drillLoading = $derived(
		wordsLoading ||
			assignmentLoading ||
			(question === null && multiStepQuestion === null && !initialized)
	);
	let showCompletionModal = $state(false);
	let suppressCompletionModal = $state(false);
	let mistakesExpanded = $state(false);
	let assignmentError = $state<string | null>(null);
	let assignmentErrorTimer: ReturnType<typeof setTimeout> | null = null;

	// Collect recent mistakes during assignment practice (max 20)
	interface AssignmentMistake {
		word: string;
		expectedForm: string;
		givenAnswer: string;
		case: string;
		number: string;
		sentence?: string;
		// Task context
		drillType?: string;
		prompt?: string;
		// Multi-step (full analysis) details
		correctParadigm?: string;
		userParadigm?: string;
		correctCase?: string;
		userCase?: string | null;
		paradigmCorrect?: boolean;
		caseCorrect?: boolean | null;
		formCorrect?: boolean;
		// Adjective step details
		adjectiveCorrect?: boolean | null;
		correctAdjectiveForm?: string;
		userAdjectiveForm?: string;
	}
	let assignmentMistakes = $state<AssignmentMistake[]>([]);
	// The mistakes the server has not been given yet. Each progress POST
	// carries only these (not the whole running list again with every answer)
	// and they are retired once a POST that carried them succeeds.
	let unsentAssignmentMistakes: AssignmentMistake[] = [];

	function addAssignmentMistake(mistake: AssignmentMistake): void {
		// Keep only the last 20 mistakes
		assignmentMistakes = [...assignmentMistakes, mistake].slice(-20);
		unsentAssignmentMistakes = [...unsentAssignmentMistakes, mistake].slice(-20);
	}

	function clearAssignmentMistakes(): void {
		assignmentMistakes = [];
		unsentAssignmentMistakes = [];
	}

	function clearAssignmentErrorAfterDelay(): void {
		if (assignmentErrorTimer) clearTimeout(assignmentErrorTimer);
		assignmentErrorTimer = setTimeout(() => {
			assignmentError = null;
		}, 5000);
	}

	function isRecord(v: unknown): v is Record<string, unknown> {
		return typeof v === 'object' && v !== null && !Array.isArray(v);
	}

	const DRILL_TYPE_SET: ReadonlySet<string> = new Set<string>(ALL_DRILL_TYPES);
	function isDrillType(value: unknown): value is DrillType {
		return typeof value === 'string' && DRILL_TYPE_SET.has(value);
	}

	const DIFFICULTY_SET: ReadonlySet<string> = new Set<string>(['A1', 'A2', 'B1', 'B2']);
	function isDifficulty(value: unknown): value is Difficulty {
		return typeof value === 'string' && DIFFICULTY_SET.has(value);
	}

	function isCaseValue(value: unknown): value is Case {
		return typeof value === 'string' && isCase(value);
	}

	// Student assignments panel
	interface StudentAssignment {
		id: string;
		classId: string;
		className: string;
		title: string;
		description: string | null;
		selectedCases: string[];
		selectedDrillTypes: string[];
		numberMode: string;
		contentMode: string;
		includeAdjectives?: boolean;
		wordMode?: WordMode;
		contentLevel: string | null;
		targetQuestions: number;
		dueDate: string | null;
		attempted: number;
		correct: number;
		completedAt: string | null;
	}
	/**
	 * Validates the `assignments` array shape produced by
	 * `$lib/server/student-assignments` (SSR payload and /api/student-assignments).
	 */
	function parseStudentAssignments(data: unknown): StudentAssignment[] {
		if (!Array.isArray(data)) return [];
		const validated: StudentAssignment[] = [];
		for (const item of data) {
			if (
				isRecord(item) &&
				typeof item.id === 'string' &&
				typeof item.classId === 'string' &&
				typeof item.className === 'string' &&
				typeof item.title === 'string' &&
				typeof item.targetQuestions === 'number' &&
				Array.isArray(item.selectedCases) &&
				Array.isArray(item.selectedDrillTypes)
			) {
				validated.push({
					id: item.id,
					classId: item.classId,
					className: item.className,
					title: item.title,
					description: typeof item.description === 'string' ? item.description : null,
					selectedCases: item.selectedCases.filter(
						(v: unknown): v is string => typeof v === 'string'
					),
					selectedDrillTypes: item.selectedDrillTypes.filter(
						(v: unknown): v is string => typeof v === 'string'
					),
					numberMode: typeof item.numberMode === 'string' ? item.numberMode : 'both',
					contentMode: typeof item.contentMode === 'string' ? item.contentMode : 'both',
					includeAdjectives: item.includeAdjectives === true,
					contentLevel: typeof item.contentLevel === 'string' ? item.contentLevel : null,
					targetQuestions: item.targetQuestions,
					dueDate: typeof item.dueDate === 'string' ? item.dueDate : null,
					attempted: typeof item.attempted === 'number' ? item.attempted : 0,
					correct: typeof item.correct === 'number' ? item.correct : 0,
					completedAt: typeof item.completedAt === 'string' ? item.completedAt : null
				});
			}
		}
		return validated;
	}

	// Hydrated from +page.server.ts (awaited there, so SSR already renders the
	// panel at its final size). Read once at init — no reactive dependency on
	// page.data; assignment completion updates this list in place.
	const initialStudentAssignments: unknown = page.data.studentAssignments;
	let studentAssignments = $state<StudentAssignment[]>(
		parseStudentAssignments(initialStudentAssignments)
	);
	let assignmentsPanelExpanded = $state(true);

	function doesPracticeMatchAssignment(
		settings: DrillSettings,
		assignment: {
			selectedCases: string[];
			selectedDrillTypes: string[];
			numberMode: string;
			contentMode: string;
		}
	): boolean {
		// Check that the student's practice covers the assignment's requirements.
		// The student may have more cases/types enabled — that's fine for a
		// suggestion; the assignment's params are a subset of the practice.
		const casesCovered = assignment.selectedCases.every(
			(c) => isCaseValue(c) && settings.selectedCases.includes(c)
		);
		const typesCovered = assignment.selectedDrillTypes.every(
			(dt) => isDrillType(dt) && settings.selectedDrillTypes.includes(dt)
		);
		const numberMatch =
			settings.numberMode === assignment.numberMode || settings.numberMode === 'both';
		const contentMatch =
			(settings.contentMode ?? 'both') === assignment.contentMode ||
			(settings.contentMode ?? 'both') === 'both';
		return casesCovered && typesCovered && numberMatch && contentMatch;
	}

	function findMatchingAssignment(): StudentAssignment | null {
		const incomplete = studentAssignments.filter((a) => a.completedAt === null);
		const matching = incomplete.filter((a) => doesPracticeMatchAssignment(drillSettings, a));
		if (matching.length === 0) return null;
		// Pick the one with the earliest due date that isn't completed
		const withDue = matching.filter((a) => a.dueDate !== null);
		if (withDue.length > 0) {
			withDue.sort((a, b) => new Date(a.dueDate!).getTime() - new Date(b.dueDate!).getTime());
			return withDue[0];
		}
		return matching[0];
	}

	// Toast prompt: shown once per assignment when practice settings match
	let assignmentToastMatch = $state<StudentAssignment | null>(null);
	let dismissedAssignmentToasts = $state(new Set<string>());
	let assignmentToastTimer: ReturnType<typeof setTimeout> | null = null;

	// Confirmation toast: shown briefly after an assignment is applied
	let appliedToastName = $state<string | null>(null);
	let appliedToastReview = $state(false);
	let appliedToastTimer: ReturnType<typeof setTimeout> | null = null;

	function showAppliedToast(name: string, review = false): void {
		appliedToastName = name;
		appliedToastReview = review;
		if (appliedToastTimer) clearTimeout(appliedToastTimer);
		appliedToastTimer = setTimeout(() => {
			appliedToastName = null;
			appliedToastTimer = null;
		}, 3000);
	}

	function checkAssignmentMatchToast(): void {
		if (assignmentId) return; // Already in explicit assignment mode
		const match = findMatchingAssignment();
		if (!match || dismissedAssignmentToasts.has(match.id)) {
			assignmentToastMatch = null;
			return;
		}
		if (assignmentToastMatch?.id === match.id) return; // Already showing
		assignmentToastMatch = match;
		// Auto-dismiss after 15 seconds
		if (assignmentToastTimer) clearTimeout(assignmentToastTimer);
		assignmentToastTimer = setTimeout(() => {
			dismissAssignmentToast();
		}, 15000);
	}

	function dismissAssignmentToast(): void {
		if (assignmentToastMatch) {
			dismissedAssignmentToasts.add(assignmentToastMatch.id);
		}
		assignmentToastMatch = null;
		if (assignmentToastTimer) {
			clearTimeout(assignmentToastTimer);
			assignmentToastTimer = null;
		}
	}

	function applyAssignmentFromToast(): void {
		if (!assignmentToastMatch) return;
		startAssignment(assignmentToastMatch);
		assignmentToastMatch = null;
		if (assignmentToastTimer) {
			clearTimeout(assignmentToastTimer);
			assignmentToastTimer = null;
		}
	}

	function startAssignment(assignment: StudentAssignment): void {
		// Update URL FIRST — the $effect that watches page.url re-activates or
		// clears assignment mode whenever it sees a mismatch between the param
		// and assignmentId. Setting state before updating the URL triggers that
		// effect with stale URL, causing it to immediately undo our changes.
		const url = new URL(window.location.href);
		url.searchParams.set('assignment', assignment.id);
		try {
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- using URL object directly
			replaceState(url.pathname + url.search, {});
		} catch {
			// ignore
		}
		assignmentId = assignment.id;
		assignmentInfo = {
			title: assignment.title,
			classId: assignment.classId,
			selectedCases: assignment.selectedCases,
			selectedDrillTypes: assignment.selectedDrillTypes,
			numberMode:
				assignment.numberMode === 'sg' || assignment.numberMode === 'pl'
					? assignment.numberMode
					: 'both',
			contentMode: assignment.contentMode,
			contentLevel: assignment.contentLevel ?? null,
			targetQuestions: assignment.targetQuestions,
			attempted: assignment.attempted,
			correct: assignment.correct,
			completedAt: assignment.completedAt
		};
		const assignmentCases = assignment.selectedCases.filter(isCaseValue);
		const assignmentWordMode: WordMode =
			assignment.contentMode === 'adjectives'
				? 'adjectives'
				: assignment.contentMode === 'all' || assignment.includeAdjectives === true
					? 'both'
					: 'nouns';
		const assignmentContentMode: ContentMode =
			assignment.contentMode === 'nouns' ||
			assignment.contentMode === 'pronouns' ||
			assignment.contentMode === 'both'
				? assignment.contentMode
				: assignment.contentMode === 'adjectives'
					? 'nouns'
					: 'both';
		drillSettings = {
			selectedCases: assignmentCases,
			selectedDrillTypes: assignment.selectedDrillTypes.filter(isDrillType),
			numberMode:
				assignment.numberMode === 'sg' || assignment.numberMode === 'pl'
					? assignment.numberMode
					: 'both',
			contentMode: assignmentContentMode,
			wordMode: assignmentWordMode
		};
		enabledCases = assignmentCases.length > 0 ? [...assignmentCases] : [...ALL_CASES];
		selectedCase = 'all';
		chapterBook = null;
		chapterSelection = null;
		clearAssignmentMistakes();
		// If assignment is already completed, show the celebration immediately
		if (assignment.completedAt !== null && !suppressCompletionModal) {
			showCompletionModal = true;
		} else {
			generateNextQuestion();
			suppressCompletionModal = false;
		}
		showAppliedToast(assignment.title);
	}

	function exitAssignmentMode(): void {
		// Remove ?assignment param from URL FIRST — the $effect that watches
		// page.url re-activates assignment mode whenever it sees a param that
		// differs from assignmentId, so we must clear the URL before clearing
		// state to avoid the effect immediately re-entering assignment mode.
		const url = new URL(window.location.href);
		url.searchParams.delete('assignment');
		const newPath = url.pathname + url.search;
		try {
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- using URL object directly
			replaceState(newPath || '/', {});
		} catch {
			// ignore
		}
		// Suppress the "matches your settings" toast for the assignment we just left
		if (assignmentId) dismissedAssignmentToasts.add(assignmentId);
		assignmentToastMatch = null;
		assignmentId = null;
		assignmentInfo = null;
		clearAssignmentMistakes();
		// Keep the assignments list collapsed — less intrusive when returning to free practice
		assignmentsPanelExpanded = false;
		generateNextQuestion();
	}

	function formatTimeSuffix(date: Date): string {
		if (date.getUTCHours() === 0 && date.getUTCMinutes() === 0) return '';
		return (
			' at ' +
			date.toLocaleTimeString('en-US', {
				timeZone: 'UTC',
				hour: 'numeric',
				minute: '2-digit'
			})
		);
	}

	type PracticeUrgency = 'overdue' | 'soon' | 'later' | 'done' | 'none';

	function getDueDateUrgency(
		dueDate: string | null,
		completedAt: string | null
	): { label: string; urgency: PracticeUrgency } {
		if (completedAt !== null) return { label: 'Done', urgency: 'done' };
		if (dueDate === null) return { label: 'No due date', urgency: 'none' };

		const due = new Date(dueDate);
		const now = new Date();
		const msPerDay = 24 * 60 * 60 * 1000;
		const dueDay = Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate());
		const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
		const diffDays = Math.round((dueDay - today) / msPerDay);
		const timeSuffix = formatTimeSuffix(due);

		if (diffDays < 0) return { label: `${Math.abs(diffDays)}d overdue`, urgency: 'overdue' };
		if (diffDays === 0 && due.getTime() < now.getTime())
			return { label: `Overdue${timeSuffix}`, urgency: 'overdue' };
		if (diffDays === 0) return { label: `Due today${timeSuffix}`, urgency: 'soon' };
		if (diffDays === 1) return { label: `Due tomorrow${timeSuffix}`, urgency: 'soon' };
		if (diffDays <= 3) return { label: `Due in ${diffDays}d`, urgency: 'soon' };
		return { label: `Due in ${diffDays}d`, urgency: 'later' };
	}

	let pendingAssignments = $derived(studentAssignments.filter((a) => a.completedAt === null));
	let showAssignmentsPanel = $derived(
		user !== null && pendingAssignments.length > 0 && !assignmentLoading
	);
	// When an assignment becomes active, auto-collapse the Your Assignments panel
	// so it condenses to a single framed row showing the focused assignment.
	$effect(() => {
		if (assignmentId) {
			assignmentsPanelExpanded = false;
		}
	});

	function collectAssignmentMistake(
		word: string,
		expectedForm: string,
		givenAnswer: string,
		caseKey: string,
		numberKey: string,
		sentence?: string,
		drillType?: string,
		prompt?: string
	): void {
		const mistake: AssignmentMistake = {
			word,
			expectedForm,
			givenAnswer,
			case: caseKey,
			number: numberKey,
			...(sentence ? { sentence } : {}),
			...(drillType ? { drillType } : {}),
			...(prompt ? { prompt } : {})
		};
		addAssignmentMistake(mistake);
	}

	/** POST one answer's assignment progress; a network failure or a 5xx is tried once more. */
	async function postAssignmentProgress(body: string): Promise<Response> {
		const send = (): Promise<Response> =>
			fetch('/api/assignment-progress', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body
			});
		try {
			const res = await send();
			if (res.status < 500) return res;
		} catch {
			// fall through to the second try
		}
		return send();
	}

	function applyAssignmentProgressReply(forAssignmentId: string, data: unknown): void {
		// The learner may have left the assignment while the request was out.
		if (assignmentId !== forAssignmentId || !assignmentInfo) return;
		if (!isRecord(data) || typeof data.questions_attempted !== 'number') return;
		const wasCompleted = assignmentInfo.completedAt !== null;
		const updated: AssignmentInfo = {
			...assignmentInfo,
			attempted: data.questions_attempted,
			correct:
				typeof data.questions_correct === 'number'
					? data.questions_correct
					: assignmentInfo.correct,
			completedAt: typeof data.completed_at === 'string' ? data.completed_at : null
		};
		assignmentInfo = updated;
		// Show completion modal when assignment just became completed
		if (!wasCompleted && updated.completedAt !== null) {
			showCompletionModal = true;
		}
		// Also update the student assignments panel if it's showing
		studentAssignments = studentAssignments.map((a) =>
			a.id === forAssignmentId
				? {
						...a,
						attempted: updated.attempted,
						correct: updated.correct,
						completedAt: updated.completedAt
					}
				: a
		);
	}

	function recordAssignmentProgress(correct: boolean, caseKey?: string, numberKey?: string): void {
		if (!assignmentId) return;
		const forAssignmentId = assignmentId;
		// Taken off the unsent list while in flight, so an answer given before
		// this one is acknowledged does not send them a second time.
		const sending = unsentAssignmentMistakes;
		unsentAssignmentMistakes = [];
		const body = JSON.stringify({
			assignmentId: forAssignmentId,
			correct,
			caseKey,
			numberKey,
			recentMistakes: sending.length > 0 ? sending : undefined
		});
		postAssignmentProgress(body)
			.then(async (res) => {
				if (res.status >= 500) throw new Error(`assignment progress failed: ${res.status}`);
				// A refusal (4xx) will not go through on a resend either.
				if (!res.ok) return;
				applyAssignmentProgressReply(forAssignmentId, await res.json());
			})
			.catch(() => {
				// Keep the mistakes for the next answer's request.
				if (assignmentId === forAssignmentId) {
					unsentAssignmentMistakes = [...sending, ...unsentAssignmentMistakes].slice(-20);
				}
				assignmentError = 'Failed to save progress. Your work may not be recorded.';
				clearAssignmentErrorAfterDelay();
			});
	}

	// Leaderboard
	interface LeaderboardEntry {
		rank: number;
		userId: string;
		displayName: string;
		firstName: string;
		score: number;
		questionsAnswered: number;
		correctAnswers: number;
	}
	let leaderboardRefreshTimer: ReturnType<typeof setInterval> | null = null;

	// Global leaderboard state
	let globalLeaderboardData = $state<LeaderboardEntry[]>([]);
	let globalLeaderboardTotal = $state(0);
	let globalShowOnLeaderboard = $state(true);
	let globalLeaderboardPointsDelta = $state(0);
	// The banner is always rendered (skeleton while loading) so the layout
	// doesn't shift once the data arrives.
	let globalLeaderboardStatus = $state<'loading' | 'ready' | 'error'>('loading');

	/** Parses a global leaderboard payload into state. Returns false if the payload is unusable. */
	function applyGlobalLeaderboardData(data: unknown): boolean {
		if (!isRecord(data) || !Array.isArray(data.leaderboard)) return false;
		const entries: LeaderboardEntry[] = [];
		for (const item of data.leaderboard) {
			if (
				isRecord(item) &&
				typeof item.rank === 'number' &&
				typeof item.userId === 'string' &&
				typeof item.displayName === 'string' &&
				typeof item.firstName === 'string' &&
				typeof item.score === 'number' &&
				typeof item.questionsAnswered === 'number' &&
				typeof item.correctAnswers === 'number'
			) {
				entries.push({
					rank: item.rank,
					userId: item.userId,
					displayName: item.displayName,
					firstName: item.firstName,
					score: item.score,
					questionsAnswered: item.questionsAnswered,
					correctAnswers: item.correctAnswers
				});
			}
		}
		let totalUsers = typeof data.totalUsers === 'number' ? data.totalUsers : entries.length;
		if (typeof data.showOnLeaderboard === 'boolean') {
			globalShowOnLeaderboard = data.showOnLeaderboard;
		}
		// The server always includes the viewer (at 0 points if idle) — except
		// the streamed SSR payload for a first-time guest, computed before their
		// cookie existed. Mirror that rule here so the banner never shows "#0".
		// Everyone the server returned scored > 0, so a fresh viewer ranks last.
		if (
			viewerId !== null &&
			globalShowOnLeaderboard &&
			!entries.some((e) => e.userId === viewerId)
		) {
			const alias = generateAlias(viewerId);
			totalUsers += 1;
			entries.push({
				rank: totalUsers,
				userId: viewerId,
				displayName: alias,
				firstName: alias,
				score: 0,
				questionsAnswered: 0,
				correctAnswers: 0
			});
		}
		globalLeaderboardData = entries;
		globalLeaderboardTotal = totalUsers;
		globalLeaderboardStatus = 'ready';
		return true;
	}

	function markGlobalLeaderboardFailed(): void {
		// Only downgrade to the error state if nothing has loaded yet; a failed
		// periodic refresh keeps showing the last good data.
		if (globalLeaderboardStatus === 'loading') globalLeaderboardStatus = 'error';
	}

	function fetchGlobalLeaderboard(): void {
		fetch('/api/leaderboard/global')
			.then((res) => (res.ok ? res.json() : null))
			.then((data: unknown) => {
				if (!applyGlobalLeaderboardData(data)) markGlobalLeaderboardFailed();
			})
			.catch(markGlobalLeaderboardFailed);
	}

	function handleGlobalLeaderboardToggle(): void {
		const newValue = !globalShowOnLeaderboard;
		globalShowOnLeaderboard = newValue;
		fetch('/api/leaderboard/global/toggle', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ visible: newValue })
		})
			.then((res) => {
				if (!res.ok) globalShowOnLeaderboard = !newValue;
			})
			.catch(() => {
				globalShowOnLeaderboard = !newValue;
			});
	}

	function updateLeaderboardAfterAnswer(correct: boolean): void {
		const me = viewerId;
		if (me === null) return;

		if (globalLeaderboardData.length > 0) {
			const myGlobalEntry = globalLeaderboardData.find((e) => e.userId === me);
			if (myGlobalEntry) {
				const pointsGained = correct ? 5 : 1;
				const newScore = myGlobalEntry.score + pointsGained;
				globalLeaderboardPointsDelta += pointsGained;

				// Capture the rank slots in window order before mutating, then re-sort
				// by score and reassign each slot to whoever now occupies that position.
				// This handles overtaking neighbors within the windowed view while
				// preserving gaps between non-contiguous server-side ranks.
				const rankSlots = [...globalLeaderboardData]
					.sort((a, b) => a.rank - b.rank)
					.map((e) => e.rank);

				const updated = globalLeaderboardData.map((e) => {
					if (e.userId !== me) return e;
					return {
						...e,
						score: newScore,
						questionsAnswered: e.questionsAnswered + 1,
						correctAnswers: e.correctAnswers + (correct ? 1 : 0)
					};
				});

				updated.sort((a, b) => {
					if (b.score !== a.score) return b.score - a.score;
					return b.correctAnswers - a.correctAnswers;
				});

				for (let i = 0; i < updated.length; i++) {
					const slot = rankSlots[i] ?? updated[i].rank;
					updated[i] = { ...updated[i], rank: slot };
				}

				globalLeaderboardData = updated;
			}
		}
	}

	// Session stats
	let sessionCorrect = $state(0);
	let sessionWrong = $state(0);
	let sessionCaseMisses: Record<string, number> = $state({});

	// Streak tracking
	let streak = $state(0);

	// Milestone toasts
	interface MilestoneToast_ {
		id: number;
		message: string;
		emoji?: string;
		icon?: Component;
		iconColor?: string;
		onClick?: () => void;
	}
	let toasts = $state<MilestoneToast_[]>([]);
	let celebratedMilestones = $state(new Set<string>());
	let toastIdCounter = $state(0);

	// Animated stat counters
	let prefersReducedMotion = $derived(
		typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
	);
	let tweenDuration = $derived(prefersReducedMotion ? 0 : 600);
	const displayTotal = tweened(0, { duration: 600, easing: cubicOut });
	const displayPct = tweened(0, { duration: 600, easing: cubicOut });

	// Update animated counters when stats change
	$effect(() => {
		const total = sessionCorrect + sessionWrong;
		const dur = tweenDuration;
		displayTotal.set(total, { duration: dur });
		displayPct.set(total > 0 ? Math.round((sessionCorrect / total) * 100) : 0, { duration: dur });
	});

	// Mistakes
	let mistakes: DrillResult[] = $state([]);

	// Purely URL-derived filter state is read once at declaration so SSR and the
	// first client paint agree (the init effect re-applies the same params and
	// handles their side effects — level bumps, chapter-mode reset, storage).
	const initialUrlParams = page.url.searchParams;
	const initialSelectCase = initialUrlParams.get('selectCase');
	// `?storyad`: keep the Lingofable story card on screen, for looking at it.
	const storyAdDebug = storyAdDebugShowing(initialUrlParams.get('storyad'));
	const initialCases: Case[] = (initialUrlParams.get('cases') ?? '').split(',').filter(isCaseValue);
	const initialSelectParadigm = initialUrlParams.get('selectParadigm');

	// Case pill bar selection
	let selectedCase = $state<Case | 'all'>(
		initialSelectCase !== null && isCase(initialSelectCase) ? initialSelectCase : 'all'
	);
	let enabledCases = $state<Case[]>(initialCases.length > 0 ? initialCases : [...ALL_CASES]);

	// Paradigm filter (set via ?selectParadigm=pán from /resources/paradigms).
	// When set, restrict noun candidates to this paradigm and force noun-only drills.
	let selectedParadigm = $state<string | null>(
		initialSelectParadigm !== null && isParadigm(initialSelectParadigm)
			? initialSelectParadigm
			: null
	);

	// Deck in play (set via ?deck=kam-kde-odkud from /decks): narrows sentence
	// drills to one grammar topic. A deck runs in free practice, so starting one
	// from a KzK chapter remembers the chapter and returns to it on leaving.
	let selectedDeck = $state<FocusTopic | null>(focusFromSlug(initialUrlParams.get('deck')));
	// The Ten, ta, to deck's word filter (?word=tenhle): ask only that word.
	// Null asks all three.
	let deckWord = $state<string | null>(
		(() => {
			const word = initialUrlParams.get('word');
			return word !== null && demonstrativeLemmas().includes(word) ? word : null;
		})()
	);
	let deckReturnChapter: ChapterSelection | null = null;

	function setDeckReturn(selection: ChapterSelection | null): void {
		deckReturnChapter = selection;
		saveDeckReturnChapter(selection);
	}

	function filterByParadigm<T extends { paradigm: string }>(words: T[]): T[] {
		return selectedParadigm ? words.filter((w) => w.paradigm === selectedParadigm) : words;
	}

	/**
	 * Resolve the CEFR level that should drive content gating. An assignment's
	 * content_level (a CEFR level or a KzK chapter id) overrides the student's
	 * own level; otherwise the fallback (the student's level) is used.
	 */
	function resolveEffectiveLevel(
		contentLevel: string | null | undefined,
		fallback: Difficulty
	): Difficulty {
		if (!contentLevel) return fallback;
		if (isDifficulty(contentLevel)) return contentLevel;
		if (/^kzk[12]_\d{2}$/.test(contentLevel)) {
			if (contentLevel.startsWith('kzk2')) return 'B1';
			const chIdx = kzkChapters.kzk1.chapters.findIndex((ch) => ch.id === contentLevel);
			return chIdx >= 13 ? 'A2' : 'A1';
		}
		return fallback;
	}

	// KzK chapter mode. Seeded from the `sklonuj_chapter` cookie (validated
	// server-side into page.data.initialChapter) so SSR renders the chapter
	// stepper instead of the free-practice level selector + case pill bar and
	// hydration doesn't reflow the page. localStorage stays the source of truth
	// and is reconciled in the init effect (see loadChapterFromStorage).
	const initialChapterRaw: unknown = page.data.initialChapter;
	const initialChapter: ChapterSelection | null = isChapterSelection(initialChapterRaw)
		? initialChapterRaw
		: null;
	let chapterBook = $state<'kzk1' | 'kzk2' | null>(initialChapter?.book ?? null);
	let chapterSelection = $state<string | null>(initialChapter?.chapter ?? null);
	const CHAPTER_SCORES_KEY = 'sklonuj_chapter_scores';

	/** Multi-step questions are available in KZK 2 (any chapter), KZK 1 chapter 6+, or free practice. */
	function isMultiStepUnlocked(): boolean {
		if (chapterBook === null) return true; // free practice
		if (chapterBook === 'kzk2') return true; // all KZK 2 chapters
		// KZK 1: only chapter 6 (index 5) and later
		if (chapterBook === 'kzk1' && chapterSelection) {
			const chIdx = kzkChapters.kzk1.chapters.findIndex((ch) => ch.id === chapterSelection);
			return chIdx >= 5; // chapter 6 = index 5
		}
		return false;
	}
	let chapterScores = $state<Record<string, { attempts: number; correct: number }>>({});

	function loadChapterScores(): void {
		if (typeof window === 'undefined') return;
		try {
			const raw = localStorage.getItem(CHAPTER_SCORES_KEY);
			if (raw === null) return;
			const parsed: unknown = JSON.parse(raw);
			if (isRecord(parsed)) {
				const valid: Record<string, { attempts: number; correct: number }> = {};
				for (const [key, val] of Object.entries(parsed)) {
					if (
						typeof val === 'object' &&
						val !== null &&
						'attempts' in val &&
						'correct' in val &&
						typeof val.attempts === 'number' &&
						typeof val.correct === 'number'
					) {
						valid[key] = { attempts: val.attempts, correct: val.correct };
					}
				}
				chapterScores = valid;
			}
		} catch {
			// ignore
		}
	}

	function recordChapterResult(chapterId: string, correct: boolean): void {
		const existing = chapterScores[chapterId] ?? { attempts: 0, correct: 0 };
		chapterScores = {
			...chapterScores,
			[chapterId]: {
				attempts: existing.attempts + 1,
				correct: existing.correct + (correct ? 1 : 0)
			}
		};
		if (typeof window !== 'undefined') {
			try {
				localStorage.setItem(CHAPTER_SCORES_KEY, JSON.stringify(chapterScores));
			} catch {
				// ignore
			}
		}
	}

	function currentChapterSelection(): ChapterSelection | null {
		return chapterBook !== null && chapterSelection !== null
			? { book: chapterBook, chapter: chapterSelection }
			: null;
	}

	/**
	 * Mirror the chapter selection into a cookie so +page.server.ts can render
	 * the right layout branch on the next request. Cleared (max-age=0) when
	 * chapter mode is off so the server falls back to free practice.
	 */
	function writeChapterCookie(selection: ChapterSelection | null): void {
		if (typeof document === 'undefined') return;
		const secure = location.protocol === 'https:' ? '; Secure' : '';
		document.cookie =
			selection === null
				? `${CHAPTER_STORAGE_KEY}=; path=/; max-age=0; SameSite=Lax${secure}`
				: `${CHAPTER_STORAGE_KEY}=${encodeURIComponent(serializeChapterSelection(selection))}; path=/; max-age=31536000; SameSite=Lax${secure}`;
	}

	/**
	 * Reconcile chapter state with localStorage, which is the source of truth.
	 * The cookie only seeds SSR: if storage holds a selection that differs from
	 * what the cookie produced (first visit after the cookie was introduced, or
	 * a stale cookie), storage wins and the cookie is rewritten so the next
	 * load is right. With nothing in storage the SSR-seeded state stands.
	 */
	function loadChapterFromStorage(): void {
		if (typeof window === 'undefined') return;
		let raw: string | null;
		try {
			raw = localStorage.getItem(CHAPTER_STORAGE_KEY);
		} catch {
			return;
		}
		if (raw === null) return;
		const stored = parseChapterSelection(raw);
		if (chapterSelectionsEqual(stored, currentChapterSelection())) return;
		chapterBook = stored?.book ?? null;
		chapterSelection = stored?.chapter ?? null;
		writeChapterCookie(stored);
	}

	function saveChapterToStorage(): void {
		if (typeof window === 'undefined') return;
		const selection = currentChapterSelection();
		try {
			localStorage.setItem(CHAPTER_STORAGE_KEY, serializeChapterSelection(selection));
		} catch {
			// ignore
		}
		writeChapterCookie(selection);
	}

	function getSelectedKzkChapter(): KzkChapter | null {
		if (!chapterBook || !chapterSelection) return null;
		const book = kzkChapters[chapterBook];
		return book.chapters.find((ch) => ch.id === chapterSelection) ?? null;
	}

	/**
	 * The selected chapter's coreLemmas, and each earlier chapter's in the same
	 * book as its own list (the picker weighs earlier chapters per chapter).
	 */
	function getChapterLemmas(): {
		currentLemmas: string[];
		previousChapters: string[][];
	} {
		if (!chapterBook || !chapterSelection) return { currentLemmas: [], previousChapters: [] };
		const book = kzkChapters[chapterBook];
		const chapterIndex = book.chapters.findIndex((ch) => ch.id === chapterSelection);
		if (chapterIndex < 0) return { currentLemmas: [], previousChapters: [] };

		return {
			currentLemmas: book.chapters[chapterIndex].coreLemmas,
			previousChapters: book.chapters.slice(0, chapterIndex).map((ch) => ch.coreLemmas)
		};
	}

	// Which bank words a chapter teaches, and which of them a sentence takes,
	// remembered per chapter instead of re-scanning the bank for every template
	// of every question (see `createChapterWordIndex`).
	const chapterWordIndex = createChapterWordIndex<WordEntry, SentenceTemplate>(
		loadWordBank,
		templateTakesWord
	);

	/**
	 * coreLemmas of the selected chapter and every earlier one, as one list.
	 * The same array for as long as the selection stands, so the index above
	 * finds its answers by identity.
	 */
	let chapterLemmaList = $derived.by((): readonly string[] => {
		if (!chapterBook || !chapterSelection) return [];
		const chapters = kzkChapters[chapterBook].chapters;
		const chapterIndex = chapters.findIndex((ch) => ch.id === chapterSelection);
		if (chapterIndex < 0) return [];
		return chapters.slice(0, chapterIndex + 1).flatMap((ch) => ch.coreLemmas);
	});

	function handleBookSelect(book: 'kzk1' | 'kzk2'): void {
		// Re-picking the open book keeps the learner's chapter.
		if (book === chapterBook) return;
		handleChapterChange(book, kzkChapters[book].chapters[0].id);
	}

	/** A level always means free practice at that level, leaving chapter mode if needed. */
	function handleLevelSelect(level: Difficulty): void {
		if (chapterBook === null) {
			if (level !== currentLevel) handleLevelChange(level);
			return;
		}
		// Chapter mode set its own level; apply the chosen one before leaving so
		// only one question is generated.
		if (level !== currentLevel) {
			setLevel(level);
			applyLevelSettings(level);
			posthog.capture('level_changed', { ...drillAnalyticsProps(), from: currentLevel, to: level });
			scheduleSyncToSupabase();
		}
		handleChapterChange(null, null);
	}

	function handleChapterChange(book: 'kzk1' | 'kzk2' | null, chapterId: string | null): void {
		// Opening a chapter leaves the deck: a chapter sets its own scope.
		if (book !== null) {
			selectedDeck = null;
			deckWord = null;
			setDeckReturn(null);
		}
		chapterBook = book;
		chapterSelection = chapterId;
		saveChapterToStorage();

		// When chapter mode is active, override enabledCases, number mode, and difficulty
		if (book && chapterId) {
			const chapter = getSelectedKzkChapter();
			if (chapter) {
				enabledCases = [...chapter.unlockedCases];
				{
					const updates: Partial<typeof drillSettings> = {};
					if (!chapter.pluralUnlocked) updates.numberMode = 'sg';
					if (book === 'kzk1') {
						updates.wordMode = 'nouns';
						updates.contentMode = 'nouns';
					}
					if (Object.keys(updates).length > 0) {
						drillSettings = { ...drillSettings, ...updates };
						saveSettingsToStorage(drillSettings);
					}
				}
				// Set CEFR level based on chapter position (use setLevel directly
				// to avoid double generateNextQuestion call)
				const chIdx = kzkChapters[book].chapters.findIndex((ch) => ch.id === chapterId);
				if (book === 'kzk1') {
					// KzK1 L1-13 = A1, L14+ = A2
					setLevel(chIdx >= 13 ? 'A2' : 'A1');
				} else if (book === 'kzk2') {
					setLevel('B1');
				}
			}
		} else {
			// Restore all cases when chapter mode is turned off
			enabledCases = [...ALL_CASES];
		}

		// Keep a single case across chapters that still teach it.
		if (selectedCase !== 'all' && !pillCases.includes(selectedCase)) selectedCase = 'all';
		generateNextQuestion();
	}

	function handleChapterStep(direction: 'prev' | 'next'): void {
		if (!chapterBook || !chapterSelection) return;
		const chapters = kzkChapters[chapterBook].chapters;
		const idx = chapters.findIndex((ch) => ch.id === chapterSelection);
		if (idx < 0) return;
		let newIdx = direction === 'prev' ? idx - 1 : idx + 1;
		if (newIdx < 0) newIdx = chapters.length - 1;
		if (newIdx >= chapters.length) newIdx = 0;
		handleChapterChange(chapterBook, chapters[newIdx].id);
	}

	function chapterAccuracyColor(accuracy: number): string {
		if (accuracy < 0.5) return '#d73e3e';
		if (accuracy < 0.8) return '#e5a000';
		return '#40c607';
	}

	// Derived: whether pronouns are unlocked. KzK1 stays nouns-only regardless of
	// the chapter's mapped CEFR level; KzK2 and free practice follow the level.
	let pronounsUnlocked = $derived(
		chapterBook === 'kzk1' ? false : (curriculum[currentLevel]?.pronouns_unlocked ?? false)
	);

	// Derived: whether adjectives are unlocked (same KzK1 nouns-only rule).
	let adjectivesUnlocked = $derived(
		chapterBook === 'kzk1' ? false : (curriculum[currentLevel]?.adjectives_unlocked ?? false)
	);

	// Derived: whether the Ten, ta, to setting is offered (same KzK1 nouns-only rule).
	let demonstrativesUnlocked = $derived(
		chapterBook === 'kzk1' ? false : (curriculum[currentLevel]?.demonstratives_unlocked ?? false)
	);

	// Derived: effective content mode (constrained by unlock state)
	let effectiveContentMode: ContentMode = $derived.by(() => {
		const mode = drillSettings.contentMode ?? 'both';
		if (!pronounsUnlocked) {
			if (mode === 'pronouns' || mode === 'both') return 'nouns';
		}
		return mode;
	});

	// Derived: effective word mode (constrained by unlock state)
	let effectiveWordMode: WordMode = $derived.by(() => {
		if (selectedParadigm) return 'nouns';
		if (!adjectivesUnlocked) return 'nouns';
		return drillSettings.wordMode ?? 'nouns';
	});

	// Derived: effective enabled cases (constrained by chapter if active, else by
	// the level's available cases — the single chokepoint for "all-mode" pools).
	let effectiveEnabledCases = $derived.by(() => {
		const chapter = getSelectedKzkChapter();
		if (chapter) {
			// Intersect user-enabled cases with chapter's unlocked cases.
			// Chapter cases ⊆ CEFR cases by construction, so no extra gating needed.
			const unlocked = chapter.unlockedCases;
			const filtered = enabledCases.filter((c) => unlocked.includes(c));
			return filtered.length > 0 ? filtered : unlocked;
		}
		// Free practice: drop any enabled case the level can't currently fill.
		const filtered = enabledCases.filter((c) => availableCases.includes(c));
		return filtered.length > 0 ? filtered : availableCases;
	});

	// Derived: whether number mode should be forced to sg
	// The deck's topic in force: free practice only (chapters and assignments
	// set their own scope), and only at levels that offer it.
	let activeFocus: FocusTopic | null = $derived.by(() => {
		if (selectedDeck === null || chapterBook !== null || assignmentInfo) return null;
		return focusUnlocked(selectedDeck, currentLevel) ? selectedDeck : null;
	});

	// A deck about singular against plural (Numbers) asks both, whatever the
	// number setting and the singular-first rule say.
	// The "what's new" banner stays out of the way of onboarding, assignments
	// and decks (a deck has its own banner).
	let showAnnouncement = $derived(
		announcement !== null &&
			!showOnboarding &&
			// An assignment link hides it from the start, not only once it loads.
			!assignmentLoading &&
			!assignmentInfo &&
			activeFocus === null
	);

	$effect(() => {
		if (!showAnnouncement || announcement === null || announcementShownLogged) return;
		announcementShownLogged = true;
		posthog.capture('announcement_shown', { id: announcement.id, level: currentLevel });
	});

	function closeAnnouncement(action: 'clicked' | 'dismissed'): void {
		if (announcement === null) return;
		posthog.capture(`announcement_${action}`, { id: announcement.id, level: currentLevel });
		dismissAnnouncement(announcement.id);
		announcement = null;
	}

	let deckAsksBothNumbers = $derived(
		activeFocus !== null && focusDef(activeFocus).bothNumbers === true
	);

	// Derived: whether ten questions are mixed into this question stream. Decks
	// ask only their own sentences and paradigm practice only that paradigm.
	let demonstrativesActive = $derived(
		demonstrativesUnlocked &&
			drillSettings.includeDemonstratives === true &&
			// Ten questions are sentence fill-ins, so they follow that exercise type.
			drillSettings.selectedDrillTypes.includes('sentence_fill_in') &&
			activeFocus === null &&
			selectedParadigm === null &&
			!assignmentInfo
	);

	// --- Learning cards: an intro the first time a deck or case comes up, and a
	// rundown after repeated misses of one kind (`engine/learning-cards.ts`).
	// A card takes the question's place until it is dismissed.
	let learningCard = $state<LearningCardModel | null>(null);
	// The Lingofable story card (`engine/story-ad.ts`) uses the same slot, when
	// no learning card wants it.
	let storyAd = $state<LingofableStory | null>(null);
	// Set as the learner moves on from an answer they got right: the only
	// moment the story card may come up. Any other new question clears it.
	let storyAdChance = false;
	let storyAdEngaged = false;
	// The question's spoken prompt waits while a card is up.
	let holdPromptAudio = false;
	let heldPrompt: DrillQuestion | null = null;
	// This session's recent outcomes and misses per kind of question.
	let struggleLog: Record<string, boolean[]> = {};
	let struggleMisses: Record<string, Miss[]> = {};
	let strugglesShown: string[] = [];
	let pendingStruggle: LearningCardModel | null = null;

	// --- Deck intros (`engine/deck-lessons.ts`): a deck's steps met one at a
	// time, each with its own card. Where each intro has got to is kept per
	// device.
	let lessonState = $state<LessonState>(loadLessonState());
	// What the intro asks of the question being built: the step whose card
	// comes before it, and the sentences it may be drawn from.
	let presentingStep: LessonStep | null = null;
	let lessonFilter: ((template: SentenceTemplate) => boolean) | null = null;
	/**
	 * "Practise 5" from a rundown: the next answers keep to that case and
	 * number, then the learner's own case pick comes back.
	 */
	let practise = $state<{
		case: Case;
		number: Number_;
		/** The rundown's title, e.g. "Dative · feminine". */
		label: string;
		/** An adjective or ten rundown keeps to the gender it was about. */
		gender: AdjectiveGenderKey | null;
		/** What a gender rundown was about: ten questions, or adjectives. */
		source: 'ten' | 'adjective' | null;
		remaining: number;
		previousCase: Case | 'all';
		previousParadigm: string | null;
	} | null>(null);
	const PRACTISE_COUNT = 5;

	let effectiveNumberMode = $derived.by(() => {
		const chapter = getSelectedKzkChapter();
		if (chapter && !chapter.pluralUnlocked) {
			return 'sg' as const;
		}
		if (practise !== null) return practise.number;
		if (deckAsksBothNumbers) return 'both' as const;
		return drillSettings.numberMode;
	});

	// Count a learner as having engaged with a deck once they've answered a
	// meaningful number of its questions. `deck_engaged` fires once per deck,
	// the moment its lifetime answer count crosses the threshold; together with
	// `deck_opened` (fired on /decks) that gives an opened→actually-practised
	// funnel in PostHog. `deck_completed` fires when the answer that finishes
	// the deck's last case and number comes in.
	const DECK_ENGAGED_THRESHOLD = 10;

	/** The case and number cells the deck asks at the learner's level. */
	function activeDeckCells(deck: FocusTopic): string[] {
		return deckCells(focusDef(deck), deckSourceTemplates(focusDef(deck)), currentLevel);
	}

	/** The deck's sentences the level can be asked, whatever case or number is picked. */
	function deckLevelTemplates(deck: FocusTopic, level: Difficulty): SentenceTemplate[] {
		const config = curriculum[level];
		return templatesForFocus(deckSourceTemplates(focusDef(deck)), deck).filter(
			(t) =>
				config.unlocked_cases.includes(t.requiredCase) &&
				config.unlocked_difficulty.includes(t.difficulty)
		);
	}

	/** The steps of the deck's intro that the level has sentences for. */
	function deckSteps(deck: FocusTopic, level: Difficulty = get(progress).level): LessonStep[] {
		return availableSteps(deck, deckLevelTemplates(deck, level));
	}

	/**
	 * Where a deck's intro has got to. A deck never opened on this device
	 * starts from nothing, unless it has answers already (from before intros
	 * existed, or from another device): then there is nothing to introduce.
	 *
	 * Nothing is saved until the learner does something in the deck (meets a
	 * step, answers, skips, replays). An account's answers can arrive after
	 * the deck has opened, and an empty intro saved before them would hold a
	 * returning learner to the first step.
	 */
	function introState(deck: FocusTopic, steps: readonly LessonStep[]): DeckIntroState {
		const saved = lessonState[deck];
		if (saved !== undefined) return saved;
		return (loadDeckProgress()[deck]?.attempts ?? 0) > 0
			? finishedIntro(steps)
			: { met: [], right: 0 };
	}

	/**
	 * Fix the intro's state before the deck's first answer on this device is
	 * counted: after it the deck has answers, and would read as finished.
	 */
	function pinIntro(deck: FocusTopic): void {
		if (lessonState[deck] !== undefined) return;
		lessonState = saveIntro(deck, introState(deck, deckSteps(deck)));
	}

	/** Whether the deck's intro has reached the sentence's step; true once it is over. */
	function stepMet(deck: FocusTopic, template: SentenceTemplate): boolean {
		const steps = deckSteps(deck);
		return stepReached(steps, introState(deck, steps).met, template);
	}

	// How far the active deck's intro has got, for the banner.
	let activeLesson = $derived.by(() => {
		if (activeFocus === null) return null;
		const steps = deckSteps(activeFocus, currentLevel);
		if (steps.length === 0) return null;
		// Read the store so answers synced from another device count.
		const answered = ($savedDeckProgress[activeFocus]?.attempts ?? 0) > 0;
		const saved = lessonState[activeFocus];
		const introduced = saved?.met ?? (answered ? steps.map((s) => s.id) : []);
		return lessonStatus(steps, introduced);
	});

	/**
	 * Decide what the deck's intro wants of the next question: a new step to
	 * introduce, the steps to keep to, or (intro over, or out of the way of a
	 * "Practise 5" run and the welcome tour) nothing.
	 */
	function planDeckLesson(): void {
		presentingStep = null;
		lessonFilter = null;
		if (activeFocus === null || practise !== null || practicingMistakes || showOnboarding) return;
		const deck = activeFocus;
		const steps = deckSteps(deck);
		if (steps.length === 0) return;
		const intro = introState(deck, steps);
		// Under the learner's own case pick and number setting.
		const cases = selectedCase === 'all' ? effectiveEnabledCases : [selectedCase];
		const numbers = allowedNumbers();
		const usable = deckLevelTemplates(deck, get(progress).level).filter(
			(t) => cases.includes(t.requiredCase) && numbers.includes(t.number)
		);
		const plan = planLesson({
			steps,
			introduced: intro.met,
			rightOnNewest: intro.right,
			askable: (step) => usable.some(step.matches)
		});
		presentingStep = plan.present;
		lessonFilter = plan.filter;
	}

	/** A right answer on the newest step brings the next one closer. */
	function countLessonAnswer(deck: FocusTopic, template: SentenceTemplate, correct: boolean): void {
		const intro = lessonState[deck];
		if (!correct || intro === undefined || intro.right >= STEP_TARGET) return;
		const status = lessonStatus(deckSteps(deck), intro.met);
		if (status.next === null || status.newest === null || !status.newest.matches(template)) return;
		lessonState = saveIntro(deck, { ...intro, right: intro.right + 1 });
	}

	/** Open the whole deck now: every step counts as met. */
	function skipDeckIntro(deck: FocusTopic, from: 'card' | 'banner'): void {
		const steps = deckSteps(deck);
		const status = lessonStatus(steps, introState(deck, steps).met);
		markCardSeen(`deck:${deck}`);
		// Nothing left to skip: the card's second button only closed it.
		if (status.next === null) return;
		posthog.capture('deck_intro_skipped', {
			deck,
			slug: focusDef(deck).slug,
			from,
			met: status.met,
			steps: status.total,
			level: currentLevel
		});
		lessonState = saveIntro(deck, finishedIntro(steps));
		presentingStep = null;
		lessonFilter = null;
	}

	/** Start the deck's intro again from its first step. */
	function replayDeckIntro(deck: FocusTopic): void {
		posthog.capture('deck_intro_replayed', {
			deck,
			slug: focusDef(deck).slug,
			level: currentLevel
		});
		lessonState = saveIntro(deck, { met: [], right: 0 });
		// The steps are the point of a replay, so nothing else holds them back.
		if (practise !== null) endPractise();
		selectedCase = 'all';
		generateNextQuestion();
	}

	// How far the active deck is towards complete; follows the saved progress
	// store, so answers from another tab or a sync show too.
	let activeDeckCompletion = $derived(
		activeFocus === null
			? null
			: deckCompletion($savedDeckProgress[activeFocus], activeDeckCells(activeFocus))
	);

	/**
	 * Count a deck answer. A right one without a hint counts towards its case
	 * and number cell, which is what completes the deck.
	 */
	function recordDeckAnswerTracked(
		deck: FocusTopic,
		correct: boolean,
		slot: { case: Case; number: Number_; hinted: boolean }
	): void {
		pinIntro(deck);
		const saved = loadDeckProgress()[deck];
		const before = saved?.attempts ?? 0;
		const cells = activeDeckCells(deck);
		const wasComplete = deckCompletion(saved, cells).complete;
		recordDeckAnswer(
			deck,
			correct,
			Date.now(),
			correct && !slot.hinted ? deckCellKey(slot.case, slot.number) : undefined
		);
		if (before < DECK_ENGAGED_THRESHOLD && before + 1 >= DECK_ENGAGED_THRESHOLD) {
			posthog.capture('deck_engaged', {
				deck,
				slug: focusDef(deck).slug,
				questions: DECK_ENGAGED_THRESHOLD
			});
		}
		if (!wasComplete && deckCompletion(loadDeckProgress()[deck], cells).complete) {
			posthog.capture('deck_completed', {
				deck,
				slug: focusDef(deck).slug,
				level: currentLevel,
				questions: before + 1
			});
		}
	}

	function leaveDeck(): void {
		selectedDeck = null;
		deckWord = null;
		const back = deckReturnChapter;
		setDeckReturn(null);
		if (back) handleChapterChange(back.book, back.chapter);
		else generateNextQuestion();
	}

	/**
	 * Turn a deck on: step out of the chapter (kept for the way back) and drop
	 * a single-case or single-paradigm filter. The caller asks the next question.
	 */
	function enterDeck(deck: FocusTopic): void {
		if (deck !== 'demonstratives') deckWord = null;
		selectedDeck = deck;
		// A deck asks only its own sentences, so it ends mistake review.
		practicingMistakes = false;
		lastMistakeIndex = -1;
		if (chapterBook && chapterSelection) {
			setDeckReturn({ book: chapterBook, chapter: chapterSelection });
			chapterBook = null;
			chapterSelection = null;
			saveChapterToStorage();
		} else {
			deckReturnChapter = loadDeckReturnChapter();
		}
		selectedCase = 'all';
		selectedParadigm = null;
	}

	/** Turn the deck off without asking a question or returning to its chapter. */
	function leaveDeckSilently(): void {
		if (selectedDeck === null) return;
		selectedDeck = null;
		deckWord = null;
		setDeckReturn(null);
	}

	/**
	 * The cases a deck has sentences for under the number and level filters.
	 * `numberMode` checks a setting before it is applied.
	 */
	function casesInDeck(
		deck: FocusTopic,
		numberMode: 'sg' | 'pl' | 'both' = effectiveNumberMode
	): Case[] {
		const difficulties = curriculum[get(progress).level].unlocked_difficulty;
		const both = numberMode === 'both' || focusDef(deck).bothNumbers === true;
		const templates = templatesForFocus(deckSourceTemplates(focusDef(deck)), deck).filter(
			(t) => difficulties.includes(t.difficulty) && (both || t.number === numberMode)
		);
		return effectiveEnabledCases.filter((c) => templates.some((t) => t.requiredCase === c));
	}

	// Cases the active deck has no sentences for: the pill bar greys them out,
	// and picking one asks before leaving the deck.
	let casesOutsideDeck: Case[] = $derived.by(() => {
		if (activeFocus === null) return [];
		const inDeck = casesInDeck(activeFocus);
		return pillCases.filter((c) => !inDeck.includes(c));
	});

	/**
	 * A change that would take the learner out of the deck, waiting for them to
	 * confirm. `label` names what they picked ("Dative", "plural only").
	 */
	let leaveDeckPrompt = $state<{ label: string; confirm: () => void } | null>(null);

	// The Practice link (or Back) changes ?deck= without rebuilding this page,
	// so follow the URL. The page's own URL updates use replaceState, which
	// does not come through here.
	afterNavigate((nav) => {
		if (!initialized || nav.type === 'enter' || nav.to === null) return;
		const next = focusFromSlug(nav.to.url.searchParams.get('deck'));
		// A word link (?word=tenhle) can change the word within the same deck.
		const word = nav.to.url.searchParams.get('word');
		const nextWord =
			next === 'demonstratives' && word !== null && demonstrativeLemmas().includes(word)
				? word
				: null;
		if (next === selectedDeck) {
			if (nextWord !== deckWord) {
				deckWord = nextWord;
				generateNextQuestion();
			}
			return;
		}
		if (next === null) {
			leaveDeck();
			return;
		}
		const inChapter = chapterBook !== null;
		enterDeck(next);
		deckWord = nextWord;
		if (inChapter) handleChapterChange(null, null);
		else generateNextQuestion();
	});

	/**
	 * Sentence templates for noun drills, narrowed to the focus topic if one is
	 * on, and within it to the steps its intro has reached.
	 */
	function nounTemplates(): SentenceTemplate[] {
		const templates = templatesForFocus(loadTemplates(), activeFocus);
		return lessonFilter === null ? templates : templates.filter(lessonFilter);
	}

	// Derived: which content types can actually be generated, mirroring the
	// contentDecision precedence (wordMode 'adjectives' => adjectives only).
	let enabledContentTypes = $derived.by(() => {
		const wm = effectiveWordMode;
		const cm = effectiveContentMode;
		if (wm === 'adjectives') {
			return { nouns: false, pronouns: false, adjectives: true };
		}
		return {
			nouns: cm === 'nouns' || cm === 'both',
			pronouns: cm === 'pronouns' || cm === 'both',
			adjectives: wm === 'both'
		};
	});

	// Derived: cases that have ≥1 eligible item at this level/mode (auto-hide-empty
	// safety net). Recomputes only on level/mode/settings change, never per question.
	// In assignment mode the teacher's explicit case selection governs, so we keep
	// the full set here and let `enabledCases` (= assignment.selectedCases) constrain.
	let availableCases: Case[] = $derived.by(() => {
		if (assignmentInfo) return [...ALL_CASES];
		return casesWithContent({
			level: currentLevel,
			includeNouns: enabledContentTypes.nouns,
			includePronouns: enabledContentTypes.pronouns,
			includeAdjectives: enabledContentTypes.adjectives,
			numberMode: effectiveNumberMode,
			nounFilter: selectedParadigm ? (w) => w.paradigm === selectedParadigm : undefined
		});
	});

	// Cases the pill bar offers: in chapter mode only the ones the chapter teaches.
	let pillCases: Case[] = $derived.by(() => {
		const chapter = getSelectedKzkChapter();
		return chapter
			? availableCases.filter((c) => chapter.unlockedCases.includes(c))
			: availableCases;
	});

	// Cases this CEFR level hasn't unlocked yet but a higher one does — shown as
	// greyed "locked" pills that upsell the unlocking level. Suppressed in
	// assignment mode (the teacher's case selection governs there).
	// In chapter mode, the cases a later lesson of the book introduces.
	// `unlock` opens the lesson (or level) with that case selected.
	let lockedCases: (LockedCase & { unlock: () => void; current: string; action: string })[] =
		$derived.by(() => {
			if (assignmentInfo) return [];
			const chapter = getSelectedKzkChapter();
			if (chapter && chapterBook) {
				const book = chapterBook;
				const chapters = kzkChapters[book].chapters;
				const later = chapters.slice(chapters.findIndex((ch) => ch.id === chapter.id) + 1);
				return ALL_CASES.filter((c) => !chapter.unlockedCases.includes(c)).flatMap((c) => {
					const target = later.find((ch) => ch.unlockedCases.includes(c));
					if (!target) return [];
					return [
						{
							case: c,
							unlockAt: target.label,
							current: chapter.label,
							action: `Go to ${target.label}`,
							unlock: () => {
								// The chapter change keeps a case its new lesson teaches.
								selectedCase = c;
								handleChapterChange(book, target.id);
							}
						}
					];
				});
			}
			return lockedCasesForLevel(currentLevel).map((l) => ({
				case: l.case,
				unlockAt: l.unlockLevel,
				current: currentLevel,
				action: `Move up to ${l.unlockLevel}`,
				unlock: () => {
					handleLevelChange(l.unlockLevel, false);
					handleCaseSelect(l.case);
				}
			}));
		});

	// Content toggles this level hasn't unlocked — shown greyed in the drill
	// settings, offering the level that unlocks them (same rules as lockedCases).
	let lockedContent: { content: GatedContent; unlockLevel: Difficulty }[] = $derived.by(() =>
		assignmentInfo || getSelectedKzkChapter() ? [] : lockedContentForLevel(currentLevel)
	);

	/**
	 * The open "move up a level?" prompt, if any: for a locked case pill or a
	 * locked content toggle. `name` fills "X unlocks at B1"; `confirm` runs
	 * after the level change to turn the picked thing on.
	 */
	let levelUpPrompt: {
		name: string;
		/** What unlocks it: a CEFR level, or a lesson in chapter mode. */
		unlockAt: string;
		/** What the learner is on now, which doesn't cover it. */
		current: string;
		/** The confirm button: "Move up to A2", "Go to Lekce 17". */
		action: string;
		/** How the prompt refers back to it: "start practicing it / them". */
		pronoun: 'it' | 'them';
		confirm: () => void;
	} | null = $state(null);

	const GATED_CONTENT_NAMES: Record<GatedContent, { name: string; pronoun: 'it' | 'them' }> = {
		pronouns: { name: 'Pronouns', pronoun: 'them' },
		adjectives: { name: 'Adjectives', pronoun: 'them' },
		demonstratives: { name: 'Ten, ta, to', pronoun: 'them' }
	};

	/** Move up to the level that unlocks a content toggle, then turn it on. */
	function unlockContent(content: GatedContent, level: Difficulty): void {
		handleLevelChange(level, false);
		const cm = drillSettings.contentMode ?? 'nouns';
		const wm = drillSettings.wordMode ?? 'nouns';
		const base = {
			selectedDrillTypes: drillSettings.selectedDrillTypes,
			numberMode: drillSettings.numberMode,
			contentMode: cm,
			wordMode: wm,
			includeDemonstratives: drillSettings.includeDemonstratives
		};
		if (content === 'pronouns') {
			handleSettingsChange({
				...base,
				contentMode: cm === 'pronouns' ? 'pronouns' : 'both',
				// Adjectives-only would hide the pronouns just turned on.
				wordMode: wm === 'adjectives' ? 'both' : wm
			});
		} else if (content === 'adjectives') {
			handleSettingsChange({ ...base, wordMode: wm === 'adjectives' ? 'adjectives' : 'both' });
		} else {
			handleSettingsChange({ ...base, includeDemonstratives: true });
		}
	}

	// How many of the *available* cases the user has enabled — drives the filter
	// badge/Reset against the gated universe rather than all 7.
	let availableEnabledCount = $derived(
		enabledCases.filter((c) => availableCases.includes(c)).length
	);

	// Settings expanded state
	let settingsExpanded = $state(false);
	let settingsButton: HTMLButtonElement | undefined = $state();
	let caseFilterExpanded = $state(false);
	let showExitAssignmentConfirm = $state(false);
	let chapterPickerOpen = $state(false);
	let practicingMistakes = $state(false);
	let lastMistakeIndex = $state(-1);
	// Missed questions come back a few questions later in the same session
	// (see retry-queue.ts). `currentRetry` is set while one is on screen, with
	// `attempts` counting this re-ask.
	let retryQueue = $state<RetryItem[]>([]);
	let currentRetry = $state<RetryItem | null>(null);
	const RECENT_TEMPLATE_LIMIT = 5;
	const RECENT_LEMMA_LIMIT = 8;
	let recentTemplateIds: string[] = [];
	let recentNounLemmas: string[] = [];
	let recentAdjectiveLemmas: string[] = [];
	let recentPronounLemmas: string[] = [];

	function pushRecent(buf: string[], id: string, limit: number): void {
		buf.push(id);
		if (buf.length > limit) buf.shift();
	}

	let relevantMistakeCount = $derived(
		selectedCase === 'all'
			? mistakes.filter((m) => effectiveEnabledCases.includes(m.question.case)).length
			: mistakes.filter((m) => m.question.case === selectedCase).length
	);

	// Derived: case strengths for pill bar (reactive to progress changes)
	let caseStrengths = $derived.by(() => {
		// Touch currentProgress to make this reactive
		void currentProgress;
		return getAllCaseStrengths();
	});

	// Reference sidebar
	let refSidebarOpen = $state(false);
	let refSidebarWord = $state('');
	let refSidebarPronoun = $state('');
	let refSidebarTab = $state<'declension' | 'pronouns' | 'cases'>('cases');

	// Case of the current pronoun question, so the pronoun table opens on it.
	let refSidebarPronounCase = $derived.by(() => {
		const q = question;
		return q?.wordCategory === 'pronoun' ? q.case : null;
	});
	// Gender paradigm the current adjective question agrees with — the sidebar's
	// adjective table outlines this column so learners can find the relevant forms.
	let refSidebarAdjGenderKey = $derived.by(() => {
		const q = question;
		return q?.wordCategory === 'adjective' && q.adjective ? getAdjectiveGenderKey(q.word) : null;
	});

	function handleWordClick(lemma: string) {
		const pronounBank = loadPronounBank();
		const isPronoun = pronounBank.some((p) => p.lemma === lemma);
		if (isPronoun) {
			refSidebarPronoun = lemma;
			refSidebarWord = '';
			refSidebarTab = 'pronouns';
		} else {
			refSidebarWord = lemma;
			refSidebarPronoun = '';
			refSidebarTab = 'declension';
		}
		refSidebarOpen = true;
	}

	function openReferenceSidebar() {
		// Same lemma resolution as the sync effect: for adjective/pronoun questions,
		// question.word is a hidden agreement noun, not the word shown on screen.
		if (question?.wordCategory === 'pronoun' && question.pronoun) {
			refSidebarPronoun = question.pronoun.lemma;
		} else if (question?.wordCategory === 'adjective' && question.adjective) {
			refSidebarWord = question.adjective.lemma;
		} else {
			refSidebarWord = question?.word.lemma ?? multiStepQuestion?.word.lemma ?? '';
		}
		refSidebarTab = 'cases';
		refSidebarOpen = true;
	}

	function toggleReferenceSidebar() {
		if (refSidebarOpen) {
			refSidebarOpen = false;
		} else {
			openReferenceSidebar();
		}
	}

	function dismissOnboarding() {
		showOnboarding = false;
		try {
			localStorage.setItem('sklonuj_onboarded', '1');
		} catch {
			// ignore
		}
		// A deck opened under the tour starts its intro now, not a question late.
		if (activeFocus !== null && !submitted) generateNextQuestion();
	}

	// Keep sidebar word in sync with the current question. Reacts only to question
	// changes — refSidebarOpen is read untracked so that opening the sidebar (e.g.
	// via a lemma click, which sets the word explicitly) doesn't re-run this and
	// clobber the clicked word with the question's hidden agreement noun.
	$effect(() => {
		const q = question;
		const msq = multiStepQuestion;
		if (!untrack(() => refSidebarOpen)) return;
		if (q) {
			if (q.wordCategory === 'pronoun' && q.pronoun) {
				refSidebarPronoun = q.pronoun.lemma;
			} else if (q.wordCategory === 'adjective' && q.adjective) {
				refSidebarWord = q.adjective.lemma;
			} else {
				const lemma = q.word.lemma;
				if (lemma) refSidebarWord = lemma;
			}
		} else if (msq) {
			const lemma = msq.word.lemma;
			if (lemma) refSidebarWord = lemma;
		}
	});

	import { initDarkMode } from '$lib/darkmode';

	// Subscribe to progress store to keep local rune state in sync
	$effect(() => {
		const unsubscribe = progress.subscribe((value) => {
			currentProgress = value;
		});
		return unsubscribe;
	});

	// Keep URL in sync with filter state so the link is always shareable
	$effect(() => {
		// Read reactive dependencies to track them
		void selectedCase;
		void enabledCases;
		void selectedParadigm;
		void selectedDeck;
		void deckWord;

		if (initialized) {
			syncStateToUrl();
		}
	});

	// Reset a single-case filter that the current level or chapter no longer
	// exposes (e.g. dropping to A1 with `ins` selected, or a stale
	// `?selectCase=ins` URL). Prevents the single-case generation path from
	// drilling a hidden case.
	$effect(() => {
		if (initialized && selectedCase !== 'all' && !pillCases.includes(selectedCase)) {
			selectedCase = 'all';
		}
	});

	// Assignment mode: load assignment data from URL param
	function isAssignmentResponse(v: unknown): v is AssignmentInfo {
		if (!isRecord(v)) return false;
		return (
			typeof v.title === 'string' &&
			typeof v.classId === 'string' &&
			Array.isArray(v.selectedCases) &&
			typeof v.targetQuestions === 'number'
		);
	}

	// Fetches the assignment config from the API. Resolves to null after
	// redirecting to sign-in on 401; rejects on any other failure.
	function fetchAssignmentConfig(paramId: string): Promise<unknown> {
		return fetch(`/api/assignment-progress?assignmentId=${paramId}`).then((res) => {
			if (res.status === 401) {
				const returnTo = `/?assignment=${paramId}`;
				// eslint-disable-next-line svelte/no-navigation-without-resolve -- constructed auth URL with encoded returnTo
				goto(`/auth?returnTo=${encodeURIComponent(returnTo)}`);
				return null;
			}
			if (!res.ok) throw new Error('Failed to load assignment');
			return res.json();
		});
	}

	// The streamed promise from +page.server.ts is used at most once: after
	// that (e.g. re-entering the same assignment via history) the progress it
	// carries may be stale, so later activations go through the API.
	let consumedAssignmentConfig: Promise<unknown> | null = null;

	// Resolves the assignment config for `paramId`, preferring the promise
	// streamed with the page load (its query started during SSR) when it is for
	// this id and hasn't been consumed yet; otherwise, or when the streamed
	// value is null (missing / unauthorized / failed), asks the API, which
	// reports the real status.
	function resolveAssignmentConfig(paramId: string): Promise<unknown> {
		const streamed: unknown = untrack(() => page.data.assignmentConfig);
		const streamedFor: unknown = untrack(() => page.data.assignmentConfigId);
		if (
			streamed instanceof Promise &&
			streamedFor === paramId &&
			streamed !== consumedAssignmentConfig
		) {
			consumedAssignmentConfig = streamed;
			return streamed.then(
				(value: unknown) => value ?? fetchAssignmentConfig(paramId),
				() => fetchAssignmentConfig(paramId)
			);
		}
		return fetchAssignmentConfig(paramId);
	}

	// Sync assignment mode from URL. Only subscribes to page.url — reads
	// assignmentId via untrack() so internal state changes (startAssignment,
	// exitAssignmentMode) don't cause the effect to re-run and fight with them.
	$effect(() => {
		const paramId = page.url.searchParams.get('assignment');
		const currentId = untrack(() => assignmentId);
		if (paramId && paramId !== currentId) {
			assignmentId = paramId;
			assignmentLoading = true;
			resolveAssignmentConfig(paramId)
				.then((data: unknown) => {
					if (data === null) return;
					if (isAssignmentResponse(data)) {
						const assignmentCases = data.selectedCases.filter(isCaseValue);
						if (assignmentCases.length === 0) {
							assignmentId = null;
							assignmentInfo = null;
							assignmentError =
								'Assignment is malformed — no cases selected. Contact your teacher.';
							clearAssignmentErrorAfterDelay();
							if (!question) {
								generateNextQuestion();
							}
							return;
						}
						assignmentInfo = data;
						const fetchedWordMode: WordMode =
							data.contentMode === 'adjectives'
								? 'adjectives'
								: data.contentMode === 'all' || data.includeAdjectives === true
									? 'both'
									: 'nouns';
						const fetchedContentMode: ContentMode =
							data.contentMode === 'nouns' ||
							data.contentMode === 'pronouns' ||
							data.contentMode === 'both'
								? data.contentMode
								: data.contentMode === 'adjectives'
									? 'nouns'
									: 'both';
						drillSettings = {
							selectedCases: assignmentCases,
							selectedDrillTypes: data.selectedDrillTypes.filter(isDrillType),
							numberMode: data.numberMode,
							contentMode: fetchedContentMode,
							wordMode: fetchedWordMode
						};
						enabledCases = [...assignmentCases];
						selectedCase = 'all';
						chapterBook = null;
						chapterSelection = null;
						if (data.completedAt !== null && !suppressCompletionModal) {
							showCompletionModal = true;
						} else {
							if (!suppressCompletionModal) generateNextQuestion();
							suppressCompletionModal = false;
						}
						const isReviewMode = page.url.searchParams.get('mode') === 'review';
						showAppliedToast(data.title, isReviewMode);
					}
				})
				.catch(() => {
					assignmentId = null;
					assignmentInfo = null;
					if (!question) {
						generateNextQuestion();
					}
				})
				.finally(() => {
					assignmentLoading = false;
				});
		}
		if (!paramId && currentId) {
			assignmentId = null;
			assignmentInfo = null;
		}
	});

	// Activate assignment-specific mistake review from API data
	async function activateAssignmentMistakeReview(aId: string): Promise<boolean> {
		try {
			const res = await fetch(`/api/assignment-progress?assignmentId=${aId}`);
			if (!res.ok) return false;
			const data: unknown = await res.json();
			if (!isRecord(data) || !Array.isArray(data.mistakes)) return false;

			// Determine the assignment's drill types to generate matching questions
			const assignmentDrillTypes = Array.isArray(data.selectedDrillTypes)
				? data.selectedDrillTypes.filter((v: unknown): v is string => typeof v === 'string')
				: [];
			const needsTemplates =
				assignmentDrillTypes.includes('case_identification') ||
				assignmentDrillTypes.includes('sentence_fill_in');

			const wordBank = loadWordBank();
			const pronounBank = loadPronounBank();
			const templates = needsTemplates ? loadTemplates() : [];
			const generatedMistakes: DrillResult[] = [];
			const seen: Record<string, true> = {};
			for (const m of data.mistakes) {
				if (
					!isRecord(m) ||
					typeof m.word !== 'string' ||
					typeof m.case !== 'string' ||
					typeof m.number !== 'string'
				)
					continue;
				const key = `${m.word}|${m.case}|${m.number}`;
				if (seen[key]) continue;
				seen[key] = true;
				const targetCase = m.case;
				const targetNumber = m.number;
				if (!isCaseValue(targetCase) || (targetNumber !== 'sg' && targetNumber !== 'pl')) continue;
				const word = wordBank.find((w) => w.lemma === m.word);
				if (word) {
					// Pick a random drill type from the assignment's types
					const drillType =
						assignmentDrillTypes.length > 0
							? assignmentDrillTypes[Math.floor(Math.random() * assignmentDrillTypes.length)]
							: 'form_production';
					let q: DrillQuestion | null = null;
					if (drillType === 'case_identification' || drillType === 'sentence_fill_in') {
						const matching = templates.filter(
							(t) => t.requiredCase === targetCase && t.number === targetNumber
						);
						if (matching.length > 0) {
							const template = matching[Math.floor(Math.random() * matching.length)];
							q =
								drillType === 'case_identification'
									? generateCaseIdentification(template, word)
									: generateSentenceDrill(template, word);
						}
					}
					// Fall back to form production
					if (!q) q = generateFormProduction(word, targetCase, targetNumber);
					if (q)
						generatedMistakes.push({
							question: q,
							userAnswer: '',
							correct: false,
							nearMiss: false
						});
				} else {
					const pronoun = pronounBank.find((p) => p.lemma === m.word);
					if (pronoun) {
						const q = generatePronounFormProduction(pronoun, targetCase, targetNumber);
						if (q)
							generatedMistakes.push({
								question: q,
								userAnswer: '',
								correct: false,
								nearMiss: false
							});
					}
				}
			}
			if (generatedMistakes.length === 0) return false;
			mistakes = generatedMistakes;
			practicingMistakes = true;
			lastMistakeIndex = -1;
			// Mistake review is its own mode: it asks bare forms on any topic.
			leaveDeckSilently();
			chapterBook = null;
			chapterSelection = null;
			saveChapterToStorage();
			generateNextQuestion();
			return true;
		} catch {
			return false;
		}
	}

	// Activate stored-mistake review mode (reused by ?mode=review and the review button)
	function activateStoredMistakeReview(): boolean {
		const uniqueKeys = getUniqueMistakeKeys();
		if (uniqueKeys.length === 0) return false;
		const wordBank = loadWordBank();
		const pronounBank = loadPronounBank();
		const generatedMistakes: DrillResult[] = [];
		for (const mk of uniqueKeys) {
			const word = wordBank.find((w) => w.lemma === mk.lemma);
			if (word) {
				const q = generateFormProduction(word, mk.targetCase, mk.targetNumber);
				if (q) {
					generatedMistakes.push({
						question: q,
						userAnswer: '',
						correct: false,
						nearMiss: false
					});
				}
			} else {
				const pronoun = pronounBank.find((p) => p.lemma === mk.lemma);
				// A determiner (můj, ten, tenhle…) is re-asked in a fresh sentence:
				// its form depends on the noun, which the mistake doesn't keep.
				const q = pronoun
					? generatePronounFormProduction(pronoun, mk.targetCase, mk.targetNumber)
					: reviewDeterminerQuestion(mk.lemma, mk.targetCase, mk.targetNumber, get(progress));
				if (q) {
					generatedMistakes.push({
						question: q,
						userAnswer: '',
						correct: false,
						nearMiss: false
					});
				}
			}
		}
		if (generatedMistakes.length > 0) {
			mistakes = generatedMistakes;
			practicingMistakes = true;
			lastMistakeIndex = -1;
			// Mistake review is its own mode: it asks bare forms on any topic.
			leaveDeckSilently();
			chapterBook = null;
			chapterSelection = null;
			saveChapterToStorage();
			return true;
		}
		return false;
	}

	// Leaving for another page of the app: send what is pending before that
	// page's data is loaded, so it does not load a state one sync behind (the
	// profile page used to re-run every server load on mount to make up for it).
	beforeNavigate(() => {
		flushSync();
		flushGuestSessionSync();
	});

	// Its own effect, with nothing reactive read in its body, so the listeners
	// live exactly as long as the page does.
	$effect(() => {
		// Flush pending syncs when the tab is hidden or closed, to avoid data
		// loss. `visibilitychange` is the one event phones reliably fire when
		// the browser is backgrounded or the tab swiped away.
		// sendBeacon does not reliably send Origin or Content-Type: application/json,
		// so the server's CSRF/content-type checks would silently reject it.
		// fetch with keepalive:true is the spec-recommended replacement and sends
		// full headers while surviving page unload.
		function flushPendingSyncs(): void {
			flushSync();
			flushGuestSessionSync();
		}
		function handleVisibilityChange(): void {
			if (document.visibilityState === 'hidden') flushPendingSyncs();
		}

		window.addEventListener('beforeunload', flushPendingSyncs);
		window.addEventListener('pagehide', flushPendingSyncs);
		document.addEventListener('visibilitychange', handleVisibilityChange);
		// Signing out clears this device: send what is pending while the data
		// is still the learner's, and drop whatever is queued once it is not
		// (a sync of the emptied store would overwrite the account's scores).
		const stopBeforeSignOut = onBeforeSignOut(flushPendingSyncs);
		const stopCleared = onLocalUserStateCleared(dropPendingSync);

		return () => {
			stopBeforeSignOut();
			stopCleared();
			window.removeEventListener('beforeunload', flushPendingSyncs);
			window.removeEventListener('pagehide', flushPendingSyncs);
			document.removeEventListener('visibilitychange', handleVisibilityChange);
			// Leaving for another page of the app: send what is pending now.
			flushPendingSyncs();
		};
	});

	// Initialize once on mount and clean up the timer on destroy. This was an
	// effect that read and then wrote `initialized`, so it ran a second time,
	// and the teardown of the first run stopped the leaderboard refresh timer
	// for good.
	onMount(() => {
		initialized = true;
		initDarkMode();
		warmUpVoices();
		void loadAudioIndex().then(() => {
			// Manifest arrival can flip TTS availability on browsers without Web Speech.
			ttsAvailable = isTTSAvailable();
		});
		ttsAvailable = isTTSAvailable();
		if (!ttsAvailable) {
			// Chrome loads voices async — listen for when Czech voice becomes available
			onCzechVoiceReady(() => {
				ttsAvailable = true;
			});
		}
		const storedAutoplay = localStorage.getItem('sklonuj_autoplay');
		if (storedAutoplay !== null) {
			autoplayAudio = storedAutoplay !== 'false';
		}
		if (localStorage.getItem('sklonuj_onboarded') === '1') {
			showOnboarding = false;
		}
		levelSettingsMap = loadLevelSettings();
		applyLevelSettings(currentLevel);
		announcement = activeAnnouncement();
		loadChapterFromStorage();
		loadChapterScores();

		// A deck link wins over whatever was open. Arriving without one after a
		// deck was left by navigating away goes back to the chapter it started
		// from; a word-pattern link is its own scope, so the chapter waits.
		if (selectedDeck !== null) {
			enterDeck(selectedDeck);
		} else if (selectedParadigm === null) {
			const back = loadDeckReturnChapter();
			if (back) {
				saveDeckReturnChapter(null);
				if (chapterBook === null) {
					chapterBook = back.book;
					chapterSelection = back.chapter;
					saveChapterToStorage();
				}
			}
		}

		// If chapter mode is active, apply its constraints
		if (chapterBook && chapterSelection) {
			const chapter = getSelectedKzkChapter();
			if (chapter) {
				enabledCases = [...chapter.unlockedCases];
				if (!chapter.pluralUnlocked) {
					drillSettings = { ...drillSettings, numberMode: 'sg' };
				}
				// Set CEFR level to match the chapter position
				const chIdx = kzkChapters[chapterBook].chapters.findIndex(
					(ch) => ch.id === chapterSelection
				);
				if (chapterBook === 'kzk1') {
					setLevel(chIdx >= 13 ? 'A2' : 'A1');
				} else if (chapterBook === 'kzk2') {
					setLevel('B1');
				}
			}
		}

		// Apply URL query params for shareable filter links
		const params = page.url.searchParams;

		// ?selectParadigm= is applied at declaration time (see selectedParadigm)
		// so the banner is already in the SSR HTML; it has no init side effects.

		// ?selectCase= auto-selects a single case pill (e.g. from resources/czech-cases)
		const selectCaseParam = params.get('selectCase');
		if (selectCaseParam) {
			const matchedCase = ALL_CASES.find((c) => c === selectCaseParam);
			if (matchedCase) {
				selectedCase = matchedCase;
				enabledCases = [...ALL_CASES];
				chapterBook = null;
				chapterSelection = null;
				saveChapterToStorage();
				// Honor the deep-link's intent: if this case is gated at the current
				// level, raise to the lowest level that unlocks it (unlocked_cases is
				// monotonic, so this only ever raises). Otherwise the reset effect
				// below would silently bounce the selection back to "All".
				if (!curriculum[currentLevel]?.unlocked_cases.includes(matchedCase)) {
					const order: Difficulty[] = ['A1', 'A2', 'B1', 'B2'];
					const target = order.find((lvl) => curriculum[lvl]?.unlocked_cases.includes(matchedCase));
					if (target && target !== currentLevel) {
						setLevel(target);
						scheduleSyncToSupabase();
					}
				}
			}
		}

		// ?cases= comma-separated enabled cases (e.g. cases=gen,dat,acc)
		const casesParam = params.get('cases');
		if (casesParam) {
			const parsed: Case[] = casesParam.split(',').filter(isCaseValue);
			if (parsed.length > 0) {
				enabledCases = parsed;
				chapterBook = null;
				chapterSelection = null;
				saveChapterToStorage();
			}
		}

		// ?mode=review — auto-activate review mistakes mode
		// Suppress the completion modal so navigating here from the class
		// assignment page doesn't pop the celebration overlay.
		const modeParam = params.get('mode');
		if (modeParam === 'review') {
			suppressCompletionModal = true;
			const reviewAssignment = params.get('assignment');
			if (reviewAssignment) {
				void activateAssignmentMistakeReview(reviewAssignment);
			} else {
				activateStoredMistakeReview();
			}
		}

		// Hydrate progress from server-loaded Supabase data (available before
		// mount) so the first question is drawn from the account's progress.
		// The reconcile itself is shared with the layout, which mounts right
		// after, gets this same outcome and does the saving: guest data is
		// adopted, and local data stamped with another account is discarded,
		// never merged. Read once; no reactive dependency on page.data here.
		const serverProgress = progressFromSavedRow(page.data.savedProgress);
		if (user && serverProgress) {
			reconcileProgressOnLoad(user.id, serverProgress);
			// The row as loaded is what the account holds; syncs send only what
			// the local progress has on top of it.
			accountProgress = serverProgress;
		}

		// Anonymous visitors get a persistent guest id (and cookie) so the global
		// leaderboard can score them and window around them. Must precede the
		// leaderboard payload handling below, which looks the viewer up by id.
		if (!user) guestId = getOrCreateGuestId();

		// Global leaderboard for all users (including anonymous). The initial
		// payload is streamed from +page.server.ts (its query starts during SSR,
		// well before hydration); fall back to the API if it's missing or failed.
		const streamedLeaderboard: unknown = page.data.globalLeaderboard;
		if (streamedLeaderboard instanceof Promise) {
			streamedLeaderboard.then(
				(data: unknown) => {
					if (!applyGlobalLeaderboardData(data)) fetchGlobalLeaderboard();
				},
				() => fetchGlobalLeaderboard()
			);
		} else {
			fetchGlobalLeaderboard();
		}
		leaderboardRefreshTimer = setInterval(() => {
			fetchGlobalLeaderboard();
		}, 300_000);

		// Load today's session stats if logged in (student assignments arrive
		// in the SSR payload — see +page.server.ts)
		if (user) {
			loadTodaySession();
		}

		// Generate first question using hydrated progress.
		// If we're loading into assignment mode (?assignment=<id>) the effect
		// below will fetch the assignment config and generate the first
		// question with assignment-scoped settings. Skipping the initial
		// generation here prevents a Free-Practice-settings question from
		// flashing before the assignment fetch resolves (would leak the wrong
		// drill type or case set on cold navigation).
		const hasAssignmentParam = !!params.get('assignment');
		if (!hasAssignmentParam) {
			generateNextQuestion();
		}
		wordsLoading = false;

		return () => {
			if (leaderboardRefreshTimer) {
				clearInterval(leaderboardRefreshTimer);
				leaderboardRefreshTimer = null;
			}
		};
	});

	// Re-evaluate matching assignment when settings or assignments change
	$effect(() => {
		void drillSettings;
		void studentAssignments;
		void assignmentId;
		if (initialized) {
			checkAssignmentMatchToast();
		}
	});

	function pickDrillType(content: 'noun' | 'pronoun' = 'noun'): DrillType {
		// No case identification when a specific case is selected or fewer than 2 cases enabled
		let allowed = drillSettings.selectedDrillTypes;
		if (selectedCase !== 'all' || effectiveEnabledCases.length < 2) {
			allowed = allowed.filter((dt) => dt !== 'case_identification');
		}
		// multi_step (paradigm → case → form) is noun-only; a pronoun question
		// must never pick it, or the caller would fall through to a noun.
		if (content === 'pronoun') {
			allowed = allowed.filter((dt) => dt !== 'multi_step');
		}
		// No form_production when only nominative is in play (all-mode with just
		// nom enabled, or the nom chip selected) — nom→nom is trivial, and
		// re-picking another case would break the learner's selection.
		const activeCases = selectedCase === 'all' ? effectiveEnabledCases : [selectedCase];
		const nonNomCases = activeCases.filter((c) => c !== 'nom');
		if (nonNomCases.length === 0) {
			allowed = allowed.filter((dt) => dt !== 'form_production');
		}
		// multi_step is gated: KZK 2 any chapter, KZK 1 chapter 6+, or free practice
		if (!isMultiStepUnlocked()) {
			allowed = allowed.filter((dt) => dt !== 'multi_step');
		}
		// A focus topic lives in its sentences; a bare "genitive of X" has none.
		if (activeFocus !== null) {
			allowed = allowed.filter((dt) => dt !== 'form_production');
		}
		// multi_step requires templates (like sentence_fill_in), filter it the same way
		if (allowed.length === 0) allowed = ['sentence_fill_in'];

		if (allowed.length === 1) return allowed[0];

		// Check if sentence-based drills are viable (sentence_fill_in, case_identification, multi_step all need templates)
		const needsTemplates = allowed.some(
			(dt) => dt === 'case_identification' || dt === 'sentence_fill_in' || dt === 'multi_step'
		);
		if (needsTemplates) {
			const templates = nounTemplates();
			const prog = get(progress);
			const levelDifficulties = curriculum[prog.level].unlocked_difficulty;
			const eligibleTemplates = templates.filter(
				(t) =>
					activeCases.includes(t.requiredCase) &&
					matchesNumberMode(t.number) &&
					levelDifficulties.includes(t.difficulty)
			);

			if (eligibleTemplates.length === 0) {
				// No templates available — remove all template-requiring types
				allowed = allowed.filter(
					(dt) => dt !== 'case_identification' && dt !== 'sentence_fill_in' && dt !== 'multi_step'
				);
				if (allowed.length === 0) allowed = ['form_production'];
				if (allowed.includes('form_production')) return 'form_production';
				return allowed[Math.floor(Math.random() * allowed.length)];
			}
		}

		return allowed[Math.floor(Math.random() * allowed.length)];
	}

	function matchesNumberMode(templateNumber: Number_): boolean {
		if (effectiveNumberMode === 'both') return true;
		return templateNumber === effectiveNumberMode;
	}

	/** Numbers the current number mode lets a question use. */
	function allowedNumbers(): Number_[] {
		if (effectiveNumberMode === 'sg') return ['sg'];
		if (effectiveNumberMode === 'pl') return ['pl'];
		return ['sg', 'pl'];
	}

	/**
	 * The number for the next question, uniform over `allowedNumbers()`. Picked
	 * before the case so the spaced case pick weighs only this number's cells:
	 * a due singular cell must not choose a case whose question then lands on
	 * a fresh plural cell.
	 */
	function pickNumber(): Number_ {
		const numbers = allowedNumbers();
		return numbers[Math.floor(Math.random() * numbers.length)];
	}

	/**
	 * The active chapter's words (current + previous lessons) from the full
	 * bank, or null outside chapter mode / when the chapter lists none.
	 */
	function chapterWordPool(): WordEntry[] | null {
		if (chapterBook === null || chapterSelection === null) return null;
		const words = filterByParadigm([...chapterWordIndex.chapterWordsFor(chapterLemmaList)]);
		return words.length > 0 ? words : null;
	}

	/**
	 * Prefer the templates that drill the case (and number) the spaced picker
	 * chose, so the pick steers sentence drills too. Only templates that still
	 * have words count. When no template matches both, fall back to the case
	 * alone, then to the whole pool rather than hand `pickTemplate` an
	 * all-empty list.
	 */
	function preferCase<T extends { id: string; requiredCase: Case; number: Number_ }>(
		templates: T[],
		case_: Case,
		poolSize: (template: T) => number,
		number_?: Number_
	): T[] {
		// Narrowing to only recently used templates would defeat pickTemplate's
		// de-dup and repeat the same sentence back to back, so only prefer a
		// slice while it still has a fresh template.
		const fresh = (pool: T[]): boolean => pool.some((t) => !recentTemplateIds.includes(t.id));
		const inCase = templates.filter((t) => t.requiredCase === case_ && poolSize(t) > 0);
		if (number_ !== undefined) {
			const inCell = inCase.filter((t) => t.number === number_);
			if (fresh(inCell)) return inCell;
		}
		return fresh(inCase) ? inCase : templates;
	}

	/**
	 * `words` plus, in chapter mode, the chapter's own nouns (this lesson and
	 * every earlier one) that pass `accept`. The textbook teaching a word
	 * overrides its CEFR level, so these come from the whole bank.
	 */
	function withChapterWords(
		words: WordEntry[],
		accept: (w: WordEntry) => boolean,
		chapterWords: readonly WordEntry[] = chapterWordIndex.chapterWordsFor(chapterLemmaList)
	): WordEntry[] {
		if (chapterBook === null || chapterSelection === null) return words;
		if (chapterWords.length === 0) return words;
		const have = new Set(words.map((w) => w.lemma));
		// The paradigm choice and the pool change per question; they are applied
		// here, over the chapter's short list instead of the whole bank.
		const extras = chapterWords.filter(
			(w) =>
				(!selectedParadigm || w.paradigm === selectedParadigm) && !have.has(w.lemma) && accept(w)
		);
		return extras.length > 0 ? [...words, ...extras] : words;
	}

	/** Split candidate words into this chapter's, each earlier chapter's and general ones. */
	function chapterPoolsFor(words: WordEntry[]): ChapterPools<WordEntry> {
		const { currentLemmas, previousChapters } = getChapterLemmas();
		return splitChapterPools(
			words,
			currentLemmas,
			previousChapters,
			getChapterIndex() >= GENERAL_WORDS_FROM_CHAPTER_INDEX
		);
	}

	/**
	 * Pick a chapter-mode word for a case and number: this lesson's words most
	 * of the time, then earlier lessons (weighted per lesson), then a little of
	 * the level's general pool from lesson 13 on (see `chapter-words.ts`).
	 * `accept` narrows the chapter's own words the way `eligibleWords` is
	 * already narrowed.
	 */
	function pickWordForChapter(
		eligibleWords: WordEntry[],
		prog: Progress,
		case_: Case,
		number_: Number_,
		accept: (w: WordEntry) => boolean = () => true
	): WordEntry | null {
		const fits = (w: WordEntry): boolean => hasValidForm(w, case_, number_);
		const words = withChapterWords(eligibleWords.filter(fits), (w) => fits(w) && accept(w));
		const pool = pickChapterPool(chapterPoolsFor(words));
		// No chapter word has this form (and general words are off before lesson 13).
		const from = pool.length > 0 ? pool : words;
		return from.length > 0 ? pickWord(from, prog, case_, number_) : null;
	}

	/**
	 * Chapter mode picks the word pool before the sentence, so the lesson's
	 * share doesn't depend on how many templates its words happen to fit:
	 * `pickChapterPool` chooses the pool, then a template that takes one of
	 * its words, preferring the spaced case and number, then the case, then
	 * any template (a slice whose templates were all just shown is passed
	 * over, as in `preferCase`), then a word from the pool that template
	 * takes, weighted for the form it asks. Null when no template takes any
	 * word in the pool.
	 */
	function pickChapterSentence(
		templates: SentenceTemplate[],
		poolFor: (template: SentenceTemplate) => WordEntry[],
		prog: Progress,
		case_: Case,
		number_: Number_
	): { template: SentenceTemplate; word: WordEntry } | null {
		const pools = new Map(templates.map((t) => [t.id, poolFor(t)]));
		const lemmasOf = new Map(
			[...pools].map(([id, words]) => [id, new Set(words.map((w) => w.lemma))])
		);
		const takes = (t: SentenceTemplate, w: WordEntry): boolean =>
			lemmasOf.get(t.id)?.has(w.lemma) ?? false;
		const candidates = new Map([...pools.values()].flat().map((w) => [w.lemma, w]));

		const pool = pickChapterPool(chapterPoolsFor([...candidates.values()]));
		const inCase = templates.filter((t) => t.requiredCase === case_);
		const inCell = inCase.filter((t) => t.number === number_);
		const fits = new Map(templates.map((t) => [t.id, pool.filter((w) => takes(t, w))]));
		const slices = [inCell, inCase, templates];
		for (const [i, slice] of slices.entries()) {
			const usable = slice.filter((t) => (fits.get(t.id)?.length ?? 0) > 0);
			if (usable.length === 0) continue;
			const isLast = i === slices.length - 1;
			if (!isLast && usable.every((t) => recentTemplateIds.includes(t.id))) continue;
			const template = pickTemplate(usable, (t) => fits.get(t.id)?.length ?? 0);
			const word = pickWord(
				fits.get(template.id) ?? [],
				prog,
				template.requiredCase,
				template.number
			);
			return { template, word };
		}
		return null;
	}

	function getChapterIndex(): number {
		if (!chapterBook || !chapterSelection) return 0;
		const chapters = kzkChapters[chapterBook].chapters;
		const idx = chapters.findIndex((ch) => ch.id === chapterSelection);
		return idx >= 0 ? idx : 0;
	}

	/**
	 * Weighted template pick (see `pickWeightedTemplate`), preferring the case
	 * and number the spaced picker chose when given them. Pool sizes are
	 * memoised so the preference filter and the pick don't each rescan the
	 * word bank.
	 */
	function pickTemplate(
		templates: SentenceTemplate[],
		poolSize: (template: SentenceTemplate) => number,
		preferredCase?: Case,
		preferredNumber?: Number_
	): SentenceTemplate {
		const size = cachedPoolSize(poolSize);
		const pool =
			preferredCase === undefined
				? templates
				: preferCase(templates, preferredCase, size, preferredNumber);
		const picked = pickWeightedTemplate(pool, size, recentTemplateIds);
		if (!picked) throw new Error('pickTemplate called with empty templates array');
		return picked;
	}

	/**
	 * Nouns a sentence template can drill right now: level-gated candidates
	 * (paradigm-filtered), plus in chapter mode the chapter's coreLemmas that
	 * match the template's category even when their CEFR level isn't unlocked.
	 */
	function nounPoolForTemplate(template: SentenceTemplate, prog: Progress): WordEntry[] {
		const diffFiltered = filterByParadigm(
			getCandidates(template, prog, { skipSingularFirst: deckAsksBothNumbers })
		);
		// Past its CEFR level, but not past the sentence's own filters (already
		// applied by the index, once per chapter and sentence).
		if (chapterBook === null || chapterSelection === null) return diffFiltered;
		return withChapterWords(
			diffFiltered,
			() => true,
			chapterWordIndex.chapterWordsForTemplate(chapterLemmaList, template)
		);
	}

	function pickWord(
		candidates: WordEntry[],
		prog: Progress,
		case_: Case,
		number_: Number_
	): WordEntry {
		const filtered = candidates.filter((w) => !recentNounLemmas.includes(w.lemma));
		const pool = filtered.length > 0 ? filtered : candidates;
		const picked = weightedRandom(pool, prog, case_, number_);
		pushRecent(recentNounLemmas, picked.lemma, RECENT_LEMMA_LIMIT);
		return picked;
	}

	function pickAdjective(
		candidates: AdjectiveEntry[],
		prog: Progress,
		case_: Case,
		number_: Number_,
		word: WordEntry
	): AdjectiveEntry {
		const filtered = candidates.filter((a) => !recentAdjectiveLemmas.includes(a.lemma));
		const pool = filtered.length > 0 ? filtered : candidates;
		const picked = weightedRandomAdjective(pool, prog, case_, number_, word);
		pushRecent(recentAdjectiveLemmas, picked.lemma, RECENT_LEMMA_LIMIT);
		return picked;
	}

	function pickPronoun(
		candidates: PronounEntry[],
		prog: Progress,
		case_: Case,
		number_: Number_
	): PronounEntry {
		const filtered = candidates.filter((p) => !recentPronounLemmas.includes(p.lemma));
		const pool = filtered.length > 0 ? filtered : candidates;
		const picked = weightedRandomPronoun(pool, prog, case_, number_);
		pushRecent(recentPronounLemmas, picked.lemma, RECENT_LEMMA_LIMIT);
		return picked;
	}

	function generatePronounQuestion(): DrillQuestion | null {
		const prog = get(progress);
		const levelConfig = curriculum[prog.level];
		const unlockedDifficulties = levelConfig.unlocked_difficulty;

		const pronounBank = loadPronounBank();
		const eligiblePronouns = pronounBank.filter((p) => unlockedDifficulties.includes(p.difficulty));

		if (eligiblePronouns.length === 0) return null;

		// In chapter mode, filter by corePronounLemmas
		const isChapterMode = chapterBook !== null && chapterSelection !== null;
		const chapterPronounLemmas = isChapterMode
			? getSelectedKzkChapter()?.corePronounLemmas
			: undefined;
		// Pronouns a template can drill: level/chapter-gated and with a form in
		// the template's number.
		const pronounPoolForTemplate = (t: SentenceTemplate): PronounEntry[] =>
			getPronounCandidates(t, prog, chapterPronounLemmas).filter((p) =>
				t.number === 'sg' ? p.forms.sg !== null : p.forms.pl !== null
			);
		let candidates = eligiblePronouns;
		if (isChapterMode) {
			const chapter = getSelectedKzkChapter();
			if (chapter?.corePronounLemmas && chapter.corePronounLemmas.length > 0) {
				const chapterLemmas = new Set(chapter.corePronounLemmas);
				const filtered = eligiblePronouns.filter((p) => chapterLemmas.has(p.lemma));
				if (filtered.length > 0) candidates = filtered;
			}
		}

		const drillType = pickDrillType('pronoun');
		// Exclude vocative for pronoun drills (almost no pronoun has a vocative form),
		// and gate by the level's unlocked cases so the single-case branch can't
		// surface a pronoun in a case this level hides.
		const pronounCases: Case[] = (
			selectedCase === 'all' ? effectiveEnabledCases : [selectedCase]
		).filter((c) => c !== 'voc' && levelConfig.unlocked_cases.includes(c));
		if (pronounCases.length === 0) return null;
		// case_identification: drop nominative when there's an alternative — the
		// answer is too obvious from the slot ("To je on" → nom).
		const caseIdPool =
			drillType === 'case_identification' && selectedCase === 'all'
				? (() => {
						const nonNom = pronounCases.filter((c) => c !== 'nom');
						return nonNom.length > 0 ? nonNom : pronounCases;
					})()
				: pronounCases;
		// Pick number first - for pronouns, we need to respect whether the pronoun has sg or pl forms
		let number_: Number_ = pickNumber();

		// Filter candidates that have the right number forms
		let numberCandidates = candidates.filter((p) => {
			if (number_ === 'sg') return p.forms.sg !== null;
			return p.forms.pl !== null;
		});

		// If no candidates for this number, try the other
		if (numberCandidates.length === 0) {
			number_ = number_ === 'sg' ? 'pl' : 'sg';
			numberCandidates = candidates.filter((p) => {
				if (number_ === 'sg') return p.forms.sg !== null;
				return p.forms.pl !== null;
			});
			if (numberCandidates.length === 0) return null;
		}
		candidates = numberCandidates;

		// Then the case, weighed over the cells this number's question can advance.
		const case_ =
			caseIdPool.length === 1
				? caseIdPool[0]
				: (() => {
						const cells = pronounCellsByCase(
							candidates,
							caseIdPool,
							[number_],
							drillType === 'form_production'
								? 'form_production'
								: drillType === 'case_identification'
									? 'recognition'
									: 'production'
						);
						return pickWeightedCase(caseIdPool, (c) => cells.get(c) ?? []);
					})();

		// A pronoun asked on its own needs a bare form in that case and number
		// (the locative has none: it only occurs after a preposition).
		const bareCandidates = (c: Case): PronounEntry[] =>
			candidates.filter((p) => hasBarePronounForm(p, c, number_));
		/** Form production for `c`, or for another case when `c` is the (trivial) nominative. */
		const formProductionFor = (c: Case): DrillQuestion | null => {
			let fpCase = c;
			if (fpCase === 'nom') {
				const nonNom = pronounCases.filter((x) => x !== 'nom' && bareCandidates(x).length > 0);
				if (nonNom.length === 0) return null;
				fpCase = nonNom[Math.floor(Math.random() * nonNom.length)];
			}
			const withBareForm = bareCandidates(fpCase);
			if (withBareForm.length === 0) return null;
			const pronoun = pickPronoun(withBareForm, prog, fpCase, number_);
			return generatePronounFormProduction(pronoun, fpCase, number_);
		};

		if (drillType === 'form_production') {
			// Skip nominative for form_production (trivial)
			return formProductionFor(case_);
		} else if (drillType === 'sentence_fill_in') {
			// Use pronoun templates
			const templates = loadPronounTemplates();
			const eligibleTemplates = templates.filter(
				(t) =>
					pronounCases.includes(t.requiredCase) &&
					matchesNumberMode(t.number) &&
					unlockedDifficulties.includes(t.difficulty)
			);

			if (eligibleTemplates.length === 0) {
				// Fall back to form production
				return formProductionFor(case_);
			}

			const template = pickTemplate(
				eligibleTemplates,
				(t) => pronounPoolForTemplate(t).length,
				case_,
				number_
			);
			const validCandidates = pronounPoolForTemplate(template);

			if (validCandidates.length === 0) {
				// Fall back: pick any candidate and do form production
				return formProductionFor(case_);
			}

			const pronoun = pickPronoun(validCandidates, prog, template.requiredCase, template.number);
			return generatePronounSentenceDrill(template, pronoun);
		} else {
			// case_identification - use pronoun templates too
			const templates = loadPronounTemplates();
			const eligibleTemplates = templates.filter(
				(t) =>
					pronounCases.includes(t.requiredCase) &&
					matchesNumberMode(t.number) &&
					unlockedDifficulties.includes(t.difficulty)
			);

			if (eligibleTemplates.length === 0) return null;

			const template = pickTemplate(
				eligibleTemplates,
				(t) => pronounPoolForTemplate(t).length,
				case_,
				number_
			);
			const validCandidates = pronounPoolForTemplate(template);

			if (validCandidates.length === 0) return null;

			const pronoun = pickPronoun(validCandidates, prog, template.requiredCase, template.number);
			const placeholder = makePlaceholderWord(pronoun);

			// For case identification, create a question where the answer is the case name
			const q: DrillQuestion = {
				word: placeholder,
				template: template,
				correctAnswer: template.requiredCase,
				case: template.requiredCase,
				number: template.number,
				drillType: 'case_identification',
				wordCategory: 'pronoun',
				pronoun: pronoun
			};
			return q;
		}
	}

	function generateAdjectiveQuestion(requestedDrillType?: DrillType): DrillQuestion | null {
		const prog = get(progress);
		const levelConfig = curriculum[prog.level];
		if (!levelConfig.adjectives_unlocked) return null;
		const unlockedDifficulties = levelConfig.unlocked_difficulty;

		// Get eligible adjectives
		const adjCandidates = getAdjectiveCandidates(unlockedDifficulties);
		if (adjCandidates.length === 0) return null;

		// Get eligible nouns to pair with
		const wordBank = loadWordBank();
		// In chapter mode the chapter's own nouns join past their CEFR level.
		const isChapterMode = chapterBook !== null && chapterSelection !== null;
		const eligibleWords = withChapterWords(
			filterByParadigm(
				wordBank.filter(
					(w) =>
						unlockedDifficulties.includes(w.difficulty) &&
						nounTakesAdjectives(w) &&
						practiseNounFits(w)
				)
			),
			(w) => nounTakesAdjectives(w) && practiseNounFits(w)
		);
		if (eligibleWords.length === 0) return null;

		// Pick case — gate by the level's unlocked cases so the single-case branch
		// can't surface an adjective in a case this level hides.
		const activeCases = (selectedCase === 'all' ? effectiveEnabledCases : [selectedCase]).filter(
			(c) => levelConfig.unlocked_cases.includes(c)
		);
		if (activeCases.length === 0) return null;

		// For form_production: pick a case/number directly and generate without a sentence template
		if (requestedDrillType === 'form_production') {
			const nonNomCases = activeCases.filter((c) => c !== 'nom');
			if (nonNomCases.length === 0) return null;
			const number_: Number_ = pickNumber();
			const adjCells = adjectiveCellsByCase(adjCandidates, eligibleWords, nonNomCases, [number_]);
			const case_ = pickWeightedCase(nonNomCases, (c) => adjCells.get(c) ?? []);

			// Find a noun to pair the adjective with (determines gender key)
			const validWords = eligibleWords.filter((w) => hasValidForm(w, case_, number_));
			if (validWords.length === 0) return null;
			const chapterPool = isChapterMode ? pickChapterPool(chapterPoolsFor(validWords)) : [];
			const word = pickWord(
				chapterPool.length > 0 ? chapterPool : validWords,
				prog,
				case_,
				number_
			);
			const genderKey = getAdjectiveGenderKey(word);

			// Filter adjectives that have a valid form for this combination,
			// then narrow by semantic compatibility with the noun. Uses the noun's
			// own category tags so that mass/abstract nouns ("alkohol", "čas") only
			// pair with universal/common adjectives — preventing surface bugs like
			// "krátký alkohol" that the prior person/object binary missed.
			const validAdjs = adjCandidates.filter((a) => {
				if (getAdjectiveForm(a, genderKey, case_, number_) === null) return false;
				return adjectiveAllowedInNumber(a, number_) && adjectiveMatchesNoun(a, word);
			});
			if (validAdjs.length === 0) return null;
			const adj = pickAdjective(validAdjs, prog, case_, number_, word);
			return generateAdjectiveFormProduction(adj, genderKey, case_, number_, word);
		}

		// For sentence_fill_in and case_identification: use sentence templates
		const templates = loadAdjectiveTemplates();
		const eligibleTemplates = templates.filter(
			(t) =>
				activeCases.includes(t.requiredCase) &&
				matchesNumberMode(t.number) &&
				unlockedDifficulties.includes(t.difficulty)
		);
		if (eligibleTemplates.length === 0) return null;
		const preferredNumber: Number_ = pickNumber();
		const preferredCase = (() => {
			if (activeCases.length === 1) return activeCases[0];
			const cells = adjectiveCellsByCase(adjCandidates, eligibleWords, activeCases, [
				preferredNumber
			]);
			return pickWeightedCase(activeCases, (c) => cells.get(c) ?? []);
		})();

		// Nouns that satisfy a template's case/number/gender/animacy requirements.
		const nounsForTemplate = (t: SentenceTemplate): WordEntry[] =>
			eligibleWords.filter(
				(w) =>
					hasValidForm(w, t.requiredCase, t.number) &&
					(!t.requiredGender || w.gender === t.requiredGender) &&
					(typeof t.requiredAnimate !== 'boolean' || w.animate === t.requiredAnimate)
			);
		const picked = isChapterMode
			? pickChapterSentence(
					eligibleTemplates,
					nounsForTemplate,
					prog,
					preferredCase,
					preferredNumber
				)
			: (() => {
					const template = pickTemplate(
						eligibleTemplates,
						(t) => nounsForTemplate(t).length,
						preferredCase,
						preferredNumber
					);
					const templateWords = nounsForTemplate(template);
					if (templateWords.length === 0) return null;
					return {
						template,
						word: pickWord(templateWords, prog, template.requiredCase, template.number)
					};
				})();
		if (!picked) return null;

		const { template, word } = picked;
		const compatibleAdjs = filterAdjectivesByTemplate(adjCandidates, template);
		if (compatibleAdjs.length === 0) return null;
		const adj = pickAdjective(compatibleAdjs, prog, template.requiredCase, template.number, word);
		return generateAdjectiveSentenceDrill(template, adj, word);
	}

	/**
	 * Exhaustive last resort for pronoun-only practice: any pronoun, any
	 * enabled non-vocative case, either number, as plain form production.
	 * Used so that a miss in the probabilistic generator never surfaces a noun
	 * when the learner has deselected nouns.
	 */
	function generateFallbackPronounQuestion(): DrillQuestion | null {
		const prog = get(progress);
		const levelConfig = curriculum[prog.level];
		const pronouns = loadPronounBank().filter((p) =>
			levelConfig.unlocked_difficulty.includes(p.difficulty)
		);
		const cases = (selectedCase === 'all' ? effectiveEnabledCases : [selectedCase]).filter(
			(c) => c !== 'voc' && c !== 'nom' && levelConfig.unlocked_cases.includes(c)
		);
		const numbers: Number_[] =
			effectiveNumberMode === 'both' ? ['sg', 'pl'] : [effectiveNumberMode];
		const shuffled = [...pronouns].sort(() => Math.random() - 0.5);
		for (const c of [...cases].sort(() => Math.random() - 0.5)) {
			for (const n of numbers) {
				for (const pronoun of shuffled) {
					const q = generatePronounFormProduction(pronoun, c, n);
					if (q) return q;
				}
			}
		}
		return null;
	}

	/**
	 * Exhaustive last resort for adjective-only practice: retry adjective form
	 * production (the generator's random noun/adjective pairing can miss).
	 */
	function generateFallbackAdjectiveQuestion(): DrillQuestion | null {
		for (let attempt = 0; attempt < 20; attempt++) {
			const q = generateAdjectiveQuestion('form_production');
			if (q) return q;
		}
		return null;
	}

	/**
	 * Last resort when the main generator produced nothing. Stays inside the
	 * learner's selection: content type, selected case(s), number mode and
	 * chapter vocabulary — a fallback that ignores those is a wrong question,
	 * not a helpful one.
	 */
	function generateFallbackQuestion(): DrillQuestion | null {
		// A determiner deck asks its own sentences or nothing.
		if (activeFocus !== null && focusDef(activeFocus).source !== undefined) return null;
		if (effectiveWordMode === 'adjectives') return generateFallbackAdjectiveQuestion();
		if (effectiveContentMode === 'pronouns') return generateFallbackPronounQuestion();
		const wordBank = loadWordBank();
		const prog = get(progress);
		const levelConfig = curriculum[prog.level];
		const isChapterMode = chapterBook !== null && chapterSelection !== null;
		const eligibleWords = filterByParadigm(
			wordBank.filter((w) => levelConfig.unlocked_difficulty.includes(w.difficulty))
		);
		const fallbackCases = (selectedCase === 'all' ? effectiveEnabledCases : [selectedCase]).filter(
			(c) => c !== 'nom'
		);
		const numbers: Number_[] =
			effectiveNumberMode === 'both' ? ['sg', 'pl'] : [effectiveNumberMode];
		for (const fc of [...fallbackCases].sort(() => Math.random() - 0.5)) {
			for (const n of numbers) {
				let word: WordEntry | null;
				if (isChapterMode) {
					word = pickWordForChapter(eligibleWords, prog, fc, n);
				} else {
					const validWords = eligibleWords.filter((w) => hasValidForm(w, fc, n));
					word = validWords.length > 0 ? pickWord(validWords, prog, fc, n) : null;
				}
				if (!word) continue;
				const q = generateFormProduction(word, fc, n);
				if (q) return q;
			}
		}
		return null;
	}

	/** Whether a queued re-ask still fits what the learner is practising now. */
	function retryEligible(q: DrillQuestion): boolean {
		if (!effectiveEnabledCases.includes(q.case)) return false;
		if (activeFocus !== null && q.template.topics?.includes(activeFocus) !== true) return false;
		// A miss from a step the intro has not reached (after a replay, say)
		// waits for that step's card.
		if (activeFocus !== null && !stepMet(activeFocus, q.template)) return false;
		if (activeFocus === 'demonstratives' && deckWord !== null && q.adjective?.lemma !== deckWord) {
			return false;
		}
		if (selectedCase !== 'all' && q.case !== selectedCase) return false;
		if (effectiveNumberMode !== 'both' && q.number !== effectiveNumberMode) return false;
		// A "Practise 5" run on a word pattern keeps to it, in a deck too.
		if (practise !== null && selectedParadigm && q.word.paradigm !== selectedParadigm) {
			return false;
		}
		// An adjective or ten run keeps to its gender, and to its own kind of
		// question: ten questions for a ten run, other adjectives otherwise.
		if (practise?.gender != null) {
			const noun = agreeingNoun(q);
			if (q.wordCategory !== 'adjective' || noun === null || !practiseNounFits(noun)) return false;
			const isTen = q.template.topics?.includes('demonstratives') === true;
			if (practise.source === 'ten' && !isTen) return false;
			if (practise.source === 'adjective' && isTen) return false;
		}
		// A deck sets its own content and exercise types (noun sentences, or the
		// determiner deck's own), so its misses come back whatever the learner's
		// usual settings say.
		if (activeFocus !== null) return true;
		// A ten question from the Ten, ta, to setting comes back while it is on.
		if (q.template.topics?.includes('demonstratives') === true) return demonstrativesActive;
		if (!drillSettings.selectedDrillTypes.includes(q.drillType)) return false;
		if (q.wordCategory === 'adjective') return enabledContentTypes.adjectives;
		if (q.wordCategory === 'pronoun') return enabledContentTypes.pronouns;
		if (selectedParadigm && q.word.paradigm !== selectedParadigm) return false;
		return enabledContentTypes.nouns;
	}

	// A new level, chapter or assignment is a new context: earlier misses
	// belong to the mistakes list there, not to re-asks here. Items carry the
	// context they were missed in and are dropped the moment it changes.
	let retryContext = $derived(`${currentLevel}|${chapterSelection ?? ''}|${assignmentId ?? ''}`);

	function updateRetryQueue(result: DrillResult): void {
		if (practicingMistakes || result.correct) return;
		retryQueue = enqueueRetry(
			retryQueue,
			result.question,
			sessionCount,
			retryContext,
			currentRetry?.attempts ?? 0
		);
	}

	function generateNextQuestion(): void {
		// A deck lives in its sentences. A picked case it has none for falls back
		// to all its cases; only if the filters exclude every sentence does it
		// close, rather than ask unrelated forms under its banner. (The pills and
		// settings ask first, so this is a safety net.)
		if (activeFocus !== null) {
			const inDeck = casesInDeck(activeFocus);
			if (inDeck.length === 0) {
				selectedDeck = null;
				deckWord = null;
				setDeckReturn(null);
			} else if (selectedCase !== 'all' && !inDeck.includes(selectedCase)) {
				selectedCase = 'all';
			}
		}
		holdPromptAudio = true;
		heldPrompt = null;
		planDeckLesson();
		try {
			generateNextQuestionInner();
		} catch (err) {
			console.error('generateNextQuestion error, attempting fallback:', err);
			question = null;
			multiStepQuestion = null;
		}
		// A step whose sentences have no word to go with (or that a re-ask's
		// filters shut out) must not empty the deck: ask from all of it.
		if (!question && !multiStepQuestion && lessonFilter !== null) {
			presentingStep = null;
			lessonFilter = null;
			try {
				generateNextQuestionInner();
			} catch (err) {
				console.error('generateNextQuestion error, attempting fallback:', err);
				question = null;
				multiStepQuestion = null;
			}
		}

		// If question generation failed (null question and no multi-step), try a
		// simple form_production fallback so the user never sees "No exercises available"
		// while there are valid words in the bank.
		if (!question && !multiStepQuestion) {
			const fallbackQ = generateFallbackQuestion();
			if (fallbackQ) {
				question = fallbackQ;
				multiStepQuestion = null;
				lastResult = null;
				paradigmNotes = null;
				submitted = false;
				pushRecent(recentTemplateIds, fallbackQ.template.id, RECENT_TEMPLATE_LIMIT);
				autoPlayPrompt(fallbackQ);
			}
		}

		holdPromptAudio = false;
		showNextLearningCard();
	}

	/** Show the next card due, if any (logging it); else play the held prompt. */
	function showNextLearningCard(): void {
		const afterCorrectAnswer = storyAdChance;
		storyAdChance = false;
		// A story card still up belongs to the question it was covering: the
		// learner changed the level or the mode without closing it, so it goes
		// rather than sit over the new question (and swallow its spoken prompt).
		if (storyAd !== null) {
			if (storyAdDebug === null) {
				posthog.capture('lingofable_ad_dismissed', {
					...drillAnalyticsProps(),
					placement: 'drill-card',
					story: storyAd.id,
					action: 'moved-on'
				});
			}
			storyAd = null;
		}
		learningCard = pickLearningCard();
		if (learningCard !== null) {
			posthog.capture('learning_card_shown', {
				...drillAnalyticsProps(),
				kind: learningCard.kind,
				key: learningCard.key
			});
		} else if (showStoryAd(afterCorrectAnswer)) {
			// The prompt stays held until the story card is closed.
		} else if (heldPrompt !== null) {
			autoPlayPrompt(heldPrompt);
			heldPrompt = null;
		}
	}

	/**
	 * Put the Lingofable story card in the next question's place if this is a
	 * moment for it (`shouldShowStoryAd`): free practice only, never over the
	 * welcome tour, mistake review, an assignment, a "Practise 5" run or a re-ask.
	 */
	function showStoryAd(afterCorrectAnswer: boolean): boolean {
		if (storyAdDebug !== null) {
			storyAd = storyForShowing(currentLevel, storyAdDebug);
			storyAdEngaged = true;
			return true;
		}
		const today = localDay(new Date());
		const record = loadStoryAdRecord();
		const busy =
			showOnboarding ||
			practicingMistakes ||
			assignmentId !== null ||
			assignmentInfo !== null ||
			practise !== null ||
			currentRetry !== null ||
			(question === null && multiStepQuestion === null);
		if (
			!shouldShowStoryAd(record, { sessionAnswers: sessionCount, afterCorrectAnswer, busy, today })
		) {
			return false;
		}
		const story = storyForShowing(currentLevel, record.shows);
		storyAd = story;
		storyAdEngaged = false;
		recordStoryAdShown(today);
		posthog.capture('lingofable_ad_shown', {
			...drillAnalyticsProps(),
			placement: 'drill-card',
			story: story.id,
			showing: record.shows + 1
		});
		return true;
	}

	/**
	 * Close the story card. Following its link or "Don't show this again" hides
	 * it on this device for good; "Keep practising" lets it come back another day.
	 */
	function closeStoryAd(action: 'keep' | 'open' | 'never'): void {
		const story = storyAd;
		if (story === null) return;
		storyAd = null;
		if (storyAdDebug === null) {
			if (action === 'open') hideStoryAd();
			if (action === 'never') {
				declineLingofable();
				lingofableDeclined = true;
			}
			posthog.capture(action === 'open' ? 'lingofable_ad_clicked' : 'lingofable_ad_dismissed', {
				...drillAnalyticsProps(),
				placement: 'drill-card',
				story: story.id,
				...(action === 'open' ? {} : { action })
			});
		}
		const prompt = heldPrompt;
		heldPrompt = null;
		// Lingofable opens in a new tab: no prompt read out behind it.
		if (prompt !== null && action !== 'open') autoPlayPrompt(prompt);
	}

	/**
	 * The strip under the drill, Lingofable's permanent placement. Hidden once
	 * the learner says no, here or on the card; read after mount, because the
	 * answer is in this device's storage and the page is rendered without it.
	 * Until then a script in app.html keeps a declined strip out of sight.
	 */
	let lingofableDeclined = $state(false);
	onMount(() => {
		lingofableDeclined = loadStoryAdRecord().declined;
	});

	/** The learner followed the strip's link: the card need not interrupt them later. */
	function openLingofableStrip(): void {
		hideStoryAd();
		posthog.capture('lingofable_ad_clicked', {
			...drillAnalyticsProps(),
			placement: 'practice-strip'
		});
	}

	/** The strip's close button: no Lingofable on this device again, strip or card. */
	function closeLingofableStrip(): void {
		declineLingofable();
		lingofableDeclined = true;
		posthog.capture('lingofable_ad_dismissed', {
			...drillAnalyticsProps(),
			placement: 'practice-strip',
			action: 'never'
		});
	}

	/** The first tap on a word in the story card, once per showing. */
	function logStoryAdEngaged(): void {
		if (storyAdEngaged || storyAd === null) return;
		storyAdEngaged = true;
		posthog.capture('lingofable_ad_engaged', {
			...drillAnalyticsProps(),
			placement: 'drill-card',
			story: storyAd.id
		});
	}

	/**
	 * The card to show before the next question, if any: a rundown that was
	 * earned on the last answer, then a deck's intro, then the intro to a case
	 * the learner has never answered. Never over the welcome tour or mistake
	 * review, and intros only once per device.
	 */
	function pickLearningCard(): LearningCardModel | null {
		if (showOnboarding || practicingMistakes) return null;
		if (pendingStruggle !== null) {
			const card = pendingStruggle;
			pendingStruggle = null;
			return card;
		}
		const seen = loadSeenCards();
		// Intros are for what the learner hasn't practised: answers already
		// given in the deck or the case (singular or plural) mean they know it.
		if (activeFocus !== null) {
			const steps = deckSteps(activeFocus);
			if (
				!seen.has(`deck:${activeFocus}`) &&
				(loadDeckProgress()[activeFocus]?.attempts ?? 0) === 0
			) {
				// With its intro already over (skipped, or replayed and done) the
				// card has nothing to offer to skip.
				const ahead = lessonStatus(steps, introState(activeFocus, steps).met).next !== null;
				return deckIntroCard(activeFocus, focusDef(activeFocus).label, ahead && steps.length > 1);
			}
			// A step planned before the account's answers arrived has nothing to
			// introduce once they show the deck is known.
			const introOpen = lessonStatus(steps, introState(activeFocus, steps).met).next !== null;
			if (presentingStep !== null && introOpen) {
				return stepCard(activeFocus, focusDef(activeFocus).label, presentingStep, steps);
			}
			// A deck introduces each case through its own steps, with the forms
			// that matter there; the general case card would only repeat it.
			if (steps.length > 0) return null;
		}
		const c = question?.case ?? multiStepQuestion?.case;
		if (c === undefined || seen.has(`case:${c}`)) return null;
		if (getCombinedCaseStrength(c).attempts > 0) return null;
		return caseIntroCard(c);
	}

	function closeLearningCard(action: 'primary' | 'secondary'): void {
		const card = learningCard;
		if (card === null) return;
		learningCard = null;
		posthog.capture('learning_card_action', {
			...drillAnalyticsProps(),
			kind: card.kind,
			key: card.key,
			action
		});
		if (card.kind !== 'struggle') markCardSeen(card.key);
		if ((card.kind === 'deck' || card.kind === 'step') && activeFocus !== null) {
			const step = presentingStep;
			if (action === 'secondary') {
				skipDeckIntro(activeFocus, 'card');
			} else if (card.kind === 'step' && step !== null) {
				// Met: questions now keep to this step until it has sunk in. Answers
				// that arrived from the account while the card was up have already
				// made every step count as met; the card then changes nothing.
				const met = introState(activeFocus, deckSteps(activeFocus)).met;
				lessonState = saveIntro(activeFocus, {
					met: met.includes(step.id) ? met : [...met, step.id],
					right: 0
				});
				presentingStep = null;
			}
		}
		if (card.kind === 'struggle' && action === 'primary' && card.case) {
			// struggle:<kind>:<case>:<number>[:<gender or paradigm>]
			const [, kind, , number, detail] = card.key.split(':');
			const paradigm =
				kind === 'noun' && detail !== undefined && isParadigm(detail) ? detail : null;
			const gender =
				kind === 'adj' ? (ALL_ADJECTIVE_GENDER_KEYS.find((g) => g === detail) ?? null) : null;
			const misses = struggleMisses[card.key.slice('struggle:'.length)] ?? [];
			const latest = misses[misses.length - 1]?.question;
			const source =
				gender === null
					? null
					: latest?.template.topics?.includes('demonstratives') === true
						? 'ten'
						: 'adjective';
			startPractise(card.case, number === 'pl' ? 'pl' : 'sg', card.title, {
				paradigm,
				gender,
				source
			});
			return;
		}
		// Another card may be due (a deck's intro, then its first case's).
		showNextLearningCard();
	}

	/** One more answer towards a "Practise 5" run, any exercise type. */
	function countPractiseAnswer(): void {
		if (practise === null) return;
		practise = { ...practise, remaining: practise.remaining - 1 };
		if (practise.remaining <= 0) endPractise();
	}

	/**
	 * A noun rundown's practice keeps to its word pattern too ("like hrad"),
	 * and an adjective or ten rundown to its kind of question and gender.
	 */
	function startPractise(
		c: Case,
		number: Number_,
		label: string,
		focus: {
			paradigm: string | null;
			gender: AdjectiveGenderKey | null;
			source: 'ten' | 'adjective' | null;
		}
	): void {
		const { paradigm, gender, source } = focus;
		practise = {
			case: c,
			number,
			label,
			gender,
			source,
			remaining: PRACTISE_COUNT,
			previousCase: practise?.previousCase ?? selectedCase,
			previousParadigm: practise?.previousParadigm ?? selectedParadigm
		};
		selectedCase = c;
		if (paradigm !== null) selectedParadigm = paradigm;
		generateNextQuestion();
	}

	/** Whether a noun fits the gender a "Practise 5" run keeps to (any, outside one). */
	function practiseNounFits(w: WordEntry): boolean {
		return practise?.gender == null || getAdjectiveGenderKey(w) === practise.gender;
	}

	function endPractise(): void {
		if (practise === null) return;
		const { previousCase, previousParadigm } = practise;
		practise = null;
		selectedParadigm = previousParadigm;
		selectedCase =
			previousCase === 'all' || pillCases.includes(previousCase) ? previousCase : 'all';
	}

	/**
	 * Count an answer towards its kind's recent outcomes, and line up a
	 * rundown when the misses pile up: once per kind per session, not during
	 * mistake review, an assignment, or a "Practise 5" run.
	 */
	function recordStruggle(result: DrillResult): void {
		// A re-ask is the same word again: it says nothing new about the pattern.
		if (practicingMistakes || assignmentInfo || result.retry) return;
		const key = struggleKey(result.question);
		if (key === null) return;
		const right = result.correct || result.nearMiss;
		struggleLog = withStruggleAnswer(struggleLog, key, right);
		if (right) return;
		struggleMisses = {
			...struggleMisses,
			[key]: [
				...(struggleMisses[key] ?? []),
				{ question: result.question, typed: result.userAnswer }
			].slice(-5)
		};
		if (practise !== null || strugglesShown.includes(key)) return;
		if (!isStruggling(struggleLog[key] ?? [])) return;
		pendingStruggle = struggleCard(key, struggleMisses[key] ?? []);
		if (pendingStruggle) strugglesShown = [...strugglesShown, key];
	}

	function generateNextQuestionInner(): void {
		// Clear both question types before generating to prevent stacking
		question = null;
		multiStepQuestion = null;
		// A re-ask replaced before it was answered (a settings change) goes back
		// to the front of the queue, still due, with its attempt unspent.
		if (currentRetry && !submitted && currentRetry.context === retryContext) {
			retryQueue = [
				{ ...currentRetry, attempts: currentRetry.attempts - 1, dueAt: sessionCount },
				...retryQueue
			];
		}
		currentRetry = null;

		// Practice mistakes mode: only serve from mistakes list
		if (practicingMistakes) {
			if (mistakes.length === 0) {
				practicingMistakes = false;
				lastMistakeIndex = -1;
			} else {
				// Pick next mistake, avoiding the same one twice in a row (unless only 1 left)
				let idx = 0;
				if (mistakes.length > 1 && lastMistakeIndex >= 0) {
					idx = (lastMistakeIndex + 1) % mistakes.length;
				}
				lastMistakeIndex = idx;
				// Spread to create a new object so {#key question} resets DrillCard
				question = { ...mistakes[idx].question };
				lastResult = null;
				paradigmNotes = null;
				submitted = false;
				autoPlayPrompt(question);
				return;
			}
		}

		const context = retryContext;
		if (retryQueue.some((item) => item.context !== context)) {
			retryQueue = retryQueue.filter((item) => item.context === context);
		}
		// A step being introduced is followed by one of its own sentences; a
		// re-ask waits a question.
		const due =
			practicingMistakes || presentingStep !== null
				? null
				: takeDueRetry(retryQueue, sessionCount, retryEligible);
		if (due) {
			retryQueue = due.rest;
			currentRetry = { ...due.item, attempts: due.item.attempts + 1 };
			// Spread to create a new object so {#key question} resets DrillCard
			question = { ...due.item.question };
			lastResult = null;
			paradigmNotes = null;
			submitted = false;
			autoPlayPrompt(question);
			return;
		}

		// A determiner deck (můj, tvůj, ten, or ten, ta, to) has its own
		// sentences, with the blank on the determiner; nothing else is asked
		// while it is on.
		const deckSource = activeFocus !== null ? focusDef(activeFocus).source : undefined;
		// The pronouns deck asks its sentences with the blank on the pronoun.
		if (deckSource === 'pronouns') {
			const prog = get(progress);
			const levelConfig = curriculum[prog.level];
			const deckCases = selectedCase === 'all' ? effectiveEnabledCases : [selectedCase];
			const pronounQ = pickPronounDeckQuestion({
				cases: deckCases.filter((c) => levelConfig.unlocked_cases.includes(c)),
				numbers: allowedNumbers(),
				difficulties: levelConfig.unlocked_difficulty,
				templateFilter: lessonFilter ?? undefined,
				progress: prog,
				recentTemplateIds
			});
			if (pronounQ) {
				question = pronounQ;
				multiStepQuestion = null;
				lastResult = null;
				paradigmNotes = pronounQ.pronoun?.notes ?? null;
				submitted = false;
				pushRecent(recentTemplateIds, pronounQ.template.id, RECENT_TEMPLATE_LIMIT);
				autoPlayPrompt(pronounQ);
			}
			return;
		}
		if (deckSource !== undefined) {
			const prog = get(progress);
			const levelConfig = curriculum[prog.level];
			const deckCases = selectedCase === 'all' ? effectiveEnabledCases : [selectedCase];
			const determinerQ = pickDeterminerQuestion({
				set: deckSource,
				lemma: deckSource === 'demonstratives' ? (deckWord ?? undefined) : undefined,
				nounFilter: practise?.gender != null ? practiseNounFits : undefined,
				templateFilter: lessonFilter ?? undefined,
				cases: deckCases.filter((c) => levelConfig.unlocked_cases.includes(c)),
				numbers: allowedNumbers(),
				difficulties: levelConfig.unlocked_difficulty,
				progress: prog,
				recentTemplateIds
			});
			if (determinerQ) {
				question = determinerQ;
				multiStepQuestion = null;
				lastResult = null;
				paradigmNotes = null;
				submitted = false;
				pushRecent(recentTemplateIds, determinerQ.template.id, RECENT_TEMPLATE_LIMIT);
				autoPlayPrompt(determinerQ);
			}
			return;
		}

		// The Ten, ta, to setting mixes ten questions into the usual drill,
		// about one in five. A miss (no sentence fits the case and number
		// filters) falls through to the usual content.
		// A ten rundown's "Practise 5" asks only ten questions.
		// An adjective rundown's run skips them.
		if (
			practise?.source === 'ten' ||
			(practise?.source !== 'adjective' && demonstrativesActive && Math.random() < 0.2)
		) {
			const prog = get(progress);
			const levelConfig = curriculum[prog.level];
			const cases = selectedCase === 'all' ? effectiveEnabledCases : [selectedCase];
			// In chapter mode the noun comes from the chapter's words, as it does
			// for every other question there.
			const chapterWords = chapterWordPool();
			const chapterLemmas = chapterWords ? new Set(chapterWords.map((w) => w.lemma)) : null;
			const demonstrativeQ = pickDeterminerQuestion({
				set: 'demonstratives',
				nounFilter: (w) =>
					(chapterLemmas === null || chapterLemmas.has(w.lemma)) && practiseNounFits(w),
				cases: cases.filter((c) => levelConfig.unlocked_cases.includes(c)),
				numbers: allowedNumbers(),
				difficulties: levelConfig.unlocked_difficulty,
				progress: prog,
				recentTemplateIds
			});
			if (demonstrativeQ) {
				question = demonstrativeQ;
				multiStepQuestion = null;
				lastResult = null;
				paradigmNotes = null;
				submitted = false;
				pushRecent(recentTemplateIds, demonstrativeQ.template.id, RECENT_TEMPLATE_LIMIT);
				autoPlayPrompt(demonstrativeQ);
				return;
			}
		}

		// Decide content type for this question
		const contentDecision = (() => {
			// Focus topics are noun sentences; adjectives and pronouns sit them out.
			if (activeFocus !== null) return 'noun' as const;
			if (practise?.gender != null) return 'adjective' as const;
			if (effectiveWordMode === 'adjectives') return 'adjective' as const;
			if (effectiveWordMode === 'both' && Math.random() < 0.3) return 'adjective' as const;
			if (effectiveContentMode === 'pronouns') return 'pronoun' as const;
			if (effectiveContentMode === 'nouns') return 'noun' as const;
			// 'both': ~30% pronoun, ~70% noun
			return Math.random() < 0.3 ? ('pronoun' as const) : ('noun' as const);
		})();

		if (contentDecision === 'pronoun') {
			const pronounOnly = effectiveContentMode === 'pronouns';
			let pronounQ = generatePronounQuestion();
			// The pronoun generator is probabilistic (drill type, case, number,
			// pronoun) and returns null when its pick has no usable form. With
			// nouns deselected that miss must not fall through to a noun, so
			// retry, then fall back to any pronoun form-production question.
			for (let attempt = 0; pronounQ === null && pronounOnly && attempt < 10; attempt++) {
				pronounQ = generatePronounQuestion();
			}
			if (pronounQ === null && pronounOnly) pronounQ = generateFallbackPronounQuestion();
			if (pronounQ) {
				question = pronounQ;
				multiStepQuestion = null;
				lastResult = null;
				paradigmNotes = pronounQ.pronoun?.notes ?? null;
				submitted = false;
				pushRecent(recentTemplateIds, pronounQ.template.id, RECENT_TEMPLATE_LIMIT);
				autoPlayPrompt(pronounQ);
				return;
			}
			// Pronoun-only practice never shows a noun; leave the question empty
			// (the outer fallback is pronoun-aware too). With both content types
			// enabled, fall through to noun generation instead.
			if (pronounOnly) return;
		}

		// Adjective questions are handled in the main drill-type flow below:
		// - multi_step: creates a multi-step question with adjective step attached
		// - other types: generates an adjective sentence fill-in question
		// So we don't short-circuit here — we fall through to pickDrillType().

		const wordBank = loadWordBank();
		const prog = get(progress);

		// Determine difficulty filtering: assignment content_level overrides student level
		const effectiveLevel = resolveEffectiveLevel(assignmentInfo?.contentLevel, prog.level);
		const levelConfig = curriculum[effectiveLevel];
		const unlockedDifficulties = levelConfig.unlocked_difficulty;

		// For KZK chapter assignments, prioritize chapter vocabulary
		const assignmentChapterId = assignmentInfo?.contentLevel ?? null;
		const isAssignmentChapterMode =
			assignmentChapterId !== null && /^kzk[12]_\d{2}$/.test(assignmentChapterId);
		let assignmentChapterLemmas: Set<string> | null = null;
		if (isAssignmentChapterMode) {
			const book = assignmentChapterId.startsWith('kzk1') ? 'kzk1' : 'kzk2';
			const chapter = kzkChapters[book].chapters.find((ch) => ch.id === assignmentChapterId);
			if (chapter) {
				assignmentChapterLemmas = new Set(chapter.coreLemmas.map((l) => l.toLowerCase()));
			}
		}

		// Filter eligible words — for chapter assignments, include all words from the chapter
		// regardless of difficulty (textbook may teach higher-level words early)
		const eligibleWords = filterByParadigm(
			wordBank.filter((w) => {
				if (assignmentChapterLemmas?.has(w.lemma.toLowerCase())) return true;
				return unlockedDifficulties.includes(w.difficulty);
			})
		);

		if (eligibleWords.length === 0) {
			question = null;
			return;
		}

		const drillType = pickDrillType();

		// Use effective cases (constrained by chapter if active)
		const activeCasesForPick = selectedCase === 'all' ? effectiveEnabledCases : [selectedCase];

		// In chapter mode, the chapter's coreLemmas often contain very few words
		// that can sensibly take vocative (people/animals only). With vocative
		// enabled, the picker would otherwise serve those 1–2 words on roughly
		// 1/N turns, drowning out the other vocab. Dampen voc to roughly match
		// its share of the chapter pool.

		// For adjective content with non-multi-step types, generate adjective drill
		// form_production and sentence_fill_in are both supported; case_identification
		// falls back to sentence_fill_in since adjective case ID is not yet implemented.
		// A gender run asks adjective sentences even where a multi-step was due.
		if (
			contentDecision === 'adjective' &&
			(drillType !== 'multi_step' || practise?.gender != null)
		) {
			const adjectivesOnly = effectiveWordMode === 'adjectives' || practise?.gender != null;
			const adjDrillType =
				drillType === 'form_production' || drillType === 'sentence_fill_in'
					? drillType
					: 'sentence_fill_in';
			let adjQ = generateAdjectiveQuestion(adjDrillType);
			// Same contract as pronouns: with nouns deselected, a miss in the
			// random noun/adjective pairing must not surface a bare noun.
			for (let attempt = 0; adjQ === null && adjectivesOnly && attempt < 10; attempt++) {
				adjQ = generateAdjectiveQuestion(adjDrillType);
			}
			if (adjQ === null && adjectivesOnly) adjQ = generateFallbackAdjectiveQuestion();
			if (adjQ) {
				question = adjQ;
				multiStepQuestion = null;
				lastResult = null;
				paradigmNotes = null;
				submitted = false;
				pushRecent(recentTemplateIds, adjQ.template.id, RECENT_TEMPLATE_LIMIT);
				autoPlayPrompt(adjQ);
				return;
			}
			// Adjective-only practice never shows a bare noun; with nouns enabled
			// too, fall through to noun generation.
			if (adjectivesOnly) return;
		}

		// The case pick sweeps the word pool, so it runs only once an adjective
		// question (which never uses it) is off the table.
		// Only 'all' mode uses the chapter pool (vocative damping + case pick).
		const chapterWords = selectedCase === 'all' ? chapterWordPool() : null;
		const damped = (() => {
			if (selectedCase !== 'all') return effectiveEnabledCases;
			if (chapterWords === null) return effectiveEnabledCases;
			if (!effectiveEnabledCases.includes('voc')) return effectiveEnabledCases;
			const vocableCount = chapterWords.filter((w) => canVocative(w)).length;
			const ratio = vocableCount / chapterWords.length;
			const baselineShare = 1 / effectiveEnabledCases.length;
			if (ratio >= baselineShare) return effectiveEnabledCases;
			const keepProb = Math.max(ratio / baselineShare, 0.1);
			if (Math.random() > keepProb) {
				return effectiveEnabledCases.filter((c) => c !== 'voc');
			}
			return effectiveEnabledCases;
		})();

		// Pick number first (respecting chapter constraints), so the case pick
		// below weighs only the cells this question can advance.
		const number_: Number_ = pickNumber();

		// Pick case: either the selected one, or spaced-weighted from the effective
		// enabled cases. In 'all' mode nominative leaves the pool for
		// case_identification ("To je ___" → nom is a give-away once the learner
		// spots the pattern) and for form_production and multi_step (nom → nom is
		// trivial, and a failed multi_step falls through to form production, whose
		// nom re-roll would bypass the spacing).
		const casePool =
			(drillType === 'case_identification' ||
				drillType === 'form_production' ||
				drillType === 'multi_step') &&
			selectedCase === 'all'
				? (() => {
						const nonNom = damped.filter((c) => c !== 'nom');
						return nonNom.length > 0 ? nonNom : damped;
					})()
				: damped;
		const case_ =
			selectedCase === 'all'
				? (() => {
						// In chapter mode the picker serves the chapter's words, so weigh
						// the cases over those; the level-wide pool would keep every case
						// near "unseen" through paradigms the chapter never drills.
						const cells = nounCellsByCase(
							chapterWords ?? eligibleWords,
							casePool,
							[number_],
							drillType === 'case_identification' ? 'recognition' : 'production'
						);
						return pickWeightedCase(casePool, (c) => cells.get(c) ?? []);
					})()
				: selectedCase;

		const isChapterMode = chapterBook !== null && chapterSelection !== null;

		if (drillType === 'multi_step') {
			// Multi-step: needs a template + word, produces a MultiStepQuestion
			const templates = nounTemplates();
			// Adjective-only practice attaches an adjective step, which vocative
			// templates never get (see wantAdj below), so skip them up front.
			const msEligibleTemplates = templates.filter(
				(t) =>
					activeCasesForPick.includes(t.requiredCase) &&
					matchesNumberMode(t.number) &&
					unlockedDifficulties.includes(t.difficulty) &&
					!(effectiveWordMode === 'adjectives' && t.requiredCase === 'voc')
			);
			if (msEligibleTemplates.length > 0) {
				// Multi-step skips irregular nouns: the paradigm step has no good answer for them.
				const msPool = (t: SentenceTemplate): WordEntry[] =>
					nounPoolForTemplate(t, prog).filter(
						(w) =>
							!w.irregular &&
							// Adjective-only practice attaches an adjective step, and no
							// adjective goes with a place name.
							!(effectiveWordMode === 'adjectives' && !nounTakesAdjectives(w))
					);
				// Prefer templates in the spaced case pick that still have words.
				const msPick = isChapterMode
					? pickChapterSentence(msEligibleTemplates, msPool, prog, case_, number_)
					: (() => {
							const template = pickTemplate(
								msEligibleTemplates,
								(t) => msPool(t).length,
								case_,
								number_
							);
							const candidates = msPool(template);
							if (candidates.length === 0) return null;
							return {
								template,
								word: pickWord(candidates, prog, template.requiredCase, template.number)
							};
						})();
				if (msPick) {
					const { template, word } = msPick;
					const showCaseStep = effectiveEnabledCases.length > 1;
					const msq = generateMultiStepQuestion(word, template, showCaseStep);
					if (msq) {
						// Attach an adjective step if content decision was adjective, or randomly based on word mode.
						// Skip vocative — adjective vocative forms are identical to nominative (no useful drill),
						// and random descriptive adjectives produce awkward direct address (e.g. "malá profesorko").
						const wantAdj =
							activeFocus === null &&
							template.requiredCase !== 'voc' &&
							(contentDecision === 'adjective' ||
								effectiveWordMode === 'adjectives' ||
								(effectiveWordMode === 'both' && Math.random() < 0.5));
						if (wantAdj) {
							const levelConfig = curriculum[prog.level];
							if (levelConfig.adjectives_unlocked) {
								const adjCands = getAdjectiveCandidates(levelConfig.unlocked_difficulty);
								// Filter by semantic compatibility with the noun.
								// Czech grammatical animacy is only marked on masculine nouns, so
								// `word.animate` is false for feminine/neuter humans (matka, žena,
								// dítě). Use semantic categories instead to avoid pairing e.g.
								// "studená matka" or "jarní žena". Animals are grouped with people
								// here because pet-style adjectives ("young", "sick", "hungry") fit
								// dogs/cats far better than object-style ones ("blue", "spring").
								const PERSON_CATEGORIES = [
									'people',
									'family',
									'profession',
									'nationality',
									'animals'
								];
								const isPersonNoun = word.categories.some((c) => PERSON_CATEGORIES.includes(c));
								const compatAdjs = adjCands.filter(
									(a) =>
										a.categories.some(
											(c) => c === 'universal' || (isPersonNoun ? c === 'person' : c === 'object')
										) &&
										adjectiveAllowedInNumber(a, template.number) &&
										adjectiveMatchesNoun(a, word)
								);
								if (compatAdjs.length > 0) {
									const adj = pickAdjective(
										compatAdjs,
										prog,
										template.requiredCase,
										template.number,
										word
									);
									const genderKey = getAdjectiveGenderKey(word);
									const adjForm = getAdjectiveForm(
										adj,
										genderKey,
										template.requiredCase,
										template.number
									);
									if (adjForm) {
										msq.adjective = adj;
										msq.correctAdjectiveForm = adjForm;
										msq.acceptedAdjectiveForms = getAllAdjectiveAcceptedForms(
											adj,
											genderKey,
											template.requiredCase,
											template.number
										);
									}
								}
							}
						}
						multiStepQuestion = msq;
						question = null;
						lastResult = null;
						paradigmNotes = lookupParadigmNotes(word.paradigm, word);
						submitted = false;
						pushRecent(recentTemplateIds, template.id, RECENT_TEMPLATE_LIMIT);
						return;
					}
				}
			}
			// Multi-step failed. With nouns deselected, fall back to adjective form
			// production rather than a bare noun; otherwise noun form production.
			if (effectiveWordMode === 'adjectives') {
				const adjQ = generateFallbackAdjectiveQuestion();
				if (adjQ) {
					question = adjQ;
					multiStepQuestion = null;
					lastResult = null;
					paradigmNotes = null;
					submitted = false;
					pushRecent(recentTemplateIds, adjQ.template.id, RECENT_TEMPLATE_LIMIT);
					autoPlayPrompt(adjQ);
				}
				return;
			}
		}

		if (drillType === 'form_production' || drillType === 'multi_step') {
			// Skip nominative for form_production — the answer is just the lemma itself,
			// which is trivially obvious. Re-pick a non-nominative case.
			let fpCase = case_;
			if (fpCase === 'nom') {
				const nonNomCases = effectiveEnabledCases.filter((c) => c !== 'nom');
				if (nonNomCases.length > 0) {
					fpCase = nonNomCases[Math.floor(Math.random() * nonNomCases.length)];
				} else {
					// Only nominative is enabled — no meaningful declension drills possible.
					// Show nothing rather than trivial nom→nom exercises.
					question = null;
					multiStepQuestion = null;
					return;
				}
			}
			let word: WordEntry | null;
			if (isChapterMode) {
				word = pickWordForChapter(eligibleWords, prog, fpCase, number_);
			} else {
				const validWords = eligibleWords.filter((w) => hasValidForm(w, fpCase, number_));
				if (assignmentChapterLemmas && validWords.length > 0) {
					// Bias 75% toward chapter vocabulary
					const chapterWords = validWords.filter((w) =>
						assignmentChapterLemmas!.has(w.lemma.toLowerCase())
					);
					const pool = chapterWords.length > 0 && Math.random() < 0.75 ? chapterWords : validWords;
					word = pickWord(pool, prog, fpCase, number_);
				} else {
					word = validWords.length > 0 ? pickWord(validWords, prog, fpCase, number_) : null;
				}
			}
			if (!word) {
				question = null;
				multiStepQuestion = null;
				return;
			}
			multiStepQuestion = null;
			question = generateFormProduction(word, fpCase, number_);
		} else {
			multiStepQuestion = null;
			const templates = nounTemplates();
			const eligibleTemplates = templates.filter(
				(t) =>
					activeCasesForPick.includes(t.requiredCase) &&
					matchesNumberMode(t.number) &&
					unlockedDifficulties.includes(t.difficulty)
			);

			if (eligibleTemplates.length === 0) {
				// Fallback to form_production. The case was picked for a sentence
				// drill (for case_identification over recognition cells, which a
				// form answer never advances), and nom → nom is trivial, so in
				// those cases re-pick over the production cells instead.
				const fallbackPool =
					drillType === 'case_identification' || case_ === 'nom'
						? effectiveEnabledCases.filter((c) => c !== 'nom')
						: [case_];
				if (fallbackPool.length === 0) {
					question = null;
					return;
				}
				const fallbackCase = (() => {
					if (fallbackPool.length === 1) return fallbackPool[0];
					const cells = nounCellsByCase(
						chapterWords ?? eligibleWords,
						fallbackPool,
						[number_],
						'production'
					);
					return pickWeightedCase(fallbackPool, (c) => cells.get(c) ?? []);
				})();
				let word: WordEntry | null;
				if (isChapterMode) {
					word = pickWordForChapter(eligibleWords, prog, fallbackCase, number_);
				} else {
					const validWords = eligibleWords.filter((w) => hasValidForm(w, fallbackCase, number_));
					word = validWords.length > 0 ? pickWord(validWords, prog, fallbackCase, number_) : null;
				}
				if (!word) {
					question = null;
					return;
				}
				question = generateFormProduction(word, fallbackCase, number_);
			} else if (isChapterMode) {
				const picked = pickChapterSentence(
					eligibleTemplates,
					(t) => nounPoolForTemplate(t, prog),
					prog,
					case_,
					number_
				);
				if (picked) {
					question =
						drillType === 'case_identification'
							? generateCaseIdentification(picked.template, picked.word)
							: generateSentenceDrill(picked.template, picked.word);
				} else {
					// No sentence takes any word: form production, never nom → nom.
					const nonNom = effectiveEnabledCases.filter((c) => c !== 'nom');
					const fbCase =
						case_ !== 'nom' ? case_ : nonNom[Math.floor(Math.random() * nonNom.length)];
					const word = fbCase ? pickWordForChapter(eligibleWords, prog, fbCase, number_) : null;
					question = word && fbCase ? generateFormProduction(word, fbCase, number_) : null;
				}
			} else {
				const template = pickTemplate(
					eligibleTemplates,
					(t) => nounPoolForTemplate(t, prog).length,
					case_,
					number_
				);
				const candidates = nounPoolForTemplate(template, prog);

				if (candidates.length === 0) {
					// Fallback to form_production — skip nom→nom (trivial)
					let fbCase2 = case_;
					if (fbCase2 === 'nom') {
						const nonNom = effectiveEnabledCases.filter((c) => c !== 'nom');
						if (nonNom.length > 0) {
							fbCase2 = nonNom[Math.floor(Math.random() * nonNom.length)];
						} else {
							question = null;
							return;
						}
					}
					const validWords = eligibleWords.filter((w) => hasValidForm(w, fbCase2, number_));
					if (validWords.length === 0) {
						question = null;
						return;
					}
					const word = pickWord(validWords, prog, fbCase2, number_);
					question = generateFormProduction(word, fbCase2, number_);
				} else {
					const word = pickWord(candidates, prog, template.requiredCase, template.number);

					if (drillType === 'case_identification') {
						question = generateCaseIdentification(template, word);
					} else {
						question = generateSentenceDrill(template, word);
					}
				}
			}
		}

		multiStepQuestion = null;
		lastResult = null;
		paradigmNotes = null;
		submitted = false;
		const tid = question?.template.id;
		if (tid) pushRecent(recentTemplateIds, tid, RECENT_TEMPLATE_LIMIT);

		if (question) {
			autoPlayPrompt(question);
		}
	}

	function lookupPronounNotes(
		pronoun: PronounEntry,
		case_: string,
		number_: string
	): Record<string, string> | null {
		const noteKey = `${case_}_${number_}`;
		const notes: Record<string, string> = {};
		if (pronoun.notes[noteKey]) {
			notes[noteKey] = pronoun.notes[noteKey];
		}
		if (pronoun.notes['general']) {
			notes[noteKey] = notes[noteKey]
				? `${notes[noteKey]}\n\n${pronoun.notes['general']}`
				: pronoun.notes['general'];
		}
		return Object.keys(notes).length > 0 ? notes : null;
	}

	function getPronounFormForTTS(q: DrillQuestion): string {
		if (!q.pronoun) return '';
		const caseForms = q.number === 'sg' ? q.pronoun.forms.sg : q.pronoun.forms.pl;
		if (!caseForms) return '';
		const form = caseForms[q.case];
		// Pronoun forms can hold slash-separated alternatives (e.g. "mě/mne").
		// The TTS manifest has each alternative as its own entry, so strip down
		// to the first before looking up — otherwise the literal "mě/mne" misses
		// the manifest and falls back to Web Speech saying "mě slash mne".
		const prep = (form.prep || '').split('/')[0];
		const bare = (form.bare || '').split('/')[0];
		return prep || bare || '';
	}

	const ALL_NUMBERS: Number_[] = ['sg', 'pl'];
	const ALL_CASE_SLOTS = ALL_CASES.flatMap((c) =>
		ALL_NUMBERS.map((n) => ({ key: `${c}_${n}`, c, n }))
	);

	function lookupParadigmNotes(paradigmId: string, word: WordEntry): Record<string, string> | null {
		// Irregular words don't follow their nominal paradigm, so its whyNotes
		// would mislead — but a lemma-specific declensionNote is exactly what
		// such a word needs, so only the paradigm rules are suppressed.
		if (word.irregular && !word.declensionNote) return null;
		const entry = word.irregular ? undefined : paradigms.find((p) => p.id === paradigmId);
		// Trim the paradigm's gotcha lines to this word before anything else is
		// joined in, so the lemma note and plural-only note are never filtered.
		const notes: Record<string, string> = entry?.whyNotes
			? filterParadigmNotes(
					{ ...entry.whyNotes },
					word,
					loadWordBank().find((w) => w.lemma === entry.exampleLemma)
				)
			: {};

		// Lemma-specific remark (diminutive fleeting vowel, -um stems, …) leads
		// every case note so the learner sees the word's quirk before the rule.
		// Where the word's stored form doesn't carry the paradigm's ending
		// (lesa, hřišť, ředitelé …) the rule would contradict the note, so the
		// note stands alone for that case.
		// The note is trimmed to the clauses about this case and number, so a
		// genitive question doesn't also list the dative and locative.
		if (word.declensionNote) {
			for (const { key, c, n } of ALL_CASE_SLOTS) {
				const own = declensionNoteForSlot(word.declensionNote, { case: c, number: n }, word.forms);
				if (!own) continue;
				const rule = notes[key];
				notes[key] =
					rule && paradigmRuleApplies(word.paradigm, c, n, word) ? `${own}\n\n${rule}` : own;
			}
		}

		// Add a note for plural-only words (all sg forms are empty)
		const allSgEmpty = word.forms.sg.every((f) => f === '');
		if (allSgEmpty) {
			const pluralNote = `Always plural: ${word.lemma} has no singular`;
			for (const c of ['nom', 'gen', 'dat', 'acc', 'voc', 'loc', 'ins'] as const) {
				const key = `${c}_pl`;
				notes[key] = notes[key] ? `${notes[key]}\n\n${pluralNote}` : pluralNote;
			}
		}

		if (Object.keys(notes).length === 0) return null;
		return notes;
	}

	function trackSessionStats(result: DrillResult): void {
		recordStruggle(result);
		countPractiseAnswer();
		if (activeFocus !== null && result.question.template.topics?.includes(activeFocus)) {
			recordDeckAnswerTracked(activeFocus, result.correct, {
				case: result.question.case,
				number: result.question.number,
				hinted: result.hinted === true
			});
			countLessonAnswer(activeFocus, result.question.template, result.correct);
		}
		if (result.correct) {
			sessionCorrect++;
		} else {
			sessionWrong++;
			const caseKey = `${result.question.case}_${result.question.number}`;
			sessionCaseMisses[caseKey] = (sessionCaseMisses[caseKey] ?? 0) + 1;
			// Skip queueing only if this exact mistake item is still in the queue
			// (i.e. a re-served review question the user just missed again). That
			// keeps the queue from ballooning while a single form is being drilled,
			// but every fresh wrong attempt on a new question becomes its own item.
			const isCurrentlyQueued =
				result.question === lastResult?.question &&
				mistakes.some((m) => m.question === result.question);
			if (!isCurrentlyQueued) {
				mistakes = [...mistakes, result];
			}

			// Persist mistake to localStorage for review later
			const lemma =
				result.question.wordCategory === 'adjective' && result.question.adjective
					? result.question.adjective.lemma
					: result.question.wordCategory === 'pronoun' && result.question.pronoun
						? result.question.pronoun.lemma
						: result.question.word.lemma;
			const translation =
				result.question.wordCategory === 'adjective' && result.question.adjective
					? result.question.adjective.translation
					: result.question.wordCategory === 'pronoun' && result.question.pronoun
						? result.question.pronoun.translation
						: result.question.word.translation;
			addMistake({
				lemma,
				translation,
				targetCase: result.question.case,
				targetNumber: result.question.number,
				userAnswer: result.userAnswer,
				correctAnswer: result.question.correctAnswer,
				drillType: result.question.drillType,
				sentence:
					result.question.drillType !== 'form_production'
						? result.question.template?.template
						: undefined,
				wordCategory: result.question.wordCategory ?? 'noun'
			});
		}
	}

	const TOTAL_MILESTONES = [10, 25, 50, 100];

	function addToast(
		message: string,
		emoji: string,
		options?: { icon?: Component; iconColor?: string; onClick?: () => void }
	): void {
		const id = toastIdCounter++;
		toasts = [
			...toasts,
			{
				id,
				message,
				emoji,
				icon: options?.icon,
				iconColor: options?.iconColor,
				onClick: options?.onClick
			}
		];
	}

	function removeToast(id: number): void {
		toasts = toasts.filter((t) => t.id !== id);
	}

	function checkMilestones(correct: boolean, case_: Case): void {
		const candidates: {
			message: string;
			icon: Component;
			iconColor: string;
			priority: number;
		}[] = [];

		// Streak milestones (only toast for 10+)
		if (correct && streak >= 10 && [10, 25, 50].includes(streak)) {
			const key = `streak_${streak}`;
			if (!celebratedMilestones.has(key)) {
				celebratedMilestones = new Set([...celebratedMilestones, key]);
				candidates.push({
					message: `${streak} in a row!`,
					icon: streak >= 25 ? Trophy : Flame,
					iconColor: streak >= 25 ? 'text-amber-500' : 'text-orange-500',
					priority: streak
				});
			}
		}

		// Total questions milestones (not in practice-mistakes mode)
		if (!practicingMistakes) {
			const total = sessionCorrect + sessionWrong;
			for (const milestone of TOTAL_MILESTONES) {
				if (total === milestone) {
					const key = `total_${milestone}`;
					if (!celebratedMilestones.has(key)) {
						celebratedMilestones = new Set([...celebratedMilestones, key]);
						const messages: Record<number, string> = {
							10: '10 questions done!',
							25: '25 and counting!',
							50: 'Half century!',
							100: '100 questions!'
						};
						candidates.push({
							message: messages[milestone] ?? `${milestone} questions!`,
							icon: milestone >= 50 ? Star : Target,
							iconColor: milestone >= 50 ? 'text-amber-500' : 'text-blue-500',
							priority: milestone / 10
						});
					}
				}
			}
		}

		// Case mastery: 80%+ accuracy after 20+ attempts (skip nom).
		// Only fire for the case the user just answered, and persist celebration
		// across sessions so it doesn't re-trigger on every page load.
		if (correct) {
			const c = case_;
			if (c !== 'nom') {
				const strength = getCombinedCaseStrength(c);
				if (strength.attempts >= 20 && strength.accuracy >= 0.8) {
					const key = `mastery_${c}`;
					if (!celebratedMilestones.has(key) && !hasMasteryCelebrated(key)) {
						celebratedMilestones = new Set([...celebratedMilestones, key]);
						markMasteryCelebrated(key);
						candidates.push({
							message: `You're mastering ${CASE_LABELS[c]}!`,
							icon: Brain,
							iconColor: 'text-violet-500',
							priority: 5
						});
					}
				}
			}
		}

		// Pick the most impressive milestone
		if (candidates.length > 0) {
			candidates.sort((a, b) => b.priority - a.priority);
			addToast(candidates[0].message, '', {
				icon: candidates[0].icon,
				iconColor: candidates[0].iconColor
			});
		}
	}

	/**
	 * The bookkeeping every finished answer gets, whichever way it ended (a
	 * typed or picked answer, a skip, a completed multi-step question): the
	 * day streak, the practice day, milestone toasts and badges. The three
	 * paths used to do this each in their own way and had drifted apart (a
	 * skip never recorded the practice day or checked badges, multi-step
	 * questions never reached a milestone).
	 *
	 * `scoresLeaderboard` is the one deliberate difference: a skip earns no
	 * leaderboard points, and a multi-step question has already scored each
	 * of its steps in `handleMultiStepStepResult`. Call it after the answer
	 * streak has been updated, which the milestone and badge checks read.
	 */
	function finishAnswer(outcome: {
		correct: boolean;
		case: Case;
		scoresLeaderboard: boolean;
	}): void {
		recordPractice();
		recordPracticeDay();
		if (outcome.scoresLeaderboard) updateLeaderboardAfterAnswer(outcome.correct);
		checkMilestones(outcome.correct, outcome.case);
		checkAchievementBadges(outcome.correct);
		if (sessionCount === 3) {
			posthog.capture('three_questions_completed', drillAnalyticsProps());
		}
	}

	function checkAchievementBadges(wasCorrect: boolean): void {
		const badgeContext: BadgeCheckContext = {
			wasCorrect,
			streak,
			sessionQuestionCount: sessionCorrect + sessionWrong,
			now: new Date()
		};
		const supabaseClient = user ? getSupabaseBrowserClient() : undefined;
		const newBadges = checkAndAwardBadges(badgeContext, supabaseClient);
		for (const badge of newBadges) {
			addToast(`${badge.name} — Achievement unlocked!`, '', {
				icon: BADGE_ICONS[badge.id],
				iconColor: BADGE_COLORS[badge.id] ?? 'text-amber-500',
				// eslint-disable-next-line svelte/no-navigation-without-resolve -- resolve() is used inside the template literal
				onClick: () => goto(`${resolve('/profile')}?tab=achievements`)
			});
		}
	}

	/**
	 * Shared PostHog properties for drill events: CEFR level plus the KZK
	 * chapter dimension (`book`/`chapter` are null in free practice) so
	 * dashboards can break down by textbook chapter, not just level.
	 */
	function drillAnalyticsProps(): {
		level: Difficulty;
		mode: 'chapter' | 'free';
		book: 'kzk1' | 'kzk2' | null;
		chapter: string | null;
		focus: FocusTopic | null;
	} {
		const inChapterMode = chapterBook !== null && chapterSelection !== null;
		return {
			level: currentLevel,
			mode: inChapterMode ? 'chapter' : 'free',
			book: inChapterMode ? chapterBook : null,
			chapter: inChapterMode ? chapterSelection : null,
			focus: activeFocus
		};
	}

	function handleSubmit(answer: string, meta?: { hinted: boolean }): void {
		if (!hasInteracted) {
			posthog.capture('practice_started', {
				...drillAnalyticsProps(),
				drillType: question?.drillType
			});
		}
		hasInteracted = true;

		if (answer === '__skip__') {
			if (!question || submitted) return;
			submitted = true;
			sessionCount++;
			const result: DrillResult = {
				question,
				userAnswer: '',
				correct: false,
				nearMiss: false,
				skipped: true,
				retry: currentRetry !== null
			};
			lastResult = result;
			updateRetryQueue(result);
			recordResult(result);
			if (chapterSelection) recordChapterResult(chapterSelection, false);
			scheduleSyncToSupabase();
			trackSessionStats(result);
			recordSessionActivity(false, question?.case);
			recordAssignmentProgress(false, question?.case, question?.number);
			checkAssignmentMatchToast();
			posthog.capture('question_answered', {
				...drillAnalyticsProps(),
				correct: false,
				drillType: question?.drillType,
				case: question?.case,
				content: question?.wordCategory ?? 'noun',
				topic: question?.template.topics?.[0] ?? null,
				skipped: true
			});
			streak = 0;
			if (question.wordCategory === 'adjective') {
				paradigmNotes = null;
			} else if (question.wordCategory === 'pronoun' && question.pronoun) {
				paradigmNotes = lookupPronounNotes(question.pronoun, question.case, question.number);
			} else {
				paradigmNotes = lookupParadigmNotes(question.word.paradigm, question.word);
			}
			finishAnswer({ correct: false, case: question.case, scoresLeaderboard: false });
			autoPlayAnswer(question);
			return;
		}

		if (answer === '__advance__') {
			storyAdChance = lastResult?.correct === true;
			// If the last result was a re-served mistake that was answered correctly, remove it
			if (lastResult && lastResult.correct) {
				const idx = mistakes.findIndex(
					(m) =>
						m.question.word.lemma === lastResult!.question.word.lemma &&
						m.question.case === lastResult!.question.case &&
						m.question.number === lastResult!.question.number &&
						m.question.drillType === lastResult!.question.drillType &&
						(m.question.adjective?.lemma ?? null) ===
							(lastResult!.question.adjective?.lemma ?? null)
				);
				if (idx !== -1) {
					mistakes = mistakes.filter((_, i) => i !== idx);
					// Adjust lastMistakeIndex since the array shifted
					if (lastMistakeIndex >= mistakes.length) {
						lastMistakeIndex = 0;
					} else if (idx <= lastMistakeIndex) {
						lastMistakeIndex = Math.max(0, lastMistakeIndex - 1);
					}
				}
			}
			generateNextQuestion();
			return;
		}

		if (!question || submitted) return;

		submitted = true;
		sessionCount++;
		const graded = checkAnswer(question, answer, currentLevel);

		// If checkAnswer returns null, the question had an empty correct answer (data issue).
		// Skip it and generate the next question without recording anything.
		if (graded === null) {
			submitted = false;
			sessionCount--;
			generateNextQuestion();
			return;
		}
		const result: DrillResult = {
			...graded,
			hinted: meta?.hinted === true,
			retry: currentRetry !== null
		};

		lastResult = result;
		updateRetryQueue(result);
		recordResult(result);
		if (chapterSelection) recordChapterResult(chapterSelection, result.correct);
		scheduleSyncToSupabase();
		trackSessionStats(result);
		recordSessionActivity(result.correct, result.question.case);
		if (!result.correct && assignmentId) {
			const q = result.question;
			const lemma =
				q.wordCategory === 'adjective' && q.adjective
					? q.adjective.lemma
					: q.wordCategory === 'pronoun' && q.pronoun
						? q.pronoun.lemma
						: q.word.lemma;
			let sentence: string | undefined;
			let prompt: string | undefined;
			if (
				q.template &&
				q.template.id !== '_form_production' &&
				q.template.id !== '_pronoun_form_production' &&
				q.template.id !== '_adj_form_production'
			) {
				// Adjective and pronoun drills fill the blank with the adjective / pronoun
				// form; q.word is the agreeing noun or an empty placeholder there.
				const form =
					q.wordCategory === 'adjective' || q.wordCategory === 'pronoun'
						? q.correctAnswer
						: q.word.forms[q.number][CASE_INDEX[q.case]];
				const voiced = applyPrepositionVoicing(q.template.template, form);
				if (q.drillType === 'case_identification') {
					sentence = capitalizeSentence(voiced.replace('___', `[${form}]`));
					prompt = `Identify the case: ${sentence}`;
				} else if (q.drillType === 'sentence_fill_in') {
					sentence = capitalizeSentence(voiced.replace('___', form));
					prompt = `Fill in [${lemma}]: ${voiced}`;
				} else {
					sentence = capitalizeSentence(voiced.replace('___', form));
				}
			}
			if (!prompt) {
				prompt = `Decline "${lemma}" \u2192 ${CASE_LABELS[q.case]} ${q.number === 'sg' ? 'Sg' : 'Pl'}`;
			}
			collectAssignmentMistake(
				lemma,
				q.correctAnswer,
				result.userAnswer,
				q.case,
				q.number,
				sentence,
				q.drillType,
				prompt
			);
		}
		recordAssignmentProgress(result.correct, result.question.case, result.question.number);
		checkAssignmentMatchToast();
		posthog.capture('question_answered', {
			...drillAnalyticsProps(),
			correct: result.correct,
			drillType: result.question.drillType,
			case: result.question.case,
			// What was asked: noun / adjective / pronoun, and the sentence's topic
			// (a ten question mixed in by the setting has no deck but topic
			// 'demonstratives').
			content: result.question.wordCategory ?? 'noun',
			topic: result.question.template.topics?.[0] ?? null
		});

		if (result.correct && result.hinted) {
			// A hinted answer neither extends nor breaks the streak.
			if (autoplayAudio) playCorrectSound();
		} else if (result.correct) {
			streak++;
			updateLongestStreak(streak);
			if (autoplayAudio) {
				if (streak >= 3) {
					playStreakSound(streak);
				} else {
					playCorrectSound();
				}
			}
		} else {
			streak = 0;
		}

		// Always populate paradigm notes so "Why?" explanations show for both correct and incorrect answers
		if (question.wordCategory === 'adjective') {
			paradigmNotes = null;
		} else if (question.wordCategory === 'pronoun' && question.pronoun) {
			paradigmNotes = lookupPronounNotes(question.pronoun, question.case, question.number);
		} else {
			paradigmNotes = lookupParadigmNotes(question.word.paradigm, question.word);
		}

		finishAnswer({
			correct: result.correct,
			case: result.question.case,
			scoresLeaderboard: true
		});

		autoPlayAnswer(question);
	}

	function handleMultiStepStepResult(correct: boolean): void {
		// Each sub-step of a multi-step question counts as its own scoring event so
		// the leaderboard awards points per step (paradigm/case/form/adjective)
		// rather than only the all-or-nothing final result.
		if (correct) {
			sessionCorrect++;
			if (autoplayAudio) playCorrectSound();
		} else {
			sessionWrong++;
		}
		recordSessionActivity(correct, multiStepQuestion?.case);
		updateLeaderboardAfterAnswer(correct);
	}

	function handleMultiStepComplete(result: MultiStepResult): void {
		if (!hasInteracted) {
			posthog.capture('practice_started', { ...drillAnalyticsProps(), drillType: 'multi_step' });
		}
		hasInteracted = true;

		sessionCount++;
		countPractiseAnswer();
		recordMultiStepResult(result);
		scheduleSyncToSupabase();

		// Count as correct only if all steps are correct
		const adjectiveOk =
			result.adjectiveCorrect === null ||
			result.adjectiveCorrect === undefined ||
			result.adjectiveCorrect;
		const allCorrect =
			result.paradigmCorrect &&
			(result.caseCorrect === null || result.caseCorrect) &&
			result.formCorrect &&
			adjectiveOk;

		// A deck is about the case and the form; the paradigm step isn't its point.
		if (activeFocus !== null && result.question.template.topics?.includes(activeFocus)) {
			const deckCorrect = (result.caseCorrect === null || result.caseCorrect) && result.formCorrect;
			recordDeckAnswerTracked(activeFocus, deckCorrect, {
				case: result.question.case,
				number: result.question.number,
				hinted: false
			});
			countLessonAnswer(activeFocus, result.question.template, deckCorrect);
		}

		if (allCorrect) {
			streak++;
			updateLongestStreak(streak);
			// Per-step correct sounds + session/leaderboard updates already happen
			// in handleMultiStepStepResult, so the summary view stays silent except
			// for the streak milestone sound.
			if (autoplayAudio && streak >= 3) {
				playStreakSound(streak);
			}
		} else {
			streak = 0;
			// Record a mistake when ANY sub-step is wrong, not just the form. We
			// inspect each step explicitly so paradigm-only or case-only slips
			// still surface in the review list.
			const paradigmWrong = !result.paradigmCorrect;
			const caseWrong = result.caseCorrect !== null && !result.caseCorrect;
			const formWrong = !result.formCorrect;
			const adjectiveWrong =
				result.adjectiveCorrect !== null &&
				result.adjectiveCorrect !== undefined &&
				!result.adjectiveCorrect;
			if (paradigmWrong || caseWrong || formWrong || adjectiveWrong) {
				addMistake({
					lemma: result.question.word.lemma,
					translation: result.question.word.translation,
					targetCase: result.question.case,
					targetNumber: result.question.number,
					userAnswer: result.userForm,
					correctAnswer: result.question.correctForm,
					drillType: 'multi_step',
					sentence: result.question.template?.template,
					userParadigm: result.userParadigm,
					correctParadigm: result.question.correctParadigm,
					wordCategory: 'noun'
				});
			}
		}

		if (chapterSelection) recordChapterResult(chapterSelection, allCorrect);
		if (!allCorrect && assignmentId) {
			let msSentence: string | undefined;
			let msPrompt: string | undefined;
			if (result.question.template) {
				const form = result.question.correctForm;
				const voiced = applyPrepositionVoicing(result.question.template.template, form);
				msSentence = capitalizeSentence(voiced.replace('___', `[${form}]`));
				msPrompt = `Full analysis [${result.question.word.lemma}]: ${voiced}`;
			}
			const msMistake: AssignmentMistake = {
				word: result.question.word.lemma,
				expectedForm: result.question.correctForm,
				givenAnswer: result.userForm,
				case: result.question.case,
				number: result.question.number,
				drillType: 'multi_step',
				correctParadigm: result.question.correctParadigm,
				userParadigm: result.userParadigm,
				correctCase: result.question.correctCase,
				userCase: result.userCase,
				paradigmCorrect: result.paradigmCorrect,
				caseCorrect: result.caseCorrect,
				formCorrect: result.formCorrect,
				adjectiveCorrect: result.adjectiveCorrect,
				correctAdjectiveForm: result.question.correctAdjectiveForm,
				userAdjectiveForm: result.userAdjectiveForm,
				...(msSentence ? { sentence: msSentence } : {}),
				...(msPrompt ? { prompt: msPrompt } : {})
			};
			addAssignmentMistake(msMistake);
		}
		recordAssignmentProgress(allCorrect, result.question.case, result.question.number);
		checkAssignmentMatchToast();
		posthog.capture('question_answered', {
			...drillAnalyticsProps(),
			correct: allCorrect,
			drillType: 'multi_step',
			case: result.question.case,
			paradigmCorrect: result.paradigmCorrect,
			caseCorrect: result.caseCorrect,
			formCorrect: result.formCorrect,
			adjectiveCorrect: result.adjectiveCorrect
		});

		// Each step already scored its own leaderboard points.
		finishAnswer({ correct: allCorrect, case: result.question.case, scoresLeaderboard: false });

		storyAdChance = allCorrect;
		generateNextQuestion();
	}

	/**
	 * Switch level. `ask` false leaves the next question to the caller, which
	 * is about to change something else and ask one itself; asking twice would
	 * throw the first away (and any due re-ask it took off the queue).
	 */
	function handleLevelChange(level: Difficulty, ask = true): void {
		const previousLevel = currentLevel;
		setLevel(level);
		// Auto-enable the new level's content toggles (pronouns/adjectives/plural),
		// restoring a saved per-level config if the user has one. Must run before the
		// clamp below so availableCases reflects the level's enabled content types.
		applyLevelSettings(level);
		// setLevel updates the progress store synchronously, so availableCases is
		// already fresh here. Clamp a now-hidden single-case filter before
		// generating so we never flash a question for a case the level hides.
		if (selectedCase !== 'all' && !pillCases.includes(selectedCase)) {
			selectedCase = 'all';
		}
		posthog.capture('level_changed', { ...drillAnalyticsProps(), from: previousLevel, to: level });
		scheduleSyncToSupabase();
		if (ask) generateNextQuestion();
	}

	function handleSettingsChange(settings: {
		selectedDrillTypes: DrillType[];
		numberMode: 'sg' | 'pl' | 'both';
		contentMode?: ContentMode;
		wordMode?: WordMode;
		includeDemonstratives?: boolean;
	}): void {
		// The deck sets its own exercises and words, so only a number setting
		// that leaves it no sentences asks before leaving it.
		if (activeFocus !== null && casesInDeck(activeFocus, settings.numberMode).length === 0) {
			leaveDeckPrompt = {
				label: settings.numberMode === 'pl' ? 'plural only' : 'singular only',
				confirm: () => {
					leaveDeckSilently();
					applySettings(settings);
				}
			};
			return;
		}
		applySettings(settings);
	}

	function applySettings(settings: {
		selectedDrillTypes: DrillType[];
		numberMode: 'sg' | 'pl' | 'both';
		contentMode?: ContentMode;
		wordMode?: WordMode;
		includeDemonstratives?: boolean;
	}): void {
		drillSettings = { ...drillSettings, selectedCases: ALL_CASES, ...settings };
		saveSettingsToStorage(drillSettings);
		// Remember this as the active level's config so it's restored on return
		// instead of being overwritten by the level's auto-enable defaults.
		levelSettingsMap = { ...levelSettingsMap, [currentLevel]: { ...drillSettings } };
		saveLevelSettings();
		generateNextQuestion();
	}

	function handleCaseSelect(selected: Case | 'all'): void {
		if (assignmentInfo) {
			showExitAssignmentConfirm = true;
			return;
		}
		// Picking a case by hand ends a "Practise 5" run (the pick then stands).
		if (practise !== null) {
			selectedParadigm = practise.previousParadigm;
			practise = null;
		}
		// A deck narrows to one of its own cases; a case it has no sentences for
		// asks before leaving it.
		if (selected !== 'all' && casesOutsideDeck.includes(selected)) {
			leaveDeckPrompt = {
				label: CASE_LABELS[selected],
				confirm: () => {
					leaveDeckSilently();
					selectedCase = selected;
					generateNextQuestion();
				}
			};
			return;
		}
		selectedCase = selected;
		generateNextQuestion();
	}

	function syncStateToUrl(): void {
		if (typeof window === 'undefined') return;

		const url = new URL(window.location.href);
		const params = url.searchParams;

		// Clear filter-related params first, then set only non-default ones
		params.delete('selectCase');
		params.delete('selectParadigm');
		params.delete('deck');
		params.delete('word');
		params.delete('cases');
		params.delete('mode');

		if (selectedCase !== 'all') {
			params.set('selectCase', selectedCase);
		}

		if (selectedParadigm) {
			params.set('selectParadigm', selectedParadigm);
		}

		if (selectedDeck) {
			params.set('deck', focusDef(selectedDeck).slug);
			if (deckWord) params.set('word', deckWord);
		}

		const sortedEnabled = [...enabledCases].sort(
			(a, b) => ALL_CASES.indexOf(a) - ALL_CASES.indexOf(b)
		);
		if (
			enabledCases.length !== ALL_CASES.length ||
			!ALL_CASES.every((c) => enabledCases.includes(c))
		) {
			params.set('cases', sortedEnabled.join(','));
		}

		// Replace URL without triggering navigation or adding history entries.
		// Base path is already resolved; dynamic query string is appended.
		const basePath = resolve('/');
		const newUrl = basePath + (params.toString() ? '?' + params.toString() : '');
		try {
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- basePath uses resolve('/')
			replaceState(newUrl, {});
		} catch {
			// Router not yet initialized during initial $effect flush; safe to ignore.
		}
	}

	function toggleEnabledCase(c: Case): void {
		const isEnabled = enabledCases.includes(c);
		if (isEnabled && enabledCases.length <= 1) return;
		enabledCases = isEnabled ? enabledCases.filter((x) => x !== c) : [...enabledCases, c];
		generateNextQuestion();
	}

	function handleSpeak(text: string): void {
		speak(text);
	}

	function questionPromptText(q: DrillQuestion): string {
		// Match what's shown in parens in the UI so audio and visual align.
		// For case_identification nouns, parens show the nominative in the
		// drill's number (e.g. "plody" for plural). For everything else we
		// show the dictionary lemma.
		if (q.wordCategory === 'pronoun') return q.pronoun?.lemma ?? '';
		if (q.wordCategory === 'adjective' && q.adjective) return q.adjective.lemma;
		if (q.drillType === 'case_identification') return q.word.forms[q.number][0];
		return q.word.lemma;
	}

	function autoPlayPrompt(q: DrillQuestion): void {
		if (!ttsAvailable || !autoplayAudio || !hasInteracted) return;
		// Played once the card in front of the question is dismissed.
		if (holdPromptAudio || learningCard !== null || storyAd !== null) {
			heldPrompt = q;
			return;
		}
		// All drill types now surface the lemma visually, so autoplay never
		// spoils the question. Pronoun sentence_fill_in is the one exception
		// (the lemma isn't prominently displayed there), so we still skip it.
		if (q.drillType === 'sentence_fill_in' && q.wordCategory === 'pronoun') return;
		speak(questionPromptText(q));
	}

	function autoPlayAnswer(q: DrillQuestion): void {
		if (!ttsAvailable || !autoplayAudio || !hasInteracted) return;
		if (q.drillType === 'case_identification') {
			const form =
				q.wordCategory === 'pronoun'
					? getPronounFormForTTS(q)
					: q.word.forms[q.number][CASE_INDEX[q.case]];
			speak(form);
			return;
		}
		speak(q.correctAnswer);
	}

	function toggleAutoplay(): void {
		autoplayAudio = !autoplayAudio;
		localStorage.setItem('sklonuj_autoplay', String(autoplayAudio));
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape') {
			if (settingsExpanded && !levelUpPrompt) {
				settingsExpanded = false;
				settingsButton?.focus();
			} else if (chapterPickerOpen) {
				chapterPickerOpen = false;
			} else if (authModalOpen) {
				authModalOpen = false;
			} else if (refSidebarOpen) {
				refSidebarOpen = false;
			}
		}
	}}
	onpointerdown={(e) => {
		// pointerdown, not click: the click that opens the popover from the
		// exit-assignment dialog would otherwise close it straight away
		if (
			settingsExpanded &&
			!levelUpPrompt &&
			e.target instanceof Element &&
			!e.target.closest('[data-settings-popover]')
		) {
			settingsExpanded = false;
		}
	}}
	onclick={(e) => {
		if (chapterPickerOpen) {
			const target = e.target;
			if (
				target instanceof HTMLElement &&
				!target.closest('[aria-haspopup="listbox"], [role="listbox"]')
			) {
				chapterPickerOpen = false;
			}
		}
	}}
/>

<svelte:head>
	<title>Czech Declension Practice & Noun Case Trainer — Skloňuj</title>
	<meta
		name="description"
		content="Interactive Czech declension drills synced to Krok za krokem & trusted by Ivy League professors. Master 7 cases, 14 paradigms & adjective-noun agreement."
	/>
	<meta
		name="keywords"
		content="Czech declension practice, Czech noun cases, Czech grammar trainer, learn Czech cases, Czech declension drill, skloňování, Czech language exercises, pádové koncovky"
	/>
	<link rel="canonical" href="https://sklonuj.com" />
	<link rel="alternate" hreflang="en" href="https://sklonuj.com" />
	<link rel="alternate" hreflang="x-default" href="https://sklonuj.com" />
	<meta property="og:title" content="Skloňuj — Czech Declension Practice & Noun Case Trainer" />
	<meta
		property="og:description"
		content="Interactive Czech declension drills synced to Krok za krokem & trusted by Ivy League professors. Master 7 cases, 14 paradigms & adjective-noun agreement."
	/>
	<meta property="og:url" content="https://sklonuj.com" />
	<meta property="og:type" content="website" />
	<meta property="og:locale" content="en" />
	<meta property="og:site_name" content="Skloňuj" />
	<meta property="og:image" content="https://sklonuj.com/og.png" />
	<meta property="og:image:width" content="2400" />
	<meta property="og:image:height" content="1260" />
	<meta name="twitter:card" content="summary_large_image" />
	<meta name="twitter:title" content="Skloňuj — Czech Declension Practice & Noun Case Trainer" />
	<meta
		name="twitter:description"
		content="Interactive Czech declension drills synced to Krok za krokem & trusted by Ivy League professors. Master 7 cases, 14 paradigms & adjective-noun agreement."
	/>
	<meta name="twitter:image" content="https://sklonuj.com/og.png" />
	<script type="application/ld+json">
		{
			"@context": "https://schema.org",
			"@type": "WebApplication",
			"name": "Skloňuj",
			"url": "https://sklonuj.com",
			"description": "Interactive Czech declension drills synced to Krok za krokem and trusted by Ivy League professors. Master all 7 cases, 14 paradigms, and adjective-noun agreement with adaptive exercises.",
			"applicationCategory": "EducationalApplication",
			"operatingSystem": "Any",
			"offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD" },
			"inLanguage": ["en", "cs"],
			"audience": { "@type": "EducationalAudience", "educationalRole": "student" }
		}
	</script>
</svelte:head>

<div class="flex flex-col">
	<NavBar {user} onSignIn={() => (authModalOpen = true)} isHomePage={true} />

	<main class="mx-auto w-full max-w-[867px] flex-1 px-3 py-4 sm:px-4 sm:py-8">
		<!-- Assignment error banner -->
		{#if assignmentError}
			<div
				class="mb-4 flex items-center justify-between rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800"
			>
				<span>{assignmentError}</span>
				<button
					type="button"
					onclick={() => (assignmentError = null)}
					class="ml-2 cursor-pointer text-red-500 hover:text-red-700"
				>
					&times;
				</button>
			</div>
		{/if}

		{#if showAnnouncement && announcement}
			<WhatsNewBanner
				{announcement}
				onAction={() => closeAnnouncement('clicked')}
				onDismiss={() => closeAnnouncement('dismissed')}
			/>
		{/if}

		<!-- Deck banner (active when a deck from /decks is in play) -->
		{#if activeFocus !== null}
			{@const deck = focusDef(activeFocus)}
			<div
				class="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl border border-emphasis/40 bg-emphasis/5 px-4 py-3"
				data-testid="deck-banner"
			>
				<p class="min-w-0 text-sm text-text-default">
					Deck: <span class="font-semibold">{deck.label}</span>
					<span class="ml-1 text-xs text-text-subtitle">{deck.blurb}</span>
				</p>
				{#if activeDeckCompletion && activeDeckCompletion.total > 0}
					<p
						class="text-xs font-semibold {activeDeckCompletion.complete
							? 'text-positive-stroke'
							: 'text-text-subtitle'}"
						data-testid="deck-completion"
						title="Each case and number is done after {DECK_CELL_TARGET} right answers without a hint"
					>
						{#if activeDeckCompletion.complete}
							Complete · every case and number {DECK_CELL_TARGET}× right
						{:else}
							{activeDeckCompletion.done} of {activeDeckCompletion.total} cases &amp; numbers done
						{/if}
					</p>
				{/if}
				{#if activeFocus === 'demonstratives'}
					<div role="group" aria-label="Word to practise" class="flex flex-wrap items-center gap-1">
						{#each [null, ...demonstrativeLemmas()] as word (word ?? 'all')}
							<button
								type="button"
								aria-pressed={deckWord === word}
								onclick={() => {
									if (deckWord === word) return;
									deckWord = word;
									generateNextQuestion();
								}}
								class="rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors {deckWord ===
								word
									? 'border-emphasis bg-emphasis text-text-inverted'
									: 'border-card-stroke text-text-subtitle hover:border-emphasis/40 hover:text-text-default'}"
							>
								{word ?? 'All three'}
							</button>
						{/each}
					</div>
				{/if}
				{#if activeLesson !== null}
					{@const lessonDeck = activeFocus}
					<p class="flex items-center gap-1.5 text-xs text-text-subtitle" data-testid="deck-intro">
						{#if activeLesson.next !== null}
							<!-- The step on screen: the one a card is introducing, else the newest met. -->
							{@const onCard = learningCard?.kind === 'step' || activeLesson.met === 0}
							<span
								>Intro: step {Math.min(activeLesson.total, activeLesson.met + (onCard ? 1 : 0))} of {activeLesson.total}</span
							>
							<button
								type="button"
								onclick={() => {
									skipDeckIntro(lessonDeck, 'banner');
									if (learningCard?.kind === 'deck' || learningCard?.kind === 'step') {
										learningCard = null;
										showNextLearningCard();
									}
								}}
								class="font-semibold underline decoration-dotted underline-offset-2 transition-colors hover:text-text-default"
							>
								Skip intro
							</button>
						{:else}
							<button
								type="button"
								onclick={() => replayDeckIntro(lessonDeck)}
								class="font-semibold underline decoration-dotted underline-offset-2 transition-colors hover:text-text-default"
							>
								Replay intro
							</button>
						{/if}
					</p>
				{/if}
				<div class="flex shrink-0 items-center gap-2">
					<a
						href={resolve('/decks')}
						class="rounded-full px-3 py-1 text-xs font-semibold text-text-subtitle transition-colors hover:text-text-default"
					>
						All decks
					</a>
					<button
						type="button"
						onclick={leaveDeck}
						class="rounded-full border border-emphasis/40 px-3 py-1 text-xs font-semibold text-emphasis transition-colors hover:bg-emphasis/10"
					>
						Leave deck
					</button>
				</div>
			</div>
		{/if}

		<!-- Paradigm filter banner (active when ?selectParadigm= is set) -->
		{#if selectedParadigm}
			{@const activeParadigm = paradigms.find((p) => p.id === selectedParadigm)}
			<div
				class="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-emphasis/40 bg-emphasis/5 px-4 py-3"
			>
				<p class="text-sm text-text-default">
					Practicing the
					<span class="font-semibold italic"
						>{activeParadigm?.exampleLemma ?? selectedParadigm}</span
					>
					paradigm only.
				</p>
				<button
					type="button"
					onclick={() => {
						selectedParadigm = null;
						generateNextQuestion();
					}}
					class="shrink-0 rounded-full border border-emphasis/40 px-3 py-1 text-xs font-semibold text-emphasis transition-colors hover:bg-emphasis/10"
				>
					Clear filter
				</button>
			</div>
		{/if}

		<!-- Student assignments panel -->
		{#if showAssignmentsPanel}
			<div
				class="mb-4 rounded-2xl border bg-card-bg {assignmentInfo
					? 'border-emphasis/40 ring-1 ring-emphasis/20'
					: 'border-card-stroke'}"
			>
				{#if assignmentInfo}
					{@const pct = Math.min(
						100,
						Math.round(
							(assignmentInfo.attempted / Math.max(1, assignmentInfo.targetQuestions)) * 100
						)
					)}
					{@const activeStudentAssignment = studentAssignments.find((a) => a.id === assignmentId)}
					{@const activeDueUrgency = activeStudentAssignment
						? getDueDateUrgency(activeStudentAssignment.dueDate, assignmentInfo.completedAt)
						: null}
					<div class="flex items-center gap-3 px-4 py-3">
						<button
							type="button"
							onclick={() => (assignmentsPanelExpanded = !assignmentsPanelExpanded)}
							class="flex min-w-0 flex-1 items-center gap-3"
							aria-expanded={assignmentsPanelExpanded}
						>
							<ListChecks class="size-4 shrink-0 text-emphasis" aria-hidden="true" />
							<div class="min-w-0 flex-1 text-left">
								<div class="flex flex-wrap items-center gap-2">
									<span class="truncate text-sm font-semibold text-text-default">
										{assignmentInfo.title}
									</span>
									{#if assignmentInfo.completedAt}
										<span
											class="shrink-0 rounded-full bg-positive-background px-1.5 py-0.5 text-[10px] font-medium text-positive-stroke"
										>
											Completed
										</span>
									{:else}
										<span
											class="shrink-0 rounded-full bg-emphasis/10 px-1.5 py-0.5 text-[10px] font-medium text-emphasis"
										>
											In progress
										</span>
									{/if}
									{#if activeDueUrgency && activeDueUrgency.urgency !== 'done'}
										<span
											class="shrink-0 text-[10px] font-semibold {activeDueUrgency.urgency ===
											'overdue'
												? 'text-negative-stroke'
												: activeDueUrgency.urgency === 'soon'
													? 'text-orange-500'
													: 'text-text-subtitle'}"
										>
											{activeDueUrgency.label}
										</span>
									{/if}
								</div>
								<div class="mt-1 flex items-center gap-2">
									<div class="h-1.5 flex-1 overflow-hidden rounded-full bg-shaded-background">
										<div
											class="h-full rounded-full {assignmentInfo.completedAt
												? 'bg-positive-stroke'
												: 'bg-emphasis'} transition-all"
											style="width: {pct}%"
										></div>
									</div>
									<span class="shrink-0 text-xs tabular-nums text-text-subtitle">
										{Math.min(
											assignmentInfo.attempted,
											assignmentInfo.targetQuestions
										)}/{assignmentInfo.targetQuestions}
									</span>
								</div>
								<p class="mt-0.5 text-[10px] text-text-subtitle">
									Cases, drill types & settings are set by this assignment.
								</p>
							</div>
							<ChevronDown
								class="size-4 shrink-0 text-text-subtitle transition-transform duration-200 {assignmentsPanelExpanded
									? 'rotate-180'
									: ''}"
								aria-hidden="true"
							/>
						</button>
						<button
							type="button"
							onclick={() => exitAssignmentMode()}
							class="shrink-0 rounded-lg border border-card-stroke px-2.5 py-1.5 text-xs font-medium text-text-subtitle transition-colors hover:border-emphasis hover:text-text-default"
						>
							Exit
						</button>
					</div>
				{:else}
					<button
						type="button"
						onclick={() => (assignmentsPanelExpanded = !assignmentsPanelExpanded)}
						class="flex w-full items-center justify-between gap-3 px-4 py-3"
						aria-expanded={assignmentsPanelExpanded}
					>
						<div class="flex items-center gap-2">
							<ListChecks class="size-4 text-emphasis" aria-hidden="true" />
							<span class="text-sm font-semibold text-text-default">Your Assignments</span>
							{#if pendingAssignments.length > 0}
								<span
									class="flex size-[18px] items-center justify-center rounded-full bg-orange-500 text-[11px] font-bold leading-none text-white"
								>
									{pendingAssignments.length > 9 ? '9+' : pendingAssignments.length}
								</span>
							{/if}
						</div>
						<ChevronDown
							class="size-4 shrink-0 text-text-subtitle transition-transform duration-200 {assignmentsPanelExpanded
								? 'rotate-180'
								: ''}"
							aria-hidden="true"
						/>
					</button>
				{/if}
				{#if assignmentsPanelExpanded}
					<div transition:slide={{ duration: 200 }} class="flex flex-col gap-2 px-4 pb-3">
						{#each pendingAssignments as assignment (assignment.id)}
							{@const urgency = getDueDateUrgency(assignment.dueDate, assignment.completedAt)}
							{@const progressPct =
								assignment.targetQuestions > 0
									? Math.min(
											100,
											Math.round((assignment.attempted / assignment.targetQuestions) * 100)
										)
									: 0}
							{@const isCompleted = assignment.completedAt !== null}
							{@const isActive = assignmentId === assignment.id}
							<div
								class="rounded-xl border px-3 py-2.5 transition-colors {isActive
									? 'border-emphasis bg-emphasis/5 ring-1 ring-emphasis/20'
									: urgency.urgency === 'overdue'
										? 'border-negative-stroke bg-negative-background'
										: 'border-card-stroke bg-shaded-background/50'}"
							>
								<div class="flex items-start justify-between gap-2">
									<div class="min-w-0 flex-1">
										<div class="flex items-center gap-1.5">
											<span class="truncate text-sm font-medium text-text-default">
												{assignment.title}
											</span>
										</div>
										<div class="mt-0.5 flex items-center gap-2 text-xs text-text-subtitle">
											<span
												class="truncate rounded-full border px-2 py-0.5 {urgency.urgency ===
												'overdue'
													? 'border-negative-stroke/30 bg-negative-stroke/15'
													: 'border-card-stroke bg-card-bg'}">{assignment.className}</span
											>
											<span
												class="shrink-0 font-medium {urgency.urgency === 'overdue'
													? 'text-negative-stroke'
													: urgency.urgency === 'soon'
														? 'text-orange-500'
														: urgency.urgency === 'done'
															? 'text-positive-stroke'
															: 'text-text-subtitle'}"
											>
												{urgency.label}
											</span>
											{#if isActive}
												<span
													class="shrink-0 rounded-full bg-emphasis px-1.5 py-0.5 text-xs font-medium text-text-inverted"
												>
													Practicing
												</span>
											{/if}
										</div>
									</div>
									<div class="shrink-0">
										{#if isActive}
											<button
												type="button"
												onclick={() => exitAssignmentMode()}
												class="rounded-lg border border-card-stroke px-2.5 py-1.5 text-xs font-medium text-text-subtitle transition-colors hover:border-emphasis hover:text-text-default"
											>
												Exit
											</button>
										{:else if isCompleted}
											<span
												class="inline-flex items-center gap-1 rounded-lg bg-positive-background px-2.5 py-1.5 text-xs font-medium text-positive-stroke"
											>
												Completed
											</span>
										{:else if assignment.attempted > 0}
											<button
												type="button"
												onclick={() => startAssignment(assignment)}
												class="rounded-lg bg-emphasis px-2.5 py-1.5 text-xs font-medium text-text-inverted transition-opacity hover:opacity-90"
											>
												Continue
											</button>
										{:else}
											<button
												type="button"
												onclick={() => startAssignment(assignment)}
												class="rounded-lg bg-emphasis px-2.5 py-1.5 text-xs font-medium text-text-inverted transition-opacity hover:opacity-90"
											>
												Start
											</button>
										{/if}
									</div>
								</div>
								{#if !isCompleted}
									<div class="mt-2 flex items-center gap-2">
										<div class="h-1.5 flex-1 overflow-hidden rounded-full bg-card-bg">
											<div
												class="h-full rounded-full bg-emphasis transition-all"
												style="width: {progressPct}%"
											></div>
										</div>
										<span class="text-xs tabular-nums text-text-subtitle">
											{Math.min(
												assignment.attempted,
												assignment.targetQuestions
											)}/{assignment.targetQuestions}
										</span>
									</div>
								{/if}
							</div>
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		{#if assignmentLoading}
			<!-- Mirrors the active-assignment panel's structure (title row, badge,
			     progress track, caption, Exit button) so the swap is height-neutral -->
			<div
				role="status"
				aria-label="Loading assignment"
				class="mb-4 rounded-2xl border border-card-stroke bg-card-bg"
			>
				<div class="flex items-center gap-3 px-4 py-3">
					<div class="flex min-w-0 flex-1 items-center gap-3">
						<div class="size-4 shrink-0 animate-pulse rounded bg-shaded-background"></div>
						<div class="min-w-0 flex-1">
							<div class="flex flex-wrap items-center gap-2">
								<div class="h-5 w-40 max-w-full animate-pulse rounded bg-shaded-background"></div>
								<div class="h-[19px] w-16 animate-pulse rounded-full bg-shaded-background"></div>
							</div>
							<div class="mt-1 flex items-center gap-2">
								<div class="h-1.5 flex-1 animate-pulse rounded-full bg-shaded-background"></div>
								<div class="h-4 w-8 shrink-0 animate-pulse rounded bg-shaded-background"></div>
							</div>
							<div
								class="mt-0.5 h-[15px] w-64 max-w-full animate-pulse rounded bg-shaded-background"
							></div>
						</div>
						<div class="size-4 shrink-0 animate-pulse rounded bg-shaded-background"></div>
					</div>
					<div class="h-[30px] w-12 shrink-0 animate-pulse rounded-lg bg-shaded-background"></div>
				</div>
				<span class="sr-only">Loading assignment...</span>
			</div>
		{/if}

		<!-- What to practise from: a CEFR level (free practice) or a KzK book, plus
		     the audio and settings toggles -->
		<div class="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3" data-tour="mode-selector">
			<PracticeScopeSelector
				level={currentLevel}
				book={chapterBook}
				onLevelSelect={handleLevelSelect}
				onBookSelect={handleBookSelect}
			/>
			<div class="ml-auto flex items-center gap-1">
				{#if ttsAvailable}
					<button
						type="button"
						onclick={toggleAutoplay}
						class="flex size-11 items-center justify-center rounded-full text-darker-subtitle transition-colors hover:bg-icon-hover hover:text-text-default"
						aria-label="Toggle audio autoplay"
					>
						{#if autoplayAudio}
							<Volume2 class="size-4" aria-hidden="true" />
						{:else}
							<VolumeX class="size-4" aria-hidden="true" />
						{/if}
					</button>
				{/if}
				<!-- Settings popover, anchored under its button -->
				<div class="relative" data-settings-popover>
					<button
						bind:this={settingsButton}
						type="button"
						onclick={() => {
							if (assignmentInfo) {
								showExitAssignmentConfirm = true;
								return;
							}
							settingsExpanded = !settingsExpanded;
							if (settingsExpanded) caseFilterExpanded = false;
						}}
						class="flex size-11 items-center justify-center rounded-full text-darker-subtitle transition-colors hover:bg-icon-hover hover:text-text-default {settingsExpanded &&
						!assignmentInfo
							? 'bg-icon-hover text-text-default'
							: ''}"
						aria-label="Exercise settings"
						aria-haspopup="dialog"
						aria-expanded={settingsExpanded && !assignmentInfo}
						data-tour="settings"
					>
						<Settings class="size-4" aria-hidden="true" />
					</button>
					{#if settingsExpanded && !assignmentInfo}
						<div
							transition:scale={{ duration: 150, start: 0.96 }}
							role="dialog"
							aria-label="Exercise settings"
							class="absolute right-0 top-full z-50 mt-2 w-[min(22rem,calc(100vw-2rem))] origin-top-right rounded-2xl border border-card-stroke bg-card-bg p-4 shadow-lg"
						>
							<DrillSettings_
								selectedDrillTypes={drillSettings.selectedDrillTypes}
								numberMode={effectiveNumberMode}
								contentMode={drillSettings.contentMode ?? 'nouns'}
								wordMode={drillSettings.wordMode ?? 'nouns'}
								{pronounsUnlocked}
								{adjectivesUnlocked}
								includeDemonstratives={drillSettings.includeDemonstratives === true}
								{demonstrativesUnlocked}
								{lockedContent}
								onLockedSelect={(locked) =>
									(levelUpPrompt = {
										...GATED_CONTENT_NAMES[locked.content],
										unlockAt: locked.unlockLevel,
										current: currentLevel,
										action: `Move up to ${locked.unlockLevel}`,
										confirm: () => unlockContent(locked.content, locked.unlockLevel)
									})}
								onSettingsChange={handleSettingsChange}
								hiddenDrillTypes={(() => {
									const hidden: DrillType[] = [];
									if (selectedCase !== 'all' || effectiveEnabledCases.length < 2) {
										hidden.push('case_identification');
									}
									if (selectedCase === 'nom') {
										hidden.push('form_production');
									}
									if (!isMultiStepUnlocked() || effectiveContentMode === 'pronouns') {
										hidden.push('multi_step');
									}
									// A deck lives in its sentences; it never asks a bare form.
									if (activeFocus !== null) hidden.push('form_production');
									return hidden;
								})()}
								hideContent={activeFocus !== null}
								hideDrillTypes={activeFocus !== null && focusDef(activeFocus).source !== undefined}
								hideNumberMode={deckAsksBothNumbers ||
									(chapterBook !== null && !getSelectedKzkChapter()?.pluralUnlocked)}
							/>
						</div>
					{/if}
				</div>
			</div>
		</div>

		<!-- Case selection pill bar. In chapter mode it sits under the lesson
		     stepper, since the lesson decides which cases it offers. -->
		{#snippet casePills()}
			<div class="mb-4" data-tour="case-pills">
				{#if wordsLoading}
					<CasePillBarSkeleton />
				{:else}
					<CasePillBar
						{selectedCase}
						{caseStrengths}
						availableCases={pillCases}
						{lockedCases}
						outsideCases={casesOutsideDeck}
						onSelect={handleCaseSelect}
						onLockedSelect={(locked) =>
							(levelUpPrompt = {
								name: CASE_LABELS[locked.case],
								unlockAt: locked.unlockAt,
								current: locked.current,
								action: locked.action,
								pronoun: 'it',
								confirm: locked.unlock
							})}
					/>
				{/if}
			</div>
		{/snippet}
		{#if chapterBook === null}
			{@render casePills()}
		{/if}

		<!-- Toolbar: filter cases / chapter stepper (KzK) + review mistakes.
		     Stacks on mobile (stepper row, then mistakes row) so a long chapter
		     title has room to truncate; a 3-col grid on sm+. Omitted when it would
		     be empty (a single case picked and no mistakes to review). -->
		{#if chapterBook !== null || selectedCase === 'all' || relevantMistakeCount > 0}
			<div
				class="relative z-30 mb-2 flex min-h-[44px] flex-col items-stretch gap-2 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:items-center sm:gap-3"
			>
				<div class="hidden sm:block"></div>
				<div class="flex min-w-0 justify-center">
					{#if chapterBook !== null}
						{@const kzkChapter = getSelectedKzkChapter()}
						{#if kzkChapter}
							{@const chScore = chapterScores[kzkChapter.id]}
							{@const chapterAccPct =
								chScore && chScore.attempts > 0
									? Math.round((chScore.correct / chScore.attempts) * 100)
									: null}
							{@const chapterAccColor =
								chScore && chScore.attempts > 0
									? chapterAccuracyColor(chScore.correct / chScore.attempts)
									: null}
							<div class="flex min-w-0 items-center gap-2.5">
								<button
									onclick={() => handleChapterStep('prev')}
									class="flex size-11 shrink-0 items-center justify-center rounded-xl border border-card-stroke bg-card-bg text-text-subtitle transition-colors hover:bg-shaded-background hover:text-text-default"
									aria-label="Previous chapter"
								>
									<ChevronLeft class="h-4 w-4" aria-hidden="true" />
								</button>
								<div class="relative flex min-w-0 flex-col items-center gap-0.5">
									<button
										type="button"
										onclick={() => (chapterPickerOpen = !chapterPickerOpen)}
										class="flex min-w-0 max-w-full items-center justify-center gap-1 rounded-lg px-2 py-1 transition-colors hover:bg-icon-hover"
										aria-expanded={chapterPickerOpen}
										aria-haspopup="listbox"
									>
										<span
											class="min-w-0 truncate text-base font-semibold leading-tight text-text-default"
										>
											{kzkChapter.label}{kzkChapter.subtitle ? ` — ${kzkChapter.subtitle}` : ''}
										</span>
										{#if chapterAccPct !== null && chapterAccColor}
											<span class="text-xs font-bold" style="color: {chapterAccColor}"
												>{chapterAccPct}%</span
											>
										{/if}
										<ChevronDown
											class="h-3.5 w-3.5 shrink-0 text-text-subtitle transition-transform duration-200 {chapterPickerOpen
												? 'rotate-180'
												: ''}"
											aria-hidden="true"
										/>
									</button>
									{#if chapterPickerOpen}
										<div
											class="fixed left-2 right-2 z-50 max-h-72 overflow-y-auto rounded-2xl border border-card-stroke bg-card-bg p-1.5 shadow-lg sm:absolute sm:left-1/2 sm:right-auto sm:top-full sm:mt-1 sm:w-80 sm:-translate-x-1/2"
											role="listbox"
											tabindex="-1"
											aria-label="Select chapter"
											onkeydown={(e) => {
												if (e.key === 'Escape') chapterPickerOpen = false;
											}}
										>
											{#each kzkChapters[chapterBook].chapters as ch (ch.id)}
												{@const chSc = chapterScores[ch.id]}
												{@const accPct =
													chSc && chSc.attempts > 0
														? Math.round((chSc.correct / chSc.attempts) * 100)
														: null}
												{@const accClr =
													chSc && chSc.attempts > 0
														? chapterAccuracyColor(chSc.correct / chSc.attempts)
														: null}
												<button
													type="button"
													role="option"
													aria-selected={ch.id === chapterSelection}
													onclick={() => {
														handleChapterChange(chapterBook, ch.id);
														chapterPickerOpen = false;
													}}
													class="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors {ch.id ===
													chapterSelection
														? 'font-semibold text-text-default'
														: 'text-text-subtitle hover:bg-shaded-background hover:text-text-default'}"
													style={accClr
														? `background-color: ${accClr}${ch.id === chapterSelection ? '20' : '10'}`
														: ch.id === chapterSelection
															? 'background-color: var(--color-shaded-background)'
															: ''}
												>
													<span class="shrink-0 font-semibold">{ch.label}</span>
													{#if ch.subtitle}
														<span class="truncate text-xs text-text-subtitle">{ch.subtitle}</span>
													{/if}
													{#if accPct !== null && accClr}
														<span class="ml-auto shrink-0 text-xs font-bold" style="color: {accClr}"
															>{accPct}%</span
														>
													{/if}
												</button>
											{/each}
										</div>
									{/if}
									<div class="flex flex-wrap items-center justify-center gap-1">
										<span
											class="inline-flex items-center rounded-full border border-card-stroke bg-shaded-background px-1.5 py-0.5 text-xs font-semibold leading-none text-text-subtitle"
										>
											{kzkChapter.pluralUnlocked ? 'Sg + Pl' : 'Sg only'}
										</span>
									</div>
								</div>

								<button
									onclick={() => handleChapterStep('next')}
									class="flex size-11 shrink-0 items-center justify-center rounded-xl border border-card-stroke bg-card-bg text-text-subtitle transition-colors hover:bg-shaded-background hover:text-text-default"
									aria-label="Next chapter"
								>
									<ChevronRight class="size-4" aria-hidden="true" />
								</button>
							</div>
						{/if}
					{/if}
					{#if chapterBook === null && selectedCase === 'all'}
						<button
							onclick={() => {
								if (assignmentInfo) {
									showExitAssignmentConfirm = true;
									return;
								}
								caseFilterExpanded = !caseFilterExpanded;
								if (caseFilterExpanded) settingsExpanded = false;
							}}
							class="inline-flex min-h-[44px] items-center gap-1 rounded-full px-3 py-2 text-xs font-medium text-darker-subtitle transition-colors hover:text-text-default"
						>
							Filter cases
							{#if availableEnabledCount < availableCases.length}
								<span class="text-emphasis">({availableEnabledCount}/{availableCases.length})</span>
							{/if}
							<ChevronDown
								class="h-3 w-3 transition-transform duration-200 {caseFilterExpanded
									? 'rotate-180'
									: ''}"
								aria-hidden="true"
							/>
						</button>
					{/if}
				</div>
				<div class="flex items-center justify-center gap-2 sm:justify-end">
					{#if relevantMistakeCount > 0}
						<button
							type="button"
							onclick={() => {
								practicingMistakes = !practicingMistakes;
								lastMistakeIndex = -1;
								generateNextQuestion();
							}}
							class="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors
							{practicingMistakes
								? 'border-negative-stroke bg-negative-background text-negative-stroke'
								: 'border-negative-stroke/30 bg-card-bg text-negative-stroke hover:border-negative-stroke hover:bg-negative-background'}"
						>
							<RefreshCcw class="size-3.5" aria-hidden="true" />
							{#if practicingMistakes}
								Reviewing {relevantMistakeCount}
								{relevantMistakeCount === 1 ? 'mistake' : 'mistakes'}
							{:else}
								Review {relevantMistakeCount}
								{relevantMistakeCount === 1 ? 'mistake' : 'mistakes'}
							{/if}
						</button>
					{/if}
				</div>
			</div>
		{/if}

		{#if chapterBook !== null}
			{@render casePills()}
		{/if}

		<!-- Expandable case filter (inline, pushes content down) -->
		{#if chapterBook === null && caseFilterExpanded && !assignmentInfo}
			<div
				transition:slide={{ duration: 200 }}
				class="flex flex-wrap justify-center gap-1.5 rounded-2xl border border-card-stroke bg-card-bg px-3 py-3"
			>
				{#each availableCases as c (c)}
					{@const enabled = enabledCases.includes(c)}
					<button
						onclick={() => toggleEnabledCase(c)}
						class="flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold transition-all duration-150"
						class:opacity-35={!enabled}
						style="background-color: {CASE_HEX[c]}12; color: {CASE_HEX[
							c
						]}; border: 1px solid {enabled ? CASE_HEX[c] + '40' : 'transparent'}"
						aria-pressed={enabled}
					>
						{CASE_LABELS[c]}
					</button>
				{/each}
				{#if availableEnabledCount < availableCases.length}
					<button
						onclick={() => {
							enabledCases = [...ALL_CASES];
							generateNextQuestion();
						}}
						class="text-xs font-medium text-text-subtitle underline decoration-dotted underline-offset-2 transition-colors hover:text-text-default"
					>
						Reset
					</button>
				{/if}
			</div>
		{/if}

		<!-- Global leaderboard banner, below the practice controls — always
		     rendered (skeleton while loading) so the layout doesn't shift once the
		     data arrives -->
		<div class="mb-3">
			<LeaderboardBanner
				mode="global"
				loading={globalLeaderboardStatus === 'loading'}
				unavailable={globalLeaderboardStatus === 'error'}
				leaderboard={globalLeaderboardData}
				totalStudents={globalLeaderboardTotal}
				pointsDelta={globalLeaderboardPointsDelta}
				currentUserId={viewerId ?? ''}
				showOnLeaderboard={globalShowOnLeaderboard}
				onToggleVisibility={handleGlobalLeaderboardToggle}
				isAnonymous={user === null}
				onSignUp={() => {
					authModalOpen = true;
				}}
			/>
		</div>

		<!-- Sign-up prompt for guests after 3 questions -->
		{#if !user && sessionCount >= 3 && !signupPromptDismissed}
			<div
				transition:slide={{ duration: 200 }}
				class="mx-auto mb-3 mt-6 max-w-[867px] rounded-2xl border border-card-stroke bg-card-bg px-4 py-3 sm:px-5 sm:py-3.5"
			>
				<div class="flex items-center gap-4">
					<div class="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
						<p class="shrink-0 text-sm font-semibold text-text-default">
							You're on a roll — don't lose it!
						</p>
						<p class="text-xs text-text-subtitle">
							Save progress across devices &middot; smart weak-spot drilling &middot; track accuracy
						</p>
					</div>
					<button
						type="button"
						onclick={() => (authModalOpen = true)}
						class="shrink-0 rounded-xl bg-emphasis px-4 py-2 text-xs font-semibold text-text-inverted transition-opacity hover:opacity-90"
					>
						Sign up free
					</button>
					<button
						type="button"
						onclick={() => (signupPromptDismissed = true)}
						class="shrink-0 p-1 text-text-subtitle transition-colors hover:text-text-default"
						aria-label="Dismiss"
					>
						<X class="size-4" aria-hidden="true" />
					</button>
				</div>
			</div>
		{/if}

		<!-- Drill area. The min-height matches the shortest real card (case
		     identification) so a skeleton → card swap can never shrink the page. -->
		<div class="mx-auto mt-6 min-h-[280px] max-w-[867px] sm:min-h-[300px]">
			{#if practise !== null && learningCard === null}
				<div
					class="mx-auto mb-3 flex w-fit items-center gap-2 rounded-full bg-shaded-background px-3 py-1 text-xs text-text-subtitle"
					data-testid="practise-chip"
				>
					<span
						>Practising <span class="font-semibold {CASE_COLORS[practise.case].text}"
							>{practise.label}</span
						>
						· {practise.remaining} left</span
					>
					<button
						type="button"
						onclick={() => {
							endPractise();
							generateNextQuestion();
						}}
						class="font-semibold text-text-default hover:underline">Stop</button
					>
				</div>
			{/if}
			{#if learningCard !== null}
				<!-- Keyed so a card that follows another mounts afresh and takes focus. -->
				{#key learningCard.key}
					<LearningCard
						card={learningCard}
						onPrimary={() => closeLearningCard('primary')}
						onSecondary={() => closeLearningCard('secondary')}
					/>
				{/key}
			{:else if storyAd !== null}
				<LingofableStoryCard
					story={storyAd}
					onKeep={() => closeStoryAd('keep')}
					onOpen={() => closeStoryAd('open')}
					onNever={() => closeStoryAd('never')}
					onEngage={logStoryAdEngaged}
				/>
			{:else if multiStepQuestion !== null || (drillLoading && pinnedDrillType === 'multi_step')}
				<MultiStepCard
					question={multiStepQuestion}
					loading={drillLoading}
					onComplete={handleMultiStepComplete}
					onStepResult={handleMultiStepStepResult}
					{paradigmNotes}
					onSpeak={ttsAvailable ? handleSpeak : null}
					level={currentLevel}
				/>
			{:else}
				<DrillCard
					{question}
					loading={drillLoading}
					skeletonDrillType={pinnedDrillType}
					result={lastResult}
					onSubmit={handleSubmit}
					onSpeak={ttsAvailable ? handleSpeak : null}
					selectedCases={assignmentInfo ? effectiveEnabledCases : availableCases}
					{paradigmNotes}
					onWordClick={handleWordClick}
					{streak}
					soundEnabled={autoplayAudio}
					retry={currentRetry !== null}
					caseKnown={(selectedCase === 'all' ? effectiveEnabledCases : [selectedCase]).length === 1}
				/>
			{/if}
		</div>

		<!-- Session stats -->
		{#if sessionCount > 0}
			<div class="mt-6 text-center text-xs text-darker-subtitle">
				{Math.round($displayTotal)} completed &middot; {Math.round($displayPct)}% accuracy
			</div>
		{/if}

		<!-- Lingofable's permanent line. Never during an assignment; kept in place
		     but unseen while the story card is up, so nothing below it moves. -->
		{#if !lingofableDeclined && assignmentId === null && assignmentInfo === null}
			<div class="lingofable-strip-slot mt-6" class:invisible={storyAd !== null}>
				<LingofableStrip
					level={currentLevel}
					onOpen={openLingofableStrip}
					onClose={closeLingofableStrip}
				/>
			</div>
		{/if}

		<!-- Milestone toasts -->
		{#each toasts as toast, i (toast.id)}
			<MilestoneToast
				message={toast.message}
				emoji={toast.emoji}
				icon={toast.icon}
				iconColor={toast.iconColor}
				index={i}
				onClick={toast.onClick}
				onDismiss={() => removeToast(toast.id)}
			/>
		{/each}

		<!-- SEO description (always server-rendered for indexing) -->
		<p class="mx-auto mt-10 max-w-lg text-center text-xs leading-relaxed text-darker-subtitle/70">
			Practice Czech noun declension across all 7 cases. Skloňuj offers interactive drills that
			adapt to your level, from A1 beginner to B2 intermediate, with smart tracking that focuses on
			the paradigms and patterns you get wrong most. Follow along with Krok za krokem textbook
			chapters or practice freely.
		</p>
	</main>

	<!-- Reference sidebar with attached handle -->
	<!-- Backdrop -->
	<button
		type="button"
		class="fixed inset-0 z-30 transition-opacity duration-300
				{refSidebarOpen ? 'bg-black/20 opacity-100' : 'pointer-events-none opacity-0'}"
		onclick={() => (refSidebarOpen = false)}
		aria-label="Close sidebar"
		tabindex="-1"
	></button>

	<!-- Sidebar + handle. The wrapper lets taps through: closed, its 44px handle
	     column still spans the page height and would cover the right edge -->
	<div
		class="pointer-events-none fixed top-14 right-0 z-40 flex h-[calc(100%-3.5rem)] transition-transform duration-300 ease-in-out sm:top-16 sm:h-[calc(100%-4rem)]"
		style="transform: translateX({refSidebarOpen ? '0px' : 'calc(100% - 44px)'})"
	>
		<button
			type="button"
			onclick={toggleReferenceSidebar}
			class="pointer-events-auto self-center shrink-0 rounded-bl-[12px] rounded-tl-[12px] bg-emphasis px-2.5 py-5 text-text-inverted shadow-lg transition-opacity hover:opacity-90 sm:px-3.5 sm:py-6"
			aria-label="Toggle reference sidebar"
			data-tour="ref-sidebar"
		>
			<NotebookText class="size-5" aria-hidden="true" />
		</button>
		<aside
			class="pointer-events-auto h-full w-[calc(100vw-44px)] bg-card-bg shadow-2xl sm:w-screen sm:max-w-md"
		>
			<ReferenceSidebar
				initialWord={refSidebarWord}
				initialPronoun={refSidebarPronoun}
				initialPronounCase={refSidebarPronounCase}
				initialTab={refSidebarTab}
				adjGenderKey={refSidebarAdjGenderKey}
				onClose={() => (refSidebarOpen = false)}
			/>
		</aside>
	</div>
</div>

{#if showOnboarding}
	<GuidedTour steps={practiceOnboardingSteps} onComplete={dismissOnboarding} />
{/if}

<!-- Assignment applied confirmation toast -->
{#if appliedToastName}
	<div
		class="fixed left-0 right-0 top-28 z-40 flex items-center justify-center px-3 sm:top-32"
		role="status"
		in:fly={{ y: -20, duration: 250 }}
		out:fade={{ duration: 200 }}
	>
		<div class="rounded-xl bg-emphasis px-5 py-2.5 shadow-lg">
			<p class="text-sm font-medium text-text-inverted">
				{appliedToastReview ? 'Now reviewing mistakes for' : 'Now practicing'}
				<span class="font-semibold">{appliedToastName}</span>
			</p>
		</div>
	</div>
{/if}

<!-- Assignment match suggestion toast -->
{#if assignmentToastMatch && !appliedToastName}
	<div
		class="fixed left-0 right-0 top-28 z-50 flex items-center justify-center px-3 sm:top-32"
		role="alert"
		in:fly={{ y: -20, duration: 300 }}
		out:fly={{ y: -20, duration: 200 }}
	>
		<div
			class="w-full max-w-sm rounded-xl border-2 border-orange-400 bg-card-bg p-4 shadow-xl dark:border-orange-500"
		>
			<p class="text-sm font-medium text-text-default">You have an assignment that matches!</p>
			<p class="mt-1 text-sm text-text-default">
				Switch to <span class="font-semibold">{assignmentToastMatch.title}</span> to track your progress?
			</p>
			<div class="mt-3 flex items-center gap-2">
				<button
					type="button"
					onclick={applyAssignmentFromToast}
					class="rounded-lg bg-emphasis px-4 py-2 text-sm font-medium text-text-inverted transition-opacity hover:opacity-90"
				>
					Yes, switch
				</button>
				<button
					type="button"
					onclick={dismissAssignmentToast}
					class="rounded-lg border border-card-stroke px-4 py-2 text-sm font-medium text-text-subtitle transition-colors hover:border-emphasis hover:text-text-default"
				>
					No thanks
				</button>
			</div>
		</div>
	</div>
{/if}

<AuthModal
	open={authModalOpen}
	onClose={() => (authModalOpen = false)}
	initialMode={authModalInitialMode}
/>

{#if levelUpPrompt}
	{@const locked = levelUpPrompt}
	<div
		class="fixed inset-0 z-[70] flex items-center justify-center bg-black/50"
		transition:fade={{ duration: 150 }}
		role="button"
		tabindex="-1"
		onclick={() => (levelUpPrompt = null)}
		onkeydown={(e) => e.key === 'Escape' && (levelUpPrompt = null)}
	>
		<div
			class="mx-4 w-full max-w-sm rounded-2xl border border-card-stroke bg-card-bg p-6 shadow-xl"
			role="dialog"
			aria-modal="true"
			tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={() => {}}
		>
			<h2 class="text-lg font-semibold text-text-default">
				{locked.name} unlocks at {locked.unlockAt}
			</h2>
			<p class="mt-2 text-sm text-text-subtitle">
				{locked.current} doesn't cover {locked.name.toLowerCase()}. {locked.action} to start practicing
				{locked.pronoun}?
			</p>
			<div class="mt-5 flex gap-3">
				<button
					type="button"
					onclick={() => (levelUpPrompt = null)}
					class="flex-1 cursor-pointer rounded-xl border border-card-stroke px-4 py-2.5 text-sm font-medium text-text-subtitle transition-colors hover:text-text-default"
				>
					Not yet
				</button>
				<button
					type="button"
					onclick={() => {
						// Read it before closing: `locked` follows levelUpPrompt.
						const confirm = locked.confirm;
						levelUpPrompt = null;
						confirm();
					}}
					class="flex-1 cursor-pointer rounded-xl bg-emphasis px-4 py-2.5 text-sm font-medium text-text-inverted transition-opacity hover:opacity-90"
				>
					{locked.action}
				</button>
			</div>
		</div>
	</div>
{/if}

{#if leaveDeckPrompt && activeFocus !== null}
	{@const prompt = leaveDeckPrompt}
	<div
		class="fixed inset-0 z-[70] flex items-center justify-center bg-black/50"
		transition:fade={{ duration: 150 }}
	>
		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="leave-deck-title"
			class="mx-4 w-full max-w-sm rounded-2xl border border-card-stroke bg-card-bg p-6 shadow-xl"
		>
			<h2 id="leave-deck-title" class="text-lg font-semibold text-text-default">
				Leave the {focusDef(activeFocus).label} deck?
			</h2>
			<p class="mt-2 text-sm text-text-subtitle">
				This deck has no {prompt.label} sentences. Leave it to practise {prompt.label}?
			</p>
			<div class="mt-5 flex gap-3">
				<button
					type="button"
					onclick={() => {
						// `prompt` follows leaveDeckPrompt, so take the action before closing.
						const { confirm } = prompt;
						leaveDeckPrompt = null;
						confirm();
					}}
					class="flex-1 cursor-pointer rounded-xl border border-card-stroke px-4 py-2.5 text-sm font-medium text-text-subtitle transition-colors hover:text-text-default"
				>
					Leave deck
				</button>
				<button
					type="button"
					onclick={() => (leaveDeckPrompt = null)}
					class="flex-1 cursor-pointer rounded-xl bg-emphasis px-4 py-2.5 text-sm font-medium text-text-inverted transition-opacity hover:opacity-90"
				>
					Stay
				</button>
			</div>
		</div>
	</div>
{/if}

{#if showExitAssignmentConfirm && assignmentInfo}
	<div
		class="fixed inset-0 z-[70] flex items-center justify-center bg-black/50"
		transition:fade={{ duration: 150 }}
	>
		<div
			class="mx-4 w-full max-w-sm rounded-2xl border border-card-stroke bg-card-bg p-6 shadow-xl"
		>
			<h2 class="text-lg font-semibold text-text-default">Exit {assignmentInfo.title}?</h2>
			<p class="mt-2 text-sm text-text-subtitle">
				Changing settings will exit assignment mode. Your progress is saved.
			</p>
			<div class="mt-5 flex gap-3">
				<button
					type="button"
					onclick={() => {
						showExitAssignmentConfirm = false;
						exitAssignmentMode();
						applyLevelSettings(currentLevel);
						settingsExpanded = true;
					}}
					class="flex-1 cursor-pointer rounded-xl border border-card-stroke px-4 py-2.5 text-sm font-medium text-text-subtitle transition-colors hover:text-text-default"
				>
					Exit
				</button>
				<button
					type="button"
					onclick={() => (showExitAssignmentConfirm = false)}
					class="flex-1 cursor-pointer rounded-xl bg-emphasis px-4 py-2.5 text-sm font-medium text-text-inverted transition-opacity hover:opacity-90"
				>
					Stay
				</button>
			</div>
		</div>
	</div>
{/if}

{#if showCompletionModal && assignmentInfo}
	{@const accuracyPct =
		assignmentInfo.attempted > 0
			? Math.round((assignmentInfo.correct / assignmentInfo.attempted) * 100)
			: 0}

	<Confetti />
	<div
		class="fixed inset-0 z-[70] flex items-center justify-center bg-black/50"
		transition:fade={{ duration: 200 }}
	>
		<div
			class="completion-modal-enter relative mx-4 w-full max-w-sm rounded-2xl border border-card-stroke bg-card-bg p-6 shadow-xl"
		>
			<button
				type="button"
				onclick={() => {
					showCompletionModal = false;
					mistakesExpanded = false;
				}}
				class="absolute right-3 top-3 flex size-8 cursor-pointer items-center justify-center rounded-full text-text-subtitle transition-colors hover:bg-shaded-background hover:text-text-default"
				aria-label="Close"
			>
				<X class="size-4" aria-hidden="true" />
			</button>
			<div class="mb-4 text-center">
				<div
					class="mx-auto mb-3 flex size-12 items-center justify-center rounded-full {accuracyPct >=
					70
						? 'bg-positive-background'
						: 'bg-warning-background'}"
				>
					{#if accuracyPct >= 90}
						<Star class="size-7 text-positive-stroke" fill="currentColor" aria-hidden="true" />
					{:else if accuracyPct >= 70}
						<BadgeCheck class="size-7 text-positive-stroke" aria-hidden="true" />
					{:else}
						<ArrowUpCircle class="size-7 text-warning-text" aria-hidden="true" />
					{/if}
				</div>
				<h2 class="text-lg font-semibold text-text-default">
					{accuracyPct >= 90 ? 'Excellent Work!' : 'Assignment Complete!'}
				</h2>
				<p class="mt-2 text-sm text-text-subtitle">
					You finished <span class="font-medium text-text-default">{assignmentInfo.title}</span>
				</p>
				<p class="mt-1 text-xs text-text-subtitle">
					{accuracyPct >= 90
						? 'Outstanding accuracy — keep it up!'
						: accuracyPct >= 70
							? 'Great job — solid performance!'
							: 'Good effort — review your weak cases to improve!'}
				</p>
			</div>
			<div class="mb-4 grid grid-cols-2 gap-3">
				<div class="rounded-xl bg-shaded-background p-3 text-center">
					<p class="text-2xl font-bold text-emphasis">{accuracyPct}%</p>
					<p class="text-xs text-text-subtitle">Accuracy</p>
				</div>
				<div class="rounded-xl bg-shaded-background p-3 text-center">
					<p class="text-2xl font-bold text-text-default">
						{assignmentInfo.correct}/{assignmentInfo.targetQuestions}
					</p>
					<p class="text-xs text-text-subtitle">Correct</p>
				</div>
			</div>
			{#if assignmentMistakes.length > 0}
				{@const displayMistakes = assignmentMistakes.slice(0, 5)}
				{@const hasMore = assignmentMistakes.length > 5}
				<div class="mb-4">
					<button
						type="button"
						class="flex w-full items-center justify-between rounded-lg bg-shaded-background px-3 py-2 text-sm text-text-subtitle transition-colors hover:bg-shaded-background/80"
						onclick={() => (mistakesExpanded = !mistakesExpanded)}
					>
						<span>You missed {assignmentMistakes.length}</span>
						<ChevronDown
							class="size-4 transition-transform {mistakesExpanded ? 'rotate-180' : ''}"
							aria-hidden="true"
						/>
					</button>
					{#if mistakesExpanded}
						<div class="mt-2 space-y-1.5">
							{#each displayMistakes as mistake (mistake.word + mistake.expectedForm + mistake.case)}
								{@const isMultiStep = mistake.drillType === 'multi_step'}
								<div
									class="rounded-lg border border-card-stroke bg-shaded-background/50 px-3 py-2 text-xs"
								>
									{#if mistake.prompt}
										<p class="mb-1.5 text-[15px] font-medium text-text-default">{mistake.prompt}</p>
									{:else if mistake.sentence}
										<p class="mb-1 text-text-subtitle italic">{mistake.sentence}</p>
									{/if}
									{#if isMultiStep}
										{#if !mistake.prompt}
											<p class="font-medium text-text-default">
												{mistake.word} &rarr;
												<span class="text-positive-stroke">{mistake.expectedForm}</span>
											</p>
										{/if}
										<div class="mt-1 space-y-0.5">
											{#if mistake.paradigmCorrect === false}
												<p>
													<span class="text-text-subtitle">Paradigm: you said</span>
													<span class="text-negative-stroke">{mistake.userParadigm}</span>
													<span class="text-text-subtitle">· correct:</span>
													<span class="text-positive-stroke">{mistake.correctParadigm}</span>
												</p>
											{/if}
											{#if mistake.caseCorrect === false}
												<p>
													<span class="text-text-subtitle">Case: you said</span>
													<span class="text-negative-stroke">{mistake.userCase ?? '—'}</span>
													<span class="text-text-subtitle">· correct:</span>
													<span class="text-positive-stroke">{mistake.correctCase ?? ''}</span>
												</p>
											{/if}
											{#if mistake.formCorrect === false}
												<p>
													<span class="text-text-subtitle">Form: you said</span>
													<span class="text-negative-stroke">{mistake.givenAnswer}</span>
													<span class="text-text-subtitle">· correct:</span>
													<span class="text-positive-stroke">{mistake.expectedForm}</span>
												</p>
											{/if}
										</div>
									{:else if mistake.prompt}
										<p class="text-text-subtitle">
											correct: <span class="text-positive-stroke">{mistake.expectedForm}</span>
											· your answer: <span class="text-negative-stroke">{mistake.givenAnswer}</span>
										</p>
									{:else}
										<div class="flex items-baseline justify-between gap-2">
											<span class="font-medium text-text-default"
												>{mistake.word} &rarr; {mistake.expectedForm}</span
											>
											<span class="shrink-0 text-text-subtitle"
												>{mistake.case} {mistake.number}</span
											>
										</div>
										<p class="mt-0.5 text-text-subtitle">
											your answer: <span class="text-negative-stroke">{mistake.givenAnswer}</span>
										</p>
									{/if}
								</div>
							{/each}
							{#if hasMore}
								<a
									href={resolve(`/classes/${assignmentInfo.classId}/assignments/${assignmentId}`)}
									class="block pt-1 text-center text-xs text-emphasis hover:underline"
								>
									See all {assignmentMistakes.length} on assignment page
								</a>
							{/if}
						</div>
					{/if}
				</div>
			{/if}
			<button
				type="button"
				onclick={() => {
					// Preserve current assignment drill settings so the user keeps
					// practicing with the same filters after exiting assignment mode
					const preservedSettings = { ...drillSettings };
					const preservedCases = [...enabledCases];

					showCompletionModal = false;
					mistakesExpanded = false;
					// Suppress the "matches your settings" toast for this assignment
					if (assignmentId) dismissedAssignmentToasts.add(assignmentId);
					assignmentToastMatch = null;
					assignmentId = null;
					assignmentInfo = null;
					// Clean URL
					const cleanUrl = new URL(page.url);
					cleanUrl.searchParams.delete('assignment');
					// eslint-disable-next-line svelte/no-navigation-without-resolve -- using constructed URL path
					replaceState(cleanUrl.pathname + cleanUrl.search, {});
					// Retain assignment filters instead of restoring from localStorage
					drillSettings = preservedSettings;
					enabledCases = preservedCases;
					generateNextQuestion();
				}}
				class="block w-full cursor-pointer rounded-xl bg-emphasis px-4 py-2.5 text-center text-sm font-medium text-text-inverted transition-opacity hover:opacity-90"
			>
				Done
			</button>
			<button
				type="button"
				onclick={() => {
					const aId = assignmentId;
					showCompletionModal = false;
					suppressCompletionModal = true;
					mistakesExpanded = false;
					if (aId) {
						dismissedAssignmentToasts.add(aId);
					}
					assignmentToastMatch = null;
					// Clear URL FIRST to prevent the URL $effect from re-fetching and
					// showing the completion modal again for a completed assignment
					const cleanUrl = new URL(page.url);
					cleanUrl.searchParams.delete('assignment');
					// eslint-disable-next-line svelte/no-navigation-without-resolve -- using constructed URL path
					replaceState(cleanUrl.pathname + cleanUrl.search, {});
					assignmentId = null;
					assignmentInfo = null;
					clearAssignmentMistakes();
					if (aId) {
						void activateAssignmentMistakeReview(aId);
					}
				}}
				class="mt-2 block w-full cursor-pointer rounded-xl border border-card-stroke px-4 py-2 text-center text-sm text-text-subtitle transition-colors hover:text-text-default"
			>
				Review Mistakes
			</button>
		</div>
	</div>
{/if}

<style>
	.completion-modal-enter {
		animation: modal-pop 0.4s cubic-bezier(0.34, 1.56, 0.64, 1) both;
	}

	@keyframes modal-pop {
		0% {
			opacity: 0;
			transform: scale(0.8) translateY(10px);
		}
		100% {
			opacity: 1;
			transform: scale(1) translateY(0);
		}
	}
</style>
