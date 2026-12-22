import { get } from 'svelte/store';
import { LocalNotifications } from '@capacitor/local-notifications';
import { progress } from '$lib/engine/progress';
import { streak } from '$lib/engine/streak';
import { isNative } from './native';
import { settings } from './settings';
import { dayLogs, liveStreak, localDate } from './days';
import { dueCount, sessionMinutes } from './session';

export interface PlannedReminder {
	id: number;
	at: Date;
	title: string;
	body: string;
	/** The number for the app icon when this fires: the endings due then. */
	badge: number;
}

/**
 * Days after the first reminder on which another one fires. Daily at first,
 * then thinning out, then nothing: someone who has ignored the app for a week
 * has answered the question, and a phone that keeps asking gets the app
 * deleted. Opening the app re-plans from scratch.
 */
export const REMINDER_DAY_OFFSETS: readonly number[] = [0, 1, 2, 4, 7];

/** Don't fire a reminder that is only a moment away from when it was planned. */
const MIN_LEAD_MS = 2 * 60_000;

function atTime(day: Date, time: string): Date {
	const [hours, minutes] = time.split(':').map(Number);
	const at = new Date(day);
	at.setHours(hours, minutes, 0, 0);
	return at;
}

export function planReminders(opts: {
	now: Date;
	/** `HH:MM`, local time. */
	time: string;
	practisedToday: boolean;
	/** Endings due for review at a given moment. */
	dueCountAt: (at: number) => number;
	/** Consecutive days practised, counting today if practised. */
	streakDays: number;
}): PlannedReminder[] {
	const { now, time, practisedToday, dueCountAt, streakDays } = opts;
	let first = atTime(now, time);
	const todayStillAhead = first.getTime() - now.getTime() > MIN_LEAD_MS;
	if (practisedToday || !todayStillAhead) {
		first = new Date(first);
		first.setDate(first.getDate() + 1);
	}
	const minutes = sessionMinutes();
	// The streak survives only until the end of the day after the last practice.
	const firstKeepsStreak =
		streakDays >= 2 && (practisedToday || localDate(first) === localDate(now));

	return REMINDER_DAY_OFFSETS.map((offset, index) => {
		const at = new Date(first);
		at.setDate(at.getDate() + offset);
		const due = dueCountAt(at.getTime());
		const title =
			due > 0
				? `${due} ${due === 1 ? 'ending is' : 'endings are'} ready to review`
				: 'A few minutes of Czech?';
		const body =
			index === 0 && firstKeepsStreak
				? `About ${minutes} minutes keeps your ${streakDays}-day streak going.`
				: `Ten questions, about ${minutes} minutes.`;
		return { id: index + 1, at, title, body, badge: due };
	});
}

const ALL_IDS = REMINDER_DAY_OFFSETS.map((_, index) => ({ id: index + 1 }));

export type ReminderPermission = 'granted' | 'denied' | 'prompt';

export async function reminderPermission(): Promise<ReminderPermission> {
	if (!isNative) return 'granted';
	const { display } = await LocalNotifications.checkPermissions();
	return display === 'granted' ? 'granted' : display === 'denied' ? 'denied' : 'prompt';
}

/** Shows the system permission prompt if it has never been answered. */
export async function requestReminderPermission(): Promise<boolean> {
	if (!isNative) return true;
	const { display } = await LocalNotifications.requestPermissions();
	return display === 'granted';
}

/**
 * Replace every pending reminder with a fresh plan. Called at launch, when
 * the app comes back to the front, after a review and when the setting
 * changes, so the due counts in the text stay true.
 */
export async function syncReminders(): Promise<void> {
	if (!isNative) return;
	try {
		await LocalNotifications.cancel({ notifications: ALL_IDS });
		const current = get(settings);
		if (current.reminder !== 'on') return;
		if ((await reminderPermission()) !== 'granted') return;
		const prog = get(progress);
		const now = new Date();
		const planned = planReminders({
			now,
			time: current.reminderTime,
			practisedToday: (get(dayLogs)[localDate(now)]?.answered ?? 0) > 0,
			dueCountAt: (at) => dueCount(prog, at),
			streakDays: liveStreak(get(streak), localDate(now))
		});
		await LocalNotifications.schedule({
			notifications: planned.map((r) => ({
				id: r.id,
				title: r.title,
				body: r.body,
				...(r.badge > 0 ? { badge: r.badge } : {}),
				schedule: { at: r.at, allowWhileIdle: true }
			}))
		});
	} catch (e: unknown) {
		console.error('reminder scheduling failed', e);
	}
}
