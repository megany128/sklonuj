import { writable } from 'svelte/store';
import { isRecord } from '$lib/utils/is-record';

/** What the learner did on one calendar day, kept for the week strip. */
export interface DayLog {
	answered: number;
	correct: number;
	/** Finished review sessions (the daily one, plus any extra). */
	sessions: number;
}

export type DayLogs = Record<string, DayLog>;

const STORAGE_KEY = 'sklonuj_app_days';
const KEEP_DAYS = 60;

/** Local calendar date, `YYYY-MM-DD`: a "day" is the learner's own day. */
export function localDate(d: Date = new Date()): string {
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, '0');
	const day = String(d.getDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

function isDayLog(value: unknown): value is DayLog {
	return (
		isRecord(value) &&
		typeof value.answered === 'number' &&
		typeof value.correct === 'number' &&
		typeof value.sessions === 'number'
	);
}

export function parseDayLogs(raw: unknown): DayLogs {
	if (!isRecord(raw)) return {};
	const out: DayLogs = {};
	for (const [date, log] of Object.entries(raw)) {
		if (/^\d{4}-\d{2}-\d{2}$/.test(date) && isDayLog(log)) out[date] = log;
	}
	return out;
}

/** Drop days older than the window so the record never grows without bound. */
export function pruneDayLogs(logs: DayLogs, today: string, keep = KEEP_DAYS): DayLogs {
	const cutoff = new Date(`${today}T00:00:00`);
	cutoff.setDate(cutoff.getDate() - keep);
	const cutoffStr = localDate(cutoff);
	return Object.fromEntries(Object.entries(logs).filter(([date]) => date >= cutoffStr));
}

function load(): DayLogs {
	if (typeof localStorage === 'undefined') return {};
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		return raw === null ? {} : parseDayLogs(JSON.parse(raw));
	} catch {
		return {};
	}
}

export const dayLogs = writable<DayLogs>(load());

if (typeof localStorage !== 'undefined') {
	dayLogs.subscribe((value) => {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
		} catch {
			// Storage full or unavailable: the week strip is a nicety, not progress.
		}
	});
}

function bump(change: (log: DayLog) => DayLog): void {
	const today = localDate();
	dayLogs.update((logs) => {
		const current = logs[today] ?? { answered: 0, correct: 0, sessions: 0 };
		return pruneDayLogs({ ...logs, [today]: change(current) }, today);
	});
}

export function logAnswer(correct: boolean): void {
	bump((log) => ({
		...log,
		answered: log.answered + 1,
		correct: log.correct + (correct ? 1 : 0)
	}));
}

export function logSessionDone(): void {
	bump((log) => ({ ...log, sessions: log.sessions + 1 }));
}

/** The seven days ending today, oldest first, for the week strip. */
export function lastSevenDays(
	logs: DayLogs,
	now: Date = new Date()
): { date: string; weekday: string; practised: boolean; today: boolean }[] {
	const out = [];
	for (let back = 6; back >= 0; back--) {
		const d = new Date(now);
		d.setDate(d.getDate() - back);
		const date = localDate(d);
		out.push({
			date,
			weekday: d.toLocaleDateString('en-US', { weekday: 'narrow' }),
			practised: (logs[date]?.answered ?? 0) > 0,
			today: back === 0
		});
	}
	return out;
}

/**
 * The day streak as it stands today. The stored streak only changes when the
 * learner practises, so after a missed day it still shows the old run; this
 * reads it as zero until they practise again.
 */
export function liveStreak(
	stored: { currentStreak: number; lastPracticeDate: string },
	today: string = localDate()
): number {
	if (stored.lastPracticeDate === today) return stored.currentStreak;
	const yesterday = new Date(`${today}T00:00:00`);
	yesterday.setDate(yesterday.getDate() - 1);
	return stored.lastPracticeDate === localDate(yesterday) ? stored.currentStreak : 0;
}

/** "19:00" as the phone writes times: "7:00 PM" or "19:00". */
export function clockTime(time: string): string {
	const [hours, minutes] = time.split(':').map(Number);
	const at = new Date();
	at.setHours(hours, minutes, 0, 0);
	return at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}
