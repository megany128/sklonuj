import { get } from 'svelte/store';
import type { SupabaseClient } from '@supabase/supabase-js';
import { progress, getAllCaseStrengths } from './progress';
import { ALL_CASES } from '../types';
import { isRecord } from '../utils/is-record';
import { practiceDate } from '../utils/practice-week';

const BADGES_STORAGE_KEY = 'sklonuj_badges';
const PRACTICE_DAYS_KEY = 'sklonuj_practice_days';

export interface BadgeProgress {
	current: number;
	target: number;
}

export interface BadgeDefinition {
	id: string;
	name: string;
	description: string;
	icon: string;
	condition: string;
	check: (context: BadgeCheckContext) => boolean;
	/**
	 * Optional progress reporter for badges whose state can be inspected from
	 * persistent storage (totals, streaks, accuracies). Badges that can only be
	 * earned in-the-moment (single session, in-a-row, time of day) intentionally
	 * omit this — there's nothing meaningful to show between attempts.
	 */
	getProgress?: () => BadgeProgress;
}

export interface EarnedBadge {
	earnedAt: string;
}

export interface BadgeWithStatus extends BadgeDefinition {
	earned: boolean;
	earnedAt: string | null;
}

export interface BadgeCheckContext {
	/** Whether the latest answer was correct */
	wasCorrect: boolean;
	/** Current consecutive-correct streak */
	streak: number;
	/** Total questions answered in this session */
	sessionQuestionCount: number;
	/** Current time (Date) */
	now: Date;
}

/**
 * Get practice days stored in localStorage (array of ISO date strings).
 * Maintained separately from session data so it works for guest users.
 */
