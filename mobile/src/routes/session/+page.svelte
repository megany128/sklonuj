<script lang="ts">
	import { onMount } from 'svelte';
	import { get } from 'svelte/store';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import X from '@lucide/svelte/icons/x';
	import Flame from '@lucide/svelte/icons/flame';
	import Bell from '@lucide/svelte/icons/bell';
	import type { BadgeDefinition } from '$lib/engine/achievements';
	import type { DrillQuestion, DrillResult } from '$lib/types';
	import { CASE_HEX, CASE_INDEX, CASE_LABELS, CASE_NUMBER } from '$lib/types';
	import { checkAnswer } from '$lib/engine/drill';
	import { progress, recordResult, updateLongestStreak } from '$lib/engine/progress';
	import { recordPractice, streak } from '$lib/engine/streak';
	import { retryKey } from '$lib/engine/retry-queue';
	import { playCorrectSound } from '$lib/audio';
	import { lookupParadigmNotes } from '$lib/utils/paradigm-notes';
	import { awardAfterAnswer } from '$mobile/achievements';
	import {
		clockTime,
		dayLogs,
		liveStreak,
		localDate,
		logAnswer,
		logSessionDone
	} from '$mobile/days';
	import { syncIconBadge } from '$mobile/icon-badge';
	import {
		milestoneTitle,
		milestoneToCelebrate,
		milestonesReached,
		nextMilestone
	} from '$mobile/milestones';
	import { hapticResult, hapticTap, hapticThud } from '$mobile/native';
	import { backupStorage, scheduleBackup } from '$mobile/persist';
	import { requestReminderPermission, syncReminders } from '$mobile/reminders';
	import { SESSION_LENGTH, createSession, type NextQuestion } from '$mobile/session';
	import { settings, updateSettings, activeChapter } from '$mobile/settings';
	import { countAnswer, syncNow } from '$mobile/sync';
	import { canSpeakCzech, speakCzech, stopSpeaking } from '$mobile/voice';
	import BadgeArt from '$mobile/components/BadgeArt.svelte';
	import FormsSheet from '$mobile/components/FormsSheet.svelte';
	import IntroCards from '$mobile/components/IntroCards.svelte';
	import StoryCard from '$mobile/components/StoryCard.svelte';
	import { storyCardFits } from '$mobile/story-card';
	import {
		declineLingofable,
		hideStoryAd,
		loadStoryAdRecord,
		recordStoryAdShown
	} from '$lib/engine/story-ad';
	import { storyForShowing, type LingofableStory } from '$lib/lingofable/stories';
	import { signInFromIntro } from '$mobile/intro';
	import { track } from '$mobile/analytics';
	import {
		currentMistakeKeys,
		recordMiss,
		resolveMiss,
		takeMistakesRoundRequest
	} from '$mobile/mistakes';
	import ReviewQuestion from '$mobile/components/ReviewQuestion.svelte';
	import Sheet from '$mobile/components/Sheet.svelte';

	/**
	 * Opened from "Review mistakes" on Today: one round of past misses. With
	 * none left to ask it is an ordinary review.
	 */
	const mistakeKeys = takeMistakesRoundRequest() ? currentMistakeKeys() : [];
	const firstRound = createSession(
		SESSION_LENGTH,
		Date.now(),
		Math.random,
		mistakeKeys.length > 0 ? mistakeKeys : null
	);
	let mode = $state<'daily' | 'mistakes'>(
		mistakeKeys.length > 0 && firstRound.total > 0 ? 'mistakes' : 'daily'
	);
	/** Replaced when a new learner picks a level, and by each "Keep going". */
	let session = $state.raw(firstRound.total > 0 ? firstRound : createSession());

	function trackStart(): void {
		track('review_started', {
			mode,
			level: get(progress).level,
			chapter: activeChapter(get(settings))?.chapter ?? null
		});
	}

	// Someone with no answers yet and no hello yet gets two cards first.
	const start = get(progress);
	let intro = $state(
		!get(settings).welcomed &&
			Object.keys(start.cellSchedule ?? {}).length === 0 &&
			Object.keys(start.caseScores).length === 0
	);

	function introDone(): void {
		updateSettings({ welcomed: true });
		session = createSession();
		intro = false;
		track('intro_level_picked', { level: get(progress).level });
		trackStart();
		advance();
	}

	let current = $state<NextQuestion | null>(null);
	let result = $state<DrillResult | null>(null);
	let paradigmNotes = $state<Record<string, string> | null>(null);
	let done = $state(0);
	let finished = $state(false);
	/** Correct answers in a row: the longest-run record, and the chip in the header. */
	let run = $state(0);
	/** What covers the question, if anything: the keyboard steps aside for it. */
	let sheet = $state<'forms' | 'leave' | null>(null);
	let firstTries = $state<DrillResult[]>([]);
	let misses = $state<DrillQuestion[]>([]);
	/** Achievements earned during this review, shown on the summary. */
	let earned = $state<BadgeDefinition[]>([]);
	/** A streak milestone reached by this review, celebrated once. */
	let milestone = $state<number | null>(null);
	/** Lingofable's story card, on a summary with room for it. */
	let story = $state<LingofableStory | null>(null);
	let canSpeak = $state(canSpeakCzech());

	let reminderTime = $state(get(settings).reminderTime);
	let reminderAnswer = $state<'asking' | 'set' | 'refused' | 'skipped'>('asking');
	// Only someone who has never answered the question is asked, and only once.
	const askAboutReminder = get(settings).reminder === 'unset';

	let firstTryCorrect = $derived(firstTries.filter((r) => r.correct).length);
	let streakDays = $derived(liveStreak($streak));
	let headline = $derived(
		firstTryCorrect === firstTries.length
			? 'Clean sweep'
			: firstTryCorrect / Math.max(1, firstTries.length) >= 0.7
				? 'Solid review'
				: 'Tough set, well spent'
	);

	/** The word as it stood in the sentence, even on a "which case?" question. */
	function formOf(q: DrillQuestion): string {
		return q.drillType === 'case_identification'
			? q.word.forms[q.number][CASE_INDEX[q.case]]
			: q.correctAnswer;
	}

	function advance(): void {
		stopSpeaking();
		const next = session.next();
		if (next === null) {
			finish();
			return;
		}
		result = null;
		paradigmNotes = lookupParadigmNotes(next.question.word.paradigm, next.question.word);
		current = next;
	}

	function finish(): void {
		current = null;
		result = null;
		finished = true;
		const days = liveStreak(get(streak));
		const seen = get(settings).milestonesSeen;
		milestone = milestoneToCelebrate(days, seen);
		if (milestone !== null) {
			updateSettings({ milestonesSeen: [...new Set([...seen, ...milestonesReached(days)])] });
		}
		countUp(firstTryCorrect);
		logSessionDone();
		track('review_finished', {
			mode,
			questions: firstTries.length,
			first_try_correct: firstTryCorrect,
			streak_days: days
		});
		const shown = loadStoryAdRecord();
		const today = localDate();
		const fits = storyCardFits(shown, {
			today,
			reviewsDone: Object.values(get(dayLogs)).reduce((sum, day) => sum + day.sessions, 0),
			celebrating: milestone !== null || earned.length > 0,
			askingReminder: askAboutReminder && reminderAnswer === 'asking'
		});
		story = fits ? storyForShowing(get(progress).level, shown.shows) : null;
		if (fits) {
			recordStoryAdShown(today);
			track('lingofable_card_shown', { placement: 'ios-summary', showing: shown.shows + 1 });
		}
		void syncReminders();
		void syncIconBadge();
		void backupStorage();
		// Signed in: the account gets today's review. Signed out: does nothing.
		void syncNow();
	}

	function grade(answer: string, hinted: boolean): DrillResult | null {
		if (current === null) return null;
		const { question, retry } = current;
		if (answer === '__skip__') {
			return { question, userAnswer: '', correct: false, nearMiss: false, skipped: true, retry };
		}
		const graded = checkAnswer(question, answer, $progress.level);
		return graded === null ? null : { ...graded, hinted, retry };
	}

	function handleAnswer(answer: string, hinted: boolean): DrillResult | null {
		if (current === null || result !== null) return null;
		const graded = grade(answer, hinted);
		// A question with no stored answer is a data fault: move on, record nothing.
		if (graded === null) {
			advance();
			return null;
		}

		result = graded;
		session.record(graded);
		done = session.done;
		recordResult(graded);
		recordPractice();
		logAnswer(graded.correct);
		scheduleBackup();
		hapticResult(graded.correct);

		if (!graded.retry) firstTries = [...firstTries, graded];
		if (!graded.correct && !misses.some((q) => retryKey(q) === retryKey(graded.question))) {
			misses = [...misses, graded.question];
		}

		if (graded.correct && !graded.hinted) {
			run++;
			updateLongestStreak(run);
			if ($settings.sounds) playCorrectSound();
		} else if (!graded.correct) {
			run = 0;
		}
		countAnswer(graded.correct, graded.question.case);
		// The list of misses feeds "Review mistakes"; a right answer in that
		// round takes the word back off it.
		if (!graded.correct) recordMiss(graded);
		else if (mode === 'mistakes') {
			resolveMiss({
				lemma: graded.question.word.lemma,
				targetCase: graded.question.case,
				targetNumber: graded.question.number
			});
		}
		const fresh = awardAfterAnswer({ correct: graded.correct, run });
		if (fresh.length > 0) earned = [...earned, ...fresh];
		if ($settings.speakAnswers) speakCzech(formOf(graded.question));
		return graded;
	}

	// The score counts up to its value: the one number on the screen earns a beat.
	let shownScore = $state(0);
	let cleanSweep = $derived(
		finished && firstTries.length > 0 && firstTryCorrect === firstTries.length
	);
	const SPARK_COLORS = [CASE_HEX.acc, CASE_HEX.gen, CASE_HEX.dat, CASE_HEX.ins, CASE_HEX.voc];
	const SPARKS = Array.from({ length: 10 }, (_, i) => {
		const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
		const reach = i % 2 === 0 ? 96 : 68;
		return {
			dx: Math.round(Math.cos(angle) * reach),
			dy: Math.round(Math.sin(angle) * reach * 0.7),
			color: SPARK_COLORS[i % SPARK_COLORS.length]
		};
	});

	function countUp(target: number): void {
		const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (still || target === 0) {
			shownScore = target;
			return;
		}
		const started = performance.now();
		const duration = 350 + target * 40;
		const step = (now: number): void => {
			const t = Math.min(1, (now - started) / duration);
			shownScore = Math.round(target * (1 - (1 - t) ** 3));
			if (t < 1) requestAnimationFrame(step);
			else if (target === firstTries.length) hapticResult(true);
			else if (milestone !== null || earned.length > 0) hapticResult(true);
			else if (streakDays > 0) hapticThud();
		};
		requestAnimationFrame(step);
	}

	/** Another round from the summary, for a day when ten was not enough. */
	function keepGoing(): void {
		hapticTap();
		mode = 'daily';
		session = createSession();
		track('keep_going');
		trackStart();
		done = 0;
		firstTries = [];
		misses = [];
		earned = [];
		milestone = null;
		story = null;
		shownScore = 0;
		finished = false;
		advance();
	}

	function leave(): void {
		stopSpeaking();
		if (!finished && done > 0) track('review_abandoned', { mode, answered: done });
		void goto(resolve('/'));
	}

	/** Closing with nothing answered loses nothing, so it needs no question. */
	function askToLeave(): void {
		if (done === 0) leave();
		else {
			hapticTap();
			sheet = 'leave';
		}
	}

	async function acceptReminder(): Promise<void> {
		const allowed = await requestReminderPermission();
		updateSettings({ reminder: allowed ? 'on' : 'off', reminderTime });
		reminderAnswer = allowed ? 'set' : 'refused';
		track('reminder_answered', { answer: allowed ? 'on' : 'refused' });
		if (allowed) await syncReminders();
	}

	function declineReminder(): void {
		updateSettings({ reminder: 'off' });
		reminderAnswer = 'skipped';
		track('reminder_answered', { answer: 'not_now' });
	}

	onMount(() => {
		signInFromIntro(false);
		if (!intro) {
			trackStart();
			advance();
		}
		if (typeof speechSynthesis === 'undefined') return;
		const onVoices = (): void => {
			canSpeak = canSpeakCzech();
		};
		speechSynthesis.addEventListener('voiceschanged', onVoices);
		return () => {
			speechSynthesis.removeEventListener('voiceschanged', onVoices);
			stopSpeaking();
		};
	});
