<script lang="ts">
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import leafRead from '$lib/lingofable/leaf-read.webp';
	import { lingofableBrowseUrl } from '$lib/lingofable/links';
	import { bareWord, type LingofableStory, type StoryWord } from '$lib/lingofable/stories';

	let {
		story,
		onKeep,
		onOpen,
		onNever,
		onEngage
	}: {
		story: LingofableStory;
		/** "Keep practising" (also Enter and Escape): back to the drill. */
		onKeep: () => void;
		/** The learner followed the link to Lingofable's stories at this level. */
		onOpen: () => void;
		/** "Don't show this again". */
		onNever: () => void;
		/** A tap on a word of the story. */
		onEngage: () => void;
	} = $props();

	// Between the words of the story, which are buttons: a real space, so the
	// line wraps and reads aloud as a sentence.
	const SPACE = ' ';

	let selected = $state<number | null>(null);
	let picked = $derived(selected === null ? null : (story.words[selected] ?? null));

	// "Keep practising" takes focus, so Enter carries on as it does on a question.
	function focusOnMount(node: HTMLButtonElement) {
		node.focus({ preventScroll: true });
	}

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			e.preventDefault();
			onKeep();
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<svelte:head>
	<!-- Lingofable's own typeface, fetched only when the card is on screen. -->
	<link
		rel="stylesheet"
		href="https://fonts.googleapis.com/css2?family=IBM+Plex+Serif:wght@500;600&display=swap"
	/>
</svelte:head>

