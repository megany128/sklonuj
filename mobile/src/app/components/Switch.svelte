<script lang="ts">
	import { hapticTap } from '$mobile/native';

	let {
		checked,
		label,
		onchange,
		disabled = false
	}: {
		checked: boolean;
		/** Read out by VoiceOver; the visible label sits beside the switch. */
		label: string;
		onchange: (checked: boolean) => void;
		disabled?: boolean;
	} = $props();
</script>

<button
	type="button"
	role="switch"
	aria-checked={checked}
	aria-label={label}
	{disabled}
	onclick={() => {
		hapticTap();
		onchange(!checked);
	}}
	class="relative h-8 w-[3.25rem] shrink-0 rounded-full transition-colors duration-200 disabled:opacity-40 {checked
		? 'bg-positive-stroke'
		: 'bg-darker-shaded-background'}"
>
	<span
		class="absolute left-0.5 top-0.5 size-7 rounded-full bg-white shadow-sm transition-transform duration-200 ease-out {checked
			? 'translate-x-5'
			: ''}"
	></span>
</button>