</script>

{#if finished}
	<main class="app-screen screen-enter">
		<div class="app-scroll flex flex-col gap-5 pt-10">
			<div class="text-center">
				<p class="text-sm font-semibold text-darker-subtitle">{headline}</p>
				<p class="relative mt-2 text-7xl font-bold leading-none text-emphasis tabular-nums">
					{shownScore}<span class="text-text-subtitle">/{firstTries.length}</span>
					{#if cleanSweep}
						{#each SPARKS as spark, i (i)}
							<span
								class="spark"
								style:--dx="{spark.dx}px"
								style:--dy="{spark.dy}px"
								style:background-color={spark.color}
								aria-hidden="true"
							></span>
						{/each}
					{/if}
				</p>
				<p class="mt-2 text-sm text-darker-subtitle">right on the first try</p>
				{#if streakDays > 0 && milestone === null}
					<p
						class="pop-in mt-4 inline-flex items-center gap-1.5 rounded-full bg-warning-background px-3.5 py-1.5 text-sm font-bold text-warning-text"
						style:--delay="650ms"
					>
						<Flame class="flame-lit size-4" style="--delay: 800ms" aria-hidden="true" />
						{streakDays === 1 ? 'Day 1 of a new streak' : `${streakDays}-day streak`}
					</p>
				{/if}
			</div>

			{#if milestone !== null || earned.length > 0}
				<ul class="stagger flex flex-col gap-2.5" style:--stagger-start="650ms">
					{#if milestone !== null}
						{@const next = nextMilestone(milestone)}
						<li
							class="flex items-center gap-4 rounded-[24px] border border-card-stroke bg-card-bg p-4"
						>
							<span class="pop-in shrink-0" style:--delay="800ms">
								<BadgeArt id="streak_{milestone}" size={72} />
							</span>
							<div class="min-w-0 leading-tight">
								<p class="text-sm font-semibold text-warning-text">{milestone}-day streak</p>
								<p class="mt-0.5 text-xl font-bold text-emphasis">{milestoneTitle(milestone)}</p>
								{#if next !== null}
									<p class="mt-0.5 text-sm text-darker-subtitle">Next: {next} days</p>
								{/if}
							</div>
						</li>
					{/if}
					{#each earned as badge, i (badge.id)}
						<li
							class="flex items-center gap-4 rounded-[24px] border border-card-stroke bg-card-bg p-4"
							style:--i={i + 1}
						>
							<span class="pop-in shrink-0" style:--delay="{900 + i * 120}ms">
								<BadgeArt id={badge.id} size={72} />
							</span>
							<div class="min-w-0 leading-tight">
								<p class="text-sm font-semibold text-darker-subtitle">New achievement</p>
								<p class="mt-0.5 text-xl font-bold text-emphasis">{badge.name}</p>
								<p class="mt-0.5 text-sm text-darker-subtitle">{badge.description}</p>
							</div>
						</li>
					{/each}
				</ul>
			{/if}

			{#if story !== null}
				<StoryCard
					{story}
					onOpen={() => {
						hideStoryAd();
						track('lingofable_card_opened', { placement: 'ios-summary' });
					}}
					onNever={() => {
						hapticTap();
						declineLingofable();
						track('lingofable_card_hidden', { placement: 'ios-summary' });
						story = null;
					}}
				/>
			{/if}

			{#if misses.length > 0}
				<section aria-labelledby="misses-heading" class="rise-in" style:--delay="250ms">
					<h2 id="misses-heading" class="px-1 text-sm font-semibold text-darker-subtitle">
						These will come back sooner
					</h2>
					<ul
						class="mt-2 divide-y divide-card-stroke rounded-[24px] border border-card-stroke bg-card-bg"
					>
						{#each misses as q (retryKey(q))}
							<li class="flex items-center gap-3 px-4 py-3">
								<span
									class="case-dot size-7 text-sm"
									style:background-color={CASE_HEX[q.case]}
									aria-hidden="true"
								>
									{CASE_NUMBER[q.case]}
								</span>
								<div class="min-w-0 flex-1 leading-tight">
									<p class="text-base font-bold text-emphasis" lang="cs">{formOf(q)}</p>
									<p class="truncate text-sm text-darker-subtitle">
										<span lang="cs">{q.word.lemma}</span> · {CASE_LABELS[q.case]}
										{q.number === 'sg' ? 'singular' : 'plural'}
									</p>
								</div>
							</li>
						{/each}
					</ul>
				</section>
			{/if}

			{#if askAboutReminder && reminderAnswer !== 'asking'}
				<p class="px-1 text-center text-sm text-darker-subtitle" aria-live="polite">
					{#if reminderAnswer === 'set'}
						Reminder set for {clockTime(reminderTime)} each day.
					{:else if reminderAnswer === 'refused'}
						Notifications are off. Allow them for Skloňuj in the Settings app.
					{:else}
						No reminder. Turn one on in Settings any time.
					{/if}
				</p>
			{/if}
		</div>

		<div class="app-footer">
			{#if askAboutReminder && reminderAnswer === 'asking'}
				<!-- The one moment the habit can be offered: the review is done and
				     went somewhere. Asked once, where the thumb already is. -->
				<div class="mb-3 flex items-center gap-3 px-1">
					<Bell class="size-5 shrink-0 text-emphasis" aria-hidden="true" />
					<p class="flex-1 text-base font-semibold leading-tight text-emphasis">
						Same time tomorrow?
						<span class="block text-sm font-normal text-darker-subtitle">
							One reminder a day.
						</span>
					</p>
					<label class="shrink-0">
						<span class="sr-only">Reminder time</span>
						<input
							type="time"
							bind:value={reminderTime}
							class="h-11 rounded-xl bg-shaded-background px-3 font-semibold text-emphasis"
						/>
					</label>
				</div>
				<button
					type="button"
					onclick={() => {
						hapticTap();
						void acceptReminder();
					}}
					class="pressable h-14 w-full rounded-2xl bg-emphasis text-lg font-semibold text-text-inverted"
				>
					Remind me
				</button>
				<button
					type="button"
					onclick={declineReminder}
					class="pressable mt-1 h-12 w-full rounded-2xl text-base font-semibold text-darker-subtitle"
				>
					Not now
				</button>
			{:else}
				<button
					type="button"
					onclick={leave}
					class="pressable h-14 w-full rounded-2xl bg-emphasis text-lg font-semibold text-text-inverted"
				>
					Done
				</button>
				<button
					type="button"
					onclick={keepGoing}
					class="pressable mt-1 h-12 w-full rounded-2xl text-base font-semibold text-darker-subtitle"
				>
					Keep going
				</button>
			{/if}
		</div>
	</main>
{:else if intro}
	<IntroCards onDone={introDone} />
{:else}
	<main class="app-screen">
		<header class="flex items-center gap-3">
			<button
				type="button"
				onclick={askToLeave}
				aria-label="End review"
				class="pressable -ml-2.5 flex size-11 shrink-0 items-center justify-center rounded-full text-darker-subtitle active:bg-icon-hover"
			>
				<X class="size-6" aria-hidden="true" />
			</button>
			<div
				class="h-2 flex-1 overflow-hidden rounded-full bg-shaded-background"
				role="progressbar"
				aria-label="Review progress"
				aria-valuemin={0}
				aria-valuemax={session.total}
				aria-valuenow={done}
			>
				<div
					class="h-full origin-left rounded-full bg-emphasis transition-transform duration-500 ease-[cubic-bezier(0.23,1,0.32,1)]"
					style:transform="scaleX({done / session.total})"
				></div>
			</div>
			<!-- A run of right answers earns a small flame that grows with it. -->
			<span class="flex w-11 items-center justify-end">
				{#if run >= 2}
					{#key run}
						<span
							class="pop-in inline-flex items-center gap-0.5 text-sm font-bold tabular-nums text-warning-text"
							aria-label="{run} right in a row"
						>
							<Flame class="size-4" aria-hidden="true" />{run}
						</span>
					{/key}
				{:else}
					<span class="text-sm font-semibold tabular-nums text-darker-subtitle">
						{Math.min(
							done + (result === null && current?.retry !== true ? 1 : 0),
							session.total
						)}/{session.total}
					</span>
				{/if}
			</span>
		</header>

		{#if current}
			<ReviewQuestion
				question={current.question}
				{result}
				retry={current.retry}
				cases={session.rules.cases}
				{paradigmNotes}
				held={sheet !== null}
				behind={Math.max(0, session.total - done - (result === null ? 1 : 0))}
				onAnswer={handleAnswer}
				onContinue={advance}
				onSpeak={canSpeak ? speakCzech : null}
				onShowForms={() => {
					hapticTap();
					sheet = 'forms';
				}}
			/>
		{/if}
	</main>

	{#if sheet === 'forms' && current}
		<FormsSheet
			word={current.question.word}
			case_={current.question.case}
			number={current.question.number}
			onClose={() => (sheet = null)}
		/>
	{:else if sheet === 'leave'}
		<Sheet title="End this review?" onClose={() => (sheet = null)}>
			<p class="mt-1 text-base text-darker-subtitle">
				Your {done === 1 ? 'answer is' : `${done} answers are`} saved.
			</p>
			<button
				type="button"
				onclick={() => (sheet = null)}
				class="pressable mt-5 h-14 w-full rounded-2xl bg-emphasis text-lg font-semibold text-text-inverted"
			>
				Keep going
			</button>
			<button
				type="button"
				onclick={leave}
				class="pressable mt-1 h-12 w-full rounded-2xl text-base font-semibold text-negative-stroke"
			>
				End review
			</button>
		</Sheet>
	{/if}
{/if}
