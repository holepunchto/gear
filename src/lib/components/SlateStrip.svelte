<script lang="ts">
	import { fly } from 'svelte/transition';
	import {
		order,
		dot,
		external,
		passworded,
		sift,
		swatch,
		label,
		category,
		CATEGORIES,
		type SlateRow,
		type SlateToken,
		type SlateCategory
	} from '$lib/slate';
	import Slate from './Slate.svelte';

	let {
		rows = [] as SlateRow[],
		startFull = false,
		onclose = (() => {}) as (event?: unknown) => void,
		onapprove = (_id: string) => {},
		onpass = (_id: string) => {},
		onapproveall = (_ids: string[]) => {}
	} = $props();

	let tokens = $state<SlateToken[]>([]);
	let deep = $state(false);
	let full = $state(startFull);

	const ranked = $derived(order(rows));
	const listed = $derived(sift(ranked, tokens));
	const height = $derived(full ? 'h-[calc(100dvh-72px)]' : deep ? 'h-[348px]' : 'h-[128px]');

	const counts = $derived.by(() => {
		const out = {} as Record<SlateCategory, number>;
		for (const key of CATEGORIES) out[key] = 0;
		for (const row of ranked) out[category(row)]++;
		return out;
	});

	function has(key: SlateCategory) {
		return tokens.some((t) => t.key === 'category' && t.value === label(key));
	}

	function toggle(key: SlateCategory) {
		const value = label(key);
		tokens = has(key)
			? tokens.filter((t) => !(t.key === 'category' && t.value === value))
			: [...tokens, { key: 'category', value }];
	}

	const picked = $derived(tokens.some((t) => t.key === 'category'));
</script>

<div class="relative {height} transition-[height] duration-200 ease-out">
	<div
		class="absolute top-0 right-4 z-10 flex -translate-y-1/2 items-center rounded-full bg-bg ring-1 ring-line ring-inset sm:right-8"
	>
		{#if !full}
			<div class="flex items-center gap-0.5 pr-1 pl-1.5">
				{#each CATEGORIES as key (key)}
					<button
						type="button"
						onclick={() => toggle(key)}
						disabled={counts[key] === 0}
						aria-label={label(key)}
						aria-pressed={has(key)}
						title="{label(key)} · {counts[key]}"
						class="flex h-5 w-4 cursor-pointer items-center justify-center transition-opacity disabled:cursor-default disabled:opacity-20 {!picked ||
						has(key)
							? 'opacity-100'
							: 'opacity-30'}"
					>
						<span class="h-[7px] w-[7px] rounded-full {swatch(key)}" aria-hidden="true"></span>
					</button>
				{/each}
			</div>
			<span class="h-2.5 w-px bg-line" aria-hidden="true"></span>
		{/if}

		<button
			type="button"
			onclick={() => (deep = !deep)}
			disabled={full}
			aria-label={deep ? 'Fold up' : 'Pull down'}
			aria-expanded={deep}
			class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-fg-3 hover:text-fg disabled:cursor-default disabled:opacity-30"
		>
			<svg
				width="13"
				height="13"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="1.75"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				{#if deep}
					<path d="m7 14 5-5 5 5" />
				{:else}
					<path d="m7 10 5 5 5-5" />
				{/if}
			</svg>
		</button>

		<span class="h-2.5 w-px bg-line" aria-hidden="true"></span>

		<button
			type="button"
			onclick={() => (full = !full)}
			aria-label={full ? 'Retract' : 'Full slate'}
			aria-expanded={full}
			class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-fg-3 hover:text-fg"
		>
			<svg
				width="13"
				height="13"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="1.75"
				stroke-linecap="round"
				stroke-linejoin="round"
				aria-hidden="true"
			>
				{#if full}
					<path d="m7 12 5-5 5 5" />
					<path d="m7 18 5-5 5 5" />
				{:else}
					<path d="m7 6 5 5 5-5" />
					<path d="m7 12 5 5 5-5" />
				{/if}
			</svg>
		</button>
	</div>

	{#if full}
		<div class="h-full overflow-y-auto px-4 pt-5 pb-6 sm:px-8">
			<div class="mx-auto w-full max-w-[760px]">
				<Slate rows={ranked} bind:tokens {onapprove} {onpass} {onapproveall} />
			</div>
		</div>
	{:else if listed.length === 0}
		<p class="m-0 flex h-full items-center justify-center text-[13px] text-fg-3">
			{tokens.length ? 'None' : 'Clean Slate'}
		</p>
	{:else}
		<div class="flex h-full flex-wrap content-start gap-2.5 overflow-y-auto px-4 pt-4 pb-3 sm:px-8">
			{#each listed as row, i (row.id)}
				<div
					in:fly|global={{ y: 6, duration: 180, delay: 50 + Math.min(i, 10) * 18 }}
					class="relative flex h-[100px] w-[200px] shrink-0 flex-col justify-between rounded-lg px-3 py-3 ring-1 ring-line ring-inset"
				>
					<a
						href={row.href}
						onclick={onclose}
						aria-label="More"
						title="More"
						class="absolute top-0 right-0 flex h-[30px] w-[32px] items-center justify-center rounded-tr-lg rounded-bl-lg border-b border-l border-line text-fg-2 no-underline hover:bg-surface-2 hover:text-fg"
					>
						<svg
							width="17"
							height="17"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							aria-hidden="true"
						>
							<path d="m9 6 6 6-6 6" />
						</svg>
					</a>

					<div class="flex items-start gap-2 pr-8">
						<span
							class="mt-[5px] h-[5px] w-[5px] shrink-0 rounded-full ring-inset {dot(row)}"
							aria-hidden="true"
						></span>
						<p class="m-0 line-clamp-2 min-w-0 flex-1 text-[12.5px] leading-[1.35] text-fg">
							{row.says}
						</p>
					</div>

					<div class="flex items-center gap-1.5">
						{#if passworded(row)}
							<a
								href={row.href}
								onclick={() => onclose()}
								class="min-w-[82px] shrink-0 rounded bg-apricot-400/12 px-2 py-1 text-center text-[11.5px] font-semibold tracking-[0.045em] text-apricot-200 no-underline ring-1 ring-apricot-400/50 [font-variant-caps:small-caps] ring-inset hover:bg-apricot-400/20"
							>
								Sign
							</a>
						{:else}
							<button
								type="button"
								onclick={() => onapprove(row.id)}
								class="min-w-[82px] shrink-0 cursor-pointer rounded px-2 py-1 text-center text-[11.5px] font-semibold tracking-[0.045em] ring-1 [font-variant-caps:small-caps] ring-inset {external(
									row
								)
									? 'bg-apricot-400/12 text-apricot-200 ring-apricot-400/50 hover:bg-apricot-400/20'
									: 'bg-accent-400/12 text-accent-200 ring-accent-400/40 hover:bg-accent-400/20'}"
							>
								{external(row) ? 'Countersign' : 'Approve'}
							</button>
						{/if}
						<button
							type="button"
							onclick={() => onpass(row.id)}
							title="Deny"
							class="shrink-0 cursor-pointer rounded px-2 py-1 text-[11.5px] font-semibold tracking-[0.045em] text-rose-400 ring-1 ring-rose-500/45 [font-variant-caps:small-caps] ring-inset hover:bg-rose-500/10"
						>
							Deny
						</button>
						<span class="min-w-0 flex-1 truncate text-right text-[10.5px] text-fg-3 tabular-nums">
							{row.needs > 1 ? row.approvals + '/' + row.needs : ''}
						</span>
					</div>
				</div>
			{/each}
		</div>
	{/if}
</div>
