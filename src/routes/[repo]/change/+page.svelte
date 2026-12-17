<script lang="ts">
	import { enhance } from '$app/forms';
	import { keep } from '$lib/keep';
	import { FLOW, OFF, phaseName } from '$lib/change';
	import { relativeTime } from '$lib/time';
	import { showThreshold } from '$lib/threshold';

	let { data, form } = $props();

	const errors = $derived((form ?? {}) as Record<string, { error?: string } | undefined>);

	const phases = [...FLOW, ...OFF];

	const reviews = $derived(
		data.reviews as null | { pod: string; why: string; bar: number; also: string[] }
	);
	const pods = $derived(
		(data.pods ?? []).filter(
			(pod: { name: string }) => pod.name !== 'admin' && pod.name !== 'indexers'
		) as { name: string; members: number; approvals: number }[]
	);

	const published = $derived(data.visibility?.state === 'published');
	const forwarded = $derived(data.visibility?.state === 'forwarded');
	const gateBar = $derived(
		showThreshold(data.visibility?.gate?.threshold ?? null) ||
			String(data.visibility?.gate?.bar ?? '')
	);
	const candidates = $derived(
		(data.candidates ?? []) as { id: string; key: string; kind: string }[]
	);
	const others = $derived(candidates.filter((one) => one.key !== data.steward?.key));

	let picked = $state('all');

	const rows = $derived(
		[...(data.changes ?? [])].sort(
			(a: { number: number }, b: { number: number }) => b.number - a.number
		)
	);

	const counts = $derived.by(() => {
		const out: Record<string, number> = {
			all: rows.filter((row: { phase: string }) => row.phase !== 'dropped').length
		};
		for (const phase of phases) out[phase] = 0;
		for (const row of rows) out[row.phase] = (out[row.phase] ?? 0) + 1;
		return out;
	});

	const shown = $derived(
		picked === 'all' ? rows : rows.filter((row: { phase: string }) => row.phase === picked)
	);

	type Cut = { tag: string | null; version: string | null; at: number; numbers: number[] };
	type Row = {
		id: string;
		number: number;
		says?: string;
		task?: string;
		bar?: number;
		votes?: number;
		phase: string;
		at: number;
	};

	const cuts = $derived((data.releases ?? []) as Cut[]);
	const released = $derived(data.released as null | { tag: string; version: string | null });

	const versions = $derived.by(() => {
		const out: Record<number, string> = {};
		for (const cut of cuts) {
			if (!cut.version) continue;
			for (const number of cut.numbers) out[number] = cut.version;
		}
		return out;
	});

	const grouped = $derived.by(() =>
		cuts
			.map((cut) => ({
				...cut,
				rows: cut.numbers
					.map((number) => rows.find((row: { number: number }) => row.number === number))
					.filter(Boolean)
			}))
			.filter((cut) => cut.rows.length)
	);

	const byCut = $derived(picked === 'released' && grouped.length > 0);

	const tone = (phase: string) => {
		if (phase === 'released') return 'text-seal-200 ring-seal-400/35 bg-seal-400/10';
		if (phase === 'landed') return 'text-accent-300 ring-accent-400/40 bg-accent-400/10';
		if (phase === 'dropped') return 'text-fg-3 ring-line-strong bg-surface-2';
		if (phase === 'review') return 'text-amber-300 ring-amber-400/40 bg-amber-400/10';
		return 'text-pear-300 ring-pear-400/40 bg-pear-400/10';
	};
</script>

