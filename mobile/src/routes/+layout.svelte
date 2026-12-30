<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { App } from '@capacitor/app';
	import { Keyboard } from '@capacitor/keyboard';
	import { LocalNotifications } from '@capacitor/local-notifications';
	import { goto, onNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { get } from 'svelte/store';
	import { initDarkMode } from '$lib/darkmode';
	import { syncIconBadge } from '$mobile/icon-badge';
	import { dayLogs, localDate } from '$mobile/days';
	import { claimLaunch, opensOnCard } from '$mobile/launch';
	import { cameFromIntro } from '$mobile/intro';
	import { track } from '$mobile/analytics';
	import { screenMove } from '$mobile/screen-motion';
	import { isNative } from '$mobile/native';
	import { backupStorage } from '$mobile/persist';
	import { syncReminders } from '$mobile/reminders';
	import { account, completeOAuth, isOAuthReturn, syncNow } from '$mobile/sync';
	import { warmUpVoice } from '$mobile/voice';

	let { children } = $props();

	/** Coming back within this time does not ask the account again. */
	const RESYNC_AFTER_MS = 60_000;

	/** Only for someone signed in; what the account adds can change what is due. */
	function syncAccount(): void {
		const last = $account.lastSyncedAt;
		if ($account.email === null) return;
		if (last !== null && Date.now() - last < RESYNC_AFTER_MS) return;
		void syncNow().then((ok) => {
			if (ok) void syncReminders();
		});
	}

	let leftAt = 0;

	// One screen slides over the other (see app.css): the browser snapshots
	// the old screen, so both are on the compositor while they move.
	onNavigate((navigation) => {
		const from = navigation.from?.url.pathname;
		const to = navigation.to?.url.pathname;
		if (from === undefined || to === undefined || from === to) return;
		if (!('startViewTransition' in document)) return;
		document.documentElement.dataset.screenMove = screenMove(from, to);
		return new Promise((resolve) => {
			// The browser runs the callback on its next frame. With no frame
			// coming (the app is in the background, as when a reminder opens
			// it), the navigation must not wait for one.
			const unblock = setTimeout(resolve, 200);
			const transition = document.startViewTransition(async () => {
				clearTimeout(unblock);
				resolve();
				await navigation.complete;
			});
			// A skipped transition (hidden app, or a second tap) is not an error:
			// the screen has changed either way.
			transition.ready.catch(() => {});
			transition.finished.catch(() => {});
		});
	});

	onMount(() => {
		// Today claims the launch when it is the first screen; any other first
		// screen (a tapped reminder) uses it up, so Today never bounces later.
		claimLaunch();
		track('app_opened', { signed_in: $account.email !== null });
		initDarkMode();
		warmUpVoice();
		void syncReminders();
		syncAccount();
		if (!isNative) return;

		// Each screen is a fixed frame that makes its own room for the keyboard;
		// the web view must not also slide the page up under the status bar.
		void Keyboard.setScroll({ isDisabled: true });

		const listeners = [
			// A reminder says "N endings are ready"; tapping it should land on
			// the first of them, not on a screen with a button to press.
			LocalNotifications.addListener('localNotificationActionPerformed', () => {
				void goto(resolve('/session'));
			}),
			// Google sign-in happens in the system browser and comes back as a link.
			App.addListener('appUrlOpen', ({ url }) => {
				if (!isOAuthReturn(url)) return;
				void completeOAuth(url).then((failure) => {
					if (failure === null) void syncReminders();
					// Signed in from the welcome card: back to the cards, not to Sync.
					if (failure === null && cameFromIntro()) void goto(resolve('/session'));
					else void goto(resolve('/account'));
				});
			}),
			// Leaving the app is the last sure moment to save; coming back is when
			// the due counts in tomorrow's reminder may have changed.
			App.addListener('appStateChange', ({ isActive }) => {
				if (isActive) {
					const cardFirst = opensOnCard({
						onToday: page.url.pathname === resolve('/'),
						reviewedToday: (get(dayLogs)[localDate()]?.sessions ?? 0) > 0,
						awayMs: leftAt === 0 ? 0 : Date.now() - leftAt
					});
					if (cardFirst) void goto(resolve('/session'));
					void syncReminders();
					syncAccount();
				} else {
					leftAt = Date.now();
					void backupStorage();
					void syncIconBadge();
				}
			}),
			// The keyboard covers the page instead of shrinking it; the page pads
			// its own bottom by this much so nothing stays trapped underneath.
			Keyboard.addListener('keyboardWillShow', ({ keyboardHeight }) => {
				document.documentElement.style.setProperty('--keyboard-height', `${keyboardHeight}px`);
			}),
			Keyboard.addListener('keyboardWillHide', () => {
				document.documentElement.style.removeProperty('--keyboard-height');
			})
		];
		return () => {
			for (const listener of listeners) void listener.then((handle) => handle.remove());
		};
	});
</script>

{@render children()}
