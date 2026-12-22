// The practice calendar, shared by everything that asks "which day is it"
// or "which week is it" about practice.
//
// A practice day runs from 05:00 UTC to 05:00 UTC, so a late-night session
// in the Americas stays on the calendar day it started on. `practice_sessions`
// and `guest_practice_sessions` rows are filed under that day (see
// `getTodayDate` in routes/+page.svelte and the GET handler of /api/sync).
// The leaderboard week is made of whole practice days, Monday to Sunday, so
// it must turn over at the same moment: Monday 05:00 UTC. When it turned
// over at Monday 00:00 UTC instead, answers given in the five hours after
// the reset were filed under Sunday and counted for a week no longer shown.

/** Hours after UTC midnight at which a practice day starts. */
export const PRACTICE_DAY_START_UTC_HOUR = 5;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** `now` moved back so that its UTC calendar date is the practice day. */
function shifted(now: Date): Date {
	return new Date(now.getTime() - PRACTICE_DAY_START_UTC_HOUR * HOUR_MS);
}

function dateOnly(d: Date): string {
	return d.toISOString().slice(0, 10);
}

/**
 * The practice day `now` falls on, as YYYY-MM-DD.
 *
 * This is the one definition of "today" for practice. The server files
 * `practice_sessions` rows under it, so everything on the client that counts
 * practice by day must use it too: the day streak (streak.ts), the practice
 * days behind Week Warrior (achievements.ts), `lastSession` (progress.ts) and
 * guest sessions, which become `practice_sessions` rows at sign-up
 * (guest-sessions.ts). They used to disagree (local midnight, UTC midnight,
 * local 05:00), so an evening session could extend the streak but land on a
 * different day in the heatmap. Dates stored before the change are left as
 * they were; they differ by at most a day.
 *
 * Use `toLocalDateStr` (dates.ts) only for the learner's wall calendar.
 */
export function practiceDate(now: Date = new Date()): string {
	return dateOnly(shifted(now));
}

/**
 * The Monday and Sunday (YYYY-MM-DD, both inclusive) of the practice week
 * `now` falls in.
 */
export function practiceWeek(now: Date = new Date()): { monday: string; sunday: string } {
	const day = shifted(now);
	const dow = day.getUTCDay(); // 0 = Sunday
	const sinceMonday = dow === 0 ? 6 : dow - 1;
	const monday = new Date(day.getTime() - sinceMonday * DAY_MS);
	const sunday = new Date(monday.getTime() + 6 * DAY_MS);
	return { monday: dateOnly(monday), sunday: dateOnly(sunday) };
}
