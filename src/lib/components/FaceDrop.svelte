<script lang="ts">
	import { droppedFile, pastedFile, squared } from '$lib/face';

	let { avatar = '', label = 'Picture' }: { avatar?: string; label?: string } = $props();

	let dragging = $state(false);
	let working = $state(false);

	async function take(file: File | null, form: HTMLFormElement | null) {
		if (!file || !form) return;
		working = true;
		try {
			const held = form.querySelector('input[name="avatar"]') as HTMLInputElement | null;
			const made = await squared(file);
			if (!held || !made) return;
			held.value = made;
			form.requestSubmit();
		} finally {
			working = false;
		}
	}
</script>

<input type="hidden" name="avatar" value={avatar} />
<label
	title="Drop or paste an image"
	aria-label="{label} — drop or paste an image"
	ondragover={(event) => event.preventDefault()}
	ondragenter={() => (dragging = true)}
	ondragleave={() => (dragging = false)}
	ondrop={(event) => {
		dragging = false;
		take(droppedFile(event), event.currentTarget.form);
	}}
	onpaste={(event) => take(pastedFile(event), event.currentTarget.form)}
	class="tap-44 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-dashed transition-colors {dragging
		? 'border-accent-400 bg-accent-400/10'
		: 'border-line-strong hover:border-fg-3'} {working ? 'animate-pulse' : ''}"
>
	{#if avatar}
		<img src={avatar} alt="" class="h-full w-full object-cover" />
	{/if}
	<input
		type="file"
		accept="image/png,image/jpeg,image/webp,image/gif"
		class="sr-only"
		onchange={(event) => {
			const input = event.currentTarget;
			take(input.files?.[0] ?? null, input.form);
			input.value = '';
		}}
	/>
</label>
