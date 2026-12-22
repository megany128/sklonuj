<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { resetProgress } from '$lib/engine/progress';
	import { clearBadges } from '$lib/engine/achievements';
	import { clearStreak } from '$lib/engine/streak';
	import Switch from '$mobile/components/Switch.svelte';
	import { dayLogs } from '$mobile/days';
	import { backupStorage } from '$mobile/persist';
	import {
		reminderPermission,
		requestReminderPermission,
		syncReminders,
		type ReminderPermission
	} from '$mobile/reminders';
	import { isReminderTime, settings, updateSettings } from '$mobile/settings';
	import { analyticsAvailable } from '$mobile/analytics';
	import { account, syncAvailable } from '$mobile/sync';
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import { lingofableUrl } from '$lib/lingofable/links';
	import { canSpeakCzech } from '$mobile/voice';

	let permission = $state<ReminderPermission>('prompt');
	let canSpeak = $state(canSpeakCzech());
	let confirmingReset = $state(false);

	let reminderOn = $derived($settings.reminder === 'on' && permission !== 'denied');

	async function toggleReminder(on: boolean): Promise<void> {
		if (!on) {
			updateSettings({ reminder: 'off' });
			await syncReminders();
			return;
		}
		const allowed = await requestReminderPermission();
		permission = allowed ? 'granted' : 'denied';
		updateSettings({ reminder: allowed ? 'on' : 'off' });
		await syncReminders();
	}

	function changeTime(value: string): void {
		if (!isReminderTime(value)) return;
		updateSettings({ reminderTime: value });
		void syncReminders();
	}

	function reset(): void {
		resetProgress();
		clearStreak();
		clearBadges();
		updateSettings({ milestonesSeen: [], welcomed: false });
		dayLogs.set({});
		confirmingReset = false;
		void backupStorage();
		void syncReminders();
	}

	onMount(() => {
		void reminderPermission().then((p) => (permission = p));
		if (typeof speechSynthesis === 'undefined') return;
		const onVoices = (): void => {
			canSpeak = canSpeakCzech();
		};
		speechSynthesis.addEventListener('voiceschanged', onVoices);
		return () => speechSynthesis.removeEventListener('voiceschanged', onVoices);
	});
</script>

