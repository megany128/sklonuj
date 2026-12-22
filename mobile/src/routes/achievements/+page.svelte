<script lang="ts">
	import { resolve } from '$app/paths';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import type { BadgeWithStatus } from '$lib/engine/achievements';
	import { streak } from '$lib/engine/streak';
	import { visibleBadges } from '$mobile/achievements';
	import BadgeArt from '$mobile/components/BadgeArt.svelte';
	import Sheet from '$mobile/components/Sheet.svelte';
	import { liveStreak } from '$mobile/days';
	import { STREAK_MILESTONES, milestoneTitle } from '$mobile/milestones';
	import { hapticTap } from '$mobile/native';

	const badges = visibleBadges();
	const earnedCount = badges.filter((b) => b.earned).length;

	let open = $state<BadgeWithStatus | null>(null);
	let openProgress = $derived(open?.getProgress?.() ?? null);

	let streakDays = $derived(liveStreak($streak));
	// A milestone stays earned after the streak that reached it ends.
	let bestStreak = $derived(Math.max($streak.longestStreak, streakDays));

	function earnedOn(iso: string | null): string {
		if (iso === null) return '';
		return new Date(iso).toLocaleDateString(undefined, {
			day: 'numeric',
			month: 'long',
			year: 'numeric'
		});
	}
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
		<h1 class="text-2xl font-bold text-emphasis">Achievements</h1>
	</header>

	<div class="app-scroll flex flex-col gap-6 pt-4">
		<section aria-labelledby="streak-heading">
			<div class="flex items-baseline justify-between px-1">
				<h2 id="streak-heading" class="text-sm font-semibold text-darker-subtitle">Streak</h2>
				<p class="text-sm text-darker-subtitle">
					Best: {bestStreak}
					{bestStreak === 1 ? 'day' : 'days'}
				</p>
			</div>
			<!-- The same grid and badge size as the achievements below. -->
			<ul class="stagger mt-2 grid grid-cols-3 gap-x-2 gap-y-4">
				{#each STREAK_MILESTONES as days, i (days)}
					{@const reached = bestStreak >= days}
					<li class="flex flex-col items-center px-1 py-2 text-center" style:--i={i}>
						<BadgeArt id="streak_{days}" earned={reached} size={72} />
						<p
							class="mt-1.5 text-sm font-semibold leading-tight {reached
								? 'text-emphasis'
								: 'text-darker-subtitle'}"
						>
							{days} days
						</p>
						<p class="text-xs leading-tight text-darker-subtitle">{milestoneTitle(days)}</p>
					</li>
				{/each}
			</ul>
		</section>

		<section aria-labelledby="badges-heading">
			<div class="flex items-baseline justify-between px-1">
				<h2 id="badges-heading" class="text-sm font-semibold text-darker-subtitle">Achievements</h2>
				<p class="text-sm text-darker-subtitle tabular-nums">{earnedCount} of {badges.length}</p>
			</div>
			<ul class="stagger mt-2 grid grid-cols-3 gap-x-2 gap-y-4" style:--stagger-start="200ms">
				{#each badges as badge, i (badge.id)}
					<li style:--i={Math.min(i, 8)}>
						<button
							type="button"
							onclick={() => {
								hapticTap();
								open = badge;
							}}
							class="pressable flex w-full flex-col items-center rounded-2xl px-1 py-2 text-center active:bg-icon-hover"
						>
							<BadgeArt id={badge.id} earned={badge.earned} size={72} />
							<span
								class="mt-1.5 text-sm font-semibold leading-tight {badge.earned
									? 'text-emphasis'
									: 'text-darker-subtitle'}"
							>
								{badge.name}
							</span>
						</button>
					</li>
				{/each}
			</ul>
		</section>
	</div>
</main>

{#if open}
	<Sheet title={open.name} onClose={() => (open = null)}>
		<div class="mt-4 flex flex-col items-center text-center">
			<span class="pop-in">
				<BadgeArt id={open.id} earned={open.earned} size={128} />
			</span>
			<p class="mt-4 text-base text-emphasis">{open.description}</p>
			{#if open.earned}
				<p class="mt-1 text-sm font-semibold text-positive-stroke">
					Earned {earnedOn(open.earnedAt)}
				</p>
			{:else if openProgress !== null}
				{@const part = Math.min(1, openProgress.current / Math.max(1, openProgress.target))}
				<div class="mt-4 h-2 w-full overflow-hidden rounded-full bg-shaded-background">
					<div
						class="h-full origin-left rounded-full bg-emphasis"
						style:transform="scaleX({part})"
					></div>
				</div>
				<p class="mt-1.5 text-sm text-darker-subtitle tabular-nums">
					{Math.min(openProgress.current, openProgress.target)} of {openProgress.target}
				</p>
			{:else}
				<p class="mt-1 text-sm text-darker-subtitle">Not earned yet</p>
			{/if}
		</div>
		<button
			type="button"
			onclick={() => (open = null)}
			class="pressable mt-6 h-14 w-full rounded-2xl bg-shaded-background text-lg font-semibold text-emphasis"
		>
			Close
		</button>
	</Sheet>
{/if}
