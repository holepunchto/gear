<script lang="ts">
	import { onMount } from 'svelte';
	import { fly, slide } from 'svelte/transition';
	import {
		order,
		dot,
		external,
		passworded,
		sift,
		suggest,
		tally,
		category,
		categoryOf,
		label,
		swatch,
		fieldFor,
		CATEGORIES,
		FIELDS,
		type SlateRow,
		type SlateCategory,
		type SlateToken,
		type Suggestion
	} from '$lib/slate';

	let {
		rows = [] as SlateRow[],
		keys = true,
		tokens = $bindable([] as SlateToken[]),
		onapprove = (_id: string) => {},
		onpass = (_id: string) => {},
		onapproveall = (_ids: string[]) => {}
	} = $props();

	let text = $state('');
	let into = $state<string | null>(null);
	let panel = $state(false);
	let highlight = $state(0);
	let box = $state<HTMLInputElement | null>(null);

	const named = $derived(tokens.filter((token) => token.key !== 'category'));

	$effect(() => {
		if (panel) box?.focus();
	});

	const ranked = $derived(order(rows));
	const listed = $derived(sift(ranked, tokens));

	const together = $derived(
		tokens.length
			? listed.filter((row) => row.kind === 'change' && !external(row) && !row.irreversible)
			: []
	);
	const options = $derived(suggest(ranked, tokens, into, text));
	const counts = $derived.by(() => {
		const out = {} as Record<SlateCategory, number>;
		for (const key of CATEGORIES) out[key] = 0;
		for (const row of ranked) out[category(row)]++;
		return out;
	});

	$effect(() => {
		if (highlight >= options.length) highlight = Math.max(0, options.length - 1);
	});

	function has(key: string, value: string) {
		return tokens.some((token) => token.key === key && token.value === value);
	}

	function add(key: string, value: string) {
		if (!value || has(key, value)) return;
		tokens = [...tokens, { key, value }];
		into = null;
		text = '';
		highlight = 0;
	}

	function drop(token: SlateToken) {
		tokens = tokens.filter((t) => !(t.key === token.key && t.value === token.value));
	}

	function take(option: Suggestion) {
		if (option.kind === 'field') {
			into = option.key;
			text = '';
			highlight = 0;
			box?.focus();
			return;
		}
		add(option.key, option.value);
		box?.focus();
	}

	function onbar(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			highlight = Math.min(highlight + 1, options.length - 1);
		} else if (e.key === 'ArrowUp') {
			highlight = Math.max(highlight - 1, 0);
		} else if (e.key === 'Enter') {
			if (options[highlight]) take(options[highlight]);
		} else if (e.key === 'Escape') {
			panel = false;
		} else if (e.key === 'Backspace' && text === '') {
			if (into) into = null;
			else if (tokens.length) tokens = tokens.slice(0, -1);
		} else {
			return;
		}
		e.preventDefault();
	}

	let at = $state(-1);
	let openId = $state<string | null>(null);

	$effect(() => {
		if (at >= listed.length) at = Math.max(-1, listed.length - 1);
	});

	function pick(i: number) {
		const row = listed[i];
		if (!row) return;
		at = i;
		openId = openId === row.id ? null : row.id;
	}

	function toggle(key: SlateCategory) {
		const value = label(key);
		if (has('category', value)) drop({ key: 'category', value });
		else add('category', value);
	}

	function narrow(key: string, value: string) {
		if (has(key, value)) drop({ key, value });
		else add(key, value);
	}

	function clear() {
		tokens = [];
		into = null;
		text = '';
	}

	onMount(() => {
		if (!keys) return;
		function onkey(e: KeyboardEvent) {
			const tag = (e.target as HTMLElement)?.tagName;
			if (tag === 'INPUT' || tag === 'TEXTAREA') return;
			if (e.key === 'j') at = Math.min(at + 1, listed.length - 1);
			else if (e.key === 'k') at = Math.max(at - 1, 0);
			else if (e.key === 'Enter') pick(at);
			else return;
			e.preventDefault();
		}
		document.addEventListener('keydown', onkey);
		return () => document.removeEventListener('keydown', onkey);
	});

	function detailOf(row: SlateRow) {
		return FIELDS.map((field) => ({ field, value: field.of(row) })).filter((line) => line.value);
	}
</script>

