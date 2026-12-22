<script lang="ts">
	import type { Snippet } from 'svelte';
	import { cubicIn, cubicOut } from 'svelte/easing';
	import type { TransitionConfig } from 'svelte/transition';

	/**
	 * A bottom sheet: it rises from the edge the thumb rests on, over a dimmed
	 * screen, and a tap outside it closes it. It leaves the way it came, a
	 * little faster: the screen dims out while the panel slides back down.
	 */
	let {
		title,
		onClose,
		children
	}: {
		title: string;
		onClose: () => void;
		children: Snippet;
	} = $props();

	let panel: HTMLDivElement | undefined = $state(undefined);

	function still(): boolean {
		return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	}

	function dim(_node: Element, { leaving }: { leaving: boolean }): TransitionConfig {
		return { duration: leaving ? 220 : 200, css: (t) => `opacity: ${t}` };
	}

	function slide(_node: Element, { leaving }: { leaving: boolean }): TransitionConfig {
		if (still()) return { duration: 150, css: (t) => `opacity: ${t}` };
		return {
			duration: leaving ? 240 : 320,
			// Out of the way quickly at first on the way in; gathering speed on the
			// way out, since it is leaving the screen, not settling on it.
			easing: leaving ? cubicIn : cubicOut,
			css: (_t, u) => `transform: translateY(${u * 100}%)`
		};
	}

	$effect(() => {
		panel?.focus();
	});

	function onKeydown(event: KeyboardEvent): void {
		if (event.key === 'Escape') onClose();
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div class="sheet-layer">
	<button
		type="button"
		class="sheet-backdrop"
		aria-label="Close"
		onclick={onClose}
		in:dim|global={{ leaving: false }}
		out:dim|global={{ leaving: true }}
	></button>
	<div
		bind:this={panel}
		class="sheet-panel"
		role="dialog"
		aria-modal="true"
		aria-label={title}
		tabindex="-1"
		in:slide|global={{ leaving: false }}
		out:slide|global={{ leaving: true }}
	>
		<div class="mx-auto mb-3 h-1 w-9 rounded-full bg-darker-shaded-background"></div>
		<h2 class="text-xl font-bold text-emphasis">{title}</h2>
		{@render children()}
	</div>
</div>

<style>
	.sheet-layer {
		position: fixed;
		inset: 0;
		z-index: 50;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
	}

	.sheet-backdrop {
		position: absolute;
		inset: 0;
		background: rgba(0, 0, 0, 0.4);
	}

	.sheet-panel {
		position: relative;
		box-sizing: border-box;
		width: 100%;
		max-width: 32rem;
		max-height: 86dvh;
		margin: 0 auto;
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: 0.625rem 1.25rem calc(env(safe-area-inset-bottom, 0px) + 1.25rem);
		border-radius: 28px 28px 0 0;
		background: var(--color-card-bg);
		outline: none;
	}
</style>
