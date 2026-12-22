<script lang="ts">
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import X from '@lucide/svelte/icons/x';
	import '$lib/lingofable/theme.css';
	import leafRead from '$lib/lingofable/leaf-read.webp';
	import { lingofableBrowseUrl } from '$lib/lingofable/links';
	import type { Difficulty } from '$lib/types';

	/**
	 * The permanent Lingofable placement: one quiet line under the drill, for
	 * the learners who never answer enough in a visit to meet the story card.
	 * It takes no question's place and nothing moves when it is there.
	 */
	let {
		level,
		onOpen,
		onClose
	}: {
		/** The level being practised; the link opens Lingofable's library at it. */
		level: Difficulty;
		/** The learner followed the link. */
		onOpen: () => void;
		/** The close button: do not show Lingofable on this device again. */
		onClose: () => void;
	} = $props();
</script>

<aside
	class="lf-theme lf-strip relative flex items-center gap-3 rounded-2xl border py-2 pr-1.5 pl-3 sm:pl-4"
	aria-label="Lingofable, by the maker of Skloňuj"
	data-testid="lingofable-strip"
>
	<img
		src={leafRead}
		alt=""
		width="189"
		height="264"
		class="h-10 w-auto shrink-0"
		loading="lazy"
		draggable="false"
	/>
	<p class="min-w-0 flex-1 text-sm leading-snug">
		<span class="lf-soft block text-xs">By the maker of Skloňuj</span>
		<!-- The link's hit area is the whole strip; the close button sits above it. -->
		<!-- eslint-disable svelte/no-navigation-without-resolve -- an external link, built by lingofableBrowseUrl -->
		<a
			href={lingofableBrowseUrl(level, 'practice-strip')}
			target="_blank"
			rel="noopener"
			onclick={onOpen}
			class="lf-link font-semibold after:absolute after:inset-0 after:rounded-2xl"
			data-testid="lingofable-strip-open"
		>
			Read Czech stories at your level on Lingofable<ArrowUpRight
				class="ml-1 inline size-3.5 align-[-2px]"
				aria-hidden="true"
			/>
		</a>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</p>
	<button
		type="button"
		onclick={onClose}
		class="lf-close relative z-10 grid size-10 shrink-0 place-items-center rounded-full"
		aria-label="Don't show Lingofable again"
		data-testid="lingofable-strip-close"
	>
		<X class="size-4" aria-hidden="true" />
	</button>
</aside>

<style>
	.lf-strip {
		background-color: var(--lf-paper);
		border-color: var(--lf-tan);
		transition: border-color 150ms ease;
	}
	.lf-soft {
		color: var(--lf-soft);
	}
	.lf-link {
		color: var(--lf-ink);
	}
	.lf-close {
		color: var(--lf-soft);
		transition:
			background-color 150ms ease,
			transform 100ms cubic-bezier(0.23, 1, 0.32, 1);
	}
	.lf-close:active {
		transform: scale(0.94);
	}
	@media (hover: hover) and (pointer: fine) {
		.lf-strip:hover {
			border-color: var(--lf-tan-edge);
		}
		.lf-close:hover {
			background-color: var(--lf-tan);
		}
	}

	/* The link's outline is drawn round the whole strip, where its hit area is. */
	.lf-link:focus-visible {
		outline: none;
	}
	.lf-link:focus-visible::after {
		outline: 2px solid var(--lf-brown);
		outline-offset: 2px;
	}
	.lf-close:focus-visible {
		outline: 2px solid var(--lf-brown);
		outline-offset: 0;
	}

	@media (prefers-reduced-motion: reduce) {
		.lf-strip,
		.lf-close {
			transition: none;
		}
		.lf-close:active {
			transform: none;
		}
	}
</style>