function getPracticeDays(): string[] {
	if (typeof window === 'undefined') return [];
	try {
		const raw = localStorage.getItem(PRACTICE_DAYS_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter((v): v is string => typeof v === 'string');
	} catch {
		return [];
	}
}

/** Record today (the practice day, see `practiceDate`) as a practice day (idempotent). */
export function recordPracticeDay(): void {
	if (typeof window === 'undefined') return;
	const today = practiceDate();
	const days = getPracticeDays();
	if (!days.includes(today)) {
		days.push(today);
		try {
			localStorage.setItem(PRACTICE_DAYS_KEY, JSON.stringify(days));
		} catch {
			// localStorage may be unavailable
		}
	}
}

/**
 * Idempotently merge new YYYY-MM-DD practice dates into the local
 * `sklonuj_practice_days` set. Used after login to import dates pulled from
 * `practice_sessions` so Week Warrior's day-streak check works for users
 * whose history lives only on the server.
 */
export function addPracticeDays(dates: string[]): void {
	if (typeof window === 'undefined') return;
	if (!Array.isArray(dates) || dates.length === 0) return;
	const existing = new Set(getPracticeDays());
	let changed = false;
	for (const d of dates) {
		if (typeof d !== 'string') continue;
		if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
		if (!existing.has(d)) {
			existing.add(d);
			changed = true;
		}
	}
	if (!changed) return;
	try {
		localStorage.setItem(PRACTICE_DAYS_KEY, JSON.stringify(Array.from(existing).sort()));
	} catch {
		// localStorage may be unavailable
	}
}

/** Count the current consecutive-day practice streak ending at today or yesterday. */
function getConsecutiveDayStreak(): number {
	const days = getPracticeDays();
	if (days.length === 0) return 0;

	// Practice days, the same days `practice_sessions` rows are filed under
	// (they are imported here by `addPracticeDays`).
	const DAY_MS = 86_400_000;
	const daySet = new Set(days);
	let cursor = Date.now();

	// Start from today or yesterday
	if (!daySet.has(practiceDate(new Date(cursor)))) {
		cursor -= DAY_MS;
		if (!daySet.has(practiceDate(new Date(cursor)))) return 0;
	}

	let streak = 0;
	while (daySet.has(practiceDate(new Date(cursor)))) {
		streak++;
		cursor -= DAY_MS;
	}
	return streak;
}

/** Get total questions answered across all time from the progress store. */
function getTotalQuestions(): number {
	const current = get(progress);
	let total = 0;
	for (const score of Object.values(current.caseScores)) {
		total += score.attempts;
	}
	return total;
}

/** Get total correct answers across all time from the progress store. */
function getTotalCorrect(): number {
	const current = get(progress);
	let total = 0;
	for (const score of Object.values(current.caseScores)) {
		total += score.correct;
	}
	return total;
}

/**
 * Get adjective drill stats from paradigmScores.
 * Adjective entries use keys prefixed with "adj_".
 */
function getAdjectiveStats(): { attempts: number; correct: number } {
	const current = get(progress);
	let attempts = 0;
	let correct = 0;
	for (const [key, score] of Object.entries(current.paradigmScores)) {
		if (key.startsWith('adj_')) {
			attempts += score.attempts;
			correct += score.correct;
		}
	}
	return { attempts, correct };
}

/**
 * Check whether the user has practiced both hard and soft paradigm adjectives.
 * Hard adjective lemmas end in -y (e.g. "velky"), soft in -i (e.g. "moderni").
 * We infer paradigm type from the key format: adj_{lemma}_{genderKey}_{case}_{number}.
 */
function hasHardAndSoftAdjectiveAttempts(): boolean {
	const current = get(progress);
	let hasHard = false;
	let hasSoft = false;
	for (const key of Object.keys(current.paradigmScores)) {
		if (!key.startsWith('adj_')) continue;
		// Extract lemma from key: adj_{lemma}_{genderKey}_{case}_{number}
		const parts = key.split('_');
		// parts[0] = "adj", parts[1] = lemma, rest depends on gender key length
		// Gender keys: m_anim, m_inanim, f, n — but these get split by _
		// So we need to find the lemma which is parts[1]
		const lemma = parts[1];
		if (!lemma) continue;
		// Soft paradigm adjectives: lemma ends in -i (e.g. "moderni", "cizi")
		// Hard paradigm adjectives: lemma ends in -y (e.g. "velky", "novy")
		if (lemma.endsWith('í') || lemma.endsWith('i')) {
			hasSoft = true;
		} else if (lemma.endsWith('ý') || lemma.endsWith('y')) {
			hasHard = true;
		}
		if (hasHard && hasSoft) return true;
	}
	return false;
}

export const BADGE_DEFINITIONS: BadgeDefinition[] = [
	{
		id: 'first_steps',
		name: 'First Steps',
		description: 'Answer your first question correctly',
		icon: '\u{1F331}',
		condition: 'Get 1 correct answer',
		check: () => getTotalCorrect() >= 1
	},
	{
		id: 'centurion',
		name: 'Centurion',
		description: 'Answer 100 questions total',
		icon: '\u{1F4AF}',
		condition: 'Answer 100 questions',
		check: () => getTotalQuestions() >= 100,
		getProgress: () => ({ current: getTotalQuestions(), target: 100 })
	},
	{
		id: 'thousand_strong',
		name: 'Thousand Strong',
		description: 'Answer 1,000 questions total',
		icon: '\u{1F3C6}',
		condition: 'Answer 1,000 questions',
		check: () => getTotalQuestions() >= 1000,
		getProgress: () => ({ current: getTotalQuestions(), target: 1000 })
	},
	{
		id: 'sharp_shooter',
		name: 'Sharp Shooter',
		description: 'Get 10 correct answers in a row',
		icon: '\u{1F3AF}',
		condition: '10 correct in a row',
		check: (ctx) => ctx.streak >= 10
	},
	{
		id: 'case_cracker',
		name: 'Case Cracker',
		description: 'Reach 80%+ accuracy on any single case (min 20 attempts)',
		icon: '\u{1F9E0}',
		condition: '80%+ on one case',
		check: () => {
			const strengths = getAllCaseStrengths();
			for (const c of ALL_CASES) {
				const s = strengths[c];
				if (s.attempts >= 20 && s.accuracy >= 0.8) return true;
			}
			return false;
		},
		// Best accuracy on any case with at least 20 attempts. Cases with fewer
		// attempts don't contribute — accuracy isn't trustworthy until then.
		getProgress: () => {
			const strengths = getAllCaseStrengths();
			let bestAccuracyPct = 0;
			for (const c of ALL_CASES) {
				const s = strengths[c];
				if (s.attempts < 20) continue;
				const pct = Math.round(s.accuracy * 100);
				if (pct > bestAccuracyPct) bestAccuracyPct = pct;
			}
			return { current: bestAccuracyPct, target: 80 };
		}
	},
	{
		id: 'polyglot_cases',
		name: 'Polyglot Cases',
		description: 'Reach 60%+ accuracy on all 7 cases (min 20 attempts each)',
		icon: '\u{1F30D}',
		condition: '60%+ on all 7 cases',
		check: () => {
			const strengths = getAllCaseStrengths();
			for (const c of ALL_CASES) {
				const s = strengths[c];
				if (s.attempts < 20 || s.accuracy < 0.6) return false;
			}
			return true;
		},
		// Number of cases that already meet the threshold, out of 7.
		getProgress: () => {
			const strengths = getAllCaseStrengths();
			let qualified = 0;
			for (const c of ALL_CASES) {
				const s = strengths[c];
				if (s.attempts >= 20 && s.accuracy >= 0.6) qualified++;
			}
			return { current: qualified, target: ALL_CASES.length };
		}
	},
	{
		id: 'week_warrior',
		name: 'Week Warrior',
		description: 'Practice 7 days in a row',
		icon: '\u{1F4AA}',
		condition: '7-day streak',
		check: () => getConsecutiveDayStreak() >= 7,
		getProgress: () => ({ current: getConsecutiveDayStreak(), target: 7 })
	},
	{
		id: 'speed_demon',
		name: 'Speed Demon',
		description: 'Answer 50 questions in a single session',
		icon: '\u{26A1}',
		condition: '50 questions in one session',
		check: (ctx) => ctx.sessionQuestionCount >= 50
	},
	{
		id: 'night_owl',
		name: 'Night Owl',
		description: 'Practice after 11 PM',
		icon: '\u{1F989}',
		condition: 'Practice after 11 PM',
		check: (ctx) => ctx.now.getHours() >= 23
	},
	{
		id: 'perfectionist',
		name: 'Perfectionist',
		description: 'Answer 20 questions in a row correctly',
		icon: '\u{2B50}',
		condition: '20 correct in a row',
		check: (ctx) => ctx.streak >= 20
	},
	{
		id: 'adjective_debut',
		name: 'Adjective Debut',
		description: 'Complete your first adjective drill question',
		icon: '\u{1F3A8}',
		condition: 'Answer 1 adjective question',
		check: () => getAdjectiveStats().attempts >= 1
	},
	{
		id: 'adjective_ace',
		name: 'Adjective Ace',
		description: 'Reach 80%+ accuracy on adjective drills (min 20 questions)',
		icon: '\u{1F48E}',
		condition: '80%+ adjective accuracy (20+ questions)',
		check: () => {
			const stats = getAdjectiveStats();
			return stats.attempts >= 20 && stats.correct / stats.attempts >= 0.8;
		},
		getProgress: () => {
			const stats = getAdjectiveStats();
			if (stats.attempts < 20) return { current: stats.attempts, target: 20 };
			return { current: Math.round((stats.correct / stats.attempts) * 100), target: 80 };
		}
	},
	{
		id: 'adjective_polyglot',
		name: 'Tvrdý i Měkký',
		description: 'Practice both hard and soft paradigm adjectives',
		icon: '\u{1F9CA}',
		condition: 'Drill both hard (-ý) and soft (-í) adjectives',
		check: () => hasHardAndSoftAdjectiveAttempts()
	}
];

/** Load earned badges from localStorage. */
function loadEarnedBadges(): Record<string, EarnedBadge> {
	if (typeof window === 'undefined') return {};
	try {
		const raw = localStorage.getItem(BADGES_STORAGE_KEY);
		if (!raw) return {};
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
		const result: Record<string, EarnedBadge> = {};
		// parsed is a non-null, non-array object at this point
		const obj: Record<string, unknown> = Object.fromEntries(Object.entries(parsed));
		for (const [key, value] of Object.entries(obj)) {
			if (typeof value !== 'object' || value === null) continue;
			if (!('earnedAt' in value)) continue;
			const inner: Record<string, unknown> = Object.fromEntries(Object.entries(value));
			const earnedAt = inner['earnedAt'];
			if (typeof earnedAt === 'string') {
				result[key] = { earnedAt };
			}
		}
		return result;
	} catch {
		return {};
	}
}

/** Save earned badges to localStorage. */
function saveEarnedBadges(badges: Record<string, EarnedBadge>): void {
	if (typeof window === 'undefined') return;
	try {
		localStorage.setItem(BADGES_STORAGE_KEY, JSON.stringify(badges));
	} catch {
		// localStorage may be unavailable
	}
}

/**
 * Check all unearned badges and award any that pass their check.
 * Returns an array of newly earned badge definitions.
 * If a Supabase client is provided, newly earned badges are also inserted remotely.
 */
export function checkAndAwardBadges(
	context: BadgeCheckContext,
	supabase?: SupabaseClient
): BadgeDefinition[] {
	const earned = loadEarnedBadges();
	const newlyEarned: BadgeDefinition[] = [];

	for (const badge of BADGE_DEFINITIONS) {
		if (badge.id in earned) continue;
		if (badge.check(context)) {
			earned[badge.id] = { earnedAt: new Date().toISOString() };
			newlyEarned.push(badge);
		}
	}

	if (newlyEarned.length > 0) {
		saveEarnedBadges(earned);

		// Fire-and-forget remote insert for newly earned badges
		if (supabase) {
			supabase.auth.getUser().then(({ data: userData }) => {
				const userId = userData?.user?.id;
				if (!userId) return;

				const rows = newlyEarned.map((b) => ({
					user_id: userId,
					badge_id: b.id,
					earned_at: earned[b.id].earnedAt
				}));
				supabase
					.from('user_badges')
					.upsert(rows, { onConflict: 'user_id,badge_id' })
					.then(({ error }) => {
						if (error) console.error('Failed to sync new badges to Supabase:', error);
					});
			});
		}
	}

	return newlyEarned;
}

/** Get all earned badges with their earned dates. */
/**
 * IDs of badges whose check functions depend only on persistent progress data
 * (the progress store, practice days, etc.) and NOT on runtime context (streak,
 * session count, wasCorrect, time of day). These can be re-evaluated at any
 * time — e.g. on the profile page — to catch up badges that should have been
 * earned based on the current progress store (which may have been loaded from
 * Supabase rather than accumulated locally).
 */
const CONTEXT_FREE_BADGE_IDS: ReadonlySet<string> = new Set([
	'first_steps',
	'centurion',
	'thousand_strong',
	'case_cracker',
	'polyglot_cases',
	'week_warrior',
	'adjective_debut',
	'adjective_ace',
	'adjective_polyglot'
]);

/**
 * Re-evaluate context-free badges and award any that are now met.
 * Call this on pages that display badges (e.g. profile) after the progress
 * store has been populated with server data, so badges aren't lost when
 * localStorage is empty but server progress exists.
 *
 * `proxyEarnedAt` lets callers backfill a sensible "earned at" stamp (e.g.
 * the user's last practice date) instead of stamping retroactive badges with
 * the current moment, which would misrepresent when the milestone was reached.
 */
export function recomputeProgressBasedBadges(
	supabase?: SupabaseClient,
	proxyEarnedAt?: string
): void {
	const dummyCtx: BadgeCheckContext = {
		wasCorrect: false,
		streak: 0,
		sessionQuestionCount: 0,
		now: new Date()
	};

	const earned = loadEarnedBadges();
	const newlyEarned: BadgeDefinition[] = [];
	const earnedAtForRetroactive =
		typeof proxyEarnedAt === 'string' && proxyEarnedAt.length > 0
			? proxyEarnedAt
			: new Date().toISOString();

	for (const badge of BADGE_DEFINITIONS) {
		if (badge.id in earned) continue;
		if (!CONTEXT_FREE_BADGE_IDS.has(badge.id)) continue;
		if (badge.check(dummyCtx)) {
			earned[badge.id] = { earnedAt: earnedAtForRetroactive };
			newlyEarned.push(badge);
		}
	}

	if (newlyEarned.length > 0) {
		saveEarnedBadges(earned);

		if (supabase) {
			supabase.auth.getUser().then(({ data: userData }) => {
				const userId = userData?.user?.id;
				if (!userId) return;
				const rows = newlyEarned.map((b) => ({
					user_id: userId,
					badge_id: b.id,
					earned_at: earned[b.id].earnedAt
				}));
				supabase
					.from('user_badges')
					.upsert(rows, { onConflict: 'user_id,badge_id' })
					.then(({ error }) => {
						if (error) console.error('Failed to sync recomputed badges to Supabase:', error);
					});
			});
		}
	}
}

/** Get all badge definitions with their earned status. */
export function getAllBadges(): BadgeWithStatus[] {
	const earned = loadEarnedBadges();
	return BADGE_DEFINITIONS.map((badge) => {
		const entry = earned[badge.id];
		return {
			...badge,
			earned: badge.id in earned,
			earnedAt: entry?.earnedAt ?? null
		};
	});
}

/**
 * Clear all earned badges from localStorage and reset the store.
 */
export function clearBadges(): void {
	if (typeof window === 'undefined') return;
	try {
		localStorage.removeItem(BADGES_STORAGE_KEY);
		localStorage.removeItem(PRACTICE_DAYS_KEY);
	} catch {
		// localStorage may be unavailable
	}
}

/**
 * Upsert all localStorage badges to the remote `user_badges` table.
 */
export async function syncBadgesToSupabase(supabase: SupabaseClient): Promise<void> {
	const earned = loadEarnedBadges();
	const ids = Object.keys(earned);
	if (ids.length === 0) return;

	const { data: userData } = await supabase.auth.getUser();
	const userId = userData?.user?.id;
	if (!userId) return;

	const rows = ids.map((badgeId) => ({
		user_id: userId,
		badge_id: badgeId,
		earned_at: earned[badgeId].earnedAt
	}));

	const { error } = await supabase
		.from('user_badges')
		.upsert(rows, { onConflict: 'user_id,badge_id' });

	if (error) {
		console.error('Failed to upsert badges to Supabase:', error);
	}
}

/**
 * The union of this device's badges and the account's, for one and the same
 * learner. A badge on both sides keeps the earlier `earnedAt`.
 */
export function mergeBadges(
	local: Record<string, EarnedBadge>,
	remote: Record<string, EarnedBadge>
): Record<string, EarnedBadge> {
	const merged: Record<string, EarnedBadge> = { ...remote };
	for (const [id, badge] of Object.entries(local)) {
		const other = merged[id];
		if (other === undefined || badge.earnedAt < other.earnedAt) merged[id] = badge;
	}
	return merged;
}

/**
 * Fetch badges from `user_badges` into the local set.
 *
 * With `localIsOwnedByUser` the local badges are this learner's own (or a
 * guest's being adopted at sign-up) and are kept alongside the account's
 * (`mergeBadges`). Without it they are another account's leftovers and the
 * account's set replaces them.
 *
 * Returns true when the account already holds everything in the result, so
 * upserting it straight back would write every row for nothing; false when
 * the local side added a badge or nothing was loaded, so the caller pushes.
 * Pass `knownUserId` when the caller already has the signed-in id, to save a
 * round trip to the auth server.
 */
export async function loadBadgesFromSupabase(
	supabase: SupabaseClient,
	knownUserId?: string,
	opts?: { localIsOwnedByUser: boolean }
): Promise<boolean> {
	const userId = knownUserId ?? (await supabase.auth.getUser()).data?.user?.id;
	if (!userId) return false;

	const { data, error } = await supabase
		.from('user_badges')
		.select('badge_id, earned_at')
		.eq('user_id', userId);

	if (error) {
		console.error('Failed to load badges from Supabase:', error);
		return false;
	}

	interface BadgeRow {
		badge_id: string;
		earned_at: string;
	}

	function toBadgeRows(value: unknown): BadgeRow[] {
		if (!Array.isArray(value)) return [];
		const result: BadgeRow[] = [];
		for (const entry of value) {
			if (!isRecord(entry)) continue;
			const badgeId = entry['badge_id'];
			const earnedAt = entry['earned_at'];
			if (typeof badgeId === 'string' && typeof earnedAt === 'string') {
				result.push({ badge_id: badgeId, earned_at: earnedAt });
			}
		}
		return result;
	}

	const remoteBadges: Record<string, EarnedBadge> = {};
	const rows = toBadgeRows(data);
	for (const row of rows) {
		remoteBadges[row.badge_id] = { earnedAt: row.earned_at };
	}

	if (opts?.localIsOwnedByUser !== true) {
		// Stale local badges from another account must not leak across users on
		// the same device: the account's set replaces them.
		saveEarnedBadges(remoteBadges);
		return true;
	}

	const merged = mergeBadges(loadEarnedBadges(), remoteBadges);
	saveEarnedBadges(merged);
	return Object.keys(merged).every((id) => id in remoteBadges);
}