{#snippet wordButton(word: StoryWord, i: number)}
	<button
		type="button"
		class="lf-word"
		class:lf-word-new={word.likelyNew === true}
		class:lf-word-on={selected === i}
		aria-pressed={selected === i}
		onclick={() => {
			selected = i;
			onEngage();
		}}>{word.text}</button
	>
{/snippet}

<section
	class="lf drill-fade-enter w-full rounded-[24px] border-2 p-5 sm:rounded-[40px] sm:p-8"
	aria-labelledby="lingofable-card-title"
	data-testid="lingofable-story-card"
>
	<div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
		<span class="lf-serif lf-ink text-lg font-semibold">Lingofable</span>
		<span class="lf-pill rounded-full px-2.5 py-1 text-xs font-semibold"
			>By the maker of Skloňuj</span
		>
	</div>

	<!-- Headline and pitch, with Lingofable's reading leaf beside them: next to the
	     headline on a phone, beside the whole block from `sm` up. -->
	<div class="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 sm:gap-x-6">
		<h2
			id="lingofable-card-title"
			class="lf-serif lf-ink self-center text-2xl font-semibold leading-tight sm:self-auto sm:text-[28px]"
		>
			Learn Czech through stories
		</h2>
		<img
			src={leafRead}
			alt=""
			width="189"
			height="264"
			class="h-[72px] w-auto self-end sm:row-span-2 sm:mr-4 sm:h-[116px] sm:self-center"
			draggable="false"
		/>
		<p class="lf-soft col-span-2 mt-2 text-sm leading-relaxed sm:col-span-1 sm:text-base">
			I also created an app called <strong class="lf-ink font-semibold">Lingofable</strong> where
			you learn through reading
			<strong class="lf-ink font-semibold">interesting stories at your level</strong>. As you read
			everything from r/AmITheJerk-style posts to dystopian sci-fi, you'll automatically
			<strong class="lf-ink font-semibold">pick up new Czech words</strong>.
		</p>
	</div>

	<div class="lf-panel mt-4 overflow-hidden rounded-2xl">
		<div class="p-4 sm:p-5">
			<p class="lf-soft text-xs">
				{story.czechTitle} · {story.level}
			</p>
			<p class="lf-serif lf-ink mt-2 text-lg leading-[1.9] sm:text-xl sm:leading-[1.9]" lang="cs">
				{#each story.words as word, i (i)}
					{#if i < story.words.length - 1}
						{@render wordButton(word, i)}{SPACE}
					{:else}
						<!-- The last word keeps the "…" beside it, so the dots never wrap alone. -->
						<span class="whitespace-nowrap"
							>{@render wordButton(word, i)}<span class="lf-soft" aria-hidden="true">{SPACE}…</span
							></span
						>
					{/if}
				{/each}
			</p>
		</div>
		<!-- The tapped word's meaning, in a strip of its own under the story. -->
		<p class="lf-gloss lf-soft min-h-11 px-4 py-3 text-sm sm:px-5" aria-live="polite">
			{#if picked}
				<span class="lf-serif lf-ink font-semibold" lang="cs">{bareWord(picked.text)}</span>
				<span class="lf-ink">· {picked.meaning}</span>
			{:else}
				Tap any word to see what it means.
			{/if}
		</p>
	</div>

	<!-- Side by side when both labels fit on one line; stacked, full width, when they
	     do not (a very narrow phone, or larger text). -->
	<div class="mt-5 flex flex-wrap gap-2">
		<button
			type="button"
			use:focusOnMount
			onclick={onKeep}
			class="lf-btn flex-1 px-3 py-3 text-sm font-semibold whitespace-nowrap sm:px-4"
			data-testid="lingofable-keep"
		>
			Keep practising
		</button>
		<!-- eslint-disable svelte/no-navigation-without-resolve -- an external link, built by lingofableBrowseUrl -->
		<a
			href={lingofableBrowseUrl(story.level, 'drill-card')}
			target="_blank"
			rel="noopener"
			onclick={onOpen}
			class="lf-btn lf-btn-primary flex flex-[1.2] items-center justify-center gap-1.5 px-3 py-3 text-sm font-semibold whitespace-nowrap sm:px-4"
			data-testid="lingofable-open"
		>
			Browse {story.level} stories
			<ArrowUpRight class="size-4 max-[379px]:hidden" aria-hidden="true" />
		</a>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</div>

	<div class="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs">
		<p class="lf-soft">Available on iOS and web.</p>
		<button
			type="button"
			onclick={onNever}
			class="lf-never -mx-1 min-h-9 px-1 underline underline-offset-2"
			data-testid="lingofable-never"
		>
			Don't show this again
		</button>
	</div>
</section>

<style>
	/* Lingofable's own tokens (its web app is light only; the dark set is ours). */
	.lf {
		--lf-paper: #f6f1ea;
		--lf-panel: #ffffff;
		--lf-tan: #e9ddc9;
		--lf-tan-edge: #cbb48d;
		--lf-ink: #413636;
		/* Darker than Lingofable's dim grey (#777676), which is too faint on cream. */
		--lf-soft: #625957;
		--lf-brown: #764f27;
		--lf-brown-edge: #553718;
		--lf-on-brown: #ffffff;
		background-color: var(--lf-paper);
		border-color: var(--lf-tan);
	}
	:global(.dark) .lf {
		--lf-paper: #2a211a;
		--lf-panel: #201913;
		--lf-tan: #4a3a2a;
		--lf-tan-edge: #6b563f;
		--lf-ink: #f2e9da;
		--lf-soft: #c2b5a3;
		--lf-brown: #d9b98c;
		--lf-brown-edge: #a98557;
		--lf-on-brown: #2a211a;
	}

	.lf-serif {
		font-family: 'IBM Plex Serif', Georgia, 'Times New Roman', serif;
	}
	.lf-ink {
		color: var(--lf-ink);
	}
	.lf-soft {
		color: var(--lf-soft);
	}
	/* Lingofable's tag: a white pill with the paper edge, dark text. */
	.lf-pill {
		background-color: var(--lf-panel);
		border: 1px solid var(--lf-tan);
		border-bottom: 2px solid var(--lf-tan-edge);
		color: var(--lf-ink);
	}
	/* Lingofable's "paper edge": a hairline with a heavier bottom. */
	.lf-panel {
		background-color: var(--lf-panel);
		border: 1px solid var(--lf-tan);
		border-bottom: 2.5px solid var(--lf-tan-edge);
	}

	.lf-gloss {
		background-color: var(--lf-paper);
		border-top: 1px solid var(--lf-tan);
	}

	/* Every word in the story can be tapped, as in Lingofable's reader. */
	.lf-word {
		border-radius: 6px;
		padding: 1px 3px;
		margin: 0 -3px;
		color: inherit;
		transition: background-color 150ms ease;
	}
	/* Only a word likely to be new at this level is underlined. */
	.lf-word-new {
		text-decoration: underline dotted 2px var(--lf-tan-edge);
		text-underline-offset: 6px;
	}
	.lf-word-on {
		background-color: var(--lf-tan);
	}
	@media (hover: hover) and (pointer: fine) {
		.lf-word:hover {
			background-color: var(--lf-tan);
		}
	}

	/* Lingofable's buttons: flat, with a heavier bottom edge that sinks on press. */
	.lf-btn {
		border-radius: 12px;
		border: 1px solid var(--lf-tan);
		border-bottom: 2.5px solid var(--lf-tan-edge);
		background-color: var(--lf-panel);
		color: var(--lf-brown);
		transition:
			transform 100ms cubic-bezier(0.23, 1, 0.32, 1),
			filter 150ms cubic-bezier(0.23, 1, 0.32, 1);
	}
	.lf-btn-primary {
		border-color: var(--lf-brown);
		border-bottom-color: var(--lf-brown-edge);
		background-color: var(--lf-brown);
		color: var(--lf-on-brown);
	}
	.lf-btn:active {
		transform: translateY(1.5px) scale(0.98);
	}
	@media (hover: hover) and (pointer: fine) {
		.lf-btn:hover {
			filter: brightness(0.94);
		}
	}
	.lf-never {
		color: var(--lf-soft);
	}

	.lf :is(button, a):focus-visible {
		outline: 2px solid var(--lf-brown);
		outline-offset: 2px;
	}

	@media (prefers-reduced-motion: reduce) {
		.lf-btn,
		.lf-word {
			transition: none;
		}
		.lf-btn:active {
			transform: translateY(1.5px);
		}
	}
</style>
