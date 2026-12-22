<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import X from '@lucide/svelte/icons/x';
	import Eye from '@lucide/svelte/icons/eye';
	import Lightbulb from '@lucide/svelte/icons/lightbulb';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { Case, DrillQuestion, DrillResult, Paradigm } from '$lib/types';
	import { CASE_HEX, CASE_LABELS, CASE_NUMBER } from '$lib/types';
	import { loadWordBank } from '$lib/engine/drill';
	import { drillHints, findTrigger } from '$lib/utils/drill-hints';
	import { dealIn, throwOff } from '$mobile/card-motion';
	import { hapticResult, hapticTap } from '$mobile/native';
	import {
		acceptedForms,
		baseForm,
		caseChoices,
		sentenceParts,
		targetForm,
		verdictFor,
		whyLines,
		type Tone,
		type WhyLine
	} from '$mobile/question-view';
	import CaseAnswerOption from '$lib/components/ui/CaseAnswerOption.svelte';

	/**
	 * One review question, laid out for a phone held in one hand. The question
	 * and its feedback scroll in the space above; the answer field and the
	 * button sit in a dock on top of the keyboard, which stays up
	 * from one typed question to the next. This component is not re-created
	 * between questions: the same field keeps the focus.
	 *
	 * The question is a card on a small stack. Moving on throws the card off to
	 * the side it earned (right for a correct answer, left for one that will
	 * come back) while the next one rises from the stack.
	 */
	let {
		question,
		result,
		retry,
		cases,
		paradigmNotes,
		held,
		behind,
		onAnswer,
		onContinue,
		onSpeak,
		onShowForms
	}: {
		question: DrillQuestion;
		result: DrillResult | null;
		/** A re-ask of a question missed earlier in this review. */
		retry: boolean;
		/** The cases at the learner's level, for "which case?" choices. */
		cases: Case[];
		paradigmNotes: Record<string, string> | null;
		/** Something covers the screen (a sheet): let go of the keyboard. */
		held: boolean;
		/** Cards still waiting behind this one; the stack shows up to two. */
		behind: number;
		/** Grades the answer; null when the question could not be graded. */
		onAnswer: (answer: string, hinted: boolean) => DrillResult | null;
		onContinue: () => void;
		onSpeak: ((text: string) => void) | null;
		onShowForms: () => void;
	} = $props();

	/** A double tap on the return key must not skip the feedback unread. */
	const READ_GUARD_MS = 350;

	let typed = $state('');
	let hintsShown = $state(0);
	let answeredAt = 0;
	/** The field shakes once on a wrong answer; a skip is not a mistake. */
	let shaken = $state(false);
	/** Which way the card leaves: 1 right (got it), -1 left (it comes back). */
	let exitSide = $state(1);

	let input: HTMLInputElement | undefined = $state(undefined);
	let scroller: HTMLDivElement | undefined = $state(undefined);

	function modelWord(paradigm: Paradigm) {
		return loadWordBank().find((word) => word.lemma === paradigm);
	}

	let isChoice = $derived(question.drillType === 'case_identification');
	let isSentence = $derived(question.drillType !== 'form_production');
	let hints = $derived(drillHints(question, modelWord));
	let openHints = $derived(result === null ? hints.slice(0, hintsShown) : []);
	let parts = $derived(sentenceParts(question));
	let cueShown = $derived(
		result !== null || openHints.some((hint) => hint.kind === 'clue' || hint.kind === 'case')
	);
	let cue = $derived(cueShown ? findTrigger(parts.before, question.template.trigger) : null);
	let target = $derived(targetForm(question));
	let base = $derived(baseForm(question));
	let verdict = $derived(result === null ? null : verdictFor(result));
	let why = $derived(whyLines(question, paradigmNotes));
	let choices = $derived(isChoice ? caseChoices(question, cases) : []);
	let locked = $derived(result?.correct === true);
	/** After a miss the field is for typing the right form once, to feel it. */
	let retyped = $derived(
		result !== null &&
			!result.correct &&
			acceptedForms(question).includes(typed.trim().toLowerCase())
	);
	let wrote = $derived(result === null ? '' : result.userAnswer.trim());
	/**
	 * With the keyboard up there is room for the question or for its feedback,
	 * not both: once a typed question is answered, the finished sentence stays
	 * and the rest of the prompt gives way to the explanation.
	 */
	let compact = $derived(result !== null && !isChoice);

	const TONE_STYLE: Record<Tone, { box: string; title: string; badge: string }> = {
		correct: {
			box: 'bg-positive-background',
			title: 'text-emphasis',
			badge: 'bg-positive-stroke text-text-inverted'
		},
		almost: {
			box: 'bg-warning-background',
			title: 'text-warning-text',
			badge: 'bg-warning-text text-text-inverted'
		},
		wrong: {
			box: 'bg-negative-background',
			title: 'text-negative-stroke',
			badge: 'bg-negative-stroke text-text-inverted'
		},
		skipped: {
			box: 'bg-page-background',
			title: 'text-emphasis',
			badge: 'bg-darker-subtitle text-text-inverted'
		}
	};

	// The keyboard follows the question: up for a typed one, down for a choice
	// or while a sheet is open.
	$effect(() => {
		if (held) input?.blur();
		else if (!isChoice) input?.focus();
	});

	// A new question starts at the top.
	$effect(() => {
		if (question) scroller?.scrollTo({ top: 0 });
	});

	$effect(() => {
		if (retyped) hapticResult(true);
	});

	function answer(value: string): void {
		if (result !== null) return;
		const graded = onAnswer(value, hintsShown > 0);
		answeredAt = performance.now();
		hintsShown = 0;
		scroller?.scrollTo({ top: 0 });
		typed = graded?.correct === true ? (graded.matchedForm ?? value.trim()) : '';
		shaken = graded !== null && !graded.correct && graded.skipped !== true;
	}

	function proceed(): void {
		if (performance.now() - answeredAt < READ_GUARD_MS) return;
		exitSide = result?.correct === true ? 1 : -1;
		typed = '';
		shaken = false;
		onContinue();
	}

	function showHint(): void {
		if (hintsShown >= hints.length) return;
		hapticTap();
		hintsShown++;
	}

	function submit(): void {
		if (result !== null) {
			proceed();
			return;
		}
		// The return key on an empty field is "I'm stuck", never a skip by accident.
		if (typed.trim() === '') showHint();
		else answer(typed);
	}

	function onKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Enter') return;
		event.preventDefault();
		if (!event.repeat) submit();
	}

	function onFormSubmit(event: SubmitEvent): void {
		event.preventDefault();
		submit();
		input?.focus();
	}

	function speak(): void {
		onSpeak?.(result === null && !isChoice ? question.word.lemma : target);
	}
