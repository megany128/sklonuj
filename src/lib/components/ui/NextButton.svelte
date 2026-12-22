<script lang="ts">
	let {
		onclick,
		disabled = false,
		own = false
	}: {
		onclick: () => void;
		disabled?: boolean;
		/** The drill card's own Next control: the card's Enter / Space shortcut handles it when focused. */
		own?: boolean;
	} = $props();
</script>

<button
	type="button"
	{onclick}
	{disabled}
	data-drill-own={own ? '' : undefined}
	aria-label="Next question"
	class="w-full rounded-[48px] bg-emphasis py-3.5 text-lg font-semibold text-text-inverted transition-opacity hover:opacity-90 active:opacity-80 disabled:cursor-not-allowed disabled:opacity-40"
>
	Next &rarr;
</button>
