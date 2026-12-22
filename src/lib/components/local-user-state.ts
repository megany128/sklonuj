import { get } from 'svelte/store';
import { progress, resetProgress, STORAGE_USER_KEY } from '$lib/engine/progress';
import {
	loadProgressFromLocalStorage,
	mergeProgress,
	progressEquals,
	reconcileReturningUser
} from '$lib/engine/progress-merge';
import { clearStreak } from '$lib/engine/streak';
import { clearMistakes } from '$lib/engine/mistakes';
import { clearBadges } from '$lib/engine/achievements';
import { clearMasteryCelebrations } from '$lib/engine/mastery-celebrations';
import { clearDeckProgress } from '$lib/engine/deck-progress';
import type { CellSchedule, Difficulty, Progress } from '$lib/types';

/**
 * Whose data this browser's localStorage holds, and how it meets an account.
 *
 * Everything a learner earns is kept in localStorage first. On a shared
 * browser that copy outlives the session it was earned in, so every place
 * that signs a user in or out goes through here: the layout (page load and
 * auth events), the home page's first paint, and the nav bar's sign-out form.
 * This module is in the layout's import graph: it must never import the
 * drill engines.
 */

const DIFFICULTIES: readonly Difficulty[] = ['A1', 'A2', 'B1', 'B2'];

/** The `savedProgress` row the layout's server load returns. */
export interface SavedProgressRow {
	level: string;
	case_scores: Record<string, { attempts: number; correct: number }>;
	paradigm_scores: Record<string, { attempts: number; correct: number }>;
	lemma_scores: Record<string, { attempts: number; correct: number }>;
	cell_schedule: CellSchedule;
	last_session: string;
	longest_answer_streak: number;
}

/** The server-loaded row as a `Progress`, or null when there is none or its level is unknown. */
export function progressFromSavedRow(row: SavedProgressRow | null | undefined): Progress | null {
	if (!row) return null;
	const level = DIFFICULTIES.find((d) => d === row.level);
	if (level === undefined) return null;
	return {
		level,
		caseScores: row.case_scores,
		paradigmScores: row.paradigm_scores,
		lemmaScores: row.lemma_scores ?? {},
		cellSchedule: row.cell_schedule,
		lastSession: row.last_session ?? '',
		longestStreak: row.longest_answer_streak ?? 0
	};
}

/** The account id the local data was last stamped with, or null for guest data. */
export function localDataOwner(): string | null {
	if (typeof window === 'undefined') return null;
	try {
		const stored = localStorage.getItem(STORAGE_USER_KEY);
		return stored !== null && stored !== '' ? stored : null;
	} catch {
		return null;
	}
}

/**
 * Set once the account is known to hold this device's progress (a sync was
 * accepted, or the account's row already had scores). Until then an empty
 * account row is a new account, not a reset, and must not replace answers
 * that were never uploaded.
 */
const ACCOUNT_HELD_KEY = 'sklonuj_progress_account_held';

export function markAccountHoldsLocalProgress(userId: string): void {
	try {
		localStorage.setItem(ACCOUNT_HELD_KEY, userId);
	} catch {
		// localStorage may be unavailable
	}
}

function accountHasHeldLocalProgress(userId: string): boolean {
	try {
		return localStorage.getItem(ACCOUNT_HELD_KEY) === userId;
	} catch {
		return false;
	}
}

function hasScores(p: Progress): boolean {
	return (
		Object.keys(p.caseScores).length > 0 ||
		Object.keys(p.paradigmScores ?? {}).length > 0 ||
		Object.keys(p.lemmaScores ?? {}).length > 0
	);
}

/** The newest /api/sync request still in flight, for pages that read what it writes. */
let pendingSync: Promise<void> | null = null;

export function trackPendingSync(request: Promise<void>): void {
	pendingSync = request;
	void request.finally(() => {
		if (pendingSync === request) pendingSync = null;
	});
}

/** A promise for the sync in flight right now, or null when there is none. */
export function syncInFlight(): Promise<void> | null {
	return pendingSync;
}

function stampLocalDataOwner(userId: string): void {
	try {
		localStorage.setItem(STORAGE_USER_KEY, userId);
	} catch {
		// localStorage may be unavailable
	}
}

type Listener = () => void;
const beforeSignOutListeners = new Set<Listener>();
const clearedListeners = new Set<Listener>();

/**
 * Run `fn` just before a sign-out clears the local data, while it is still
 * the learner's: the place to send whatever has not been synced yet.
 * Returns the unsubscribe function.
 */
export function onBeforeSignOut(fn: Listener): () => void {
	beforeSignOutListeners.add(fn);
	return () => beforeSignOutListeners.delete(fn);
}