<section class="mt-7 flex flex-col gap-4" aria-label="Changes">
	<div class="flex flex-wrap items-center gap-3">
		<h2 class="m-0 text-[17px] font-semibold tracking-[-0.01em] text-fg">Open changes</h2>

		{#if !data.account && !data.opening}
			<p class="m-0 rounded-xl bg-surface px-4 py-3 text-[13px] text-fg-3">
				No Arc yet — an Arc holds the changes for a repo, reviews them and releases them.
			</p>
		{:else if !data.steward}
			<div
				class="flex flex-wrap items-center gap-3 rounded-xl bg-surface p-4 ring-1 ring-line ring-inset"
			>
				<p class="m-0 min-w-0 flex-1 text-[13px] text-fg-3">
					Nobody holds this repo yet. Whoever holds it reviews its changes and releases it.
				</p>
				<form method="POST" action="?/hold" use:enhance={keep} class="flex items-center gap-2">
					<select
						name="entity"
						aria-label="Who holds this repo"
						class="cursor-pointer rounded-lg border-0 bg-bg px-2.5 py-1.5 text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-accent-400/40 focus:outline-none"
					>
						{#each candidates as one (one.id)}
							<option value={one.id}>{one.kind} {one.key.slice(0, 6)}</option>
						{/each}
					</select>
					<button
						type="submit"
						class="tap-44 cursor-pointer rounded-lg bg-accent-400/12 px-3.5 py-2 text-[13px] font-semibold text-accent-300 ring-1 ring-accent-400/40 ring-inset hover:bg-accent-400/18"
					>
						Hold it
					</button>
				</form>
			</div>
		{/if}

		{#if data.steward && !data.steward.governed}
			<p class="m-0 ml-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-fg-3">
				<span>Nothing countersigns it</span>
				<span class="text-fg-3">
					· held by {data.steward.kind}
					{data.steward.key.slice(0, 6)}, so a push lands as it is made
				</span>
			</p>
		{:else if data.steward && reviews?.pod}
			<p class="m-0 ml-auto flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-fg-3">
				<span>Reviewed by</span>
				<span class="font-semibold text-fg-2">{reviews.pod}</span>
				{#if reviews.also?.length}
					<span>and {reviews.also.join(', ')}</span>
				{/if}
				<span class="text-fg-3">· held by {data.steward.kind} {data.steward.key.slice(0, 6)}</span>
			</p>
		{/if}
	</div>

	{#if data.steward && data.cr}
		<form
			method="POST"
			action="?/sketch"
			use:enhance={keep}
			class="flex flex-col gap-2 rounded-xl bg-surface p-4 ring-1 ring-accent-400/40 ring-inset sm:flex-row sm:items-center"
		>
			<input type="hidden" name="ref" value={data.cr.branch} />
			<input type="hidden" name="then" value="change" />
			<span
				class="shrink-0 rounded-md bg-accent-400/12 px-2 py-0.5 font-mono text-[12px] text-accent-200"
			>
				{data.cr.branch}
			</span>
			<input
				name="says"
				value={data.cr.says}
				maxlength="256"
				required
				aria-label="What this change does"
				class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-3 py-2 text-[13.5px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
				autocapitalize="off"
				autocorrect="off"
				autocomplete="off"
			/>
			<button
				type="submit"
				class="tap-44 shrink-0 cursor-pointer rounded-lg bg-accent-400/12 px-4 py-2 text-[13.5px] font-semibold text-accent-300 ring-1 ring-accent-400/40 ring-inset hover:bg-accent-400/18"
			>
				Open CR
			</button>
		</form>
	{/if}

	{#if data.crWhy}
		<p
			class="m-0 rounded-xl bg-surface p-4 text-[13px] text-rose-400 ring-1 ring-rose-400/30 ring-inset"
		>
			{data.crWhy}
		</p>
	{/if}

	{#if data.steward}
		<form
			method="POST"
			action="?/ask"
			use:enhance={keep}
			class="flex flex-col gap-2 rounded-xl bg-surface p-4 ring-1 ring-line ring-inset sm:flex-row"
		>
			<input
				name="says"
				placeholder="What needs to happen"
				maxlength="256"
				required
				aria-label="What needs to happen"
				class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-3 py-2 text-[13.5px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
				autocapitalize="off"
				autocorrect="off"
				autocomplete="off"
			/>
			<button
				type="submit"
				class="tap-44 shrink-0 cursor-pointer rounded-lg bg-accent-400/12 px-4 py-2 text-[13.5px] font-semibold text-accent-300 ring-1 ring-accent-400/40 ring-inset hover:bg-accent-400/18"
			>
				New CR
			</button>
		</form>
	{/if}

	{#if data.steward}
		<section
			aria-label="Publishing"
			class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl bg-surface px-4 py-3 ring-1 ring-line ring-inset"
		>
			<h3 class="m-0 shrink-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">
				Visibility
			</h3>
			<span
				class="shrink-0 rounded-full px-2 py-[3px] text-[11.5px] font-medium ring-1 ring-inset {published
					? 'bg-accent-400/12 text-accent-200 ring-accent-400/40'
					: forwarded
						? 'text-apricot-200 ring-apricot-400/40'
						: 'text-fg-3 ring-line'}"
				title={forwarded
					? data.visibility?.why === 'succeeded'
						? 'This name points at the identity that continued from the one that held it'
						: 'This name points at whoever holds it now'
					: ''}
			>
				{published
					? 'Published'
					: forwarded
						? data.visibility?.why === 'succeeded'
							? 'Succeeded'
							: 'Forwarded'
						: 'Not published'}
			</span>

			{#if gateBar}
				<span class="flex shrink-0 items-center gap-1.5 text-[11.5px] text-fg-3">
					<span class="font-medium">{data.visibility?.gate?.pod}</span>
					<span class="font-mono text-fg-2">{gateBar}</span>
				</span>
			{/if}

			{#if released}
				<span class="shrink-0 font-mono text-[12px] text-seal-200" title={released.tag}>
					{released.version}
				</span>
			{/if}

			{#if data.publicUrl}
				<code
					class="min-w-0 flex-1 truncate font-mono text-[12px] text-fg-3"
					title={data.publicUrl}
				>
					{data.publicUrl}
				</code>
			{:else}
				<span class="flex-1"></span>
			{/if}

			{#if pods.length && data.steward?.governed}
				<form
					method="POST"
					action="?/setReleasePod"
					use:enhance={keep}
					class="flex min-w-0 flex-wrap items-center gap-1.5"
				>
					<span class="text-[11.5px] text-fg-3">Pods</span>
					{#each pods as pod (pod.name)}
						<button
							type="submit"
							name="pod"
							value={pod.name}
							aria-pressed={data.releasePod === pod.name}
							class="cursor-pointer rounded-full px-2.5 py-1 text-[11.5px] font-medium ring-1 ring-inset {data.releasePod ===
							pod.name
								? 'bg-seal-500/15 text-seal-200 ring-seal-400/45'
								: 'text-fg-3 ring-line hover:text-fg-2'}"
						>
							{pod.name}
						</button>
					{/each}
				</form>
			{/if}

			<a
				href="/{data.repo}/releases"
				class="shrink-0 text-[12.5px] font-semibold text-accent-300 no-underline hover:underline"
			>
				{published ? 'Releases →' : 'Publish it →'}
			</a>
		</section>
	{/if}

	{#if data.steward && others.length}
		<section
			aria-label="Ownership"
			class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl bg-surface px-4 py-3 ring-1 ring-line ring-inset"
		>
			<h3 class="m-0 shrink-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">
				Held by
			</h3>
			<span class="shrink-0 font-mono text-[12px] text-fg-2">
				{data.steward.kind}
				{data.steward.key.slice(0, 6)}
			</span>
			<p class="m-0 min-w-0 flex-1 text-[12.5px] text-fg-3">
				Handing it on carries the history across, leaves a redirect where it was, and moves the
				listing — so {data.repo} keeps resolving.
			</p>
			<form
				method="POST"
				action="?/handover"
				use:enhance={keep}
				class="flex shrink-0 items-center gap-2"
			>
				<select
					name="entity"
					aria-label="Hand this repo to"
					class="cursor-pointer rounded-lg border-0 bg-bg px-2.5 py-1.5 text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-accent-400/40 focus:outline-none"
				>
					{#each others as one (one.id)}
						<option value={one.id}>{one.kind} {one.key.slice(0, 6)}</option>
					{/each}
				</select>
				<button
					type="submit"
					class="tap-44 cursor-pointer rounded-lg px-3.5 py-2 text-[13px] font-semibold text-fg-2 ring-1 ring-line-strong ring-inset hover:text-fg"
				>
					Hand it over
				</button>
			</form>
		</section>
	{/if}

	{#each ['ask', 'task', 'sketch', 'handover'] as act (act)}
		{#if errors[act]?.error}
			<p class="m-0 text-[13px] text-rose-400">{errors[act]?.error}</p>
		{/if}
	{/each}

	<div class="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
		{#each ['all', ...phases] as phase (phase)}
			{#if phase === 'all' || counts[phase]}
				<button
					type="button"
					onclick={() => (picked = phase)}
					aria-pressed={picked === phase}
					class="tap-44 cursor-pointer rounded-lg px-3 py-1.5 text-[13px] font-medium ring-1 transition-colors ring-inset {picked ===
					phase
						? 'bg-surface-3 text-fg ring-line-strong'
						: 'text-fg-2 ring-transparent hover:text-fg'}"
				>
					{phase === 'all' ? 'All' : phaseName(phase)}
					<span class="ml-1 text-fg-3 tabular-nums">{counts[phase] ?? 0}</span>
				</button>
			{/if}
		{/each}
	</div>

	{#snippet change(row: Row)}
		<li class="rounded-xl bg-surface ring-1 ring-line ring-inset hover:ring-line-strong">
			<a
				href="/{data.repo}/change/{row.number}"
				class="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 no-underline"
			>
				<span class="font-mono text-[13px] text-fg-3 tabular-nums">#{row.number}</span>
				<span class="min-w-0 flex-1 truncate text-[14px] font-medium text-fg">
					{row.says || row.task || 'Untitled'}
				</span>
				{#if row.bar}
					<span class="font-mono text-[12.5px] text-fg-3 tabular-nums">
						{row.votes ?? 0}/{row.bar}
					</span>
				{/if}
				{#if versions[row.number] && !byCut}
					<span class="font-mono text-[11.5px] text-seal-200" title="Released in">
						{versions[row.number]}
					</span>
				{/if}
				<span
					class="rounded-md px-2 py-0.5 text-[11.5px] font-semibold ring-1 ring-inset {tone(
						row.phase
					)}"
				>
					{phaseName(row.phase)}
				</span>
				<span class="text-[12px] text-fg-3">{relativeTime(row.at / 1000)}</span>
			</a>
		</li>
	{/snippet}

	{#if shown.length === 0}
		<p class="m-0 rounded-xl bg-surface px-4 py-6 text-center text-[13.5px] text-fg-3">
			{rows.length === 0
				? 'No changes yet. A push that needs more approvals than it has lands here, or open one above.'
				: 'Nothing at this status.'}
		</p>
	{:else if byCut}
		<div class="flex flex-col gap-5">
			{#each grouped as cut (cut.tag ?? 'open')}
				<section class="flex flex-col gap-2" aria-label={cut.version ?? 'Not released yet'}>
					<h3 class="m-0 flex flex-wrap items-baseline gap-x-2 text-[13px]">
						<span class="font-mono font-semibold text-seal-200">
							{cut.version ?? 'Not in a release yet'}
						</span>
						<span class="text-fg-3 tabular-nums">{cut.rows.length}</span>
						{#if cut.at}
							<span class="text-[12px] text-fg-3">{relativeTime(cut.at / 1000)}</span>
						{/if}
					</h3>
					<ul class="m-0 list-none space-y-2 p-0">
						{#each cut.rows as row (row.id)}
							{@render change(row)}
						{/each}
					</ul>
				</section>
			{/each}
		</div>
	{:else}
		<ul class="m-0 list-none space-y-2 p-0">
			{#each shown as row (row.id)}
				{@render change(row)}
			{/each}
		</ul>
	{/if}
</section>
