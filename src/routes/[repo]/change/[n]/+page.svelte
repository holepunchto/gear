<script lang="ts">
	import { enhance } from '$app/forms';
	import { keep } from '$lib/keep';
	import { phaseName } from '$lib/change';
	import { relativeTime, isoDate } from '$lib/time';
	import { initials } from '$lib/initials';
	import SvelteMarkdown from '@humanspeak/svelte-markdown';
	import Code from '$lib/components/Code.svelte';

	type Note = {
		note: string;
		author: string;
		name: string;
		avatar: string;
		at: number;
		text: string;
		path: string;
		line: number;
		col: number;
	};

	let { data, form } = $props();

	const errors = $derived((form ?? {}) as Record<string, { error?: string } | undefined>);
	const acts = [
		'note',
		'task',
		'sketch',
		'review',
		'approve',
		'deny',
		'phase',
		'says',
		'link',
		'unlink',
		'target',
		'land',
		'autoland',
		'squash'
	];

	const row = $derived(data.change);
	const autoland = $derived(Boolean(data.autoland));
	const off = $derived(
		data.signOff as null | {
			pod: string;
			votes: number;
			bar: number;
			ungatherable: number;
			members: { id: string; name: string; signed: boolean }[];
		}
	);
	const notes = $derived((data.notes ?? []) as Note[]);
	const commits = $derived(data.held?.commits ?? []);
	const files = $derived(data.moved?.files ?? []);
	const view = $derived(
		data.view as null | {
			path: string;
			status: string;
			binary: boolean;
			big: boolean;
			added: number;
			removed: number;
			whole: string | null;
			lines: string[];
			hunks: {
				oldStart: number;
				oldLines: number;
				nowStart: number;
				nowLines: number;
				rows: { sign: string; text: string; old: number; now: number; html: string | null }[];
			}[];
		}
	);
	const branches = $derived((data.branches ?? []) as { name: string; head: boolean }[]);
	const sketch = $derived(
		(data.sketch ?? {
			ref: '',
			trunk: '',
			target: '',
			chosen: false,
			pushed: false,
			reachable: false,
			signable: false
		}) as {
			ref: string;
			trunk: string;
			target: string;
			chosen: boolean;
			pushed: boolean;
			reachable: boolean;
			signable: boolean;
		}
	);
	const governs = $derived(data.governs as null | { pod: string; why: string; bar: number });
	const others = $derived(
		(data.others ?? []) as { number: number; says: string; phase: string; state: string }[]
	);

	let hunting = $state('');
	let kind = $state('closes');
	let to = $state(0);

	let editing = $state('');
	let seeking = $state('');
	let onto = $state(data.change.ref ?? '');

	const settled = $derived([row.says, row.task, row.ref, row.phase].join('\u0000'));
	$effect(() => {
		settled;
		editing = '';
	});

	const onBranches = $derived.by(() => {
		const want = seeking.trim().toLowerCase();
		const rows = want ? branches.filter((one) => one.name.toLowerCase().includes(want)) : branches;
		return rows.slice(0, 10);
	});

	const found = $derived.by(() => {
		const want = hunting.trim().toLowerCase();
		const rows = want
			? others.filter(
					(one) =>
						String(one.number).includes(want) ||
						one.says.toLowerCase().includes(want) ||
						one.phase.includes(want)
				)
			: others;
		return rows.slice(0, 8);
	});
	const refs = $derived(
		(data.refs ?? []) as { kind: string; number: number; says: string; phase: string }[]
	);
	const pointed = $derived(
		(data.pointed ?? []) as { kind: string; number: number; says: string; phase: string }[]
	);
	const KINDS = ['closes', 'partial', 'unlocks', 're'];

	const done = $derived(['landed', 'released', 'dropped'].includes(row.phase));
	const live = $derived(!done);

	const RANK: Record<string, number> = {
		ask: 0,
		task: 1,
		sketch: 2,
		review: 3,
		landed: 4,
		released: 5,
		dropped: 5
	};
	const past = (name: string) => (RANK[name] ?? 0) < (RANK[row.phase] ?? 0);
	const firstLine = (text: string) => {
		const line = String(text || '')
			.split('\n')[0]
			.trim();
		return line.length > 90 ? line.slice(0, 90) + '…' : line;
	};

	const thread = $derived(notes.filter((note) => !note.path));

	const perLine = $derived.by(() => {
		const out = new Map<string, Note[]>();
		for (const note of notes) {
			if (!note.path) continue;
			const key = note.path + ':' + note.line;
			out.set(key, [...(out.get(key) ?? []), note]);
		}
		return out;
	});

	let openLine = $state('');

	const tone = $derived.by(() => {
		if (row.phase === 'released') return 'text-seal-200 ring-seal-400/35 bg-seal-400/10';
		if (row.phase === 'landed') return 'text-accent-300 ring-accent-400/40 bg-accent-400/10';
		if (row.phase === 'dropped') return 'text-fg-3 ring-line-strong bg-surface-2';
		if (row.phase === 'review') return 'text-amber-300 ring-amber-400/40 bg-amber-400/10';
		return 'text-pear-300 ring-pear-400/40 bg-pear-400/10';
	});

	const who = (note: Note) => note.name || note.author.slice(0, 6);
	const lineKey = (path: string, line: number) => path + ':' + line;