/**
 * Run `fn` whenever the local data has been cleared or replaced because it
 * was not the current user's. Anything still queued for the account was
 * built from the old data and must be dropped, not sent: `/api/sync` stores
 * the scores it is given, so a queued sync of the emptied store would wipe
 * the account's row. Returns the unsubscribe function.
 */
export function onLocalUserStateCleared(fn: Listener): () => void {
	clearedListeners.add(fn);
	return () => clearedListeners.delete(fn);
}

function notify(listeners: Set<Listener>): void {
	for (const fn of [...listeners]) fn();
}

/** Everything but the progress store: streak, mistakes, badges, celebrations, deck totals. */
function clearLocalExtras(): void {
	clearStreak();
	// No client: the account's own list is left alone.
	void clearMistakes();
	clearBadges();
	clearMasteryCelebrations();
	clearDeckProgress();
}

/**
 * Forget the signed-in learner's data on this device (the account keeps its
 * copy) so the next person to use the browser, guest or another account,
 * starts clean. Safe to call more than once.
 */
export function clearLocalUserState(): void {
	resetProgress();
	clearLocalExtras();
	try {
		localStorage.removeItem(STORAGE_USER_KEY);
		localStorage.removeItem(ACCOUNT_HELD_KEY);
	} catch {
		// localStorage may be unavailable
	}
	reconciledOnLoad = null;
	notify(clearedListeners);
}

/**
 * For the sign-out form: sync what is pending, then clear this device before
 * the POST leaves. The server-side sign-out reloads the page, so no auth
 * event ever reaches the layout to do the clearing afterwards.
 */
export function prepareSignOut(): void {
	notify(beforeSignOutListeners);
	clearLocalUserState();
}

export interface ProgressReconcile {
	userId: string;
	/** The progress now in the store. */
	progress: Progress;
	/**
	 * True when the local streak, badges and mistakes are this learner's own,
	 * or a guest's being adopted; false when they were another account's and
	 * have been cleared.
	 */
	localIsOwnedByUser: boolean;
	/** True when `progress` holds something the account's row does not. */
	needsWrite: boolean;
}

function hasAnyProgress(p: Progress): boolean {
	return Object.keys(p.caseScores).length > 0;
}

/**
 * Bring the local progress and the account's together for `userId` and put
 * the result in the store.
 *
 * - Local data stamped with another account is never merged: it is cleared
 *   (with that account's streak, badges and mistakes) and the account's
 *   progress is used as it is.
 * - Unstamped local data is a guest's: it is adopted with `mergeProgress`.
 * - Local data already stamped with this account is reconciled with
 *   `reconcileReturningUser`, which lets the account lower things again.
 *
 * `server` is null when the account has no usable row yet; the local copy
 * then stands (and needs writing) unless it was someone else's.
 */
export function reconcileProgressForUser(
	userId: string,
	server: Progress | null
): ProgressReconcile {
	const owner = localDataOwner();
	const fromOtherAccount = owner !== null && owner !== userId;
	let result: Progress | null;
	if (fromOtherAccount) {
		clearLocalExtras();
		notify(clearedListeners);
		result = server;
	} else {
		const stored = loadProgressFromLocalStorage();
		const local = stored && hasAnyProgress(stored) ? stored : null;
		if (local === null) result = server;
		else if (server === null) result = local;
		else if (owner === userId) {
			result = reconcileReturningUser(local, server, {
				accountHasHeldLocal: accountHasHeldLocalProgress(userId)
			});
		} else result = mergeProgress(local, server);
	}
	// An account row with scores has, from here on, everything this device
	// keeps (the reconcile above folded the two together).
	if (server !== null && hasScores(server)) markAccountHoldsLocalProgress(userId);

	if (result === null) {
		// Nothing on either side that may be kept.
		resetProgress();
	} else {
		progress.set(result);
	}
	stampLocalDataOwner(userId);

	const outcome: ProgressReconcile = {
		userId,
		progress: get(progress),
		localIsOwnedByUser: !fromOtherAccount,
		needsWrite: result !== null && (server === null || !progressEquals(result, server))
	};
	reconciledOnLoad = outcome;
	return outcome;
}

/** The reconcile already done for this page load, so the page and the layout share one. */
let reconciledOnLoad: ProgressReconcile | null = null;

/**
 * `reconcileProgressForUser` at most once per page load and user. The home
 * page calls it before its first question so the question is drawn from the
 * account's progress; the layout, which mounts just after, gets the same
 * outcome back and does the saving. Later navigations get it back too, so a
 * stale server payload is never merged into newer local progress.
 */
export function reconcileProgressOnLoad(userId: string, server: Progress): ProgressReconcile {
	if (reconciledOnLoad !== null && reconciledOnLoad.userId === userId) return reconciledOnLoad;
	return reconcileProgressForUser(userId, server);
}
