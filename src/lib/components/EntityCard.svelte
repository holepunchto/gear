<script lang="ts">
	import { enhance } from '$app/forms';
	import { keep } from '$lib/keep';
	import { initials } from '$lib/initials';
	import Who from '$lib/components/Who.svelte';
	import FaceDrop from '$lib/components/FaceDrop.svelte';
	import { showThreshold, thresholdVotes } from '$lib/threshold.js';

	type Card = {
		id: string;
		kind: string;
		key: string;
		name: string;
		avatar: string;
		governs: string;
		invite: string | null;
		mine: boolean;
		you: string;
		machines: number | null;
		seats: { id: string; name: string; weight: number }[];
		members: { id: string; name: string; kind: string }[];
		admin: {
			bar: number;
			members: number;
			threshold: { percent: number; modifier: number } | null;
			who: { id: string; name: string }[];
		} | null;
		pool: { id: string; name: string }[];
		adminPool: { id: string; name: string }[];
		indexing: {
			approvals: number;
			members: number;
			threshold: { percent: number; modifier: number } | null;
			who: { id: string; name: string }[];
		} | null;
		indexPool: { id: string; name: string }[];
		wills: Record<string, string>;
		recovery: string;
		vouching: { pod: string; bar: { percent: number; modifier: number } | null } | null;
		custody: {
			pool: number;
			threshold: { percent: number; modifier: number } | null;
			tenure: { percent: number; modifier: number } | null;
		};
		successor: { id: string; name: string } | null;
		overrides: { arc: string; name: string; successor: string; who: string }[];
		continues: { id: string; name: string }[];
		pods: {
			name: string;
			members: number;
			approvals: number;
			builtIn: boolean;
			who: { id: string; name: string }[];
			repos: string[];
		}[];
	};

	let { card, form }: { card: Card; form?: unknown } = $props();

	const errors = $derived((form ?? {}) as Record<string, { error?: string } | undefined>);
	const label = $derived(card.name || card.key.slice(0, 6));
	const bar = $derived(
		showThreshold(card.custody.threshold) ||
			String(thresholdVotes(card.custody.threshold, card.custody.pool) || card.seats.length)
	);
	const weighted = $derived(card.custody.pool !== card.seats.length);
	const tenureBar = $derived(showThreshold(card.custody.tenure));
	const adminBar = $derived(
		showThreshold(card.admin?.threshold ?? null) || String(card.admin?.bar ?? '')
	);
	const vouchBar = $derived(showThreshold(card.vouching?.bar ?? null));

	const indexBar = $derived(
		showThreshold(card.indexing?.threshold ?? null) || String(card.indexing?.approvals ?? '')
	);

	let from = $state('');
	const picked = $derived(from || card.pool[0]?.id || '');
	const will = $derived(card.wills[picked] ?? '');
</script>

