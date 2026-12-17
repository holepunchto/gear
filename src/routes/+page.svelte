<script lang="ts">
	import { page } from '$app/state';
	import { showThreshold, thresholdVotes } from '$lib/threshold.js';
	import { enhance } from '$app/forms';
	import { invalidate, invalidateAll } from '$app/navigation';
	import { onMount, untrack } from 'svelte';
	import type { Snippet } from 'svelte';
	import { slide } from 'svelte/transition';
	import SyncRing from '$lib/components/SyncRing.svelte';
	import PeerConstellation from '$lib/components/PeerConstellation.svelte';
	import Ticker from '$lib/components/Ticker.svelte';
	import ReleaseLine from '$lib/components/releases/ReleaseLine.svelte';
	import { linkKey } from '$lib/releases';
	import type { PageProps } from './$types';

	type Repo = {
		name: string;
		key: string;
		length: number;
		contiguousLength: number;
		peers: number;
		writable: boolean;
		url: string;
		// Still being added: no record to delete yet.
		syncing: boolean;
	};
	let { data, form }: PageProps = $props();

	const BUILT: Record<string, string> = { tsc: 'TSC', indexers: 'Indexers', own: 'Own' };
	const podLabel = (name: string) => BUILT[name] ?? name;
	const madeWith = (name: string) => name in BUILT;

	const picked = $derived(page.url.searchParams.get('as') ?? '');
	let asked = $state<null | {
		open: boolean;
		dev: typeof data.dev;
		contexts: typeof data.contexts;
		seated: typeof data.seated;
		holders: typeof data.holders;
		outside: typeof data.outside;
		keys: typeof data.keys;
	}>(null);

	$effect(() => {
		if (data.open || asked) return;
		let live = true;
		(async () => {
			for (let tries = 0; live && tries < 30; tries++) {
				try {
					const res = await fetch('/api/bench' + (picked ? '?as=' + picked : ''));
					const got = await res.json();
					if (!live) return;
					if (got?.open) {
						asked = got;
						return;
					}
				} catch {
					if (!live) return;
				}
				await new Promise((wake) => setTimeout(wake, 2000));
			}
		})();
		return () => {
			live = false;
		};
	});

	const told = $derived(data.open ? null : asked);
	const ready = $derived(data.open || Boolean(asked?.open));
	const dev = $derived(told?.dev ?? data.dev);
	const contexts = $derived(told?.contexts ?? data.contexts);
	const seated = $derived(told?.seated ?? data.seated);
	const holders = $derived(told?.holders ?? data.holders ?? {});
	const outside = $derived(told?.outside ?? data.outside ?? {});
	const keys = $derived(told?.keys ?? data.keys);

	const PILE = 'pile';

	const here = $derived(
		picked === PILE ? null : (contexts.find((c) => c.id === picked) ?? contexts[0] ?? null)
	);
	const onPile = $derived(!here);

	const loose = $derived(
		contexts.filter((one) => !one.within || !contexts.some((other) => other.id === one.within))
	);

	const short = (key: string) => (key ? key.slice(0, 6) + '…' + key.slice(-4) : '');

	let invited = $state('');

	const phrase = $derived(
		form?.createDev && 'phrase' in form.createDev ? String(form.createDev.phrase) : ''
	);
	const waitingName = $derived(
		Boolean(form?.setName && 'waiting' in form.setName && form.setName.waiting)
	);
	let recovering = $state(false);
	let kept = $state(false);
	let put = $state(false);

	$effect(() => {
		phrase;
		untrack(() => {
			kept = false;
			put = false;
		});
	});

	let newPod = $state(false);
	let visibility = $state('private');
	let addTab = $state('new');

	const trouble = $derived.by(() => {
		const said = form as Record<string, unknown> | null;
		if (!said) return '';
		for (const key of Object.keys(said)) {
			const one = said[key];
			if (one && typeof one === 'object' && 'error' in one) {
				const why = (one as { error?: unknown }).error;
				if (why) return String(why);
			}
		}
		return '';
	});
	let hushed = $state('');
	let openPod = $state('');

	let podName = $state('');
	let podMembers = $state<string[]>([]);
	let chosen = $state<Record<string, string[]>>({});
	let calling = $state('');

	const pickedIn = (pod: { name: string; ids: string[] }) => chosen[pod.name] ?? pod.ids;

	let facing = $state(false);
	let dragging = $state(false);

	async function pickFace(event: Event, form: HTMLFormElement) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		await takeFace(file, form);
		input.value = '';
	}

	function droppedFace(event: DragEvent, form: HTMLFormElement) {
		event.preventDefault();
		const file = event.dataTransfer?.files?.[0];
		if (file) takeFace(file, form);
	}

	function pastedFace(event: ClipboardEvent, form: HTMLFormElement) {
		const held = event.clipboardData;
		if (!held) return;
		const file =
			held.files?.[0] ??
			[...(held.items ?? [])].find((one) => one.type.startsWith('image/'))?.getAsFile();
		if (!file) return;
		event.preventDefault();
		takeFace(file, form);
	}

	async function takeFace(file: File, form: HTMLFormElement) {
		if (!file.type.startsWith('image/')) return;
		facing = true;
		try {
			const bitmap = await createImageBitmap(file);
			const side = Math.min(bitmap.width, bitmap.height);
			const canvas = document.createElement('canvas');
			canvas.width = 128;
			canvas.height = 128;
			const paint = canvas.getContext('2d');
			if (!paint) return;
			paint.drawImage(
				bitmap,
				(bitmap.width - side) / 2,
				(bitmap.height - side) / 2,
				side,
				side,
				0,
				0,
				128,
				128
			);
			const held = form.querySelector('input[name="avatar"]') as HTMLInputElement | null;
			if (held) held.value = canvas.toDataURL('image/webp', 0.85);
			form.requestSubmit();
		} catch {
		} finally {
			facing = false;
		}
	}

	async function copyInvite(link: string, id: string) {
		try {
			await navigator.clipboard.writeText(link);
			invited = id;
			setTimeout(() => (invited = ''), 1200);
		} catch {}
	}

	let repos: Repo[] = $state((data.repos as Repo[]).map((r) => ({ ...r })));

	$effect(() => {
		repos = (data.repos as Repo[]).map((r) => ({ ...r }));
	});

	const piled = $derived(repos.filter((one) => !holders[one.name]));
	const mine = $derived(piled.filter((one) => one.writable));
	const theirs = $derived(piled.filter((one) => !one.writable));
	const shown = $derived.by(() => {
		if (onPile) return piled;
		if (!here || !contexts.length) return repos;
		return repos.filter((one) => holders[one.name] === here.id);
	});

	const within = $derived(
		here ? shown.filter((one) => holders[one.name] === here.id && !outside[one.name]) : []
	);
	const beyond = $derived(shown.filter((one) => !within.some((kept) => kept.name === one.name)));
	const elsewhere = $derived(here ? contexts.filter((one) => one.id !== here.id) : []);

	let submittingAdd = $state(false);
	let submittingCreate = $state(false);

	// Two-step delete: first click arms, second confirms. Auto-disarms after 4s.
	let pendingDelete = $state<string | null>(null);
	let pendingDeleteTimer: ReturnType<typeof setTimeout> | null = null;
	let deleting = $state<string | null>(null);
	let deleteError = $state<string | null>(null);

	function armDelete(name: string) {
		pendingDelete = name;
		deleteError = null;
		if (pendingDeleteTimer) clearTimeout(pendingDeleteTimer);
		pendingDeleteTimer = setTimeout(() => {
			pendingDelete = null;
			pendingDeleteTimer = null;
		}, 4000);
	}

	function cancelDelete() {
		pendingDelete = null;
		if (pendingDeleteTimer) {
			clearTimeout(pendingDeleteTimer);
			pendingDeleteTimer = null;
		}
	}

	const seeding = $derived(repos.filter((r: Repo) => r.peers > 0).length);
	const libraryNames = $derived(new Set(repos.map((r) => r.name)));

	// Network panel — seeded by the load, kept live by /api/events.
	let stats = $state(untrack(() => ({ ...data.stats })));
	$effect(() => {
		stats = { ...data.stats };
	});

	// Discover: a short taste here; the full list lives on /discover.
	const DISCOVER_PREVIEW = 8;
	let adding = $state<string | null>(null);
	let addError = $state<{ name: string; message: string } | null>(null);

	onMount(() => {
		const es = new EventSource('/api/events');
		es.addEventListener('stats', (e) => {
			try {
				const s = JSON.parse((e as MessageEvent).data);
				stats = { ...stats, ...s };
			} catch {
				// malformed payload — drop it
			}
		});
		es.addEventListener('release', () => invalidate('releases'));
		es.addEventListener('repo', (e) => {
			try {
				const payload = JSON.parse((e as MessageEvent).data) as {
					name: string;
					length: number;
					contiguousLength: number;
					peers: number;
				};
				const idx = repos.findIndex((r) => r.name === payload.name);
				if (idx !== -1) {
					const cur = repos[idx];
					const newUrl = cur.url.replace(/^(git\+pear:\/\/0\.)\d+(\..*)$/, `$1${payload.length}$2`);
					repos[idx] = {
						...cur,
						length: payload.length,
						contiguousLength: payload.contiguousLength,
						peers: payload.peers,
						url: newUrl
					};
				}
			} catch {
				// malformed payload — drop it
			}
		});
		return () => es.close();
	});

	async function copy(text: string) {
		try {
			await navigator.clipboard.writeText(text);
		} catch {}
	}

	function shortUrl(url: string) {
		const match = url.match(/^(git\+pear:\/\/[^.]+\.[^.]+\.)([^/]+)(\/.+)$/);
		if (!match) return url;
		const [, head, key, tail] = match;
		return head + key.slice(0, 6) + '…' + tail;
	}

	function syncLabel(r: Repo) {
		if (r.length === 0) return r.writable ? 'empty' : 'waiting for peers';
		if (r.contiguousLength >= r.length) return 'in sync';
		return `syncing ${Math.floor((r.contiguousLength / r.length) * 100)}%`;
	}
