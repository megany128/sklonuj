<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import { CASE_HEX, CASE_NUMBER, type Difficulty } from '$lib/types';
	import { progress, setLevel } from '$lib/engine/progress';
	import type { ChapterBook, ChapterSelection } from '$lib/engine/chapter-selection';
	import { track } from '$mobile/analytics';
	import { hapticTap } from '$mobile/native';
	import { LEVEL_CHOICES } from '$mobile/levels';
	import { syncReminders } from '$mobile/reminders';
	import { BOOK_LABELS, chapterChoices } from '$mobile/session';
	import { activeChapter, settings, updateSettings } from '$mobile/settings';
	import Sheet from './Sheet.svelte';

	/**
	 * What to practise, in one place: by level or along a textbook. It is a
	 * switch, not a setting: the last lesson is remembered while the learner is
	 * back on levels. Word types (adjectives, pronouns) get their own section
	 * here when the app drills them.
	 */
	let { onClose }: { onClose: () => void } = $props();

	const BOOKS: ChapterBook[] = ['kzk1', 'kzk2'];
	const ALL_CASES = 7;
	let source = $state<'level' | 'book'>($settings.followBook ? 'book' : 'level');
	let book = $state<ChapterBook>($settings.chapter?.book ?? 'kzk1');
	let chosen = $derived(activeChapter($settings));

	function showSource(next: 'level' | 'book'): void {
		if (source === next) return;
		hapticTap();
		source = next;
		// Flipping back and forth takes effect at once when there is a lesson
		// to go back to; a first visit to Textbook waits for a lesson.
		if (next === 'level' || $settings.chapter !== null) {
			updateSettings({ followBook: next === 'book' });
			track('chapter_changed', { chapter: activeChapter($settings)?.chapter ?? null });
			void syncReminders();
		}
	}

	function chooseLevel(level: Difficulty): void {
		hapticTap();
		setLevel(level);
		updateSettings({ followBook: false });
		track('level_changed', { level });
		void syncReminders();
		onClose();
	}

	function chooseChapter(selection: ChapterSelection): void {
		hapticTap();
		updateSettings({ chapter: selection, followBook: true });
		track('chapter_changed', { chapter: selection.chapter });
		void syncReminders();
		onClose();
	}
</script>

<Sheet title="What to practise" {onClose}>
	<!-- One thumb slides between the two; the labels never move. -->
	<div role="radiogroup" aria-label="Follow" class="switch mt-3">
		<span class="switch-thumb" class:switch-thumb-right={source === 'book'} aria-hidden="true"
		></span>
		<button
			type="button"
			role="radio"
			aria-checked={source === 'level'}
			onclick={() => showSource('level')}
			class="switch-option"
		>
			By level
		</button>
		<button
			type="button"
			role="radio"
			aria-checked={source === 'book'}
			onclick={() => showSource('book')}
			class="switch-option"
		>
			Textbook
		</button>
	</div>

	<!-- Both lists share one fixed-height cell and cross-fade, so the sheet
	     keeps its size whichever is showing. -->
	<div class="panes mt-2">
		<div class="pane" class:pane-hidden={source !== 'level'} inert={source !== 'level'}>
			<ul class="divide-y divide-card-stroke">
				{#each LEVEL_CHOICES as choice (choice.level)}
					<li>
						<button
							type="button"
							onclick={() => chooseLevel(choice.level)}
							class="flex w-full items-center gap-3.5 py-3 text-left active:bg-icon-hover"
						>
							<span class="w-8 text-base font-bold text-emphasis">{choice.level}</span>
							<span class="flex-1 leading-tight">
								<span class="block text-base font-semibold text-emphasis">{choice.title}</span>
								<span class="block text-sm text-darker-subtitle">{choice.detail}</span>
							</span>
							{#if chosen === null && $progress.level === choice.level}
								<Check class="size-5 text-emphasis" strokeWidth={3} aria-hidden="true" />
							{/if}
						</button>
					</li>
				{/each}
			</ul>
		</div>

		<div class="pane flex flex-col" class:pane-hidden={source !== 'book'} inert={source !== 'book'}>
			<div role="radiogroup" aria-label="Book" class="mt-1 flex shrink-0 gap-2">
				{#each BOOKS as option (option)}
					<button
						type="button"
						role="radio"
						aria-checked={book === option}
						onclick={() => {
							hapticTap();
							book = option;
						}}
						class="h-9 rounded-full border px-3.5 text-sm font-semibold transition-colors duration-150 {book ===
						option
							? 'border-emphasis bg-emphasis text-text-inverted'
							: 'border-card-stroke text-darker-subtitle'}"
					>
						{BOOK_LABELS[option]}
					</button>
				{/each}
			</div>
			<ul
				class="mt-2 min-h-0 flex-1 divide-y divide-card-stroke overflow-y-auto overscroll-contain"
			>
				{#each chapterChoices(book) as choice (choice.selection.chapter)}
					<li>
						<button
							type="button"
							onclick={() => chooseChapter(choice.selection)}
							class="flex w-full items-center gap-3 py-2.5 text-left active:bg-icon-hover"
						>
							<span class="min-w-0 flex-1 leading-tight">
								<span class="block text-base font-semibold text-emphasis">{choice.label}</span>
								<span class="block truncate text-sm text-darker-subtitle" lang="cs">
									{choice.subtitle}
								</span>
							</span>
							{#if choice.cases.length === ALL_CASES}
								<span
									class="shrink-0 rounded-full bg-shaded-background px-2.5 py-1 text-xs font-semibold text-darker-subtitle"
								>
									All cases
								</span>
							{:else}
								<span class="flex shrink-0 gap-0.5" aria-label="{choice.cases.length} cases">
									{#each choice.cases as case_ (case_)}
										<span
											class="case-dot size-4 text-[0.625rem]"
											style:background-color={CASE_HEX[case_]}
											aria-hidden="true"
										>
											{CASE_NUMBER[case_]}
										</span>
									{/each}
								</span>
							{/if}
							{#if chosen?.chapter === choice.selection.chapter}
								<Check class="size-5 shrink-0 text-emphasis" strokeWidth={3} aria-hidden="true" />
							{/if}
						</button>
					</li>
				{/each}
			</ul>
		</div>
	</div>
</Sheet>

<style>
	.switch {
		position: relative;
		display: grid;
		grid-template-columns: 1fr 1fr;
		padding: 0.25rem;
		border-radius: 1rem;
		background: var(--color-shaded-background);
	}
	.switch-thumb {
		position: absolute;
		top: 0.25rem;
		bottom: 0.25rem;
		left: 0.25rem;
		width: calc(50% - 0.25rem);
		border-radius: 0.75rem;
		background: var(--color-card-bg);
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.08);
		transition: transform 240ms cubic-bezier(0.23, 1, 0.32, 1);
	}
	.switch-thumb-right {
		transform: translateX(100%);
	}
	.switch-option {
		position: relative;
		height: 2.75rem;
		font-size: 0.875rem;
		font-weight: 600;
		color: var(--color-darker-subtitle);
		transition: color 160ms ease;
	}
	.switch-option[aria-checked='true'] {
		color: var(--color-emphasis);
	}

	.panes {
		display: grid;
		height: min(56dvh, 26rem);
	}
	.pane {
		grid-area: 1 / 1;
		min-height: 0;
		overflow-y: auto;
		transition: opacity 180ms ease-out;
	}
	.pane-hidden {
		opacity: 0;
		pointer-events: none;
	}

	@media (prefers-reduced-motion: reduce) {
		.switch-thumb {
			transition: none;
		}
	}
</style>
