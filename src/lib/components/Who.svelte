<script lang="ts">
	let {
		id,
		name = '',
		href = '',
		class: extra = ''
	}: { id: string; name?: string; href?: string; class?: string } = $props();

	const shown = $derived(name || id.slice(0, 6));
</script>

{#if href}
	<a {href} title={id} class="no-underline hover:text-accent-300 {extra}">{shown}</a>
{:else}
	<span title={id} class={extra}>{shown}</span>
{/if}