</script>

<svelte:head>
	<title>Gear</title>
</svelte:head>

{#snippet context(
	href: string,
	on: boolean,
	key: string,
	kind: string,
	name: string,
	mark: Snippet<[number]>,
	face: string = ''
)}
	<a
		{href}
		aria-current={on ? 'page' : undefined}
		class="inline-flex shrink-0 items-center gap-2.5 rounded-2xl px-3.5 py-2.5 no-underline ring-1 transition-colors ring-inset {on
			? 'bg-surface-3 text-fg ring-line-strong'
			: 'bg-surface text-fg-2 ring-line hover:text-fg'}"
	>
		{#if kind === 'Dev'}
			<span
				class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[conic-gradient(from_200deg,#23cc94,#407e62,#fb923c,#23cc94)] p-[2px]"
			>
				<span
					class="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-surface text-fg-2"
				>
					{#if face}
						<img src={face} alt="" class="h-full w-full object-cover" />
					{:else}{@render mark(14)}{/if}
				</span>
			</span>
		{:else}
			<span
				class="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-[9px] bg-surface-2 text-apricot-300 ring-1 ring-apricot-400/30 ring-inset"
			>
				{#if face}
					<img src={face} alt="" class="h-full w-full object-cover" />
				{:else}{@render mark(15)}{/if}
			</span>
		{/if}
		<span class="flex min-w-0 flex-col leading-tight">
			<span class="truncate text-[12.5px] font-semibold {name ? '' : 'font-mono'}">
				{name || short(key)}
			</span>
			<span
				class="flex items-center gap-1 text-[10.5px] font-medium tracking-wide text-fg-3 uppercase"
			>
				{kind}
			</span>
		</span>
	</a>
{/snippet}

{#snippet openMark(size: number)}
	<svg
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="1.75"
		stroke-linecap="round"
		aria-hidden="true"
	>
		<circle cx="12" cy="12" r="9" />
		<path d="M3.5 12h17" />
		<path d="M12 3.2a14 14 0 0 1 0 17.6a14 14 0 0 1 0-17.6" />
	</svg>
{/snippet}

{#snippet shutMark(size: number)}
	<svg
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="1.75"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<rect x="4.5" y="10.5" width="15" height="9.5" rx="2" />
		<path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" />
	</svg>
{/snippet}

{#snippet joinMark(size: number)}
	<svg
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="1.75"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<circle cx="5" cy="12" r="2.2" />
		<path d="M8 12h6" />
		<path d="m11.5 9 3 3-3 3" />
		<path d="M20.5 6.5a8 8 0 0 1 0 11" />
	</svg>
{/snippet}

{#snippet devMark(size: number)}
	<svg
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="1.75"
		stroke-linecap="round"
		aria-hidden="true"
	>
		<circle cx="12" cy="8" r="3.5" />
		<path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
	</svg>
{/snippet}

{#snippet pileMark(size: number)}
	<svg
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="1.75"
		stroke-linecap="round"
		aria-hidden="true"
	>
		<path d="M3.5 19h17" />
		<path d="M6 14.5h12" />
		<path d="M9 10h6" />
	</svg>
{/snippet}

{#snippet pileChip(on: boolean, count: number)}
	<a
		href="/?as={PILE}"
		aria-current={on ? 'page' : undefined}
		aria-label="The Pile — {count} loose"
		title={on ? undefined : 'The Pile — ' + count + ' loose'}
		class="inline-flex shrink-0 items-center py-2.5 no-underline transition-[padding,margin,background-color,color,box-shadow] duration-300 ease-out {on
			? 'ml-0 rounded-2xl bg-surface-3 px-3.5 text-fg ring-1 ring-line-strong ring-inset'
			: '-ml-10 w-8 justify-center rounded-l-none rounded-r-xl px-0 text-fg-3 ring-1 ring-line ring-inset hover:text-fg-2 hover:ring-line-strong'}"
	>
		<span
			class="flex h-7 shrink-0 flex-col items-center justify-center transition-[width,border-color] duration-300 {on
				? 'w-7 rounded-[9px] border border-dashed border-line-strong text-fg-3'
				: 'w-[22px] border-0'}"
		>
			{@render pileMark(on ? 15 : 16)}
			{#if !on}
				<span
					class="font-mono leading-none text-fg-3 tabular-nums {count > 999
						? 'text-[7px]'
						: count > 99
							? 'text-[8px]'
							: 'text-[9px]'}"
				>
					{count}
				</span>
			{/if}
		</span>
		<span
			aria-hidden={!on}
			class="overflow-hidden transition-[max-width,opacity] duration-300 ease-out {on
				? 'max-w-[150px] opacity-100'
				: 'max-w-0 opacity-0'}"
		>
			<span class="flex flex-col pl-2.5 leading-tight whitespace-nowrap">
				<span class="text-[12.5px] font-semibold">Pile</span>
				<span class="text-[10.5px] font-medium tracking-wide text-fg-3 uppercase">
					{count} loose
				</span>
			</span>
		</span>
	</a>
{/snippet}

{#snippet band(label: string, count: number)}
	<li class="col-span-full flex items-center gap-2.5 pt-1">
		<h3 class="m-0 text-[11px] font-semibold tracking-[0.08em] text-fg-3 uppercase">{label}</h3>
		<span class="font-mono text-[11.5px] text-fg-3 tabular-nums">{count}</span>
		<span class="h-px min-w-0 flex-1 bg-line" aria-hidden="true"></span>
	</li>
{/snippet}

{#snippet profileMark(size: number)}
	<svg
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="1.6"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
	>
		<circle cx="9" cy="8.2" r="3.4" />
		<path d="M11.5 10.7 19 18.2" />
		<path d="m16.3 15.5-1.9 1.9" />
		<path d="m18.1 17.3-1.9 1.9" />
		<path d="M3.6 19.6a5.6 5.6 0 0 1 7.3-5.3" />
	</svg>
{/snippet}

{#snippet arcMark(size: number)}
	<svg
		width={size}
		height={size}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="1.75"
		stroke-linecap="round"
		aria-hidden="true"
	>
		<path d="M3.5 16a8.5 8.5 0 0 1 17 0" />
		<circle cx="3.5" cy="18" r="1.6" />
		<circle cx="20.5" cy="18" r="1.6" />
		<circle cx="12" cy="7.5" r="1.6" />
	</svg>
{/snippet}

<main class="mx-auto flex max-w-[1280px] flex-col gap-10 px-4 pt-6 pb-20 sm:px-8 sm:pt-10">
	<div class="flex flex-wrap items-stretch gap-6">
		<section aria-label="You" class="flex min-w-0 flex-[1_1_520px] flex-col gap-4">
			{#if phrase && !put}
				<div
					aria-label="Recovery phrase"
					class="flex flex-col gap-3 rounded-2xl bg-bg p-4 ring-1 ring-apricot-400/40 ring-inset"
				>
					<div class="flex items-center gap-2">
						<span class="shrink-0 text-apricot-300">{@render shutMark(16)}</span>
						<p class="m-0 text-[11px] font-semibold tracking-[0.08em] text-apricot-200 uppercase">
							Shown once
						</p>
					</div>
					<p class="m-0 text-[12.5px] text-fg-2">
						The only copy of this Dev. Nothing here can read it back to you — lose it and the
						identity goes with it.
					</p>
					<code
						class="block rounded-[10px] bg-surface-2 px-3 py-2 font-mono text-[12.5px] leading-relaxed break-words text-neutral-100 ring-1 ring-line-strong select-all ring-inset"
					>
						{phrase}
					</code>
					<div class="flex flex-wrap items-center gap-3">
						<button
							type="button"
							onclick={() => copyInvite(phrase, 'phrase')}
							class="tap-44 shrink-0 cursor-pointer rounded-[10px] px-3 py-2 text-[12.5px] font-semibold text-fg-2 ring-1 ring-line-strong ring-inset hover:text-fg"
						>
							{invited === 'phrase' ? 'Copied' : 'Copy'}
						</button>
						<label class="flex cursor-pointer items-center gap-2 text-[12.5px] text-fg-2">
							<input
								type="checkbox"
								bind:checked={kept}
								class="h-[15px] w-[15px] cursor-pointer rounded border-0 bg-surface-2 text-apricot-400 ring-1 ring-line-strong ring-inset focus:ring-apricot-400/50"
							/>
							I have saved it somewhere safe
						</label>
						<button
							type="button"
							disabled={!kept}
							onclick={() => (put = true)}
							class="tap-44 ml-auto shrink-0 cursor-pointer rounded-[10px] bg-accent-400 px-3.5 py-2 text-[12.5px] font-semibold text-accent-900 transition-colors hover:bg-accent-300 disabled:cursor-default disabled:opacity-40"
						>
							Done
						</button>
					</div>
				</div>
			{/if}

			{#if !ready}
				<div
					class="flex min-h-[268px] flex-1 items-center justify-center rounded-2xl bg-surface ring-1 ring-line ring-inset"
				>
					<span
						class="flex h-14 w-14 items-center justify-center rounded-full bg-[conic-gradient(from_200deg,#23cc94,#407e62,#fb923c,#23cc94)] p-[3px] [animation-duration:1.8s] motion-safe:animate-spin"
						role="status"
						aria-label="Opening"
					>
						<span class="h-full w-full rounded-full bg-surface"></span>
					</span>
				</div>
			{:else}
				{#if dev}
					<form
						method="POST"
						action="?/joinArc"
						use:enhance
						class="flex min-w-0 items-center gap-2 rounded-2xl bg-surface px-3 py-2 ring-1 ring-line ring-inset"
					>
						<span class="shrink-0 text-fg-3">{@render joinMark(18)}</span>
						<label class="sr-only" for="join-link">Link</label>
						<input
							id="join-link"
							name="link"
							placeholder="Link"
							class="min-w-0 flex-1 bg-transparent text-[13px] text-neutral-100 outline-none placeholder:text-fg-3"
							autocapitalize="off"
							autocorrect="off"
							autocomplete="off"
						/>
						<button
							type="submit"
							class="tap-44 shrink-0 cursor-pointer rounded-xl px-3 py-1.5 text-[13px] font-semibold text-fg-2 ring-1 ring-line-strong ring-inset hover:text-fg"
						>
							Enter
						</button>
					</form>
				{/if}

				{#if dev}
					<div class="flex min-w-0 items-stretch gap-2">
						{@render pileChip(onPile, piled.length)}
						<nav
							aria-label="Contexts"
							class="-mr-1 flex min-w-0 [scrollbar-width:thin] items-stretch gap-2 overflow-x-auto pr-1 pb-1"
						>
							{#each loose as c (c.id)}
								{@const inside = contexts.filter((one) => one.within === c.id)}
								{#if inside.length}
									<span
										class="inline-flex shrink-0 items-center gap-1.5 rounded-[20px] p-1 ring-1 ring-apricot-400/30 ring-inset"
									>
										{@render context(
											'/?as=' + c.id,
											here?.id === c.id,
											c.key,
											c.kind,
											c.name,
											c.kind === 'Dev' ? devMark : arcMark,
											c.avatar
										)}
										{#each inside as held (held.id)}
											{@render context(
												'/?as=' + held.id,
												here?.id === held.id,
												held.key,
												held.kind,
												held.name,
												held.kind === 'Dev' ? devMark : arcMark,
												held.avatar
											)}
										{/each}
									</span>
								{:else}
									{@render context(
										'/?as=' + c.id,
										here?.id === c.id,
										c.key,
										c.kind,
										c.name,
										c.kind === 'Dev' ? devMark : arcMark,
										c.avatar
									)}
								{/if}
							{/each}

							{#if dev}
								<form method="POST" action="?/createArc" use:enhance class="contents">
									<button
										type="submit"
										title="New Arc"
										class="tap-44 inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-2xl border border-dashed border-line px-3.5 py-2.5 text-[13px] font-semibold text-fg-2 hover:border-line-strong hover:text-fg"
									>
										{@render arcMark(17)}
										New Arc
									</button>
								</form>
							{/if}
						</nav>
					</div>
				{/if}

				<div class="flex min-w-0 flex-1 flex-col gap-4 sm:flex-row sm:items-stretch">
					{#if dev || repos.length}
						<div class="flex min-w-0 flex-[1_1_270px] flex-col">
							{#if here}
								{@const tone = here.kind === 'Dev' ? 'accent' : 'apricot'}
								<div
									class="flex h-[268px] flex-col overflow-hidden rounded-2xl bg-surface ring-1 ring-inset {here.kind ===
									'Dev'
										? 'ring-accent-400/30'
										: 'ring-apricot-400/30'}"
								>
									<div
										class="flex items-center gap-3 border-l-2 px-4 py-3 {here.kind === 'Dev'
											? 'border-accent-400'
											: 'border-apricot-400'}"
									>
										<a
											href="/entity/{here.id}"
											title="Open this {here.kind}"
											class="shrink-0 no-underline {tone === 'accent'
												? 'text-accent-300'
												: 'text-apricot-300'}"
										>
											{@render (here.kind === 'Dev' ? devMark : arcMark)(18)}
										</a>
										<code
											class="min-w-0 flex-1 [scrollbar-width:none] overflow-x-auto font-mono text-[13px] whitespace-nowrap text-neutral-100 select-all"
										>
											git+pear://{here.key}
										</code>
									</div>

									{#if here.invite}
										<div
											class="flex flex-wrap items-center gap-3 border-t px-4 py-3 {here.kind ===
											'Dev'
												? 'border-accent-400/20 bg-accent-400/[0.04]'
												: 'border-apricot-400/20 bg-apricot-400/[0.05]'}"
										>
											<span
												class="flex shrink-0 items-center gap-2 text-[11px] font-semibold tracking-[0.08em] uppercase {tone ===
												'accent'
													? 'text-accent-300'
													: 'text-apricot-300'}"
											>
												{@render joinMark(16)}
												{here.kind === 'Dev' ? 'Link device' : 'Invite'}
											</span>
											<code
												class="min-w-0 flex-1 truncate rounded-lg bg-bg px-3 py-2 font-mono text-[12.5px] text-neutral-200 ring-1 ring-line-strong select-all ring-inset"
											>
												{here.invite}
											</code>
											<button
												type="button"
												onclick={() => copyInvite(here.invite, here.id)}
												class="tap-44 shrink-0 cursor-pointer rounded-xl px-4 py-2 text-[13px] font-semibold {tone ===
												'accent'
													? 'bg-accent-400 text-accent-900 hover:bg-accent-300'
													: 'bg-apricot-400 text-apricot-900 hover:bg-apricot-300'}"
											>
												{invited === here.id ? 'Copied' : 'Copy'}
											</button>
										</div>
									{/if}

									<div
										class="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line px-4 py-2.5"
									>
										<label
											class="shrink-0 text-[11px] font-semibold tracking-[0.08em] uppercase {tone ===
											'accent'
												? 'text-accent-300'
												: 'text-apricot-300'}"
											for="name-{here.id}"
										>
											Name
										</label>
										<form
											method="POST"
											action="?/setName"
											use:enhance
											class="flex min-w-0 flex-1 items-center gap-1.5"
										>
											<input type="hidden" name="id" value={here.id} />
											<input
												id="name-{here.id}"
												name="name"
												value={here.name}
												maxlength="64"
												class="min-w-0 flex-1 rounded-lg bg-bg px-2.5 py-1 text-[12.5px] text-neutral-100 ring-1 ring-line-strong outline-none ring-inset focus:ring-apricot-400/50"
												autocapitalize="off"
												autocorrect="off"
												autocomplete="off"
											/>
											<button
												type="submit"
												title={here.kind === 'Arc' && here.admin
													? 'Naming an Arc is an Admin act, and passes at ' +
														here.admin.bar +
														' of ' +
														here.admin.members
													: 'Save'}
												class="shrink-0 cursor-pointer rounded-lg px-2 py-1 text-[12px] font-semibold text-fg-3 ring-1 ring-line ring-inset hover:text-fg"
											>
												Save
											</button>
											{#if waitingName}
												<span
													title="Admin has not cleared it yet"
													class="shrink-0 font-mono text-[10px] tracking-[0.06em] text-apricot-200 uppercase"
												>
													held
												</span>
											{/if}

											<input type="hidden" name="avatar" value="" />
											<label
												title="Drop or paste an image"
												aria-label="Picture — drop or paste an image"
												ondragover={(event) => event.preventDefault()}
												ondragenter={() => (dragging = true)}
												ondragleave={() => (dragging = false)}
												ondrop={(event) => {
													dragging = false;
													droppedFace(event, event.currentTarget.form as HTMLFormElement);
												}}
												onpaste={(event) =>
													pastedFace(event, event.currentTarget.form as HTMLFormElement)}
												class="tap-44 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-dashed transition-colors {dragging
													? 'border-accent-400 bg-accent-400/10'
													: 'border-line-strong hover:border-fg-3'} {facing ? 'animate-pulse' : ''}"
											>
												{#if here.avatar}
													<img src={here.avatar} alt="" class="h-full w-full object-cover" />
												{/if}
												<input
													type="file"
													accept="image/png,image/jpeg,image/webp,image/gif"
													class="sr-only"
													onchange={(event) =>
														pickFace(event, event.currentTarget.form as HTMLFormElement)}
												/>
											</label>
											{#if here.avatar}
												<button
													type="submit"
													name="clearAvatar"
													value="1"
													class="shrink-0 cursor-pointer rounded-lg px-2 py-1 text-[12px] font-semibold text-fg-3 ring-1 ring-line ring-inset hover:text-rose-400"
												>
													Remove
												</button>
											{/if}
										</form>
									</div>

									Arc has them; a Dev governs itself, which is a Settings matter. -->
									{#if here.kind === 'Arc'}
										{@const pillars = (here.pool ?? []).filter((one) => one.pillar)}
										{#if pillars.length > 0}
											<div
												class="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line px-4 py-2.5"
											>
												<span
													class="shrink-0 text-[11px] font-semibold tracking-[0.08em] text-apricot-200 uppercase"
													title="Who holds this Arc. On the public record, and the costliest thing to change."
												>
													Pillars
												</span>
												<span class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
													{#each pillars as one (one.id)}
														<span
															title="{one.kind} · {one.id}"
															class="flex items-center gap-1.5 rounded-full px-2 py-[3px] text-[11.5px] text-fg-2 ring-1 ring-apricot-400/30 ring-inset"
														>
															<span
																class="h-[5px] w-[5px] shrink-0 rounded-full {one.kind === 'Arc'
																	? 'bg-apricot-300'
																	: 'bg-accent-300'}"
																aria-hidden="true"
															></span>
															<span class="max-w-[120px] truncate"
																>{here.names?.[one.id] || short(one.id)}</span
															>
														</span>
													{/each}
												</span>
												<a
													href="/entity/{here.id}"
													class="shrink-0 text-[12px] font-semibold text-fg-3 no-underline hover:text-fg-2"
												>
													Hold
												</a>
											</div>
										{/if}
										<ul
											class="m-0 min-h-0 flex-1 list-none overflow-y-auto border-t border-line p-0"
										>
											{#each here.pods as pod (pod.name)}
												<li class="border-b border-line last:border-b-0">
													<div class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
														<span class="flex shrink-0 items-center">
															{#each pod.ids.slice(0, 4) as id, i (id)}
																<span
																	title={here.names?.[id] || id}
																	class="h-[22px] w-[22px] rounded-full bg-[conic-gradient(from_200deg,#23cc94,#407e62,#fb923c,#23cc94)] p-px ring-2 ring-surface {i >
																	0
																		? '-ml-2'
																		: ''}"
																>
																	<span
																		class="flex h-full w-full items-center justify-center rounded-full bg-surface-2 text-[9px] font-semibold text-fg-2"
																	>
																		{(here.names?.[id] || id).slice(0, 2).toUpperCase()}
																	</span>
																</span>
															{/each}
															{#if pod.ids.length > 4}
																<span class="-ml-1 text-[11px] text-fg-3"
																	>+{pod.ids.length - 4}</span
																>
															{/if}
														</span>

														<span
															class="flex min-w-0 flex-1 items-baseline gap-1.5 truncate text-[13px] font-semibold text-fg"
														>
															{podLabel(pod.name)}
															{#if madeWith(pod.name)}
																<span
																	title="Made with the Arc"
																	class="shrink-0 text-[10px] font-medium tracking-[0.08em] text-fg-3 uppercase"
																>
																	Standing
																</span>
															{/if}
														</span>

														<span class="shrink-0 font-mono text-[12px] text-fg-3 tabular-nums">
															{showThreshold(pod.threshold) || pod.approvals}
														</span>

														<button
															type="button"
															onclick={() => (openPod = openPod === pod.name ? '' : pod.name)}
															aria-label="Configure {podLabel(pod.name)}"
															aria-expanded={openPod === pod.name}
															class="flex h-[26px] w-[26px] shrink-0 cursor-pointer items-center justify-center rounded-lg text-fg-3 ring-1 ring-line ring-inset hover:text-fg"
														>
															<svg
																width="14"
																height="14"
																viewBox="0 0 24 24"
																fill="none"
																stroke="currentColor"
																stroke-width="1.75"
																stroke-linecap="round"
																aria-hidden="true"
															>
																<path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
																<circle cx="16" cy="7" r="2" />
																<circle cx="8" cy="17" r="2" />
															</svg>
														</button>
													</div>

													{#if openPod === pod.name}
														<div
															transition:slide={{ duration: 140 }}
															class="flex flex-col gap-3 border-t border-line bg-bg px-4 py-3"
														>
															<form
																method="POST"
																action="?/setPodMembers"
																use:enhance
																class="flex flex-col gap-2.5"
															>
																<input type="hidden" name="arc" value={here.id} />
																<input type="hidden" name="name" value={pod.name} />

																<div class="flex flex-col gap-1.5">
																	{#each here.pool ?? [] as member (member.id)}
																		{@const seat = member.id}
																		<label
																			class="flex items-center gap-2.5 text-[12.5px] text-fg-2"
																		>
																			<input
																				type="checkbox"
																				name="member"
																				value={seat}
																				checked={pickedIn(pod).includes(seat)}
																				onchange={(e) => {
																					const on = (e.currentTarget as HTMLInputElement).checked;
																					const held = pickedIn(pod);
																					chosen = {
																						...chosen,
																						[pod.name]: on
																							? [...held, seat]
																							: held.filter((one) => one !== seat)
																					};
																				}}
																				class="h-3.5 w-3.5 accent-accent-400"
																			/>
																			<span
																				title={member.pillar
																					? 'Pillar · ' + member.kind
																					: member.kind}
																				class="h-[5px] w-[5px] shrink-0 rounded-full {member.kind ===
																				'Arc'
																					? 'bg-apricot-300'
																					: 'bg-accent-300'} {member.pillar ? '' : 'opacity-50'}"
																			></span>
																			{#if calling === seat}
																				<input
																					name="callThem"
																					value={here.names?.[seat] ?? ''}
																					placeholder="call them"
																					autocomplete="off"
																					onkeydown={(e) => {
																						if (e.key !== 'Enter') return;
																						e.preventDefault();
																						const value = (e.currentTarget as HTMLInputElement)
																							.value;
																						const body = new URLSearchParams({
																							arc: here.id,
																							subject: seat,
																							name: value
																						});
																						fetch('?/callThem', {
																							method: 'POST',
																							headers: {
																								'content-type': 'application/x-www-form-urlencoded'
																							},
																							body: body.toString()
																						}).then(() => {
																							calling = '';
																							invalidateAll();
																						});
																					}}
																					class="min-w-0 flex-1 border-0 border-b border-line-strong bg-transparent px-0 py-0.5 text-[12.5px] text-fg placeholder:text-fg-3 focus:border-accent-400/60 focus:outline-none"
																					autocapitalize="off"
																					autocorrect="off"
																				/>
																			{:else if here.names?.[seat]}
																				<span class="truncate">{here.names[seat]}</span>
																				<code class="font-mono text-[11px] text-fg-3"
																					>{short(seat)}</code
																				>
																				<button
																					type="button"
																					onclick={() => (calling = seat)}
																					aria-label="Rename"
																					class="ml-auto cursor-pointer text-[11px] text-fg-3 hover:text-fg"
																				>
																					rename
																				</button>
																			{:else}
																				<code class="min-w-0 flex-1 truncate font-mono text-[12px]"
																					>{seat}</code
																				>
																				<button
																					type="button"
																					onclick={() => (calling = seat)}
																					aria-label="Name them"
																					class="ml-auto cursor-pointer text-[11px] text-fg-3 hover:text-fg"
																				>
																					name
																				</button>
																			{/if}
																		</label>
																	{/each}
																</div>

																{#if (here.pending ?? []).length > 0}
																	<div class="flex flex-wrap items-center gap-1.5">
																		{#each here.pending ?? [] as held (held.id)}
																			<span
																				title="Waiting on approvals"
																				class="rounded-full px-2 py-[3px] text-[11px] text-apricot-200 ring-1 ring-apricot-400/40 ring-inset"
																			>
																				{held.kind === 'admit' ? 'joining' : 'invited'} · {held.id}
																			</span>
																		{/each}
																	</div>
																{/if}

																{#if (here.candidates ?? []).length > 0 || (here.waiting ?? []).length > 0}
																	<div class="flex flex-wrap items-center gap-1.5">
																		{#each here.candidates ?? [] as candidate (candidate.id)}
																			<button
																				type="submit"
																				formaction="?/seatMember"
																				name="member"
																				value={candidate.id}
																				title="Seat it on this one, then add it here"
																				class="ring-dashed flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-[3px] text-[11.5px] ring-1 ring-line ring-inset hover:text-fg {candidate.kind ===
																				'Dev'
																					? 'text-accent-200'
																					: 'text-apricot-200'}"
																			>
																				<span class="font-mono">+</span>
																				<span class="max-w-[120px] truncate"
																					>{here.names?.[candidate.id] || short(candidate.id)}</span
																				>
																			</button>
																		{/each}
																		{#each here.waiting ?? [] as guest (guest.id)}
																			<button
																				type="submit"
																				formaction="?/seatMember"
																				name="member"
																				value={guest.id}
																				title="Waiting at the door"
																				class="ring-dashed flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-[3px] text-[11.5px] text-fg-2 ring-1 ring-apricot-400/50 ring-inset hover:text-fg"
																			>
																				<span class="font-mono">+</span>
																				<span class="max-w-[120px] truncate"
																					>{guest.label || short(guest.id)}</span
																				>
																			</button>
																		{/each}
																	</div>
																{/if}

																<div class="flex flex-wrap items-center gap-2">
																	<label
																		class="text-[11px] font-semibold tracking-[0.08em] text-fg-3 uppercase"
																		for="bar-{pod.name}"
																	>
																		Passes at
																	</label>
																	<input
																		id="bar-{pod.name}"
																		name="approvals"
																		value={showThreshold(pod.threshold) || pod.approvals}
																		class="w-24 rounded-lg bg-surface-2 px-2.5 py-1.5 font-mono text-[12.5px] text-neutral-100 ring-1 ring-line-strong outline-none ring-inset focus:ring-apricot-400/50"
																		autocapitalize="off"
																		autocorrect="off"
																		autocomplete="off"
																	/>
																	<span class="font-mono text-[11.5px] text-fg-3">
																		{showThreshold(pod.threshold) ||
																			thresholdVotes(pod.threshold, pickedIn(pod).length)}
																	</span>
																	<button
																		type="submit"
																		class="tap-44 ml-auto cursor-pointer rounded-lg bg-surface-3 px-3 py-1.5 text-[12.5px] font-semibold text-fg ring-1 ring-line-strong ring-inset hover:bg-surface-4"
																	>
																		Save
																	</button>
																</div>
															</form>
														</div>
													{/if}
												</li>
											{/each}

											named on the node, members picked by clicking the Devs that are already drawn.
											Still the createPod action underneath. -->
											<li class="px-4 py-2.5">
												{#if newPod}
													<form
														method="POST"
														action="?/createPod"
														use:enhance={() =>
															async ({ update }) => {
																await update();
																newPod = false;
																podName = '';
																podMembers = [];
															}}
														class="flex flex-col gap-2.5"
													>
														<input type="hidden" name="arc" value={here.id} />
														<input
															type="hidden"
															name="approvals"
															value={String(Math.max(1, podMembers.length))}
														/>
														{#each podMembers as id (id)}
															<input type="hidden" name="member" value={id} />
														{/each}

														<div class="flex items-center gap-3">
															<span
																class="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border border-dashed border-apricot-400/60 text-[10px] font-semibold text-apricot-200"
															>
																{(podName || '·').slice(0, 2).toUpperCase()}
															</span>
															<input
																name="name"
																bind:value={podName}
																placeholder="Pod"
																autocomplete="off"
																class="min-w-0 flex-1 border-0 border-b border-apricot-400/40 bg-transparent px-0 py-1 text-[13px] font-semibold text-fg placeholder:text-fg-3 focus:border-apricot-400/80 focus:outline-none"
																autocapitalize="off"
																autocorrect="off"
															/>
															<span class="shrink-0 font-mono text-[12px] text-fg-3 tabular-nums">
																{Math.max(1, podMembers.length)}
															</span>
															{#if here.admin}
																<span
																	title="Making a Pod is an Admin act, and passes at {here.admin
																		.bar} of {here.admin.members}"
																	class="shrink-0 font-mono text-[10px] tracking-[0.06em] text-fg-3 uppercase tabular-nums"
																>
																	admin {here.admin.bar}
																</span>
															{/if}
															<button
																type="submit"
																aria-label="Add Pod"
																class="flex h-[26px] w-[26px] shrink-0 cursor-pointer items-center justify-center rounded-lg text-accent-200 ring-1 ring-accent-400/40 ring-inset hover:bg-accent-400/10"
															>
																<svg
																	width="13"
																	height="13"
																	viewBox="0 0 24 24"
																	fill="none"
																	stroke="currentColor"
																	stroke-width="2.25"
																	stroke-linecap="round"
																	stroke-linejoin="round"
																	aria-hidden="true"><path d="m5 13 4 4L19 7" /></svg
																>
															</button>
														</div>

														{#if (here.pool ?? []).length > 0}
															<div class="flex flex-wrap items-center gap-1.5 pl-[34px]">
																{#each here.pool ?? [] as member (member.id)}
																	{@const seat = member.id}
																	<button
																		type="button"
																		onclick={() =>
																			(podMembers = podMembers.includes(seat)
																				? podMembers.filter((one) => one !== seat)
																				: [...podMembers, seat])}
																		aria-pressed={podMembers.includes(seat)}
																		title="{member.pillar ? 'Pillar · ' : ''}{member.kind} · {here
																			.names?.[seat] || seat}"
																		class="flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-[3px] text-[11.5px] ring-1 ring-inset {podMembers.includes(
																			seat
																		)
																			? 'bg-accent-400/10 text-accent-200 ring-accent-400/40'
																			: 'text-fg-3 ring-line hover:text-fg-2'}"
																	>
																		<span
																			class="h-[5px] w-[5px] shrink-0 rounded-full {podMembers.includes(
																				seat
																			)
																				? member.kind === 'Arc'
																					? 'bg-apricot-300'
																					: 'bg-accent-400'
																				: 'bg-line-strong'}"
																			aria-hidden="true"
																		></span>
																		<span class="max-w-[120px] truncate"
																			>{here.names?.[seat] || short(seat)}</span
																		>
																	</button>
																{/each}
															</div>
														{/if}

														{#if (here.candidates ?? []).length > 0}
															<div class="flex flex-wrap items-center gap-1.5 pl-[34px]">
																<span class="text-[11px] text-fg-3">Not seated here yet</span>
																{#each here.candidates ?? [] as one (one.id)}
																	<button
																		type="submit"
																		formaction="?/seatMember"
																		name="seat"
																		value={one.id}
																		title="Seat {one.kind} {short(one.key)} in this {here.kind}"
																		class="flex cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-line-strong px-2 py-[3px] text-[11.5px] text-fg-3 hover:text-fg-2"
																	>
																		<span class="text-[12px] leading-none">+</span>
																		<span class="max-w-[120px] truncate">
																			{here.names?.[one.id] || one.kind + ' ' + short(one.key)}
																		</span>
																	</button>
																{/each}
															</div>
														{/if}
													</form>
												{:else}
													<button
														type="button"
														onclick={() => (newPod = true)}
														aria-label="New Pod"
														class="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-semibold text-fg-3 hover:text-fg"
													>
														<span
															class="flex h-[22px] w-[22px] items-center justify-center rounded-full border border-dashed border-line"
														>
															<svg
																width="12"
																height="12"
																viewBox="0 0 24 24"
																fill="none"
																stroke="currentColor"
																stroke-width="2"
																stroke-linecap="round"
																aria-hidden="true"><path d="M12 6v12M6 12h12" /></svg
															>
														</span>
														New Pod
													</button>
												{/if}
											</li>
										</ul>
									{:else}
										instead is the machines it is on. The frame carries those rather than standing
										empty. -->
										{#each here.pods as pod (pod.name)}
											<div
												class="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line px-4 py-2.5"
											>
												<span
													class="shrink-0 text-[11px] font-semibold tracking-[0.08em] text-accent-300 uppercase"
												>
													{podLabel(pod.name)}
												</span>
												<span class="min-w-0 flex-1 text-[12.5px] text-fg-3">
													{pod.members}
													{pod.members === 1 ? 'device' : 'devices'} ·
													<span class="font-mono">
														{showThreshold(pod.threshold) ||
															thresholdVotes(pod.threshold, pod.members)}
													</span>
												</span>
												<a
													href="/entity/{here.id}"
													class="shrink-0 text-[12px] font-semibold text-fg-3 no-underline hover:text-fg-2"
												>
													Raise
												</a>
											</div>
										{/each}
										<ul
											class="m-0 min-h-0 flex-1 list-none overflow-y-auto border-t border-line p-0"
										>
											{#each here.seats ?? [] as seat (seat)}
												<li class="border-b border-line last:border-b-0">
													<div class="flex items-center gap-3 px-4 py-2.5">
														<span
															class="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-surface-3 text-[9px] font-semibold text-fg-2 ring-1 ring-line ring-inset"
														>
															{(here.names?.[seat] || seat).slice(0, 2).toUpperCase()}
														</span>
														<span class="min-w-0 flex-1 truncate text-[12.5px] text-fg-2">
															{here.names?.[seat] || short(seat)}
														</span>
													</div>
												</li>
											{/each}

											<li class="px-4 py-2.5">
												<a
													href="/settings"
													class="inline-flex items-center gap-2 text-[12.5px] font-semibold text-fg-3 no-underline hover:text-fg"
												>
													<span
														class="flex h-[22px] w-[22px] items-center justify-center rounded-full border border-dashed border-line"
													>
														<svg
															width="12"
															height="12"
															viewBox="0 0 24 24"
															fill="none"
															stroke="currentColor"
															stroke-width="2"
															stroke-linecap="round"
															aria-hidden="true"><path d="M12 6v12M6 12h12" /></svg
														>
													</span>
													Link device
												</a>
											</li>
										</ul>
									{/if}
								</div>
							{:else}
								<div
									class="flex min-h-[268px] flex-1 flex-col items-center justify-center gap-4 overflow-hidden rounded-2xl bg-surface px-6 py-6 text-center ring-1 ring-line ring-inset"
								>
									<span
										class="font-display text-[56px] leading-none font-semibold tracking-[-0.03em] text-fg tabular-nums"
									>
										{piled.length}
									</span>

									<div class="flex flex-col gap-1">
										<h2
											class="m-0 font-display text-[19px] font-semibold tracking-[-0.01em] text-fg"
										>
											The Pile
										</h2>
										<p class="m-0 text-[12.5px] text-fg-3">Single-Writer / Read-Only Repos</p>
									</div>
								</div>
							{/if}
						</div>
					{/if}

					{#if !dev}
						<div class="flex min-w-0 flex-[1_1_270px] flex-col">
							<div
								class="flex min-h-[268px] flex-1 flex-col items-center justify-center gap-4 rounded-2xl bg-surface px-6 py-6 text-center ring-1 ring-line ring-inset"
							>
								<span
									class="flex h-[84px] w-[84px] shrink-0 items-center justify-center rounded-full bg-[conic-gradient(from_200deg,#23cc94,#407e62,#fb923c,#23cc94)] p-[2px] opacity-40"
								>
									<span
										class="flex h-full w-full items-center justify-center rounded-full bg-surface text-fg-2"
									>
										{@render profileMark(38)}
									</span>
								</span>

								<div class="flex flex-col gap-1">
									<h2 class="m-0 font-display text-[19px] font-semibold tracking-[-0.01em] text-fg">
										Your Profile
									</h2>
									<p class="m-0 text-[12.5px] text-fg-3">Set up your Identity</p>
								</div>

								<div class="flex w-full max-w-[250px] flex-col gap-2">
									<form method="POST" action="?/createDev" use:enhance class="flex flex-col gap-2">
										<label class="sr-only" for="dev-name">Your name</label>
										<input
											id="dev-name"
											name="name"
											placeholder="Your name"
											maxlength="64"
											class="w-full rounded-xl bg-bg px-3 py-2.5 text-center text-[13px] text-neutral-100 ring-1 ring-line-strong outline-none ring-inset focus:ring-accent-400/40"
											autocapitalize="off"
											autocorrect="off"
											autocomplete="off"
										/>
										<button
											type="submit"
											class="tap-44 w-full cursor-pointer rounded-xl bg-accent-400 px-4 py-2.5 text-[13.5px] font-semibold text-accent-900 transition-colors hover:bg-accent-300"
										>
											Create Profile
										</button>
									</form>

									{#if !recovering}
										<button
											type="button"
											onclick={() => (recovering = true)}
											class="tap-44 w-full cursor-pointer rounded-xl px-4 py-2.5 text-[13px] font-semibold text-fg-2 ring-1 ring-line-strong ring-inset hover:bg-surface-2 hover:text-fg"
										>
											Recover Profile
										</button>
									{:else}
										<form
											method="POST"
											action="?/recoverDev"
											use:enhance
											class="flex min-w-0 gap-2"
										>
											<label class="sr-only" for="recover-phrase">Recovery phrase</label>
											<input
												id="recover-phrase"
												name="phrase"
												placeholder="Recovery phrase"
												{@attach (node: HTMLInputElement) => node.focus()}
												class="min-w-0 flex-1 rounded-xl bg-bg px-3 py-2.5 text-[13px] text-neutral-100 ring-1 ring-line-strong outline-none ring-inset focus:ring-apricot-400/50"
												autocapitalize="off"
												autocorrect="off"
												autocomplete="off"
											/>
											<button
												type="submit"
												class="tap-44 shrink-0 cursor-pointer rounded-xl px-3 py-2.5 text-[13px] font-semibold text-fg-2 ring-1 ring-line-strong ring-inset hover:text-fg"
											>
												Recover
											</button>
										</form>
									{/if}
								</div>
							</div>
						</div>
					{/if}
				</div>
			{/if}
		</section>

		<div class="flex min-w-0 flex-[1_1_320px] flex-col gap-6">
			<section
				aria-label="Network"
				class="flex h-[204px] min-w-0 flex-wrap items-center justify-center gap-5 overflow-hidden rounded-[20px] bg-linear-160 from-[#10201a] to-[#0a110d] to-70% px-5 py-[22px] shadow-[inset_0_0_0_1px_rgb(93_221_173/0.14),0_24px_70px_rgb(0_0_0/0.4)]"
			>
				<PeerConstellation
					peers={stats.swarmPeers}
					blind={stats.blindPeers}
					width={160}
					height={160}
					rings
					label="You, {stats.swarmPeers} peer{stats.swarmPeers === 1
						? ''
						: 's'} and {stats.blindPeers} blind peer{stats.blindPeers === 1 ? '' : 's'}"
				/>
				<div class="grid min-w-[150px] flex-1 grid-cols-2 gap-x-4 gap-y-3.5">
					<div>
						<div class="font-display text-[26px] font-semibold tracking-[-0.02em] text-fg">
							<Ticker value={stats.peers} />
						</div>
						<div class="text-[11px] text-fg-2">peers</div>
					</div>
					<div>
						<div class="font-display text-[26px] font-semibold tracking-[-0.02em] text-fg">
							<Ticker value={stats.blindPeers} /><span class="text-base text-fg-3"
								>/{data.blindPeersConfigured}</span
							>
						</div>
						<div class="text-[11px] text-fg-2">blind peers</div>
					</div>
					<div>
						<div class="font-display text-base font-semibold text-accent-200">
							<Ticker value={seeding} />
							<span class="text-fg-3">/ {shown.length}</span>
						</div>
						<div class="text-[11px] text-fg-2">with peers</div>
					</div>
					<div>
						<div class="font-display text-base font-semibold text-fg-2">
							<Ticker value={stats.dhtNodes} />
						</div>
						<div class="text-[11px] text-fg-2">DHT nodes</div>
					</div>
				</div>
			</section>

			the left side sets. -->
			<section
				aria-label="Add a repository"
				class="flex min-h-0 min-w-0 flex-1 flex-col gap-3 rounded-2xl bg-surface px-4 py-3.5 ring-1 ring-line ring-inset"
			>
				<div class="flex shrink-0 gap-1">
					{#each [['new', 'New Repo'], ['url', 'Sync Repo']] as [key, label] (key)}
						<button
							type="button"
							onclick={() => (addTab = key)}
							aria-pressed={addTab === key}
							class="cursor-pointer rounded-lg px-2.5 py-1.5 text-[12.5px] font-semibold {addTab ===
							key
								? 'bg-surface-3 text-fg'
								: 'text-fg-3 hover:text-fg-2'}"
						>
							{label}
						</button>
					{/each}
				</div>

				{#if addTab === 'new'}
					<form
						method="POST"
						action="?/create"
						use:enhance={() => {
							submittingCreate = true;
							return async ({ update }) => {
								await update();
								submittingCreate = false;
							};
						}}
						class="flex flex-col gap-2.5"
					>
						<div class="flex gap-2">
							<input
								type="text"
								name="name"
								placeholder="my-new-repo"
								autocomplete="off"
								required
								pattern="[a-zA-Z0-9_\-]+"
								class="min-w-0 flex-1 rounded-[10px] border-0 bg-bg px-3 py-2 font-mono text-[13px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-2 focus:ring-accent-400/50 focus:outline-none"
								autocapitalize="off"
								autocorrect="off"
							/>
							<button
								type="submit"
								disabled={submittingCreate}
								class="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-[10px] bg-accent-400 px-3.5 py-2 text-[13px] font-semibold text-accent-900 transition-colors hover:bg-accent-300 disabled:opacity-60"
							>
								{submittingCreate ? 'Creating…' : 'Create'}
							</button>
						</div>

						<input type="hidden" name="visibility" value={here ? visibility : 'public'} />
						<input type="hidden" name="owner" value={here?.id ?? ''} />

						<div class="flex flex-wrap items-center gap-2">
							<div
								class="inline-flex overflow-hidden rounded-[10px] ring-1 ring-line-strong ring-inset"
							>
								{#each [['private', 'Private'], ['public', 'Public']] as [value, label] (value)}
									<button
										type="button"
										onclick={() => (visibility = value)}
										disabled={value === 'private' && !here}
										aria-pressed={(here ? visibility : 'public') === value}
										class="inline-flex cursor-pointer items-center gap-1.5 px-2.5 py-1.5 text-[12.5px] font-medium disabled:cursor-default disabled:opacity-40 {(here
											? visibility
											: 'public') === value
											? 'bg-surface-3 text-fg'
											: 'text-fg-3 hover:text-fg-2'}"
									>
										{@render (value === 'public' ? openMark : shutMark)(14)}
										{label}
									</button>
								{/each}
							</div>

							{#if here}
								<span class="flex min-w-0 items-center gap-1.5 text-[12.5px] text-fg-3">
									into
									<span
										class="shrink-0 {here.kind === 'Dev' ? 'text-accent-300' : 'text-apricot-300'}"
									>
										{@render (here.kind === 'Dev' ? devMark : arcMark)(14)}
									</span>
									<span class="truncate text-fg-2 {here.name ? '' : 'font-mono'}" title={here.key}>
										{here.name || short(here.key)}
									</span>
								</span>
							{/if}
						</div>
					</form>
				{:else}
					<form
						method="POST"
						action="?/add"
						use:enhance={() => {
							submittingAdd = true;
							return async ({ update }) => {
								await update();
								submittingAdd = false;
							};
						}}
						class="flex min-h-0 flex-1 flex-col gap-2.5"
					>
						<div class="flex gap-2">
							<input
								type="text"
								name="url"
								placeholder="git+pear://0.247.abc123…/repo"
								autocomplete="off"
								required
								class="min-w-0 flex-1 rounded-[10px] border-0 bg-bg px-3 py-2 font-mono text-[13px] text-fg ring-1 ring-line-strong ring-inset placeholder:text-fg-3 focus:ring-2 focus:ring-accent-400/50 focus:outline-none"
								autocapitalize="off"
								autocorrect="off"
							/>
							<button
								type="submit"
								disabled={submittingAdd}
								class="inline-flex shrink-0 cursor-pointer items-center justify-center rounded-[10px] px-3.5 py-2 text-[13px] font-semibold text-fg-2 ring-1 ring-line-strong transition-colors ring-inset hover:text-fg disabled:opacity-60"
							>
								{submittingAdd ? 'Syncing…' : 'Sync'}
							</button>
						</div>
						<div class="flex min-h-0 flex-1 items-center justify-center">
							<p class="m-0 max-w-[280px] text-center text-[13px] leading-relaxed text-fg-3">
								Follow a repo read-only and reseed it.
							</p>
						</div>
					</form>
				{/if}
			</section>
		</div>
	</div>

	<!-- ─── On this device ────────────────────────────────────────────────── -->
	<section aria-label="Repositories" class="flex flex-col gap-4">
		<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
			<h2 class="m-0 text-xl font-semibold tracking-[-0.01em] text-fg">Repositories</h2>
			<span class="flex items-center gap-1.5 text-[13px] text-fg-3">
				{#if onPile}
					{@render pileMark(14)}
					<span>Single-Writer / Read-Only Repos</span>
				{:else if here}
					{@render (here.kind === 'Dev' ? devMark : arcMark)(14)}
					<span title={here.key}>{here.name || short(here.key)}</span>
				{/if}
				<span class="tabular-nums">{shown.length}</span>
			</span>
		</div>

		{#if shown.length === 0}
			<div
				class="flex flex-col items-center gap-2 rounded-2xl bg-surface px-6 py-12 text-center ring-1 ring-line ring-inset"
			>
				<span class="text-fg-3">
					{@render (onPile ? pileMark : here && here.kind === 'Arc' ? arcMark : devMark)(22)}
				</span>
				<p class="m-0 text-sm text-fg-3">
					{#if !onPile}
						None
					{:else if repos.length}
						Everything here is held
					{:else}
						Nothing here yet
					{/if}
				</p>
			</div>
		{:else}
			{#snippet card(repo: Repo)}
				<li
					class="relative flex flex-col gap-3.5 rounded-2xl bg-surface p-[18px] ring-1 ring-line transition-colors ring-inset hover:bg-surface-2"
				>
					<div class="flex items-start gap-3.5">
						<SyncRing length={repo.length} contiguous={repo.contiguousLength} peers={repo.peers} />
						<div class="flex min-w-0 flex-1 flex-col gap-1">
							<div class="flex min-w-0 items-center gap-2">
								{#if repo.name === ''}
									<!-- A record with no name, left by cloning a link without
											/<name>. There is no repo page to go to. -->
									<span
										class="truncate font-display text-[17px] font-semibold tracking-[-0.01em] text-fg-2"
									>
										Unnamed · <span class="font-mono text-sm">{repo.key.slice(0, 8)}…</span>
									</span>
								{:else}
									<!-- Stretched link — before: overlay makes the whole card navigate;
											the other controls sit above it via relative z-10. -->
									<a
										href="/{repo.name}"
										class="truncate font-display text-[17px] font-semibold tracking-[-0.01em] text-fg no-underline before:absolute before:inset-0 before:rounded-2xl"
									>
										{repo.name}
									</a>
								{/if}
								{#if repo.writable}
									<span
										class="shrink-0 rounded-full bg-accent-400/12 px-[7px] py-px text-[10px] font-semibold tracking-[0.08em] text-accent-300 uppercase"
										title="You are the owner of this repository"
									>
										Owner
									</span>
								{/if}
							</div>
							{#if repo.name === ''}
								<span class="text-xs text-fg-3">
									Not a repo: a clone of a link with no repo name saved this. Delete it.
								</span>
							{:else}
								<span class="truncate font-mono text-xs text-fg-3" title={repo.url}>
									{shortUrl(repo.url)}
								</span>
							{/if}
							{#if data.badges[repo.key]?.version || data.badges[repo.key]?.pending}
								<ReleaseLine release={data.badges[repo.key]} />
							{/if}
						</div>

						<div class="relative z-10 -mt-1 -mr-1.5 flex shrink-0 items-center gap-0.5">
							{#if pendingDelete === repo.name}
								<form
									method="POST"
									action="?/delete"
									use:enhance={() => {
										deleting = repo.name;
										return async ({ result, update }) => {
											if (result.type === 'success') {
												repos = repos.filter((r) => r.name !== repo.name);
												pendingDelete = null;
												if (pendingDeleteTimer) {
													clearTimeout(pendingDeleteTimer);
													pendingDeleteTimer = null;
												}
												// Re-run loads so layout data (the search overlay's
												// library list) drops the deleted repo too.
												await invalidateAll();
											} else if (result.type === 'failure') {
												const f = result.data?.delete as { error?: string } | undefined;
												deleteError = f?.error ?? 'Delete failed';
											} else if (result.type === 'error') {
												deleteError = result.error?.message ?? 'Delete failed';
											} else {
												await update();
											}
											deleting = null;
										};
									}}
									class="contents"
								>
									<input type="hidden" name="name" value={repo.name} />
									<button
										type="submit"
										disabled={deleting === repo.name}
										class="inline-flex cursor-pointer items-center rounded-lg bg-red-500/10 px-2.5 py-1 text-xs font-semibold text-red-300 ring-1 ring-red-500/40 transition-colors ring-inset hover:bg-red-500/20 disabled:opacity-60"
										title="Click again to permanently delete"
									>
										{deleting === repo.name ? 'Deleting…' : 'Confirm'}
									</button>
									<button
										type="button"
										onclick={cancelDelete}
										aria-label="Cancel delete"
										class="tap-44 cursor-pointer rounded-lg p-1.5 text-fg-3 transition-colors hover:text-fg"
									>
										✕
									</button>
								</form>
							{:else}
								<button
									type="button"
									onclick={() => copy(repo.url)}
									title="Copy link"
									aria-label="Copy link to {repo.name}"
									class="tap-44 cursor-pointer rounded-lg p-1.5 text-fg-3 transition-colors hover:bg-surface-4 hover:text-fg"
								>
									<svg
										width="14"
										height="14"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-width="2"
										stroke-linecap="round"
										stroke-linejoin="round"
										aria-hidden="true"
									>
										<rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
										<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
									</svg>
								</button>
								<button
									type="button"
									onclick={() => armDelete(repo.name)}
									hidden={repo.syncing}
									title="Delete repository"
									aria-label="Delete {repo.name}"
									class="tap-44 cursor-pointer rounded-lg p-1.5 text-fg-3 transition-colors hover:bg-red-500/10 hover:text-red-400"
								>
									<svg
										width="14"
										height="14"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-width="2"
										stroke-linecap="round"
										stroke-linejoin="round"
										aria-hidden="true"
									>
										<path d="M3 6h18" />
										<path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
										<path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
										<path d="M10 11v6" />
										<path d="M14 11v6" />
									</svg>
								</button>
							{/if}
						</div>
					</div>

					{#if holders[repo.name] && elsewhere.length}
						<form
							method="POST"
							action="?/listUnder"
							use:enhance
							class="relative z-10 flex flex-wrap items-center gap-1.5"
						>
							<input type="hidden" name="name" value={repo.name} />
							{#each elsewhere as one (one.id)}
								<button
									type="submit"
									name="entity"
									value={one.id}
									title="List {repo.name} under {one.name || short(one.key)}"
									aria-label="List {repo.name} under {one.name || short(one.key)}"
									class="tap-44 inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-dashed px-2 py-[3px] text-[11px] {one.kind ===
									'Dev'
										? 'border-accent-400/40 text-accent-200 hover:border-accent-400'
										: 'border-apricot-400/40 text-apricot-200 hover:border-apricot-400'}"
								>
									{@render (one.kind === 'Dev' ? devMark : arcMark)(11)}
									<span class="max-w-[90px] truncate">{one.name || short(one.key)}</span>
								</button>
							{/each}
						</form>
					{/if}

					<div class="flex gap-4 text-xs text-fg-3 tabular-nums">
						<span class={repo.contiguousLength < repo.length ? 'text-apricot-300' : ''}>
							{syncLabel(repo)}
						</span>
						<span>{repo.peers} peer{repo.peers === 1 ? '' : 's'}</span>
						<span class="ml-auto">{repo.length.toLocaleString()} blocks</span>
					</div>

					{#if onPile && repo.name && repo.writable && contexts.length}
						<form
							method="POST"
							action="?/claim"
							use:enhance
							class="relative z-10 flex flex-wrap items-center gap-2 border-t border-line pt-3"
						>
							<input type="hidden" name="name" value={repo.name} />
							<span class="shrink-0 text-fg-3">{@render pileMark(14)}</span>
							<span class="shrink-0 text-[13px] text-fg-3" aria-hidden="true">→</span>
							<span class="min-w-0 flex-1 truncate text-[12.5px] text-fg-3">Your Dev</span>
							<button
								id="claim-{repo.name}"
								type="submit"
								class="tap-44 shrink-0 cursor-pointer rounded-lg px-3 py-1.5 text-[12.5px] font-semibold text-fg-2 ring-1 ring-line-strong ring-inset hover:text-fg"
							>
								Claim
							</button>
						</form>
					{/if}

					{#if deleteError && pendingDelete === repo.name}
						<p class="m-0 text-xs text-red-400">{deleteError}</p>
					{/if}
				</li>
			{/snippet}

			<ul
				class="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,360px),1fr))] gap-4 p-0"
			>
				{#if onPile}
					{#if mine.length}
						{@render band('Single-Writer', mine.length)}
						{#each mine as repo (repo.name)}{@render card(repo)}{/each}
					{/if}
					{#if theirs.length}
						{@render band('Read-Only', theirs.length)}
						{#each theirs as repo (repo.name)}{@render card(repo)}{/each}
					{/if}
				{:else if within.length}
					<li class="list-none">
						<ul
							class="m-0 flex list-none flex-col gap-4 p-3 {beyond.length
								? 'rounded-t-2xl border border-b-0'
								: 'rounded-2xl border'} {here?.kind === 'Dev'
								? 'border-accent-400/35'
								: 'border-apricot-400/35'}"
						>
							{#each within as repo (repo.name)}{@render card(repo)}{/each}
						</ul>
					</li>
					{#each beyond as repo (repo.name)}{@render card(repo)}{/each}
				{:else}
					{#each shown as repo (repo.name)}{@render card(repo)}{/each}
				{/if}
			</ul>
		{/if}
	</section>
</main>

{#if trouble && trouble !== hushed}
	<div
		role="status"
		class="pointer-events-auto fixed bottom-[calc(84px+env(safe-area-inset-bottom))] left-1/2 z-40 flex max-w-[min(520px,calc(100vw-2rem))] -translate-x-1/2 items-center gap-3 rounded-xl bg-surface-2 px-4 py-2.5 shadow-[0_18px_50px_rgb(0_0_0/0.55)] ring-1 ring-rose-400/40 ring-inset sm:bottom-6"
	>
		<p class="m-0 min-w-0 flex-1 text-[12.5px] text-rose-200">{trouble}</p>
		<button
			type="button"
			onclick={() => (hushed = trouble)}
			aria-label="Dismiss"
			class="shrink-0 cursor-pointer text-[13px] leading-none text-fg-3 hover:text-fg"
		>
			×
		</button>
	</div>
{/if}