</script>

{#snippet whyLine(line: WhyLine)}
	{#if line.label}<span class="mr-1 font-semibold">{line.label}:</span
		>{/if}{#each line.pieces as piece, i (i)}{#if i % 2 === 1}<strong
				class="font-bold text-emphasis">{piece}</strong
			>{:else}{piece}{/if}{/each}
{/snippet}

{#snippet caseDot(case_: Case, size: string)}
	<span class="case-dot {size}" style:background-color={CASE_HEX[case_]} aria-hidden="true"
		>{CASE_NUMBER[case_]}</span
	>
{/snippet}

{#snippet speaker()}
	{#if onSpeak}
		<button
			type="button"
			onclick={speak}
			onpointerdown={(event) => event.preventDefault()}
			aria-label="Listen"
			class="pressable flex size-11 shrink-0 items-center justify-center rounded-full text-darker-subtitle active:bg-icon-hover"
		>
			<Volume2 class="size-5" aria-hidden="true" />
		</button>
	{/if}
{/snippet}

<div bind:this={scroller} class="app-scroll card-well">
	<div class="card-stack rise-in">
		{#if behind >= 2}<span class="card-under card-under-2" aria-hidden="true"></span>{/if}
		{#if behind >= 1}<span class="card-under card-under-1" aria-hidden="true"></span>{/if}
		{#key question}
			<div
				class="card {verdict ? `card-${verdict.tone}` : ''} {result === null && !isChoice
					? 'card-roomy'
					: ''}"
				in:dealIn
				out:throwOff={{ side: exitSide }}
			>
				<section class="text-center" aria-label="Question">
					{#if retry && !compact}
						<p
							class="mb-2 inline-flex items-center gap-1.5 rounded-full bg-shaded-background px-3 py-1 text-sm font-semibold text-darker-subtitle"
						>
							<RotateCcw class="size-3.5" aria-hidden="true" />
							Second try
						</p>
					{/if}

					{#if isChoice}
						<p class="text-sm font-semibold text-darker-subtitle">Which case?</p>
						<p class="mt-4 text-[1.625rem] font-semibold leading-snug text-emphasis" lang="cs">
							{parts.before}<span
								class="mx-0.5 inline-block rounded-xl px-2.5 transition-colors duration-200 {result ===
								null
									? 'bg-emphasis/10 underline decoration-emphasis/40 decoration-dotted decoration-2 underline-offset-[6px]'
									: 'bg-emphasis text-text-inverted'}">{result === null ? base : target}</span
							>{parts.after}
						</p>
						<p class="mt-2 text-base text-darker-subtitle">
							<span lang="cs">{question.word.lemma}</span> · {question.word.translation}
						</p>
					{:else}
						{#if compact}
							<!-- The header has done its job. -->
						{:else if isSentence}
							<p class="text-sm font-semibold text-darker-subtitle">Fill in the blank</p>
						{:else}
							<p
								class="inline-flex items-center gap-1.5 text-sm font-semibold text-darker-subtitle"
							>
								{@render caseDot(question.case, 'size-6 text-xs')}
								<span class="text-emphasis">
									{CASE_LABELS[question.case]}
									{question.number === 'pl' ? 'plural' : 'singular'}
								</span>
								of
							</p>
						{/if}

						{#if !compact}
							<div class="mt-2 flex items-center justify-center gap-1 {onSpeak ? 'pl-11' : ''}">
								<p
									class="font-bold text-emphasis {isSentence
										? 'text-xl'
										: 'text-[2rem] leading-tight'}"
									lang="cs"
								>
									{question.word.lemma}
								</p>
								{@render speaker()}
							</div>
							<p class="-mt-1 text-base text-darker-subtitle">
								{question.word.translation}{#if isSentence && question.number === 'pl'}
									· <span class="font-semibold text-emphasis">plural</span>{/if}
							</p>
						{/if}

						{#if isSentence}
							<p
								class="font-semibold leading-snug text-emphasis {compact
									? 'text-xl'
									: 'mt-4 text-[1.625rem]'}"
								lang="cs"
							>
								{#if cue}{parts.before.slice(0, cue.start)}<span class="border-b-2 border-emphasis"
										>{parts.before.slice(cue.start, cue.end)}</span
									>{parts.before.slice(cue.end)}{:else}{parts.before}{/if}<span
									class="mx-1 inline-block min-w-16 max-w-full border-b-2 px-1 align-bottom [overflow-wrap:anywhere] {result ===
									null
										? 'border-dashed border-text-subtitle text-darker-subtitle'
										: 'border-positive-stroke'}"
									>{#if result !== null}{target}{:else if typed.trim() !== ''}{typed}{:else}&nbsp;{/if}</span
								>{parts.after}
							</p>
						{/if}
					{/if}
				</section>

				{#if openHints.length > 0}
					<ul
						class="mt-4 flex flex-col gap-1.5 rounded-2xl bg-shaded-background px-4 py-3 text-[0.9375rem] text-text-default"
						aria-live="polite"
					>
						{#each openHints as hint, i (i)}
							<li>
								{#if hint.kind === 'clue'}
									<span class="font-semibold text-emphasis">Clue:</span> {hint.text}
								{:else if hint.kind === 'case'}
									<span class="font-semibold text-emphasis">
										Needs the {CASE_LABELS[hint.case].toLowerCase()}{hint.plural ? ' plural' : ''}
									</span>
									{#if hint.clue}· {hint.clue}{/if}
								{:else if hint.kind === 'like'}
									<span class="font-semibold text-emphasis">Declines like</span>
									<span lang="cs">{hint.model} → {hint.form}</span>
								{:else}
									<span class="font-semibold text-emphasis">Starts with</span>
									<span lang="cs">{hint.prefix}…</span>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}

				{#if result === null}
					<!-- A typed question keeps its helpers by the answer field, under
					     the thumb; a choice has no field, so its hint stays here. -->
					{#if isChoice && hintsShown < hints.length}
						<div class="mt-3 flex items-center justify-center">
							<button
								type="button"
								onclick={showHint}
								class="pressable flex h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold text-darker-subtitle active:bg-icon-hover"
							>
								<Lightbulb class="size-4" aria-hidden="true" />
								{hintsShown === 0 ? 'Hint' : 'Another hint'}
							</button>
						</div>
					{/if}
				{:else if verdict}
					{@const style = TONE_STYLE[verdict.tone]}
					<section class="feedback-enter mt-5 rounded-[20px] p-4 {style.box}" aria-live="polite">
						<!-- A shown answer needs no verdict: the answer is the message. -->
						{#if verdict.tone !== 'skipped'}
							<div class="flex items-center gap-2.5">
								<span
									class="pop-in flex size-6 shrink-0 items-center justify-center rounded-full {style.badge}"
									style:--delay="80ms"
								>
									{#if verdict.tone === 'correct' || verdict.tone === 'almost'}
										<Check class="size-4" strokeWidth={3} aria-hidden="true" />
									{:else if verdict.tone === 'wrong'}
										<X class="size-4" strokeWidth={3} aria-hidden="true" />
									{:else}
										<Lightbulb class="size-3.5" aria-hidden="true" />
									{/if}
								</span>
								<h2 class="text-lg font-bold leading-tight {style.title}">{verdict.title}</h2>
							</div>
						{/if}
						{#if verdict.detail}
							<p class="mt-1.5 text-[0.9375rem] leading-snug text-text-default">{verdict.detail}</p>
						{/if}

						{#if !isChoice}
							<div class="flex items-center gap-1 {verdict.tone === 'skipped' ? '' : 'mt-2'}">
								<p class="flex flex-wrap items-baseline gap-x-2" lang="cs">
									{#if base !== target}
										<span class="text-base text-text-default">{base} →</span>
									{/if}
									<span class="text-2xl font-bold text-emphasis">{target}</span>
								</p>
								{@render speaker()}
							</div>
							{#if !result.correct && wrote !== '' && verdict.detail?.includes(wrote) !== true}
								<p class="text-sm text-text-default">
									You wrote <span class="font-semibold line-through" lang="cs">{wrote}</span>
								</p>
							{/if}
						{/if}

						<div class="mt-3 border-t border-emphasis/10 pt-3">
							<p class="flex items-center gap-1.5 text-sm font-semibold text-emphasis">
								{@render caseDot(question.case, 'size-6 text-xs')}
								{CASE_LABELS[question.case]}
								{question.number === 'pl' ? 'plural' : 'singular'}
							</p>
							{#each why.rule.slice(0, 1) as line, i (i)}
								<p class="mt-1.5 text-[0.9375rem] leading-snug text-text-default">
									{@render whyLine(line)}
								</p>
							{/each}
							<!-- A right answer needs the reason, not the lesson. -->
							{#if !result.correct || result.hinted}
								{#each why.note.slice(0, 2) as line, i (i)}
									<p class="mt-1.5 text-sm leading-snug text-text-default">
										{@render whyLine(line)}
									</p>
								{/each}
							{/if}
						</div>

						<button
							type="button"
							onclick={onShowForms}
							class="pressable -mx-1 mt-2 flex h-11 items-center gap-0.5 rounded-xl px-1 text-sm font-semibold text-emphasis active:bg-icon-hover"
						>
							All forms of <span lang="cs" class="ml-1">{question.word.lemma}</span>
							<ChevronRight class="size-4" aria-hidden="true" />
						</button>
					</section>
				{/if}
			</div>
		{/key}
	</div>

	{#if isChoice}
		<!-- The answers sit right under the card, each a full-width row of the
		     website's own case pill; two columns once there are many. -->
		<div
			class="choice-grid mt-5 {choices.length > 4 ? 'choice-grid-two' : ''}"
			role="group"
			aria-label="Choose the case"
		>
			{#each choices as choice (choice)}
				{@const right = result !== null && choice === question.case}
				{@const picked = result !== null && result.userAnswer === choice}
				<span class={picked && !right ? 'shake' : ''}>
					<CaseAnswerOption
						case_={choice}
						disabled={result !== null}
						correct={right}
						incorrect={picked && !right}
						dimmed={result !== null && !right && !picked}
						onclick={() => answer(choice)}
					/>
				</span>
			{/each}
		</div>
	{/if}
</div>

{#if isChoice}
	{#if result !== null}
		<div class="app-footer">
			<button
				type="button"
				onclick={proceed}
				class="pressable feedback-enter h-14 w-full rounded-2xl bg-emphasis text-lg font-semibold text-text-inverted"
			>
				Next
			</button>
		</div>
	{/if}
{:else}
	<form class="app-footer" onsubmit={onFormSubmit} novalidate>
		{#if result === null}
			<!-- The two ways out of being stuck: a pair of soft chips resting on
			     the field, so they read as part of answering. -->
			<div class="mb-2.5 flex items-center gap-2">
				{#if hintsShown < hints.length}
					<button
						type="button"
						onclick={showHint}
						onpointerdown={(event) => event.preventDefault()}
						class="helper-chip pressable"
					>
						<Lightbulb class="size-4" aria-hidden="true" />
						{hintsShown === 0 ? 'Hint' : 'Another hint'}
					</button>
				{/if}
				<button
					type="button"
					onclick={() => answer('__skip__')}
					onpointerdown={(event) => event.preventDefault()}
					class="helper-chip pressable"
				>
					<Eye class="size-4" aria-hidden="true" />
					Show answer
				</button>
			</div>
		{/if}
		<div class="flex items-stretch gap-2.5">
			<div class="relative min-w-0 flex-1 {shaken && !isChoice ? 'shake' : ''}">
				<label for="review-answer" class="sr-only">
					{result === null ? 'Your answer' : 'Type the correct form'}
				</label>
				<input
					id="review-answer"
					bind:this={input}
					bind:value={typed}
					onkeydown={onKeydown}
					onbeforeinput={(event) => {
						if (locked) event.preventDefault();
					}}
					type="text"
					lang="cs"
					inputmode="text"
					enterkeyhint={result === null ? 'done' : 'next'}
					autocomplete="off"
					autocapitalize="none"
					autocorrect="off"
					spellcheck="false"
					placeholder={result === null ? 'Your answer' : locked ? '' : `Now type ${target}`}
					class="h-14 w-full rounded-2xl border-2 bg-card-bg px-4 text-xl font-semibold text-emphasis outline-none placeholder:font-normal placeholder:text-text-subtitle {locked ||
					retyped
						? 'border-positive-stroke pr-12'
						: result === null
							? 'border-emphasis'
							: 'border-card-stroke'}"
				/>
				{#if locked || retyped}
					<span
						class="pop-in absolute right-3.5 top-1/2 -mt-3 flex size-6 items-center justify-center rounded-full bg-positive-stroke text-text-inverted"
					>
						<Check class="size-4" strokeWidth={3} aria-hidden="true" />
					</span>
				{/if}
			</div>
			<button
				type="submit"
				onpointerdown={(event) => event.preventDefault()}
				class="pressable h-14 shrink-0 rounded-2xl px-6 text-lg font-semibold {result === null &&
				typed.trim() === ''
					? 'bg-shaded-background text-darker-subtitle'
					: 'bg-emphasis text-text-inverted'}"
			>
				{result === null ? 'Check' : 'Next'}
			</button>
		</div>
	</form>
{/if}

<style>
	/* A typed question's card ends on the sentence, so it gets even room
	   below it; the helpers that used to pad it now sit by the field. */
	.card-roomy {
		padding-top: 1.5rem;
		padding-bottom: 2rem;
	}

	.helper-chip {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		height: 2.5rem;
		padding: 0 0.875rem;
		border: 1px solid var(--color-card-stroke);
		border-radius: 9999px;
		background: var(--color-card-bg);
		color: var(--color-text-default);
		font-size: 0.875rem;
		font-weight: 600;
	}

	.choice-grid {
		display: grid;
		gap: 0.625rem;
	}
	.choice-grid-two {
		grid-template-columns: 1fr 1fr;
	}
	.choice-grid > span {
		display: block;
	}
	/* The shared pill, grown to a row the thumb cannot miss. */
	.choice-grid :global(.case-answer-option) {
		width: 100%;
		justify-content: center;
		gap: 0.625rem;
		padding: 0.875rem 1rem;
		font-size: 1.125rem;
		font-weight: 600;
	}
	.choice-grid :global(.case-answer-option > span:first-child) {
		width: 1.75rem;
		height: 1.75rem;
		font-size: 0.875rem;
	}
</style>
