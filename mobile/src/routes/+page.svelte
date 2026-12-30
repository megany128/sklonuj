<script lang="ts">
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import { goto, preloadCode } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Settings from '@lucide/svelte/icons/settings';
	import Flame from '@lucide/svelte/icons/flame';
	import Check from '@lucide/svelte/icons/check';
	import Lock from '@lucide/svelte/icons/lock';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import leafRead from '$lib/lingofable/leaf-read.webp';
	import { lingofableUrl } from '$lib/lingofable/links';
	import { loadStoryAdRecord } from '$lib/engine/story-ad';
	import { track } from '$mobile/analytics';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import PracticeSheet from '$mobile/components/PracticeSheet.svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { Case } from '$lib/types';
	import { ALL_CASES, CASE_HEX, CASE_LABELS, CASE_NUMBER } from '$lib/types';
	import { caseUnlockLevel } from '$lib/engine/drill';
	import { progress } from '$lib/engine/progress';
	import { streak } from '$lib/engine/streak';
	import { caseFunction, casePrepositions, caseQuestionWords } from '$mobile/cases';
	import { claimLaunch } from '$mobile/launch';
	import { LEVEL_CHOICES } from '$mobile/levels';
	import { visibleBadges } from '$mobile/achievements';
	import BadgeArt from '$mobile/components/BadgeArt.svelte';
	import Sheet from '$mobile/components/Sheet.svelte';
	import { nextMilestone } from '$mobile/milestones';
	import { hapticTap, hapticThud } from '$mobile/native';
	import { dayLogs, lastSevenDays, liveStreak, localDate } from '$mobile/days';
	import { SESSION_LENGTH, activeRules, levelRules, sessionMinutes } from '$mobile/session';
	import { mistakeRecords } from '$lib/engine/mistakes';
	import { activeChapter, settings } from '$mobile/settings';
	import { nounMistakeKeys, requestMistakesRound } from '$mobile/mistakes';

	// The clock is read when the screen appears and again each time the app
	// comes back to the front: it usually wakes from the background, a day
	// later, rather than starting fresh.
	let nowMs = $state(Date.now());
	let today = $derived(localDate(new Date(nowMs)));
	let openCase = $state<Case | null>(null);

	let choosing = $state(false);
	// Gone for good once the learner has said no on the summary's story card.
	const storyHidden = loadStoryAdRecord().declined;
	let levelTitle = $derived(
		LEVEL_CHOICES.find((choice) => choice.level === $progress.level)?.title ?? ''
	);
	// A chosen textbook chapter sets the rules in place of the level.
	let chapter = $derived(activeChapter($settings));
	let rules = $derived(chapter === null ? levelRules($progress.level) : activeRules($progress));
	let mistakeCount = $derived(nounMistakeKeys($mistakeRecords).length);
	let todayLog = $derived($dayLogs[today]);
	let doneToday = $derived((todayLog?.sessions ?? 0) > 0);
	let hasHistory = $derived(Object.keys($progress.cellSchedule ?? {}).length > 0);
	let streakDays = $derived(liveStreak($streak, today));
	let week = $derived(lastSevenDays($dayLogs, new Date(nowMs)));
	let milestoneAhead = $derived(nextMilestone(streakDays));

	// Read when the screen appears: achievements are earned on the review screen.
	const badges = visibleBadges();
	const badgesEarned = badges.filter((b) => b.earned);
	/** Three to show on the row: the latest earned, padded with ones still to earn. */
	const badgePreview = [
		...badgesEarned
			.toSorted((a, b) => (b.earnedAt ?? '').localeCompare(a.earnedAt ?? ''))
			.slice(0, 3),
		...badges.filter((b) => !b.earned)
	].slice(0, 3);

	let caseRows = $derived(
		ALL_CASES.map((case_) => {
			const sg = $progress.caseScores[`${case_}_sg`];
			const pl = $progress.caseScores[`${case_}_pl`];
			const attempts = (sg?.attempts ?? 0) + (pl?.attempts ?? 0);
			const correct = (sg?.correct ?? 0) + (pl?.correct ?? 0);
			return {
				case_,
				locked: !rules.cases.includes(case_),
				unlockLevel: caseUnlockLevel(case_),
				attempts,
				percent: attempts > 0 ? Math.round((correct / attempts) * 100) : 0
			};
		})
	);

	// Opening the app goes straight to the first card while today's review is
	// still to do; this screen is then where the learner comes back to.
	const openOnCard = claimLaunch() && (get(dayLogs)[localDate()]?.sessions ?? 0) === 0;

	// The review screen brings the word bank with it. Loading that while the
	// learner reads this screen makes "Start" open at once instead of blank.
	onMount(() => {
		if (openOnCard) {
			void goto(resolve('/session'), { replaceState: true });
			return;
		}
		void preloadCode(resolve('/session'));
		const onVisible = (): void => {
			if (!document.hidden) nowMs = Date.now();
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => document.removeEventListener('visibilitychange', onVisible);
	});

	function start(): void {
		hapticThud();
		void goto(resolve('/session'));
	}
</script>

{#if !openOnCard}
	<main class="app-screen screen-enter">
		<header class="flex items-center justify-between">
			<h1 class="text-xl font-bold text-emphasis">Skloňuj</h1>
			<a
				href={resolve('/settings')}
				aria-label="Settings"
				class="pressable -mr-2.5 flex size-11 items-center justify-center rounded-full text-darker-subtitle active:bg-icon-hover"
			>
				<Settings class="size-6" aria-hidden="true" />
			</a>
		</header>

		<div class="app-scroll flex flex-col gap-6">
			<!-- The one thing this screen is for: what today asks of you. -->
			<section class="pt-5" aria-label="Today">
				{#if doneToday}
					<p class="flex items-center gap-2.5 text-[2rem] font-bold leading-[1.1] text-emphasis">
						<span
							class="flex size-7 shrink-0 items-center justify-center rounded-full bg-positive-stroke text-text-inverted"
						>
							<Check class="size-4.5" strokeWidth={3} aria-hidden="true" />
						</span>
						Done for today
					</p>
					<p class="mt-2 text-base text-darker-subtitle">
						{todayLog?.correct ?? 0} of {todayLog?.answered ?? 0} right today.
					</p>
				{:else}
					<!-- The review is the unit, not a queue: a count of what is due is a
					     footnote, since ten cards may not clear it. -->
					<p class="text-[2rem] font-bold leading-[1.1] text-emphasis">
						{hasHistory ? "Today's review" : 'Your first review'}
					</p>
					<p class="mt-2 text-base text-darker-subtitle">
						{SESSION_LENGTH} questions · about {sessionMinutes()} min
					</p>
				{/if}

				<!-- The action sits right under what it acts on. -->
				<!-- What the button below will start, and the way to change it: the
				     two sit together, a slim row over the button. -->
				<button
					type="button"
					onclick={() => {
						hapticTap();
						choosing = true;
					}}
					class="pressable mt-5 flex h-12 w-full items-center gap-2 rounded-2xl border border-card-stroke bg-card-bg px-4 text-left"
				>
					<span class="text-sm text-darker-subtitle">Practising</span>
					<span class="min-w-0 flex-1 truncate text-right text-base font-semibold text-emphasis">
						{chapter === null
							? `Level ${$progress.level} · ${levelTitle}`
							: `${rules.label} · Krok za krokem`}
					</span>
					<ChevronDown class="size-5 shrink-0 text-darker-subtitle" aria-hidden="true" />
				</button>
				<button
					type="button"
					onclick={start}
					class="pressable mt-2 h-14 w-full rounded-2xl text-lg font-semibold {doneToday
						? 'border-2 border-emphasis text-emphasis'
						: 'bg-emphasis text-text-inverted'}"
				>
					{doneToday ? 'Practise more' : 'Start review'}
				</button>
				{#if mistakeCount > 0}
					<!-- A second, quieter way in: a round of only what was missed. -->
					<button
						type="button"
						onclick={() => {
							hapticTap();
							requestMistakesRound();
							void goto(resolve('/session'));
						}}
						class="pressable mx-auto mt-1 flex h-11 items-center gap-1.5 px-3 text-base font-semibold text-emphasis"
					>
						<RotateCcw class="size-4" aria-hidden="true" />
						Review mistakes
						<span class="text-darker-subtitle tabular-nums">{mistakeCount}</span>
					</button>
				{/if}
			</section>

			<section
				aria-label="This week"
				class="rounded-[24px] border border-card-stroke bg-card-bg px-4 py-3.5"
			>
				<div class="flex items-center gap-2">
					<Flame
						class="size-5 shrink-0 {streakDays > 0
							? 'text-warning-text'
							: 'text-text-subtitle'} {doneToday ? 'flame-lit' : ''}"
						style={doneToday ? '--delay: 450ms' : undefined}
						aria-hidden="true"
					/>
					<p class="text-base font-bold text-emphasis">
						{#if streakDays > 0}
							{streakDays}-day streak
						{:else}
							No streak yet
						{/if}
					</p>
					<p class="ml-auto text-sm text-darker-subtitle">
						{#if doneToday && milestoneAhead !== null}
							{milestoneAhead - streakDays} to go to {milestoneAhead} days
						{:else if doneToday}
							Today counts
						{:else if streakDays > 0}
							Review today to keep it
						{:else}
							One review starts it
						{/if}
					</p>
				</div>
				<ol class="mt-3 flex justify-between" aria-hidden="true">
					{#each week as day (day.date)}
						<li class="flex flex-col items-center gap-1">
							<span
								class="flex size-8 items-center justify-center rounded-full {day.practised
									? 'bg-emphasis text-text-inverted'
									: day.today
										? 'border-2 border-emphasis'
										: 'bg-shaded-background'}"
							>
								{#if day.practised}<Check
										class={day.today ? 'pop-in size-4' : 'size-4'}
										style={day.today ? '--delay: 350ms' : undefined}
										strokeWidth={3}
									/>{/if}
							</span>
							<span
								class="text-xs font-semibold {day.today ? 'text-emphasis' : 'text-text-subtitle'}"
							>
								{day.weekday}
							</span>
						</li>
					{/each}
				</ol>
			</section>

			<a
				href={resolve('/achievements')}
				class="pressable flex items-center gap-3 rounded-[24px] border border-card-stroke bg-card-bg px-4 py-3"
			>
				<span class="flex -space-x-2.5" aria-hidden="true">
					{#each badgePreview as badge (badge.id)}
						<span class="rounded-full bg-card-bg p-0.5">
							<BadgeArt id={badge.id} earned={badge.earned} size={36} />
						</span>
					{/each}
				</span>
				<span class="flex-1 text-base font-bold text-emphasis">Achievements</span>
				<span class="text-sm text-darker-subtitle tabular-nums">
					{badgesEarned.length} of {badges.length}
				</span>
				<ChevronRight class="size-5 text-text-subtitle" aria-hidden="true" />
			</a>
			<section aria-labelledby="cases-heading">
				<div class="flex items-baseline justify-between px-1">
					<h2 id="cases-heading" class="text-sm font-semibold text-darker-subtitle">Your cases</h2>
				</div>
				<ul
					class="mt-2 divide-y divide-card-stroke overflow-hidden rounded-[24px] border border-card-stroke bg-card-bg"
				>
					{#each caseRows as row (row.case_)}
						<li>
							<button
								type="button"
								onclick={() => {
									hapticTap();
									openCase = row.case_;
								}}
								class="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-icon-hover"
							>
								<span
									class="case-dot size-7 text-sm {row.locked ? 'opacity-50' : ''}"
									style:background-color={CASE_HEX[row.case_]}
									aria-hidden="true"
								>
									{CASE_NUMBER[row.case_]}
								</span>
								<span class="min-w-0 flex-1 leading-tight">
									<span class="block text-base font-semibold text-emphasis">
										{CASE_LABELS[row.case_]}
									</span>
									<span class="block truncate text-sm text-darker-subtitle" lang="cs">
										{caseQuestionWords(row.case_)}
									</span>
								</span>
								{#if row.locked}
									<span class="flex items-center gap-1 text-sm font-semibold text-darker-subtitle">
										<Lock class="size-3.5" aria-hidden="true" />
										{chapter === null
											? `From ${row.unlockLevel ?? 'a later level'}`
											: 'Later lesson'}
									</span>
								{:else if row.attempts === 0}
									<span class="text-sm font-semibold text-text-subtitle">Not started</span>
								{:else}
									<span class="flex w-24 items-center gap-2">
										<span
											class="block h-1.5 flex-1 overflow-hidden rounded-full bg-shaded-background"
											aria-hidden="true"
										>
											<span
												class="block h-full rounded-full"
												style:width="{row.percent}%"
												style:background-color={CASE_HEX[row.case_]}
											></span>
										</span>
										<span class="w-9 text-right text-sm font-semibold tabular-nums text-emphasis">
											{row.percent}%
										</span>
									</span>
								{/if}
								<ChevronRight class="size-4 shrink-0 text-text-subtitle" aria-hidden="true" />
							</button>
						</li>
					{/each}
				</ul>
			</section>
			{#if !storyHidden}
				<!-- A quiet pointer to the maker's reading app, last on the page. -->
				<!-- eslint-disable svelte/no-navigation-without-resolve -- an external link, built by lingofableUrl -->
				<a
					href={lingofableUrl('/czech-stories', 'ios-today')}
					target="_blank"
					rel="noopener"
					onclick={() => track('lingofable_card_opened', { placement: 'ios-today' })}
					class="pressable flex items-center gap-3 rounded-[24px] border border-card-stroke bg-card-bg py-2.5 pl-3 pr-4"
				>
					<img
						src={leafRead}
						alt=""
						width="189"
						height="264"
						class="h-11 w-auto"
						draggable="false"
					/>
					<span class="min-w-0 flex-1 leading-tight">
						<span class="block text-base font-semibold text-emphasis">
							Learn Czech through stories
						</span>
						<span class="block text-sm text-darker-subtitle">
							Lingofable, by the maker of Skloňuj
						</span>
					</span>
					<ArrowUpRight class="size-5 shrink-0 text-text-subtitle" aria-hidden="true" />
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			{/if}
		</div>
	</main>

	{#if openCase}
		{@const case_ = openCase}
		{@const row = caseRows.find((entry) => entry.case_ === case_)}
		{@const prepositions = casePrepositions(case_)}
		<Sheet title="{CASE_NUMBER[case_]}. {CASE_LABELS[case_]}" onClose={() => (openCase = null)}>
			<p class="text-base font-semibold text-darker-subtitle" lang="cs">
				{caseQuestionWords(case_)}
			</p>
			<p class="mt-3 text-base leading-snug text-text-default">{caseFunction(case_)}</p>
			{#if row?.locked}
				<p class="mt-3 flex items-center gap-1.5 text-sm font-semibold text-darker-subtitle">
					<Lock class="size-4" aria-hidden="true" />
					Reviews include it from level {row.unlockLevel ?? 'a later level'}.
				</p>
			{:else if row && row.attempts > 0}
				<p class="mt-3 text-sm font-semibold text-emphasis">
					{row.percent}% right over {row.attempts}
					{row.attempts === 1 ? 'answer' : 'answers'}.
				</p>
			{/if}
			{#if prepositions.length > 0}
				<h3 class="mt-5 text-sm font-semibold text-darker-subtitle">Often after</h3>
				<ul class="mt-1 divide-y divide-card-stroke">
					{#each prepositions as item (item.prep + item.example)}
						<li class="flex items-baseline gap-3 py-2.5">
							<span class="w-12 shrink-0 text-base font-bold text-emphasis" lang="cs">
								{item.prep}
							</span>
							<span class="min-w-0 flex-1 text-sm text-darker-subtitle">{item.meaning}</span>
							<span class="shrink-0 text-sm font-semibold text-emphasis" lang="cs">
								{item.example}
							</span>
						</li>
					{/each}
				</ul>
			{/if}
			<button
				type="button"
				onclick={() => (openCase = null)}
				class="pressable mt-5 h-14 w-full rounded-2xl bg-shaded-background text-lg font-semibold text-emphasis"
			>
				Close
			</button>
		</Sheet>
	{/if}
{/if}

{#if choosing}
	<PracticeSheet onClose={() => (choosing = false)} />
{/if}
