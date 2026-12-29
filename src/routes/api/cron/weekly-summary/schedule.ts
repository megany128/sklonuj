// Pure rules for who gets a weekly summary in one run: whose scheduled slot
// is due, who is still active enough to be written to, and how many emails
// the run may send without going over the provider's daily quota.

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

/**
 * A slot stays open on its own day and for this many days after. The hourly
 * trigger is often hours late and the daily limit can hold emails back, so a
 * summary that could not go out on its day goes out on one of the next two.
 */
export const CATCH_UP_DAYS = 2;

/**
 * Minimum gap between two summaries for one user. Under a day, so a user who
 * picked every day is written to on consecutive days even when one run was
 * late; long enough that a summary held over from yesterday is not followed
 * by today's a few hours later.
 */
export const COOLDOWN_MS = 20 * MS_PER_HOUR;

/**
 * A user who has not practised for this long stops getting summaries until
 * they practise again. Without it every account that ever opted in (the
 * default) is told "you didn't practise this week" every week for good, which
 * is most of the send volume and none of the value.
 */
export const ACTIVE_WINDOW_DAYS = 28;

/** The window the daily limit is counted over. */
export const DAILY_WINDOW_MS = MS_PER_DAY;

/**
 * Weekly summaries sent per rolling 24 hours, at most. Resend's free plan
 * allows 100 emails a day for the whole account; the rest is left for
 * assignment emails, invitations and reminders. `WEEKLY_SUMMARY_DAILY_LIMIT`
 * overrides it (raise it on a paid plan, 0 pauses the summaries).
 */
export const DEFAULT_DAILY_LIMIT = 60;

/** The configured daily limit, or the default when unset or not a whole number >= 0. */
export function parseDailyLimit(raw: string | undefined): number {
	if (raw === undefined || !/^\d+$/.test(raw.trim())) return DEFAULT_DAILY_LIMIT;
	return Number(raw.trim());
}

/** `YYYY-MM-DD` (UTC) of the day `days` before `now`, to compare with `session_date`. */
export function dateDaysAgo(now: Date, days: number): string {
	return new Date(now.getTime() - days * MS_PER_DAY).toISOString().slice(0, 10);
}

/**
 * The latest scheduled slot (a UTC weekday in `reminderDays` at
 * `reminderHourUtc`) that has started and is still open, or null.
 */
export function latestOpenSlot(
	reminderDays: readonly number[],
	reminderHourUtc: number,
	now: Date
): Date | null {
	for (let back = 0; back <= CATCH_UP_DAYS; back++) {
		const slot = new Date(
			Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back, reminderHourUtc)
		);
		if (slot.getTime() > now.getTime()) continue;
		if (reminderDays.includes(slot.getUTCDay())) return slot;
	}
	return null;
}

/** The UTC weekdays whose slots can still be open at `now`: today and the catch-up days. */
export function openSlotWeekdays(now: Date): number[] {
	const days: number[] = [];
	for (let back = 0; back <= CATCH_UP_DAYS; back++) {
		days.push((now.getUTCDay() - back + 7) % 7);
	}
	return days;
}

export interface SummarySchedule {
	reminderDays: readonly number[];
	reminderHourUtc: number;
	/** When the last summary was sent, or null if none ever was. */
	lastSentAt: Date | null;
	/** When the account was created, or null if unknown. */
	createdAt: Date | null;
}

/**
 * Whether a summary is owed now: an open slot exists that has not been
 * answered by a send, and the last send is outside the cooldown. A slot from
 * before the account existed is not owed, or someone signing up on a catch-up
 * day would get a summary within hours.
 */
export function isSummaryDue(schedule: SummarySchedule, now: Date): boolean {
	const slot = latestOpenSlot(schedule.reminderDays, schedule.reminderHourUtc, now);
	if (slot === null) return false;
	const { lastSentAt, createdAt } = schedule;
	if (createdAt !== null && slot.getTime() < createdAt.getTime()) return false;
	if (lastSentAt === null) return true;
	return (
		lastSentAt.getTime() < slot.getTime() && lastSentAt.getTime() < now.getTime() - COOLDOWN_MS
	);
}

/**
 * Whether the user is still worth writing to: they practised inside the
 * active window, or the account is newer than the window (a new user gets a
 * few nudges to start before the summaries go quiet).
 */
export function isRecentlyActive(
	lastPracticeDate: string | null,
	createdAt: Date | null,
	now: Date
): boolean {
	if (lastPracticeDate !== null && lastPracticeDate >= dateDaysAgo(now, ACTIVE_WINDOW_DAYS)) {
		return true;
	}
	return (
		createdAt !== null && createdAt.getTime() >= now.getTime() - ACTIVE_WINDOW_DAYS * MS_PER_DAY
	);
}

/** One user's latest summary inside the daily window. */
export interface RecentSend {
	sentAt: Date;
	/** How many weekdays the user has chosen. */
	reminderDayCount: number;
}

/**
 * Summaries sent in the daily window, counted from the stamps of the last 24
 * hours. A stamp is only a user's latest send: someone with more than one
 * reminder day can be sent a second summary once the cooldown has passed, and
 * that overwrites the stamp of a first one still inside the window. A second
 * send can only be newer than `DAILY_WINDOW_MS - COOLDOWN_MS`, so every such
 * stamp of a multi-day user counts as two. This can count one too many, never
 * one too few.
 */
export function countSendsInWindow(recent: readonly RecentSend[], now: Date): number {
	const repeatSince = now.getTime() - (DAILY_WINDOW_MS - COOLDOWN_MS);
	let total = 0;
	for (const send of recent) {
		const mayHideEarlierSend = send.reminderDayCount > 1 && send.sentAt.getTime() > repeatSince;
		total += mayHideEarlierSend ? 2 : 1;
	}
	return total;
}

export interface SummaryCandidate {
	id: string;
	/** `YYYY-MM-DD` of the latest practice day, or null if none in the window. */
	lastPracticeDate: string | null;
}

/**
 * Splits the candidates into those this run sends to and those held for a
 * later run. The most recently active go first, because their summary has the
 * most to say; a held user's slot stays open for `CATCH_UP_DAYS`.
 */
export function applyDailyLimit<T extends SummaryCandidate>(
	candidates: readonly T[],
	dailyLimit: number,
	sentInWindow: number
): { send: T[]; held: T[] } {
	const room = Math.max(0, dailyLimit - sentInWindow);
	const ordered = [...candidates].sort((a, b) => {
		const byRecency = (b.lastPracticeDate ?? '').localeCompare(a.lastPracticeDate ?? '');
		return byRecency !== 0 ? byRecency : a.id.localeCompare(b.id);
	});
	return { send: ordered.slice(0, room), held: ordered.slice(room) };
}