<section class="mt-7 flex flex-col gap-4" aria-label="{card.kind} {label}">
	<div
		class="flex flex-wrap items-center gap-4 rounded-2xl bg-surface p-5 ring-1 ring-line ring-inset"
	>
		{#if card.avatar}
			<img
				src={card.avatar}
				alt=""
				class="h-14 w-14 shrink-0 rounded-full bg-surface-3 object-cover"
			/>
		{:else}
			<span
				class="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-surface-3 text-[17px] font-bold text-fg-2"
			>
				{initials(card.name) === '?' ? card.key.slice(0, 2).toUpperCase() : initials(card.name)}
			</span>
		{/if}

		<div class="flex min-w-0 flex-1 flex-col gap-1">
			<h2 class="m-0 text-[20px] font-semibold tracking-[-0.01em] text-fg">{label}</h2>
			<p class="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-fg-3">
				<span class="rounded-md bg-surface-2 px-2 py-0.5 font-semibold">{card.kind}</span>
				<code class="font-mono break-all">{card.key}</code>
			</p>
			<p class="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-fg-3">
				<span>Governs by {card.governs}</span>
				{#if card.kind === 'Arc'}
					<span>{card.seats.length} pillar{card.seats.length === 1 ? '' : 's'}</span>
					{#if card.members.length}
						<span>{card.members.length} member{card.members.length === 1 ? '' : 's'}</span>
					{/if}
				{:else}
					<span>{card.seats.length} seat{card.seats.length === 1 ? '' : 's'}</span>
				{/if}
				{#if card.machines !== null}
					<span>{card.machines} machine{card.machines === 1 ? '' : 's'}</span>
				{/if}
			</p>
		</div>
	</div>

	{#each ['setName', 'setAvatar', 'reviewRepo'] as act (act)}
		{#if errors[act]?.error}
			<p class="m-0 text-[13px] text-rose-400">{errors[act]?.error}</p>
		{/if}
	{/each}

	{#if card.mine || card.kind === 'Arc'}
		<div class="flex flex-col gap-3 rounded-2xl bg-surface p-5 ring-1 ring-line ring-inset">
			<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">Profile</h3>
			<form
				method="POST"
				action="?/setName"
				use:enhance={keep}
				class="flex flex-col gap-2 sm:flex-row"
			>
				<input
					name="name"
					value={card.name}
					maxlength="64"
					placeholder="Name"
					aria-label="Name"
					class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-3 py-2 text-[13.5px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
					autocapitalize="off"
					autocorrect="off"
					autocomplete="off"
				/>
				<button
					type="submit"
					class="tap-44 shrink-0 cursor-pointer rounded-lg bg-surface-3 px-3.5 py-2 text-[13px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
				>
					Save name
				</button>
			</form>
			<form method="POST" action="?/setAvatar" use:enhance={keep} class="flex items-center gap-2">
				<FaceDrop avatar={card.avatar} />
				{#if card.avatar}
					<button
						type="submit"
						name="clearAvatar"
						value="1"
						title="Take the picture off"
						aria-label="Take the picture off"
						class="tap-44 flex cursor-pointer items-center rounded px-1 text-fg-3 hover:text-rose-400"
					>
						×
					</button>
				{/if}
			</form>
			<form
				method="POST"
				action="?/setSuccessor"
				use:enhance={keep}
				class="flex flex-col gap-2 sm:flex-row"
			>
				<input
					name="successor"
					value={card.successor?.id ?? ''}
					maxlength="64"
					placeholder="Successor key"
					aria-label="Successor key"
					class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-3 py-2 font-mono text-[12.5px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
					autocapitalize="off"
					autocorrect="off"
					autocomplete="off"
				/>
				<button
					type="submit"
					class="tap-44 shrink-0 cursor-pointer rounded-lg bg-surface-3 px-3.5 py-2 text-[13px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
				>
					Save successor
				</button>
			</form>
			{#if card.successor?.name}
				<span class="text-[12.5px] text-fg-3">{card.successor.name}</span>
			{/if}
			{#if card.overrides.length}
				<ul class="m-0 flex list-none flex-col gap-2 border-l border-line p-0 pl-3">
					{#each card.overrides as one (one.arc)}
						<li>
							<form
								method="POST"
								action="?/setSuccessor"
								use:enhance={keep}
								class="flex flex-wrap items-center gap-2"
							>
								<input type="hidden" name="arc" value={one.arc} />
								<Who
									id={one.arc}
									name={one.name}
									href="/entity/{one.arc}"
									class="text-[12px] font-semibold text-apricot-200"
								/>
								<input
									name="successor"
									value={one.successor}
									maxlength="64"
									placeholder={card.successor?.id ?? ''}
									aria-label="Successor within {one.name || one.arc.slice(0, 6)}"
									class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-2.5 py-1.5 font-mono text-[12px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
									autocapitalize="off"
									autocorrect="off"
									autocomplete="off"
								/>
								<button
									type="submit"
									class="tap-44 cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
								>
									Set
								</button>
								{#if one.who}
									<span class="text-[12px] text-fg-3">{one.who}</span>
								{/if}
							</form>
						</li>
					{/each}
				</ul>
			{/if}
			{#if card.continues.length}
				<ul class="m-0 flex list-none flex-wrap gap-2 p-0">
					{#each card.continues as was (was.id)}
						<li
							class="rounded-lg bg-bg px-2.5 py-1 font-mono text-[11.5px] text-fg-3 ring-1 ring-line ring-inset"
						>
							← <Who id={was.id} name={was.name} />
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	{/if}

	{#if card.pods.length}
		<div class="flex flex-col gap-3 rounded-2xl bg-surface p-5 ring-1 ring-line ring-inset">
			<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">Pods</h3>
			<ul class="m-0 list-none space-y-2 p-0">
				{#each card.pods as pod (pod.name)}
					<li class="rounded-xl bg-bg p-3 ring-1 ring-line-strong ring-inset">
						<p class="m-0 flex flex-wrap items-center gap-x-3 gap-y-1">
							<span class="text-[13.5px] font-semibold text-fg">{pod.name}</span>
							<span class="font-mono text-[12px] text-fg-3 tabular-nums">
								{pod.approvals}/{pod.members}
							</span>
							{#if pod.builtIn}
								<span class="text-[11.5px] text-fg-3">standing</span>
							{/if}
						</p>
						{#if pod.who.length}
							<p class="m-0 mt-1 flex flex-wrap gap-x-2 gap-y-1 text-[12px] text-fg-3">
								{#each pod.who as one (one.id)}
									<span>{one.name || one.id.slice(0, 6)}</span>
								{/each}
							</p>
						{/if}

						<div class="mt-2 flex flex-wrap items-center gap-1.5">
							<span class="text-[11.5px] text-fg-3">Reviews</span>
							{#each pod.repos as repo (repo)}
								<form method="POST" action="?/reviewRepo" use:enhance={keep} class="contents">
									<input type="hidden" name="pod" value={pod.name} />
									<input type="hidden" name="repo" value={repo} />
									<input type="hidden" name="drop" value="yes" />
									<button
										type="submit"
										title="Stop reviewing {repo}"
										class="flex cursor-pointer items-center gap-1 rounded-lg bg-surface-2 px-2 py-1 text-[11.5px] text-fg-2 ring-1 ring-line-strong ring-inset hover:text-rose-400"
									>
										{repo}
										<span aria-hidden="true">✕</span>
									</button>
								</form>
							{/each}
							{#if pod.repos.length === 0}
								<span class="text-[11.5px] text-fg-3">nothing yet</span>
							{/if}
							<form
								method="POST"
								action="?/reviewRepo"
								use:enhance={keep}
								class="flex items-center gap-1"
							>
								<input type="hidden" name="pod" value={pod.name} />
								<input
									name="repo"
									placeholder="repo name"
									maxlength="64"
									required
									aria-label="Repo this Pod reviews"
									class="w-28 rounded-lg border-0 bg-bg px-2 py-1 text-[11.5px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
									autocapitalize="off"
									autocorrect="off"
									autocomplete="off"
								/>
								<button
									type="submit"
									class="cursor-pointer rounded-lg px-2 py-1 text-[11.5px] font-semibold text-fg-3 hover:text-accent-300"
								>
									Add
								</button>
							</form>
						</div>
					</li>
				{/each}
			</ul>
		</div>
	{/if}

	{#if card.seats.length}
		<div
			class="flex flex-col gap-3 rounded-2xl bg-surface p-5 ring-1 ring-apricot-400/25 ring-inset"
		>
			<div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-apricot-200 uppercase">
					{card.kind === 'Arc' ? 'Custody' : 'Machines'}
				</h3>
				<span class="ml-auto font-mono text-[11.5px] text-fg-3 tabular-nums">
					{bar}
				</span>
			</div>
			<ul class="m-0 flex list-none flex-wrap gap-2 p-0">
				{#each card.seats as seat (seat.id)}
					<li
						class="flex items-center gap-2 rounded-lg bg-bg py-1.5 pr-1.5 pl-2.5 text-[12.5px] text-fg-2 ring-1 ring-apricot-400/30 ring-inset"
					>
						<Who
							id={seat.id}
							name={seat.name}
							href={card.kind === 'Arc' ? '/entity/' + seat.id : ''}
						/>
						{#if weighted}
							<span class="font-mono text-[11px] text-apricot-200 tabular-nums">
								{seat.weight}
							</span>
						{/if}
						{#if card.kind === 'Arc'}
							<form method="POST" action="?/unseat" use:enhance={keep}>
								<input type="hidden" name="seat" value={seat.id} />
								<button
									type="submit"
									title={seat.id === card.you
										? 'Stand down — the epoch rotates'
										: 'Remove from Custody — the epoch rotates'}
									aria-label={seat.id === card.you
										? 'Stand down — the epoch rotates'
										: 'Remove ' +
											(seat.name || seat.id.slice(0, 6)) +
											' from Custody — the epoch rotates'}
									class="tap-44 flex cursor-pointer items-center rounded px-1 text-fg-3 hover:text-rose-400"
								>
									{seat.id === card.you ? '→' : '×'}
								</button>
							</form>
						{/if}
					</li>
				{/each}
			</ul>
			{#if card.recovery}
				<code
					class="block truncate rounded-lg bg-bg px-2.5 py-1.5 font-mono text-[11.5px] text-fg-3 ring-1 ring-line select-all ring-inset"
					title="Recovery request"
				>
					{card.recovery}
				</code>
			{/if}
			{#if errors.unseat?.error}
				<p class="m-0 text-[13px] text-rose-400">{errors.unseat?.error}</p>
			{/if}
			{#if card.kind === 'Arc' && card.pool.length}
				<form
					method="POST"
					action="?/attest"
					use:enhance={keep}
					class="flex flex-wrap items-center gap-2"
				>
					<select
						name="from"
						bind:value={from}
						aria-label="Who is succeeded"
						class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-2.5 py-1.5 text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-apricot-400/50 focus:outline-none"
					>
						{#each card.pool as one (one.id)}
							<option value={one.id}>{one.name || one.id.slice(0, 6)}</option>
						{/each}
					</select>
					<span
						class="font-mono text-[13px] {will ? 'text-apricot-200' : 'text-fg-3'}"
						title={will ? 'Their declaration is on file here' : 'No declaration on file here'}
						aria-label={will ? 'Declaration on file' : 'No declaration on file'}
					>
						{will ? '●→' : '○→'}
					</span>
					<input
						name="to"
						value={will}
						maxlength="64"
						placeholder="Successor key"
						aria-label="Who continues them"
						class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-2.5 py-1.5 font-mono text-[12px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-apricot-400/50 focus:outline-none"
						autocapitalize="off"
						autocorrect="off"
						autocomplete="off"
					/>
					<button
						type="submit"
						class="tap-44 cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
					>
						Attest
					</button>
				</form>
				{#if errors.attest?.error}
					<p class="m-0 text-[13px] text-rose-400">{errors.attest?.error}</p>
				{/if}
			{/if}
			{#if card.kind === 'Arc'}
				<details class="group">
					<summary
						class="cursor-pointer list-none text-[11px] font-semibold tracking-[0.06em] text-fg-3 uppercase select-none hover:text-fg-2"
					>
						Advanced
					</summary>
					<div class="mt-3 flex flex-col gap-3">
						<form
							method="POST"
							action="?/setBar"
							use:enhance={keep}
							class="flex flex-wrap items-center gap-2"
						>
							<span
								class="text-[11px] font-semibold tracking-[0.06em] text-fg-3 uppercase"
								id="bar-{card.id}"
							>
								Seating
							</span>
							<input
								name="bar"
								value={bar}
								maxlength="12"
								aria-labelledby="bar-{card.id}"
								class="w-24 rounded-lg border-0 bg-bg px-2.5 py-1.5 font-mono text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-apricot-400/50 focus:outline-none"
								autocapitalize="off"
								autocorrect="off"
								autocomplete="off"
							/>
							<button
								type="submit"
								class="tap-44 cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
							>
								Set
							</button>
						</form>
						<form
							method="POST"
							action="?/setTenure"
							use:enhance={keep}
							class="flex flex-wrap items-center gap-2"
						>
							<span
								class="text-[11px] font-semibold tracking-[0.06em] text-fg-3 uppercase"
								id="tenure-{card.id}"
							>
								Tenure
							</span>
							<input
								name="tenure"
								value={tenureBar}
								maxlength="12"
								aria-labelledby="tenure-{card.id}"
								class="w-24 rounded-lg border-0 bg-bg px-2.5 py-1.5 font-mono text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-apricot-400/50 focus:outline-none"
								autocapitalize="off"
								autocorrect="off"
								autocomplete="off"
							/>
							<button
								type="submit"
								class="tap-44 cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
							>
								Set
							</button>
						</form>
						{#if errors.setTenure?.error}
							<p class="m-0 text-[13px] text-rose-400">{errors.setTenure?.error}</p>
						{/if}
						{#each card.seats as seat (seat.id)}
							<form
								method="POST"
								action="?/setWeight"
								use:enhance={keep}
								class="flex flex-wrap items-center gap-2"
							>
								<input type="hidden" name="seat" value={seat.id} />
								<span class="min-w-0 flex-1 text-[12.5px] text-fg-3">
									{seat.name || seat.id.slice(0, 6)}
								</span>
								<input
									name="weight"
									value={seat.weight}
									inputmode="numeric"
									aria-label="Weight for {seat.name || seat.id.slice(0, 6)}"
									class="w-16 rounded-lg border-0 bg-bg px-2.5 py-1.5 font-mono text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-apricot-400/50 focus:outline-none"
								/>
								<button
									type="submit"
									class="tap-44 cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
								>
									Set
								</button>
							</form>
						{/each}
						{#if card.pods.length}
							<form
								method="POST"
								action="?/setVouching"
								use:enhance={keep}
								class="flex flex-wrap items-center gap-2"
							>
								<span
									class="text-[11px] font-semibold tracking-[0.06em] text-fg-3 uppercase"
									id="vouching-{card.id}"
								>
									Vouching
								</span>
								<select
									name="pod"
									aria-labelledby="vouching-{card.id}"
									class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-2.5 py-1.5 text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-apricot-400/50 focus:outline-none"
								>
									<option value="">—</option>
									{#each card.pods as pod (pod.name)}
										<option value={pod.name} selected={pod.name === card.vouching?.pod}>
											{pod.name}
										</option>
									{/each}
								</select>
								<input
									name="bar"
									value={vouchBar}
									maxlength="12"
									aria-label="Vouching bar"
									class="w-24 rounded-lg border-0 bg-bg px-2.5 py-1.5 font-mono text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-apricot-400/50 focus:outline-none"
									autocapitalize="off"
									autocorrect="off"
									autocomplete="off"
								/>
								<button
									type="submit"
									class="tap-44 cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
								>
									Set
								</button>
							</form>
						{/if}
						{#if errors.setVouching?.error}
							<p class="m-0 text-[13px] text-rose-400">{errors.setVouching?.error}</p>
						{/if}
						{#if errors.setBar?.error}
							<p class="m-0 text-[13px] text-rose-400">{errors.setBar?.error}</p>
						{/if}
						{#if errors.setWeight?.error}
							<p class="m-0 text-[13px] text-rose-400">{errors.setWeight?.error}</p>
						{/if}
					</div>
				</details>
			{/if}
		</div>
	{/if}

	{#if card.kind === 'Arc' && (card.members.length || card.admin)}
		<div class="flex flex-col gap-3 rounded-2xl bg-surface p-5 ring-1 ring-line ring-inset">
			<div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">
					Administration
				</h3>
				{#if adminBar}
					<span class="ml-auto font-mono text-[11.5px] text-fg-3 tabular-nums">
						{adminBar}
					</span>
				{/if}
			</div>
			{#if card.admin}
				<ul class="m-0 flex list-none flex-wrap gap-2 p-0">
					{#each card.admin.who as one (one.id)}
						<li
							class="flex items-center gap-2 rounded-lg bg-bg py-1.5 pr-1.5 pl-2.5 text-[12.5px] text-fg-2 ring-1 ring-accent-400/40 ring-inset"
						>
							<Who id={one.id} name={one.name} href="/entity/{one.id}" />
							<form method="POST" action="?/setAdmin" use:enhance={keep}>
								<input type="hidden" name="member" value={one.id} />
								<input type="hidden" name="drop" value="yes" />
								<button
									type="submit"
									title="Out of Administration"
									aria-label="Take {one.name || one.id.slice(0, 6)} out of Administration"
									class="tap-44 flex cursor-pointer items-center rounded px-1 text-fg-3 hover:text-rose-400"
								>
									×
								</button>
							</form>
						</li>
					{/each}
				</ul>
			{/if}
			{#if card.adminPool.length}
				<form
					method="POST"
					action="?/setAdmin"
					use:enhance={keep}
					class="flex flex-wrap items-center gap-2"
				>
					<select
						name="member"
						aria-label="Into Administration"
						class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-2.5 py-1.5 text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-accent-400/40 focus:outline-none"
					>
						{#each card.adminPool as one (one.id)}
							<option value={one.id}>{one.name || one.id.slice(0, 6)}</option>
						{/each}
					</select>
					<button
						type="submit"
						class="tap-44 shrink-0 cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
					>
						Add
					</button>
				</form>
			{/if}
			{#if card.admin}
				<details class="group">
					<summary
						class="cursor-pointer list-none text-[11px] font-semibold tracking-[0.06em] text-fg-3 uppercase select-none hover:text-fg-2"
					>
						Advanced
					</summary>
					<form
						method="POST"
						action="?/setAdminBar"
						use:enhance={keep}
						class="mt-3 flex flex-wrap items-center gap-2"
					>
						<input
							name="bar"
							value={adminBar}
							maxlength="12"
							aria-label="Administration bar"
							class="w-24 rounded-lg border-0 bg-bg px-2.5 py-1.5 font-mono text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-accent-400/40 focus:outline-none"
							autocapitalize="off"
							autocorrect="off"
							autocomplete="off"
						/>
						<button
							type="submit"
							class="tap-44 cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
						>
							Set bar
						</button>
					</form>
				</details>
			{/if}
			{#if errors.setAdmin?.error}
				<p class="m-0 text-[13px] text-rose-400">{errors.setAdmin?.error}</p>
			{/if}
			{#if errors.setAdminBar?.error}
				<p class="m-0 text-[13px] text-rose-400">{errors.setAdminBar?.error}</p>
			{/if}
			{#if card.members.length}
				<ul class="m-0 flex list-none flex-wrap gap-2 p-0">
					{#each card.members as one (one.id)}
						<li
							class="flex items-center gap-1.5 rounded-lg bg-bg px-2.5 py-1.5 text-[12.5px] text-fg-2 ring-1 ring-line-strong ring-inset"
						>
							<span
								class="h-[5px] w-[5px] shrink-0 rounded-full {one.kind === 'Arc'
									? 'bg-apricot-300'
									: 'bg-accent-300'}"
								aria-hidden="true"
							></span>
							<Who id={one.id} name={one.name} href="/entity/{one.id}" />
							<form method="POST" action="?/seat" use:enhance={keep} class="flex items-center">
								<input type="hidden" name="member" value={one.id} />
								<button
									type="submit"
									title="Invite into Custody"
									aria-label="Invite {one.name || one.id.slice(0, 6)} into Custody"
									class="tap-44 flex cursor-pointer items-center rounded px-1 text-fg-3 hover:text-apricot-200"
								>
									↑
								</button>
							</form>
							<form
								method="POST"
								action="?/removeMember"
								use:enhance={keep}
								class="flex items-center"
							>
								<input type="hidden" name="member" value={one.id} />
								<button
									type="submit"
									title="Remove from this Arc"
									aria-label="Remove {one.name || one.id.slice(0, 6)} from this Arc"
									class="tap-44 flex cursor-pointer items-center rounded px-1 text-fg-3 hover:text-rose-400"
								>
									×
								</button>
							</form>
						</li>
					{/each}
				</ul>
			{/if}
			{#if errors.seat?.error}
				<p class="m-0 text-[13px] text-rose-400">{errors.seat?.error}</p>
			{/if}
			{#if errors.removeMember?.error}
				<p class="m-0 text-[13px] text-rose-400">{errors.removeMember?.error}</p>
			{/if}
			{#if card.members.some((one) => one.id === card.you)}
				<form method="POST" action="?/leaveArc" use:enhance={keep} class="self-start">
					<button
						type="submit"
						class="tap-44 cursor-pointer rounded-lg px-3.5 py-2 text-[13px] font-semibold text-fg-3 ring-1 ring-line-strong ring-inset hover:text-rose-400"
					>
						Leave this Arc
					</button>
				</form>
			{/if}
			{#if errors.leaveArc?.error}
				<p class="m-0 text-[13px] text-rose-400">{errors.leaveArc?.error}</p>
			{/if}
			{#if card.pool.length}
				<details class="group">
					<summary
						class="cursor-pointer list-none text-[11px] font-semibold tracking-[0.06em] text-fg-3 uppercase select-none hover:text-fg-2"
					>
						Names
					</summary>
					<div class="mt-3 flex flex-col gap-2">
						{#each card.pool as one (one.id)}
							<form
								method="POST"
								action="?/setPetname"
								use:enhance={keep}
								class="flex flex-wrap items-center gap-2"
							>
								<input type="hidden" name="subject" value={one.id} />
								<code class="font-mono text-[11.5px] text-fg-3">{one.id.slice(0, 6)}</code>
								<input
									name="name"
									value={one.name}
									maxlength="64"
									aria-label="Name for {one.id.slice(0, 6)} here"
									class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-2.5 py-1.5 text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-accent-400/40 focus:outline-none"
									autocapitalize="off"
									autocorrect="off"
									autocomplete="off"
								/>
								<button
									type="submit"
									class="tap-44 cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
								>
									Set
								</button>
							</form>
						{/each}
						{#if errors.setPetname?.error}
							<p class="m-0 text-[13px] text-rose-400">{errors.setPetname?.error}</p>
						{/if}
					</div>
				</details>
				<form
					method="POST"
					action="?/recover"
					use:enhance={keep}
					class="flex flex-wrap items-start gap-2"
				>
					<select
						name="member"
						aria-label="Whose device is being recovered"
						class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-2.5 py-1.5 text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-accent-400/40 focus:outline-none"
					>
						{#each card.pool as one (one.id)}
							<option value={one.id}>{one.name || one.id.slice(0, 6)}</option>
						{/each}
					</select>
					<textarea
						name="request"
						rows="1"
						placeholder="Recovery request"
						aria-label="Recovery request"
						class="min-w-0 flex-[2] resize-y rounded-lg border-0 bg-bg px-2.5 py-1.5 font-mono text-[12px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-accent-400/40 focus:outline-none"
						autocapitalize="off"
						autocorrect="off"
						autocomplete="off"
					></textarea>
					<button
						type="submit"
						class="tap-44 shrink-0 cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
					>
						Recover
					</button>
				</form>
				{#if errors.recover?.error}
					<p class="m-0 text-[13px] text-rose-400">{errors.recover?.error}</p>
				{/if}
			{/if}
		</div>
	{/if}

	{#if card.kind === 'Arc' && card.indexing}
		<div class="flex flex-col gap-3 rounded-2xl bg-surface p-5 ring-1 ring-line ring-inset">
			<div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">
					Indexing
				</h3>
				{#if indexBar}
					<span class="ml-auto font-mono text-[11.5px] text-fg-3 tabular-nums">{indexBar}</span>
				{/if}
			</div>
			<ul class="m-0 flex list-none flex-wrap gap-2 p-0">
				{#each card.indexing.who as one (one.id)}
					<li
						class="flex items-center gap-2 rounded-lg bg-bg py-1.5 pr-1.5 pl-2.5 text-[12.5px] text-fg-2 ring-1 ring-line-strong ring-inset"
					>
						<Who id={one.id} name={one.name} href="/entity/{one.id}" />
						<form method="POST" action="?/setIndexer" use:enhance={keep}>
							<input type="hidden" name="member" value={one.id} />
							<input type="hidden" name="drop" value="yes" />
							<button
								type="submit"
								title="Out of Indexing"
								aria-label="Take {one.name || one.id.slice(0, 6)} out of Indexing"
								class="tap-44 flex cursor-pointer items-center rounded px-1 text-fg-3 hover:text-rose-400"
							>
								×
							</button>
						</form>
					</li>
				{/each}
			</ul>
			{#if card.indexPool.length}
				<form
					method="POST"
					action="?/setIndexer"
					use:enhance={keep}
					class="flex flex-wrap items-center gap-2"
				>
					<select
						name="member"
						aria-label="Into Indexing"
						class="min-w-0 flex-1 rounded-lg border-0 bg-bg px-2.5 py-1.5 text-[12.5px] text-fg ring-1 ring-line-strong ring-inset focus:ring-accent-400/40 focus:outline-none"
					>
						{#each card.indexPool as one (one.id)}
							<option value={one.id}>{one.name || one.id.slice(0, 6)}</option>
						{/each}
					</select>
					<button
						type="submit"
						class="tap-44 shrink-0 cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
					>
						Add
					</button>
				</form>
			{/if}
			{#if errors.setIndexer?.error}
				<p class="m-0 text-[13px] text-rose-400">{errors.setIndexer?.error}</p>
			{/if}
		</div>
	{/if}

	{#if card.invite}
		<div class="flex flex-col gap-2 rounded-2xl bg-surface p-5 ring-1 ring-line ring-inset">
			<h3 class="m-0 text-[12px] font-semibold tracking-[0.06em] text-fg-3 uppercase">Invite</h3>
			<code class="font-mono text-[12px] break-all text-fg-2">{card.invite}</code>
		</div>
	{/if}
</section>