</script>

<svelte:head><title>#{row.number} · {row.repo} · Gear</title></svelte:head>

{#snippet avatarFor(note: Note)}
	{#if note.avatar}
		<img src={note.avatar} alt="" class="h-7 w-7 shrink-0 rounded-full bg-surface-3 object-cover" />
	{:else}
		<span
			class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-3 text-[11px] font-bold text-fg-2"
		>
			{initials(note.name) === '?' ? note.author.slice(0, 2).toUpperCase() : initials(note.name)}
		</span>
	{/if}
{/snippet}

{#snippet noteItem(note: Note)}
	<li class="flex list-none gap-2.5">
		{@render avatarFor(note)}
		<div class="min-w-0 flex-1">
			<p class="m-0 flex flex-wrap items-center gap-2 text-[12px] text-fg-3">
				<a
					href="/entity/{note.author}"
					class="font-semibold text-fg-2 no-underline hover:text-accent-300">{who(note)}</a
				>
				{#if note.path}
					<a
						href="/{row.repo}/change/{row.number}?file={encodeURIComponent(note.path)}"
						class="font-mono text-fg-3 no-underline hover:text-accent-300"
					>
						{note.path}:{note.line}{note.col ? ':' + note.col : ''}
					</a>
				{/if}
				<time datetime={isoDate(note.at / 1000)}>{relativeTime(note.at / 1000)}</time>
			</p>
			<div
				class="prose prose-sm mt-0.5 max-w-none prose-neutral prose-invert prose-headings:scroll-mt-20 prose-a:text-accent-400 prose-a:no-underline hover:prose-a:underline prose-code:rounded prose-code:bg-neutral-950 prose-code:px-1 prose-code:py-0.5 prose-code:font-mono prose-code:text-[0.9em] prose-code:text-neutral-200 prose-code:before:content-none prose-code:after:content-none prose-pre:rounded-md prose-pre:bg-neutral-950 prose-pre:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-[1em]"
			>
				<SvelteMarkdown source={note.text} renderers={{ code: Code }} />
			</div>
		</div>
	</li>
{/snippet}

{#snippet md(source: string)}
	<div
		class="prose prose-sm mt-1.5 max-w-none prose-neutral prose-invert prose-headings:scroll-mt-20 prose-a:text-accent-400 prose-a:no-underline hover:prose-a:underline prose-code:rounded prose-code:bg-neutral-950 prose-code:px-1 prose-code:py-0.5 prose-code:font-mono prose-code:text-[0.9em] prose-code:text-neutral-200 prose-code:before:content-none prose-code:after:content-none prose-pre:rounded-md prose-pre:bg-neutral-950 prose-pre:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-[1em]"
	>
		<SvelteMarkdown {source} renderers={{ code: Code }} />
	</div>
{/snippet}

{#snippet editor(which: string)}
	{#if live && editing !== which}
		<button
			type="button"
			onclick={() => (editing = which)}
			class="ml-auto cursor-pointer rounded-lg px-2 py-0.5 text-[12px] font-semibold text-fg-3 ring-1 ring-line-strong ring-inset hover:text-fg"
		>
			Edit
		</button>
	{/if}
{/snippet}

{#snippet cancel()}
	<button
		type="button"
		onclick={() => (editing = '')}
		class="cursor-pointer rounded-lg px-3 py-2 text-[13px] font-semibold text-fg-3 hover:text-fg"
	>
		Cancel
	</button>
{/snippet}

{#snippet branchForm(label: string)}
	<form method="POST" action="?/sketch" use:enhance={keep} class="mt-2 flex flex-col gap-2">
		{#if branches.length}
			<input type="hidden" name="ref" value={onto} />
			<input
				bind:value={seeking}
				placeholder="Find a branch"
				aria-label="Find a branch"
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
				spellcheck="false"
				class="min-w-0 rounded-lg border-0 bg-bg px-3 py-2 text-[12.5px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
			/>
			<ul
				class="m-0 flex max-h-44 list-none flex-col gap-1 overflow-y-auto p-0"
				aria-label="Branches"
			>
				{#each onBranches as branch (branch.name)}
					<li>
						<button
							type="button"
							onclick={() => (onto = branch.name)}
							aria-pressed={onto === branch.name}
							class="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left ring-1 ring-inset {onto ===
							branch.name
								? 'bg-surface-3 text-fg ring-line-strong'
								: 'text-fg-2 ring-transparent hover:bg-surface-2'}"
						>
							<span class="min-w-0 flex-1 truncate font-mono text-[12.5px]">{branch.name}</span>
							{#if branch.head}<span class="shrink-0 text-[11px] text-fg-3">trunk</span>{/if}
						</button>
					</li>
				{/each}
				{#if onBranches.length === 0}
					<li class="px-2.5 py-1.5 text-[12.5px] text-fg-3">No branch matches.</li>
				{/if}
			</ul>
		{:else}
			<input
				name="ref"
				required
				maxlength="128"
				placeholder="Branch it is on"
				aria-label="Branch it is on"
				autocomplete="off"
				autocapitalize="off"
				autocorrect="off"
				spellcheck="false"
				class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-3 py-2 font-mono text-[13px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
			/>
			<p class="m-0 text-[12px] text-fg-3">
				{sketch.reachable
					? 'No branches on this repo yet.'
					: 'This repo is not open here, so its branches cannot be listed.'}
			</p>
		{/if}
		<div class="flex flex-wrap items-center gap-2">
			<button
				type="submit"
				disabled={branches.length ? !onto : false}
				class="tap-44 cursor-pointer rounded-lg bg-surface-3 px-3.5 py-2 text-[13px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4 disabled:cursor-default disabled:opacity-40"
			>
				{branches.length && onto ? label + ' ' + onto : label}
			</button>
			{#if editing === 'sketch'}{@render cancel()}{/if}
		</div>
	</form>
{/snippet}

{#snippet composer(path: string, line: number)}
	<form
		method="POST"
		action="?/note"
		use:enhance={keep}
		class="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-start"
	>
		<input type="hidden" name="path" value={path} />
		<input type="hidden" name="line" value={line} />
		<textarea
			name="text"
			rows="2"
			required
			maxlength="2000"
			placeholder={path
				? `Note on ${path}:${line}`
				: 'Add a note. Markdown and code blocks are fine.'}
			aria-label="Note"
			autocapitalize="off"
			autocorrect="off"
			class="min-w-0 flex-1 resize-y rounded-lg border-0 bg-bg px-3 py-2 font-mono text-[13px] leading-[1.6] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
			autocomplete="off"
		></textarea>
		<button
			type="submit"
			class="tap-44 shrink-0 cursor-pointer self-start rounded-lg bg-surface-3 px-3.5 py-2 text-[13px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
		>
			Note
		</button>
	</form>
{/snippet}

<section class="mt-7 flex flex-col gap-4" aria-label="Change #{row.number}">
	<div
		class="sticky top-[var(--app-header,0px)] z-[9] -mx-4 flex flex-col gap-2 bg-bg/95 px-4 pt-2 pb-3 backdrop-blur-md sm:-mx-8 sm:px-8"
	>
		<a
			href="/{row.repo}/change"
			class="self-start text-[13px] text-fg-3 no-underline hover:text-accent-300"
		>
			← Changes
		</a>
		<div class="flex flex-wrap items-center gap-3">
			<span class="font-mono text-[15px] text-fg-3 tabular-nums">#{row.number}</span>
			<h2 class="m-0 min-w-0 flex-1 text-[19px] font-semibold tracking-[-0.01em] text-fg">
				{row.says || row.task || 'Untitled'}
			</h2>
			<span class="rounded-md px-2.5 py-1 text-[12px] font-semibold ring-1 ring-inset {tone}">
				{phaseName(row.phase)}
			</span>

			{#if row.phase === 'landed' && (sketch.target || sketch.trunk)}
				<form method="POST" action="?/squash" use:enhance={keep} class="self-start">
					<input type="hidden" name="ref" value={sketch.target || sketch.trunk} />
					<button
						type="submit"
						class="tap-44 cursor-pointer rounded-lg bg-accent-400 px-4 py-2.5 text-[13.5px] font-semibold text-accent-900 transition-colors hover:bg-accent-300"
					>
						Squash onto {sketch.target || sketch.trunk}
					</button>
				</form>
			{/if}

			{#if off && live}
				<span class="shrink-0 font-mono text-[13px] text-fg-2 tabular-nums">
					{off.votes}/{off.bar}
				</span>
				<form
					method="POST"
					action="?/approve"
					use:enhance={keep}
					class="flex shrink-0 items-center gap-1.5"
				>
					{#if (data.signers ?? []).length > 1}
						<select
							name="as"
							aria-label="Sign as"
							class="cursor-pointer rounded-lg border-0 bg-bg px-2 py-1.5 font-mono text-[12px] text-fg-2 ring-1 ring-line-strong ring-inset focus:ring-accent-400/40 focus:outline-none"
						>
							{#each data.signers as one (one.id)}
								<option value={one.id} selected={one.id === data.steward.id}>
									{one.kind}
									{one.id.slice(0, 6)}
								</option>
							{/each}
						</select>
					{/if}
					<button
						type="submit"
						class="tap-44 cursor-pointer rounded-lg bg-accent-400/12 px-3.5 py-2 text-[13px] font-semibold text-accent-300 ring-1 ring-accent-400/40 ring-inset hover:bg-accent-400/18"
					>
						Approve
					</button>
				</form>
				<form method="POST" action="?/deny" use:enhance={keep} class="shrink-0">
					<button
						type="submit"
						class="tap-44 cursor-pointer rounded-lg px-3.5 py-2 text-[13px] font-semibold text-rose-400 ring-1 ring-rose-500/45 ring-inset hover:bg-rose-500/10"
					>
						Deny
					</button>
				</form>
			{/if}
		</div>
		<div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-fg-3">
			<span>{data.steward.kind} {data.steward.key.slice(0, 6)}</span>
			<span class="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px]">
				{data.steward.access}
			</span>
			{#if governs?.pod}
				<span>
					Reviewed by {governs.pod}
					{#if governs.bar > 1}· {governs.bar} must sign{/if}
				</span>
			{/if}
			<time datetime={isoDate(row.at / 1000)}>{relativeTime(row.at / 1000)}</time>

			<span class="flex min-w-0 items-center gap-1.5">
				<span>into</span>
				{#if live && branches.length}
					<form method="POST" action="?/target" use:enhance={keep} class="flex items-center">
						<label class="sr-only" for="target-ref">Target branch</label>
						<select
							id="target-ref"
							name="ref"
							onchange={(e) => e.currentTarget.form?.requestSubmit()}
							class="cursor-pointer rounded-md border-0 bg-surface-2 px-1.5 py-0.5 font-mono text-[11.5px] text-fg-2 ring-1 ring-line-strong ring-inset focus:ring-accent-400/40 focus:outline-none"
						>
							{#each branches as branch (branch.name)}
								<option value={branch.name} selected={branch.name === sketch.target}>
									{branch.name}
								</option>
							{/each}
						</select>
					</form>
				{:else}
					<code class="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-fg-2">
						{sketch.target || sketch.trunk || '—'}
					</code>
				{/if}
			</span>
		</div>
	</div>

	{#each acts as act (act)}
		{#if errors[act]?.error}
			<p class="m-0 text-[13px] text-rose-400">{errors[act]?.error}</p>
		{/if}
	{/each}

	<ol class="m-0 flex list-none flex-col gap-3 p-0">
		<li aria-label="Ask" class="group/ask">
			{#if live && editing === 'ask'}
				<form method="POST" action="?/says" use:enhance={keep} class="mt-2 flex flex-col gap-2">
					<textarea
						name="says"
						rows="3"
						required
						maxlength="500"
						value={row.says}
						placeholder="What is being asked for."
						aria-label="What is being asked for"
						autocapitalize="off"
						autocorrect="off"
						class="min-w-0 flex-1 resize-y rounded-lg border-0 bg-bg px-3 py-2 font-mono text-[13px] leading-[1.6] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
						autocomplete="off"
					></textarea>
					<div class="flex flex-wrap items-center gap-2">
						<button
							type="submit"
							class="tap-44 cursor-pointer rounded-lg bg-surface-3 px-3.5 py-2 text-[13px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
						>
							Save ask
						</button>
						{@render cancel()}
					</div>
				</form>
			{:else}
				<div class="flex items-start gap-2">
					<div class="min-w-0 flex-1">{@render md(row.says || '—')}</div>
					<span class="shrink-0 opacity-60 transition-opacity group-hover/ask:opacity-100">
						{@render editor('ask')}
					</span>
				</div>
			{/if}
		</li>

		{#if row.task || live}
			<li aria-label="Task">
				<details
					open={!past('task') || editing === 'task'}
					class="group rounded-xl bg-surface ring-1 ring-line ring-inset"
				>
					<summary
						class="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden"
					>
						<span class="text-[11px] text-fg-3 group-open:hidden">▸</span>
						<span class="hidden text-[11px] text-fg-3 group-open:inline">▾</span>
						<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">
							Task
						</h3>
						<span class="min-w-0 flex-1 truncate text-[12.5px] text-fg-3 group-open:hidden">
							{firstLine(row.task)}
						</span>
					</summary>
					<div class="px-4 pb-4">
						{#if row.task}{@render editor('task')}{/if}
						{#if row.task && editing !== 'task'}
							{@render md(row.task)}
						{:else if live}
							<form
								method="POST"
								action="?/task"
								use:enhance={keep}
								class="mt-2 flex flex-col gap-2"
							>
								<textarea
									name="task"
									rows="5"
									required
									maxlength="5000"
									value={row.task}
									placeholder="What has to be done. Markdown and code blocks are fine."
									aria-label="What has to be done"
									autocapitalize="off"
									autocorrect="off"
									class="min-w-0 flex-1 resize-y rounded-lg border-0 bg-bg px-3 py-2 font-mono text-[13px] leading-[1.6] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
									autocomplete="off"
								></textarea>
								<div class="flex flex-wrap items-center gap-2">
									<button
										type="submit"
										class="tap-44 cursor-pointer rounded-lg bg-surface-3 px-3.5 py-2 text-[13px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
									>
										Set description
									</button>
									{#if editing === 'task'}{@render cancel()}{/if}
								</div>
							</form>
						{/if}
					</div>
				</details>
			</li>
		{/if}

		{#if row.ref || (live && row.task && row.phase === 'task')}
			<li aria-label="Sketch">
				<details
					open={!past('sketch') || editing === 'sketch'}
					class="group rounded-xl bg-surface ring-1 ring-line ring-inset"
				>
					<summary
						class="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden"
					>
						<span class="text-[11px] text-fg-3 group-open:hidden">▸</span>
						<span class="hidden text-[11px] text-fg-3 group-open:inline">▾</span>
						<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">
							Sketch
						</h3>
						<span
							class="min-w-0 flex-1 truncate font-mono text-[12.5px] text-fg-3 group-open:hidden"
						>
							{sketch.ref}
						</span>
					</summary>
					<div class="px-4 pb-4">
						{#if row.ref}{@render editor('sketch')}{/if}
						{#if row.ref && editing !== 'sketch'}
							<p
								class="m-0 mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[13.5px] text-fg"
							>
								<a
									href="/{row.repo}/{sketch.ref}"
									class="text-fg no-underline hover:text-accent-300">{sketch.ref}</a
								>
								{#if !sketch.pushed}
									<span class="font-sans text-[12px] text-amber-300">not pushed here yet</span>
								{/if}
							</p>
						{:else if live}
							{@render branchForm(row.ref ? 'Move sketch to' : 'Start sketch on')}
						{/if}
					</div>
				</details>
			</li>
		{/if}

		{#if off}
			<li aria-label="Review" class="rounded-xl bg-surface p-4 ring-1 ring-line ring-inset">
				<div class="flex flex-wrap items-center gap-3">
					<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">
						Review
					</h3>
					<span class="font-mono text-[13px] text-fg-2 tabular-nums">{off.votes}/{off.bar}</span>
					{#if off.ungatherable}
						<span class="text-[12px] text-amber-300">{off.ungatherable} unreachable</span>
					{/if}
				</div>
				{#if !sketch.signable}
					<p class="m-0 mt-2 text-[12.5px] text-amber-300">
						Nothing is sealed for this review yet, so no approval can be counted — the trunk move a
						Pod signs is sealed when the branch is in this repo's own history.
					</p>
				{/if}
				<ul class="m-0 mt-3 flex flex-wrap gap-2 p-0">
					{#each off.members as member (member.id)}
						<li
							class="flex list-none items-center gap-1.5 rounded-lg bg-bg px-2.5 py-1.5 text-[12.5px] ring-1 ring-line-strong ring-inset"
						>
							<span class={member.signed ? 'text-accent-300' : 'text-fg-3'}>
								{member.signed ? '✓' : '·'}
							</span>
							<span class="text-fg-2">{member.name || member.id.slice(0, 6)}</span>
						</li>
					{/each}
				</ul>
			</li>
		{:else if live && row.ref && row.phase === 'sketch'}
			<li aria-label="Review" class="rounded-xl bg-surface p-4 ring-1 ring-line ring-inset">
				<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">Review</h3>
				<form method="POST" action="?/review" use:enhance={keep} class="mt-2">
					<button
						type="submit"
						class="tap-44 cursor-pointer rounded-lg bg-amber-400/12 px-3.5 py-2 text-[13px] font-semibold text-amber-300 ring-1 ring-amber-400/40 ring-inset hover:bg-amber-400/18"
					>
						Open review
					</button>
				</form>
			</li>
		{/if}

		{#if commits.length || files.length}
			<li
				aria-label={commits.length ? 'Carried' : 'Files'}
				class="rounded-xl bg-surface p-4 ring-1 ring-line ring-inset"
			>
				<h3
					class="m-0 flex flex-wrap items-center gap-3 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase"
				>
					{commits.length ? 'Carried' : 'Files'}
					{#if files.length}
						<span class="font-mono text-[11.5px] tracking-normal normal-case">
							{files.length} changed
						</span>
					{/if}
				</h3>
				{#if commits.length}
					<ul
						class="m-0 mt-2 max-h-[120px] [scrollbar-width:thin] list-none space-y-1.5 overflow-y-auto p-0"
					>
						{#each commits as commit (commit.oid)}
							<li class="flex flex-wrap items-center gap-x-3 gap-y-1">
								<code class="font-mono text-[12px] text-fg-3">{commit.oid.slice(0, 8)}</code>
								<span class="min-w-0 flex-1 truncate text-[13.5px] text-fg">
									{commit.message.subject}
								</span>
								<span class="text-[12px] text-fg-3">{commit.author.split('<')[0].trim()}</span>
							</li>
						{/each}
					</ul>
				{/if}
				{#if files.length}
					<ul
						class="m-0 -mx-1 mt-2.5 flex [scrollbar-width:thin] list-none gap-1.5 overflow-x-auto px-1 pb-1"
						aria-label="Files"
					>
						{#each files as file (file.path)}
							{@const notesHere = notes.filter((note) => note.path === file.path).length}
							{@const here = view?.path === file.path}
							<li class="shrink-0">
								<a
									href="/{row.repo}/change/{row.number}?file={encodeURIComponent(file.path)}"
									aria-current={here ? 'true' : undefined}
									class="flex items-center gap-2 rounded-lg px-2.5 py-1.5 font-mono text-[12px] no-underline ring-1 ring-inset {here
										? 'bg-surface-3 text-fg ring-line-strong'
										: 'text-fg-2 ring-transparent hover:bg-surface-2'}"
								>
									<span class="truncate">{file.path}</span>
									<span class="shrink-0 text-[10.5px] font-semibold text-fg-3 uppercase">
										{file.status}
									</span>
									{#if notesHere}
										<span class="shrink-0 text-[11px] text-amber-300">✎{notesHere}</span>
									{/if}
								</a>
							</li>
						{/each}
					</ul>
				{/if}
			</li>
		{/if}

		{#if row.ref && !commits.length && !files.length}
			<li aria-label="Files" class="rounded-xl bg-surface p-4 ring-1 ring-line ring-inset">
				<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">Files</h3>
				<p class="m-0 mt-1.5 text-[13px] text-fg-3">
					{#if !sketch.reachable}
						This repo is not open here, so the sketch cannot be read.
					{:else if !sketch.pushed}
						Nothing is pushed to <code class="font-mono">{row.ref}</code> yet.
					{:else if sketch.trunk === row.ref}
						This sketch is on the trunk itself, so there is nothing to read it against.
					{:else}
						<code class="font-mono">{row.ref}</code>
						matches {sketch.trunk || 'the trunk'} — no code changes on it.
					{/if}
				</p>
			</li>
		{/if}

		{#if view}
			<li
				aria-label="Diff"
				class="overflow-hidden rounded-xl bg-surface ring-1 ring-line ring-inset"
			>
				<div class="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
					<code class="min-w-0 flex-1 truncate font-mono text-[12.5px] text-fg">{view.path}</code>
					<span class="text-[11.5px] font-semibold text-fg-3">{view.status}</span>
					{#if !view.binary && !view.big}
						<span class="font-mono text-[12px] text-accent-300">+{view.added}</span>
						<span class="font-mono text-[12px] text-rose-400">−{view.removed}</span>
					{/if}
					<a
						href="/{row.repo}/change/{row.number}"
						class="text-[12px] text-fg-3 no-underline hover:text-accent-300"
					>
						Close
					</a>
				</div>

				{#if view.binary}
					<p class="m-0 px-4 py-6 text-center text-[13px] text-fg-3">Binary file.</p>
				{:else if view.big}
					<p class="m-0 px-4 py-6 text-center text-[13px] text-fg-3">Too large to diff here.</p>
				{:else if view.whole !== null}
					<div class="overflow-x-auto">
						{#each view.lines as html, i (i)}
							<div class="flex items-start font-mono text-[12.5px] leading-[1.55]">
								<span class="w-16 shrink-0 px-2 text-right text-fg-3 tabular-nums select-none">
									{i + 1}
								</span>
								<span class="min-w-0 flex-1 pr-4 whitespace-pre text-fg-2">{@html html || ' '}</span
								>
							</div>
						{/each}
					</div>
				{:else}
					<div class="overflow-x-auto">
						{#each view.hunks as hunk, h (h)}
							<div class="border-b border-line last:border-b-0">
								<div class="bg-surface-2 px-3 py-1 font-mono text-[11.5px] text-fg-3 select-none">
									@@ -{hunk.oldStart},{hunk.oldLines} +{hunk.nowStart},{hunk.nowLines} @@
								</div>
								{#each hunk.rows as line, i (i)}
									{@const at = line.now || line.old}
									{@const key = lineKey(view.path, at)}
									{@const held = perLine.get(key) ?? []}
									<div
										class="flex items-start gap-0 font-mono text-[12.5px] leading-[1.55] {line.sign ===
										'+'
											? 'bg-accent-400/8'
											: line.sign === '-'
												? 'bg-rose-500/8'
												: ''}"
									>
										<button
											type="button"
											onclick={() => (openLine = openLine === key ? '' : key)}
											title="Notes on line {at}"
											class="flex w-16 shrink-0 cursor-pointer items-center justify-end gap-1 px-2 text-fg-3 select-none hover:text-accent-300"
										>
											{#if held.length}
												<span class="text-amber-300">✎{held.length}</span>
											{/if}
											<span class="tabular-nums">{at || ''}</span>
										</button>
										<span class="w-4 shrink-0 text-center text-fg-3 select-none">{line.sign}</span>
										<span class="min-w-0 flex-1 pr-4 whitespace-pre text-fg-2">
											{#if line.html}{@html line.html || ' '}{:else}{line.text || ' '}{/if}
										</span>
									</div>
									{#if openLine === key}
										<div
											class="flex flex-col gap-3 bg-bg px-4 py-3 ring-1 ring-line-strong ring-inset"
										>
											{#if held.length}
												<ul class="m-0 flex list-none flex-col gap-3 p-0">
													{#each held as note (note.note)}
														{@render noteItem(note)}
													{/each}
												</ul>
											{/if}
											{#if live && data.canNote}
												{@render composer(view.path, at)}
											{:else if !held.length}
												<p class="m-0 text-[12.5px] text-fg-3">No notes on this line.</p>
											{/if}
										</div>
									{/if}
								{/each}
							</div>
						{/each}
					</div>
				{/if}
			</li>
		{/if}

		{#if refs.length || pointed.length || (live && others.length)}
			<li aria-label="Edges">
				<details
					open={refs.length + pointed.length > 0}
					class="group rounded-xl bg-surface ring-1 ring-line ring-inset"
				>
					<summary
						class="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden"
					>
						<span class="text-[11px] text-fg-3 group-open:hidden">▸</span>
						<span class="hidden text-[11px] text-fg-3 group-open:inline">▾</span>
						<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">
							Edges
						</h3>
						<span class="min-w-0 flex-1 truncate text-[12.5px] text-fg-3 group-open:hidden"
							>{refs.length + pointed.length} linked</span
						>
					</summary>
					<div class="flex flex-col gap-3 px-4 pb-4">
						{#if refs.length || pointed.length}
							<ul class="m-0 flex list-none flex-wrap gap-2 p-0">
								{#each refs as ref (ref.kind + ref.number)}
									<li
										class="flex items-center gap-1.5 rounded-lg bg-bg px-2.5 py-1.5 text-[12.5px] ring-1 ring-line-strong ring-inset"
									>
										<span class="font-semibold text-fg-2">{ref.kind}</span>
										<a
											href="/{row.repo}/change/{ref.number}"
											class="text-accent-300 no-underline hover:underline"
										>
											#{ref.number}
										</a>
										<span class="max-w-40 truncate text-fg-3">{ref.says}</span>
										{#if live}
											<form method="POST" action="?/unlink" use:enhance={keep} class="contents">
												<input type="hidden" name="kind" value={ref.kind} />
												<input type="hidden" name="to" value={ref.number} />
												<button
													type="submit"
													aria-label="Remove this link"
													class="cursor-pointer px-1 text-fg-3 hover:text-rose-400"
												>
													✕
												</button>
											</form>
										{/if}
									</li>
								{/each}
								{#each pointed as one (one.kind + one.number)}
									<li
										class="flex items-center gap-1.5 rounded-lg bg-surface-2 px-2.5 py-1.5 text-[12.5px] ring-1 ring-line-strong ring-inset"
									>
										<a
											href="/{row.repo}/change/{one.number}"
											class="text-accent-300 no-underline hover:underline"
										>
											#{one.number}
										</a>
										<span class="text-fg-3">{one.kind} this</span>
									</li>
								{/each}
							</ul>
						{/if}

						{#if live && others.length}
							<form method="POST" action="?/link" use:enhance={keep} class="flex flex-col gap-2">
								<div
									class="flex flex-wrap items-center gap-1.5"
									role="group"
									aria-label="How it relates"
								>
									{#each KINDS as one (one)}
										<button
											type="button"
											onclick={() => (kind = one)}
											aria-pressed={kind === one}
											class="cursor-pointer rounded-lg px-2.5 py-1 text-[12px] font-medium ring-1 ring-inset {kind ===
											one
												? 'bg-surface-3 text-fg ring-line-strong'
												: 'text-fg-3 ring-transparent hover:text-fg-2'}"
										>
											{one}
										</button>
									{/each}
									<input type="hidden" name="kind" value={kind} />
								</div>

								<input
									bind:value={hunting}
									placeholder="Find a change by number, phase or words"
									aria-label="Find a change"
									autocomplete="off"
									autocapitalize="off"
									autocorrect="off"
									spellcheck="false"
									class="min-w-0 rounded-lg border-0 bg-bg px-3 py-2 text-[12.5px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
								/>

								<input type="hidden" name="to" value={to} />

								<ul class="m-0 flex max-h-44 list-none flex-col gap-1 overflow-y-auto p-0">
									{#each found as one (one.number)}
										<li>
											<button
												type="button"
												onclick={() => (to = one.number)}
												aria-pressed={to === one.number}
												class="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] ring-1 ring-inset {to ===
												one.number
													? 'bg-surface-3 text-fg ring-line-strong'
													: 'text-fg-2 ring-transparent hover:bg-surface-2'}"
											>
												<span class="shrink-0 font-mono text-fg-3 tabular-nums">#{one.number}</span>
												<span class="min-w-0 flex-1 truncate">{one.says || 'Untitled'}</span>
												<span class="shrink-0 text-[11px] text-fg-3">{phaseName(one.phase)}</span>
											</button>
										</li>
									{/each}
									{#if found.length === 0}
										<li class="px-2.5 py-1.5 text-[12.5px] text-fg-3">Nothing matches.</li>
									{/if}
								</ul>

								<button
									type="submit"
									disabled={!to}
									class="tap-44 cursor-pointer self-start rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4 disabled:cursor-default disabled:opacity-40"
								>
									{to ? kind + ' #' + to : 'Pick a change'}
								</button>
							</form>
						{/if}
					</div>
				</details>
			</li>
		{/if}

		{#if thread.length || (live && data.canNote)}
			<li aria-label="Notes">
				<details
					open={thread.length > 0 || live}
					class="group rounded-xl bg-surface ring-1 ring-line ring-inset"
				>
					<summary
						class="flex cursor-pointer list-none items-center gap-3 p-4 [&::-webkit-details-marker]:hidden"
					>
						<span class="text-[11px] text-fg-3 group-open:hidden">▸</span>
						<span class="hidden text-[11px] text-fg-3 group-open:inline">▾</span>
						<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">
							Notes
						</h3>
						<span class="min-w-0 flex-1 truncate text-[12.5px] text-fg-3 group-open:hidden"
							>{thread.length} {thread.length === 1 ? 'note' : 'notes'}</span
						>
					</summary>
					<div class="flex flex-col gap-3 px-4 pb-4">
						{#if thread.length}
							<ul class="m-0 flex list-none flex-col gap-3 p-0">
								{#each thread as note (note.note)}
									{@render noteItem(note)}
								{/each}
							</ul>
						{/if}
						{#if live && data.canNote}
							{@render composer('', 0)}
						{/if}
					</div>
				</details>
			</li>
		{/if}
	</ol>

	{#if off && live}
		<div class="flex flex-wrap items-center gap-3">
			<form method="POST" action="?/land" use:enhance={keep} class="shrink-0">
				<button
					type="submit"
					disabled={off.votes < off.bar}
					class="tap-44 cursor-pointer rounded-lg bg-accent-400 px-4 py-2.5 text-[13.5px] font-semibold text-accent-900 transition-colors hover:bg-accent-300 disabled:cursor-default disabled:bg-surface-3 disabled:text-fg-3"
				>
					{off.votes < off.bar ? `Land · ${off.votes}/${off.bar}` : 'Land'}
				</button>
			</form>

			<form method="POST" action="?/autoland" use:enhance={keep} class="flex items-center">
				<input type="hidden" name="on" value={autoland ? 'off' : 'on'} />
				<button
					type="submit"
					class="cursor-pointer text-[12.5px] text-fg-3 underline underline-offset-2 hover:text-fg-2"
				>
					{autoland
						? 'Landing automatically — switch off'
						: 'Land automatically when the bar is met'}
				</button>
			</form>
		</div>
	{/if}

	{#if live}
		<form method="POST" action="?/phase" use:enhance={keep} class="self-start">
			<input type="hidden" name="to" value="dropped" />
			<button
				type="submit"
				class="tap-44 cursor-pointer rounded-lg px-3.5 py-2 text-[13px] font-semibold text-fg-3 ring-1 ring-line-strong ring-inset hover:text-rose-400"
			>
				Drop this change
			</button>
		</form>
	{/if}
</section>
