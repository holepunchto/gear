<script lang="ts">
	import EntityCard from '$lib/components/EntityCard.svelte';

	let { data, form } = $props();
</script>

<svelte:head><title>{data.card.name || data.card.key.slice(0, 6)} · Gear</title></svelte:head>

<EntityCard card={data.card} {form} />
