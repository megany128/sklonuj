<script lang="ts">
	import type { Case, Number_, WordEntry } from '$lib/types';
	import { ALL_CASES, CASE_HEX, CASE_INDEX, CASE_LABELS, CASE_NUMBER } from '$lib/types';
	import Sheet from './Sheet.svelte';

	/** Every form of one noun, with the one just practised marked. */
	let {
		word,
		case_,
		number,
		onClose
	}: {
		word: WordEntry;
		case_: Case;
		number: Number_;
		onClose: () => void;
	} = $props();

	const NUMBERS: Number_[] = ['sg', 'pl'];
</script>

<Sheet title={word.lemma} {onClose}>
	<p class="text-sm text-darker-subtitle">{word.translation}</p>
	<table class="mt-4 w-full border-collapse text-left">
		<thead>
			<tr class="text-sm font-semibold text-darker-subtitle">
				<th class="pb-2 font-semibold">Case</th>
				<th class="pb-2 font-semibold">Singular</th>
				<th class="pb-2 font-semibold">Plural</th>
			</tr>
		</thead>
		<tbody>
			{#each ALL_CASES as row (row)}
				<tr class="border-t border-card-stroke">
					<th scope="row" class="py-2.5 pr-2 font-normal">
						<span class="flex items-center gap-2 text-sm text-darker-subtitle">
							<span
								class="case-dot size-5 text-[11px]"
								style:background-color={CASE_HEX[row]}
								aria-hidden="true"
							>
								{CASE_NUMBER[row]}
							</span>
							{CASE_LABELS[row]}
						</span>
					</th>
					{#each NUMBERS as column (column)}
						{@const form = word.forms[column][CASE_INDEX[row]]}
						{@const current = row === case_ && column === number}
						<td class="py-1.5 pr-1" lang="cs">
							<span
								class="inline-block rounded-lg px-2 py-1 text-base {current
									? 'bg-emphasis font-bold text-text-inverted'
									: 'font-semibold text-emphasis'}"
							>
								{form || '–'}
							</span>
						</td>
					{/each}
				</tr>
			{/each}
		</tbody>
	</table>
	<button
		type="button"
		onclick={onClose}
		class="pressable mt-5 h-14 w-full rounded-2xl bg-shaded-background text-lg font-semibold text-emphasis"
	>
		Close
	</button>
</Sheet>