<main class="app-screen screen-enter">
	<header class="flex items-center gap-1">
		<a
			href={resolve('/')}
			aria-label="Back"
			class="pressable -ml-2.5 flex size-11 items-center justify-center rounded-full text-darker-subtitle active:bg-icon-hover"
		>
			<ChevronLeft class="size-7" aria-hidden="true" />
		</a>
		<h1 class="text-2xl font-bold text-emphasis">Settings</h1>
	</header>

	<div class="app-scroll flex flex-col gap-6 pt-4">
		<section aria-labelledby="reminder-heading">
			<h2 id="reminder-heading" class="px-1 text-sm font-semibold text-darker-subtitle">
				Reminder
			</h2>
			<div
				class="mt-2 divide-y divide-card-stroke rounded-[24px] border border-card-stroke bg-card-bg"
			>
				<div class="flex items-center justify-between gap-3 px-4 py-3">
					<span class="text-base font-semibold text-emphasis">Daily reminder</span>
					<Switch
						checked={reminderOn}
						label="Daily reminder"
						onchange={(on) => void toggleReminder(on)}
					/>
				</div>
				{#if reminderOn}
					<label class="flex items-center justify-between gap-3 px-4 py-3">
						<span class="text-base font-semibold text-emphasis">Time</span>
						<input
							type="time"
							value={$settings.reminderTime}
							onchange={(e) => changeTime(e.currentTarget.value)}
							class="rounded-xl bg-shaded-background px-3 py-1.5 font-semibold text-emphasis"
						/>
					</label>
				{/if}
			</div>
			<p class="mt-2 px-1 text-sm text-darker-subtitle">
				{#if permission === 'denied'}
					Notifications are off. Allow them for Skloňuj in the Settings app.
				{:else}
					Once a day, and only if you have not reviewed yet.
				{/if}
			</p>
		</section>

		<section aria-labelledby="sound-heading">
			<h2 id="sound-heading" class="px-1 text-sm font-semibold text-darker-subtitle">Sound</h2>
			<div
				class="mt-2 divide-y divide-card-stroke rounded-[24px] border border-card-stroke bg-card-bg"
			>
				<div class="flex items-center justify-between gap-3 px-4 py-3">
					<span class="text-base font-semibold text-emphasis">Read answers aloud</span>
					<Switch
						checked={$settings.speakAnswers && canSpeak}
						label="Read answers aloud"
						disabled={!canSpeak}
						onchange={(on) => updateSettings({ speakAnswers: on })}
					/>
				</div>
				<div class="flex items-center justify-between gap-3 px-4 py-3">
					<span class="text-base font-semibold text-emphasis">Sound effects</span>
					<Switch
						checked={$settings.sounds}
						label="Sound effects"
						onchange={(on) => updateSettings({ sounds: on })}
					/>
				</div>
			</div>
			{#if !canSpeak}
				<p class="mt-2 px-1 text-sm text-darker-subtitle">
					This phone has no Czech voice. Add one in Settings › Accessibility › Spoken Content ›
					Voices › Czech.
				</p>
			{/if}
		</section>

		{#if analyticsAvailable}
			<section aria-labelledby="privacy-heading">
				<h2 id="privacy-heading" class="px-1 text-sm font-semibold text-darker-subtitle">
					Privacy
				</h2>
				<div
					class="mt-2 flex items-center justify-between gap-3 rounded-[24px] border border-card-stroke bg-card-bg px-4 py-3"
				>
					<span class="text-base font-semibold text-emphasis">Share anonymous usage</span>
					<Switch
						checked={$settings.analytics}
						label="Share anonymous usage"
						onchange={(on) => updateSettings({ analytics: on })}
					/>
				</div>
				<p class="mt-2 px-1 text-sm text-darker-subtitle">
					Counts such as reviews finished, with no name, email or answers.
				</p>
			</section>
		{/if}

		{#if syncAvailable}
			<section aria-labelledby="account-heading">
				<h2 id="account-heading" class="px-1 text-sm font-semibold text-darker-subtitle">
					Account
				</h2>
				<a
					href={resolve('/account')}
					class="mt-2 flex items-center gap-3 rounded-[24px] border border-card-stroke bg-card-bg px-4 py-3 active:bg-icon-hover"
				>
					<span class="flex-1 text-base font-semibold text-emphasis">Sync with sklonuj.com</span>
					<span class="max-w-[45%] truncate text-sm text-darker-subtitle">
						{$account.email ?? 'Off'}
					</span>
					<ChevronRight class="size-5 text-text-subtitle" aria-hidden="true" />
				</a>
				<p class="mt-2 px-1 text-sm text-darker-subtitle">
					Optional. The app works the same without an account.
				</p>
			</section>
		{/if}

		<section aria-labelledby="about-heading">
			<h2 id="about-heading" class="px-1 text-sm font-semibold text-darker-subtitle">About</h2>
			<div
				class="mt-2 space-y-2.5 rounded-[24px] border border-card-stroke bg-card-bg px-4 py-3.5 text-sm text-darker-subtitle"
			>
				<p>
					Skloňuj is made by Megan Yap. The same drills, with adjectives, pronouns and reference
					tables, are at sklonuj.com.
				</p>
				<p>
					Declensions come from MorfFlex CZ 2.1 through MorphoDiTa, by the Institute of Formal and
					Applied Linguistics at Charles University (Straková, Straka and Hajič 2014; Hajič 2004),
					under CC BY-NC-SA. English meanings come from Wiktionary through kaikki.org, under CC
					BY-SA.
				</p>
			</div>
			<!-- eslint-disable svelte/no-navigation-without-resolve -- an external link, built by lingofableUrl -->
			<a
				href={lingofableUrl('/czech-stories', 'ios-settings')}
				target="_blank"
				rel="noopener"
				class="pressable mt-2.5 flex items-center gap-3 rounded-[24px] border border-card-stroke bg-card-bg px-4 py-3.5"
			>
				<span class="min-w-0 flex-1 leading-tight">
					<span class="block text-base font-semibold text-emphasis">Lingofable</span>
					<span class="block text-sm text-darker-subtitle">
						Czech stories at your level, by the maker of Skloňuj
					</span>
				</span>
				<ArrowUpRight class="size-5 shrink-0 text-text-subtitle" aria-hidden="true" />
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		</section>

		<section class="pb-2">
			{#if confirmingReset}
				<div class="rounded-[24px] border border-negative-stroke bg-negative-background p-4">
					<p class="text-base font-bold text-emphasis">Erase all progress?</p>
					<p class="mt-0.5 text-sm text-darker-subtitle">
						Your scores, schedule, streak and achievements are deleted from this phone. This cannot
						be undone.
					</p>
					<div class="mt-3.5 flex gap-2.5">
						<button
							type="button"
							onclick={() => (confirmingReset = false)}
							class="pressable flex-1 rounded-[48px] border-2 border-card-stroke bg-card-bg py-3 text-base font-semibold text-emphasis"
						>
							Keep it
						</button>
						<button
							type="button"
							onclick={reset}
							class="pressable flex-1 rounded-[48px] bg-negative-stroke py-3 text-base font-semibold text-text-inverted"
						>
							Erase
						</button>
					</div>
				</div>
			{:else if $account.email !== null}
				<p class="px-1 text-center text-sm text-darker-subtitle">
					To reset progress, sign out of sync first, or reset it on sklonuj.com.
				</p>
			{:else}
				<button
					type="button"
					onclick={() => (confirmingReset = true)}
					class="pressable w-full rounded-[48px] py-3 text-base font-semibold text-negative-stroke"
				>
					Reset progress
				</button>
			{/if}
		</section>
	</div>
</main>
