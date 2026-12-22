<script lang="ts">
	import { resolve } from '$app/paths';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { Difficulty } from '$lib/types';
	import { setLevel } from '$lib/engine/progress';
	import { dealIn, throwOff } from '$mobile/card-motion';
	import { signInFromIntro } from '$mobile/intro';
	import { LEVEL_CHOICES } from '$mobile/levels';
	import { hapticTap, hapticThud } from '$mobile/native';
	import { SESSION_LENGTH } from '$mobile/session';
	import { account, syncAvailable } from '$mobile/sync';
	import BadgeArt from './BadgeArt.svelte';

	/**
	 * The first two cards a new learner ever sees, on the same stack as the
	 * questions: a hello, then a level. Picking a level deals the first
	 * question, so there is no separate onboarding to get through.
	 */
	let { onDone }: { onDone: () => void } = $props();

	// Back from signing in to an account with nothing in it yet: the hello has
	// been said, so go on to the level.
	let step = $state<'welcome' | 'level'>($account.email === null ? 'welcome' : 'level');

	function toLevel(): void {
		hapticTap();
		step = 'level';
	}

	function pick(level: Difficulty): void {
		hapticThud();
		setLevel(level);
		onDone();
	}
</script>

<main class="app-screen">
	<!-- Holds the place of the review's header, so the stack does not jump. -->
	<div class="h-11" aria-hidden="true"></div>

	<div class="app-scroll card-well">
		<div class="card-stack rise-in">
			<span class="card-under card-under-2" aria-hidden="true"></span>
			<span class="card-under card-under-1" aria-hidden="true"></span>
			{#key step}
				<div class="card" in:dealIn out:throwOff={{ side: 1 }}>
					{#if step === 'welcome'}
						<div class="flex flex-col items-center px-2 pb-3 pt-4 text-center">
							<span class="pop-in" style:--delay="180ms">
								<BadgeArt id="first_steps" size={112} />
							</span>
							<h1 class="mt-5 text-[2rem] font-bold leading-tight text-emphasis" lang="cs">
								Ahoj!
							</h1>
							<p class="mt-2 text-lg leading-snug text-text-default">
								Czech cases, {SESSION_LENGTH} cards a day.
							</p>
						</div>
					{:else}
						<h1 class="px-1 text-center text-sm font-semibold text-darker-subtitle">
							Pick your level
						</h1>
						<ul class="stagger mt-2 divide-y divide-card-stroke">
							{#each LEVEL_CHOICES as choice, i (choice.level)}
								<li style:--i={i}>
									<button
										type="button"
										onclick={() => pick(choice.level)}
										class="pressable flex w-full items-center gap-3.5 rounded-xl px-1 py-3 text-left active:bg-icon-hover"
									>
										<span class="w-9 text-xl font-bold text-emphasis">{choice.level}</span>
										<span class="min-w-0 flex-1 leading-tight">
											<span class="block text-lg font-semibold text-emphasis">{choice.title}</span>
											<span class="block text-sm text-darker-subtitle">{choice.detail}</span>
										</span>
										<ChevronRight class="size-5 shrink-0 text-text-subtitle" aria-hidden="true" />
									</button>
								</li>
							{/each}
						</ul>
						<p class="mt-2 px-1 text-center text-sm text-darker-subtitle">
							You can change it in Settings.
						</p>
					{/if}
				</div>
			{/key}
		</div>
	</div>

	{#if step === 'welcome'}
		<div class="app-footer">
			<button
				type="button"
				onclick={toLevel}
				class="pressable h-14 w-full rounded-2xl bg-emphasis text-lg font-semibold text-text-inverted"
			>
				Start
			</button>
			{#if syncAvailable}
				<a
					href={resolve('/account')}
					onclick={() => signInFromIntro(true)}
					class="pressable mt-1 flex h-12 items-center justify-center text-base text-darker-subtitle"
				>
					Have an account?&nbsp;<span class="font-semibold text-emphasis">Sign in</span>
				</a>
			{/if}
		</div>
	{/if}
</main>
