import { get } from 'svelte/store';
import { Badge } from '@capawesome/capacitor-badge';
import { progress } from '$lib/engine/progress';
import { dayLogs, localDate } from './days';
import { isNative } from './native';
import { dueCount } from './session';
import { settings } from './settings';

/**
 * The number on the app icon: the endings waiting for review, shown only to
 * someone who asked for reminders and has not reviewed yet today. A badge
 * that never clears teaches people to ignore it.
 */
export function iconBadgeCount(opts: {
	remindersOn: boolean;
	practisedToday: boolean;
	due: number;
}): number {
	if (!opts.remindersOn || opts.practisedToday) return 0;
	return Math.max(0, Math.trunc(opts.due));
}

/**
 * Set the badge to match the app's state. Called when the app is left and
 * after a review; each scheduled reminder carries the count for the moment it
 * fires, so the number is also right on a day the app is never opened.
 */
export async function syncIconBadge(): Promise<void> {
	if (!isNative) return;
	try {
		const { display } = await Badge.checkPermissions();
		if (display !== 'granted') return;
		const now = new Date();
		const count = iconBadgeCount({
			remindersOn: get(settings).reminder === 'on',
			practisedToday: (get(dayLogs)[localDate(now)]?.answered ?? 0) > 0,
			due: dueCount(get(progress), now.getTime())
		});
		if (count === 0) await Badge.clear();
		else await Badge.set({ count });
	} catch (e: unknown) {
		console.error('icon badge failed', e);
	}
}
