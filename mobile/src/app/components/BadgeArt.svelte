<script lang="ts">
	interface Props {
		id: string;
		earned?: boolean;
		size?: number;
	}
	let { id, earned = true, size = 64 }: Props = $props();

	// Paper-collage artwork, one file per badge id, in ../badges. The files are
	// small enough (20 KB each) to ship with the app, so they work offline.
	const ART: Record<string, string> = import.meta.glob('../badges/*.webp', {
		eager: true,
		query: '?url',
		import: 'default'
	});

	let src = $derived(ART[`../badges/${id}.webp`] ?? ART['../badges/first_steps.webp']);
</script>

<img
	{src}
	alt=""
	width={size}
	height={size}
	draggable="false"
	class="badge-art"
	class:locked={!earned}
/>

<style>
	.badge-art {
		display: block;
		flex-shrink: 0;
		user-select: none;
		-webkit-user-select: none;
	}

	.locked {
		filter: grayscale(1);
		opacity: 0.4;
	}
</style>