<div class="mb-1 border-b border-line pb-2.5">
	<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
		{#each CATEGORIES as key (key)}
			<button
				type="button"
				onclick={() => toggle(key)}
				disabled={counts[key] === 0}
				aria-pressed={has('category', label(key))}
				title="{counts[key]} waiting"
				class="flex cursor-pointer items-center gap-1.5 text-[11.5px] transition-opacity disabled:cursor-default disabled:opacity-25 {!tokens.some(
					(t) => t.key === 'category'
				) || has('category', label(key))
					? 'opacity-100'
					: 'opacity-35'}"
			>
				<span class="h-[7px] w-[7px] shrink-0 rounded-full {swatch(key)}" aria-hidden="true"></span>
				<span class={has('category', label(key)) ? 'font-medium text-fg' : 'text-fg-2'}>
					{label(key)}
				</span>
			</button>
		{/each}

		<div class="ml-auto flex flex-wrap items-center justify-end gap-1.5">
			{#each named as token (token.key + token.value)}
				<span
					class="flex shrink-0 items-center gap-1 rounded bg-surface-3 py-0.5 pr-0.5 pl-1.5 text-[11px] text-fg-2"
				>
					<span class="text-fg-3">{fieldFor(token.key)?.name}</span>
					{token.value}
					<button
						type="button"
						onclick={() => drop(token)}
						aria-label="Remove {token.value}"
						title="Remove"
						class="flex h-4 w-4 cursor-pointer items-center justify-center rounded text-[12px] leading-none text-fg-3 hover:bg-surface-4 hover:text-fg"
					>
						×
					</button>
				</span>
			{/each}

			<button
				type="button"
				onclick={() => (panel = !panel)}
				aria-label="Filter"
				aria-expanded={panel}
				title="Filter"
				class="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded {panel ||
				tokens.length
					? 'text-fg'
					: 'text-fg-3 hover:text-fg-2'}"
			>
				<svg
					width="15"
					height="15"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="1.75"
					stroke-linecap="round"
					aria-hidden="true"
				>
					<path d="M4 7h16" />
					<path d="M7 12h10" />
					<path d="M10 17h4" />
				</svg>
			</button>
		</div>
	</div>

	{#if panel}
		<div transition:slide={{ duration: 150 }} class="pt-2.5">
			<div
				class="flex items-center gap-1 rounded px-1.5 py-1 ring-1 ring-line ring-inset focus-within:ring-line-strong"
			>
				{#if into}
					<span class="shrink-0 text-[11px] text-fg-3">{fieldFor(into)?.name}</span>
				{/if}
				<input
					bind:this={box}
					bind:value={text}
					onkeydown={onbar}
					type="text"
					placeholder={into ? '' : 'Field or value'}
					aria-label="Filter by field or value"
					class="min-w-0 flex-1 bg-transparent text-[11.5px] text-fg placeholder:text-fg-3 focus:outline-none"
					autocapitalize="off"
					autocorrect="off"
					autocomplete="off"
				/>
				<button
					type="button"
					onclick={clear}
					disabled={tokens.length === 0 && !into && !text}
					class="shrink-0 cursor-pointer px-1 text-[11px] text-fg-3 hover:text-fg disabled:cursor-default disabled:opacity-25"
				>
					Clear
				</button>
			</div>

			{#if options.length > 0}
				<ul class="m-0 mt-1 max-h-[232px] list-none overflow-y-auto p-0">
					{#each options as option, i (option.kind + option.key + (option.kind === 'value' ? option.value : ''))}
						{@const cat =
							option.kind === 'value' && option.key === 'category'
								? categoryOf(option.value)
								: null}
						<li>
							<button
								type="button"
								onclick={() => take(option)}
								onmousedown={(e) => e.preventDefault()}
								onmouseenter={() => (highlight = i)}
								class="flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1 text-left text-[11.5px] {i ===
								highlight
									? 'bg-surface-3 text-fg'
									: 'text-fg-2'}"
							>
								{#if option.kind === 'field'}
									<span class="flex-1 truncate">{option.name}</span>
									<span class="text-fg-3">{tally(ranked, option.key).length}</span>
								{:else}
									{#if cat}
										<span
											class="h-[6px] w-[6px] shrink-0 rounded-full {swatch(cat)}"
											aria-hidden="true"
										></span>
									{:else}
										<span class="shrink-0 text-fg-3">{option.name}</span>
									{/if}
									<span class="min-w-0 flex-1 truncate">{option.value}</span>
									<span class="text-fg-3 tabular-nums">{option.count}</span>
								{/if}
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}
</div>

{#if listed.length === 0}
	<div class="flex flex-col items-center gap-3 py-10">
		<p class="m-0 text-[13px] text-fg-3">{tokens.length ? 'None' : 'Clean Slate'}</p>
		{#if tokens.length === 0}
			<p class="m-0 max-w-[420px] text-center text-[12px] leading-relaxed text-fg-3">
				This is the Slate, where anything waiting on your approval gathers — invites, people at the
				door, and changes your Pod needs you to sign.
			</p>
		{/if}
	</div>
{:else}
	<ul class="m-0 list-none p-0">
		{#each listed as row, i (row.id)}
			<li
				in:fly|global={{ y: 8, duration: 200, delay: 70 + Math.min(i, 14) * 22 }}
				class="border-b border-line last:border-b-0 {i === at ? 'bg-surface-2' : ''}"
			>
				<div
					role="button"
					tabindex="0"
					aria-expanded={openId === row.id}
					onclick={() => pick(i)}
					onkeydown={(e) => {
						if (e.key === 'Enter' || e.key === ' ') {
							e.preventDefault();
							pick(i);
						}
					}}
					class="flex cursor-pointer items-center gap-2.5 py-3 {i === at
						? ''
						: 'hover:bg-surface-2/50'}"
				>
					<span
						class="h-[5px] w-[5px] shrink-0 rounded-full ring-inset {dot(row)}"
						aria-hidden="true"
					></span>

					<div class="min-w-0 flex-1">
						<p class="m-0 truncate text-[13px] leading-snug text-fg">{row.says}</p>
						<p class="m-0 mt-0.5 truncate text-[11px] text-fg-3">
							{row.where}{row.pod ? ' · ' + row.pod : ''}{row.needs > 1
								? ' · ' + row.approvals + '/' + row.needs
								: ''}
						</p>
					</div>

					<div class="flex shrink-0 items-center gap-1.5">
						{#if passworded(row)}
							<a
								href={row.href}
								onclick={(e) => e.stopPropagation()}
								class="min-w-[92px] rounded bg-apricot-400/12 px-2.5 py-1 text-center text-[11.5px] font-semibold tracking-[0.045em] text-apricot-200 no-underline ring-1 ring-apricot-400/50 [font-variant-caps:small-caps] ring-inset hover:bg-apricot-400/20"
							>
								Sign
							</a>
						{:else}
							<button
								type="button"
								onclick={(e) => {
									e.stopPropagation();
									onapprove(row.id);
								}}
								class="min-w-[92px] cursor-pointer rounded px-2.5 py-1 text-center text-[11.5px] font-semibold tracking-[0.045em] ring-1 [font-variant-caps:small-caps] ring-inset {external(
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
							onclick={(e) => {
								e.stopPropagation();
								onpass(row.id);
							}}
							title="Deny"
							class="cursor-pointer rounded px-2.5 py-1 text-[11.5px] font-semibold tracking-[0.045em] text-rose-400 ring-1 ring-rose-500/45 [font-variant-caps:small-caps] ring-inset hover:bg-rose-500/10"
						>
							Deny
						</button>
						<a
							href={row.href}
							onclick={(e) => e.stopPropagation()}
							aria-label="More"
							title="More"
							class="flex h-[26px] w-[26px] items-center justify-center rounded border border-line text-fg-2 no-underline hover:bg-surface-3 hover:text-fg"
						>
							<svg
								width="17"
								height="17"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="1.75"
								stroke-linecap="round"
								stroke-linejoin="round"
								aria-hidden="true"
							>
								<path d="m9 6 6 6-6 6" />
							</svg>
						</a>
					</div>
				</div>

				{#if openId === row.id}
					<dl
						transition:slide={{ duration: 150 }}
						class="m-0 grid grid-cols-[72px_1fr] gap-x-3 gap-y-1 border-t border-line pt-2.5 pb-3 pl-[15px] text-[11.5px]"
					>
						{#each detailOf(row) as line (line.field.key)}
							{@const cat = line.field.key === 'category' ? categoryOf(line.value) : null}
							<dt class="text-fg-3">{line.field.name}</dt>
							<dd class="m-0 min-w-0">
								{#if line.field.filterable}
									<button
										type="button"
										onclick={() => narrow(line.field.key, line.value)}
										title="Only {line.value}"
										class="flex max-w-full cursor-pointer items-center gap-1.5 text-left text-fg-2 hover:text-fg"
									>
										{#if cat}
											<span
												class="h-[7px] w-[7px] shrink-0 rounded-full {swatch(cat)}"
												aria-hidden="true"
											></span>
											<span class="truncate">{line.value}</span>
										{:else}
											<span
												class="truncate underline decoration-line decoration-dotted underline-offset-2"
											>
												{line.value}
											</span>
										{/if}
									</button>
								{:else}
									<span class="block truncate text-fg-2">{line.value}</span>
								{/if}
							</dd>
						{/each}
					</dl>
				{/if}
			</li>
		{/each}
	</ul>

	{#if together.length > 1}
		<div class="flex items-center gap-2.5 border-t border-line pt-3">
			<button
				type="button"
				onclick={() => onapproveall(together.map((row) => row.id))}
				class="cursor-pointer rounded bg-accent-400/12 px-2.5 py-1 text-[11.5px] font-semibold tracking-[0.045em] text-accent-200 ring-1 ring-accent-400/40 [font-variant-caps:small-caps] ring-inset hover:bg-accent-400/20"
			>
				Approve {together.length}
			</button>
			<span class="text-[11px] text-fg-3">
				{listed.length - together.length > 0
					? listed.length - together.length + ' need signing on their own'
					: ''}
			</span>
		</div>
	{/if}
{/if}
