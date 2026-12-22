import { get } from 'svelte/store';
import { env } from '$env/dynamic/public';
import type { PostHog } from 'posthog-js';
import { isNative } from './native';
import { settings } from './settings';

/**
 * Anonymous usage events, to see whether the daily review holds people: the
 * same PostHog project as the website, straight to PostHog (the website's
 * `/ingest` proxy is same-origin only).
 *
 * What is sent: the event names in `AppEvent` with small counts and labels,
 * under a random id made on this phone. Never an email, an account id, a word
 * or an answer. No page views, no autocapture, no session recording. Nothing
 * is sent from a browser preview, without a key in the build, or once the
 * learner turns "Share anonymous usage" off in Settings.
 */

export type AppEvent =
	| 'app_opened'
	| 'intro_level_picked'
	| 'review_started'
	| 'review_finished'
	| 'review_abandoned'
	| 'keep_going'
	| 'reminder_answered'
	| 'signed_in'
	| 'chapter_changed'
	| 'level_changed'
	| 'lingofable_card_shown'
	| 'lingofable_card_opened'
	| 'lingofable_card_hidden';

type EventProps = Record<string, string | number | boolean | null>;

const DEVICE_KEY = 'sklonuj_app_device';
const API_HOST = 'https://us.i.posthog.com';

/** A random id for this install, kept with the rest of the app's storage. */
function deviceId(): string {
	const stored = localStorage.getItem(DEVICE_KEY);
	if (stored !== null && stored !== '') return stored;
	const fresh = crypto.randomUUID();
	localStorage.setItem(DEVICE_KEY, fresh);
	return fresh;
}

export const analyticsAvailable = Boolean(env.PUBLIC_POSTHOG_KEY);

let client: Promise<PostHog | null> | null = null;

function load(): Promise<PostHog | null> {
	client ??= (async () => {
		const key = env.PUBLIC_POSTHOG_KEY;
		if (!isNative || !key) return null;
		try {
			// Loaded on first use, so it is never in the way of the first card.
			const { default: posthog } = await import('posthog-js');
			posthog.init(key, {
				api_host: API_HOST,
				autocapture: false,
				capture_pageview: false,
				capture_pageleave: false,
				disable_session_recording: true,
				disable_surveys: true,
				advanced_disable_flags: true,
				person_profiles: 'identified_only',
				persistence: 'localStorage',
				bootstrap: { distinctID: deviceId() }
			});
			posthog.register({ platform: 'ios', client: 'app' });
			return posthog;
		} catch {
			// Offline at first use, or blocked: the app works the same untracked.
			client = null;
			return null;
		}
	})();
	return client;
}

/** Record one event. Never throws and never waits on the network. */
export function track(event: AppEvent, props: EventProps = {}): void {
	if (!get(settings).analytics) return;
	void load().then((posthog) => posthog?.capture(event, props));
}
