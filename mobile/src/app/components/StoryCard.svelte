<script lang="ts">
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import leafRead from '$lib/lingofable/leaf-read.webp';
	import { lingofableBrowseUrl } from '$lib/lingofable/links';
	import { bareWord, type LingofableStory } from '$lib/lingofable/stories';
	import { hapticTap } from '$mobile/native';

	/**
	 * Lingofable's story card on the review summary: the opening of a story at
	 * the learner's level, every word tappable for its meaning, and a link to
	 * the stories. The website's card (`LingofableStoryCard.svelte`) in the
	 * app's proportions, with no web font: the app loads nothing from the
	 * network unasked.
	 */
	let {
		story,
		onOpen,
		onNever
	}: {
		story: LingofableStory;
		/** The learner followed the link to Lingofable's stories. */
		onOpen: () => void;
		/** "Don't show this again". */
		onNever: () => void;
	} = $props();

	// A real space between the words, which are buttons, so the line wraps.
	const SPACE = ' ';

	let selected = $state<number | null>(null);
	let picked = $derived(selected === null ? null : (story.words[selected] ?? null));
</script>

<section class="lf rise-in rounded-[24px] p-4" style:--delay="400ms" aria-labelledby="story-title">
	<div class="flex items-end gap-3">
		<div class="min-w-0 flex-1">
			<p class="lf-soft text-sm font-semibold">By the maker of Skloňuj</p>
			<h2 id="story-title" class="lf-serif lf-ink mt-1 text-2xl font-semibold leading-tight">
				Learn Czech through stories
			</h2>
		</div>
		<img src={leafRead} alt="" width="189" height="264" class="h-16 w-auto" draggable="false" />
	</div>
	<p class="lf-soft mt-2 text-[0.9375rem] leading-snug">
		<strong class="lf-ink font-semibold">Lingofable</strong> is my reading app: stories at your level,
		and the words stick as you read.
	</p>

	<div class="lf-panel mt-3 overflow-hidden rounded-2xl">
		<div class="p-3.5">
			<p class="lf-soft text-sm">{story.czechTitle} · {story.level}</p>
			<p class="lf-serif lf-ink mt-1.5 text-lg leading-[1.85]" lang="cs">
				{#each story.words as word, i (i)}
					{#if i > 0}{SPACE}{/if}<button
						type="button"
						class="lf-word"
						class:lf-word-new={word.likelyNew === true}
						class:lf-word-on={selected === i}
						aria-pressed={selected === i}
						onclick={() => {
							hapticTap();
							selected = i;
						}}>{word.text}</button
					>
				{/each}
			</p>
		</div>
		<p class="lf-gloss lf-soft min-h-11 px-3.5 py-3 text-sm" aria-live="polite">
			{#if picked}
				<span class="lf-serif lf-ink font-semibold" lang="cs">{bareWord(picked.text)}</span>
				<span class="lf-ink">· {picked.meaning}</span>
			{:else}
				Tap any word to see what it means.
			{/if}
		</p>
	</div>

	<!-- eslint-disable svelte/no-navigation-without-resolve -- an external link, built by lingofableBrowseUrl -->
	<a
		href={lingofableBrowseUrl(story.level, 'ios-summary')}
		target="_blank"
		rel="noopener"
		onclick={onOpen}
		class="lf-btn mt-3 flex h-12 items-center justify-center gap-1.5 text-base font-semibold"
	>
		Browse {story.level} stories
		<ArrowUpRight class="size-4" aria-hidden="true" />
	</a>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
	<button type="button" onclick={onNever} class="lf-soft mx-auto mt-1 block h-11 px-3 text-sm">
		Don't show this again
	</button>
</section>

<style>
	/* Lingofable's own tokens, as on the website's card. */
	.lf {
		--lf-paper: #f6f1ea;
		--lf-panel: #ffffff;
		--lf-tan: #e9ddc9;
		--lf-tan-edge: #cbb48d;
		--lf-ink: #413636;
		--lf-soft: #625957;
		--lf-brown: #764f27;
		background-color: var(--lf-paper);
		border: 1px solid var(--lf-tan);
	}
	:global(.dark) .lf {
		--lf-paper: #2a211a;
		--lf-panel: #201913;
		--lf-tan: #4a3a2a;
		--lf-tan-edge: #6b563f;
		--lf-ink: #f2e9da;
		--lf-soft: #c2b5a3;
		--lf-brown: #d9b98c;
	}

	.lf-serif {
		font-family: Georgia, 'Times New Roman', serif;
	}
	.lf-ink {
		color: var(--lf-ink);
	}
	.lf-soft {
		color: var(--lf-soft);
	}
	.lf-panel {
		background-color: var(--lf-panel);
		border: 1px solid var(--lf-tan);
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
		user-select: none;
		-webkit-user-select: none;
	}
	/* Only a word likely to be new at this level is underlined. */
	.lf-word-new {
		text-decoration: underline dotted 2px var(--lf-tan-edge);
		text-underline-offset: 6px;
	}
	.lf-word-on {
		background-color: var(--lf-tan);
	}

	/* Outlined, not filled: Done stays the one filled button on the summary. */
	.lf-btn {
		border-radius: 14px;
		border: 1px solid var(--lf-tan-edge);
		background-color: var(--lf-panel);
		color: var(--lf-brown);
		transition: transform 100ms cubic-bezier(0.23, 1, 0.32, 1);
	}
	.lf-btn:active {
		transform: scale(0.97);
	}

	@media (prefers-reduced-motion: reduce) {
		.lf-btn,
		.lf-word {
			transition: none;
		}
	}
</style>
