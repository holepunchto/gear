import Id from 'hypercore-id-encoding';
import { holderOf } from '$lib/server/repo-change';
import { error } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import {
	openRepo,
	hasRefs,
	getCommitCount,
	getBranchRefs,
	getTagRefs,
	getCommitTarget,
	getCommitHistory
} from '$lib/server/repo';
import { parseCommitMessage } from '$lib/server/commit-parse';
import type { ParsedCommit } from '$lib/server/commit-parse';
import { getPendingAdd } from '$lib/server/pending';
import { events } from '$lib/server/events';
import { getReleases } from '$lib/server/release-service';

type Holder = { inboxFor: (entity: unknown) => Promise<{ list: (repo: string) => Promise<[]> }> };

const SHUT = new Set(['released', 'landed', 'dropped']);

async function openChangeCount(users: unknown, name: string) {
	const held = users as (Holder & { joined: boolean; list: () => unknown[] }) | null;
	if (!held || !held.joined) return 0;
	let open = 0;
	for (const entity of held.list()) {
		const inbox = await held.inboxFor(entity).catch(() => null);
		if (!inbox) continue;
		const rows = (await inbox.list(name).catch(() => [])) as { phase: string }[];
		for (const row of rows) if (!SHUT.has(row.phase)) open++;
	}
	return open;
}

async function steward(locals: App.Locals, name: string) {
	const ready = (locals as unknown as { usersReady?: () => Promise<unknown> }).usersReady;
	const open = locals.users ?? ((await ready?.()) as typeof locals.users) ?? null;
	if (!open) return null;
	const held = await holderOf(open, name).catch(() => null);
	if (!held) return null;
	return { kind: open.kindOf(held) };
}

async function held(locals: App.Locals, name: string) {
	const ready = (locals as unknown as { usersReady?: () => Promise<unknown> }).usersReady;
	const users = locals.users ?? ((await ready?.()) as typeof locals.users) ?? null;
	if (!users || !users.joined) return null;

	const owner = await users.ownerOf(name).catch(() => null);
	if (!owner) return null;

	const open = await users.repo(name, await users.holdingOf(owner, name)).catch(() => null);
	return open?.remote ?? null;
}

async function missing(locals: App.Locals, name: string) {
	const ready = (locals as unknown as { usersReady?: () => Promise<unknown> }).usersReady;
	const open = locals.users ?? ((await ready?.()) as typeof locals.users) ?? null;
	if (!open || !open.joined) return error(404, 'Repository not found');

	const seen = await open.resolve(name).then(
		(out: { state: string }) => out.state,
		(err: Error) => err.message
	);

	if (seen === 'delisted') return error(410, name + ' was delisted by the Arc that held it');
	if (seen === 'private') return error(404, name + ' is held privately and not open here yet');
	if (seen === 'public' || seen === 'unknown') return error(404, 'Repository not found');
	return error(409, seen);
}

async function joined(locals: App.Locals) {
	const open = locals.users;
	if (open) return open.joined;
	const ready = (locals as unknown as { usersReady?: () => Promise<unknown> }).usersReady;
	const held = (await ready?.()) as { joined?: boolean } | null | undefined;
	return Boolean(held?.joined);
}

export const load: LayoutServerLoad = async ({ params, locals, url, depends }) => {
	const name = params.repo;
	// Tag this load so the client can ask for a re-run when an 'append'
	// event tells us someone pushed new blocks.
	depends('repo:' + name);
	depends('releases');

	// Still being added: no record and no git data yet, only the core filling
	// up. The page shows that and swaps to the repo when the add lands.
	let moved: { destination: string } | null = null;
	const users = locals.users;
	if (users && users.joined) {
		for (const arc of users.list()) {
			const gone = await users.movedTo(arc, name).catch(() => null);
			if (gone) {
				moved = { destination: gone.destination };
				break;
			}
		}
	}

	const add = getPendingAdd(name);
	if (add) {
		await events.ensureRepoAttached(locals.db, name, add.key);
		const stats = events.getRepoStats(name);
		const key = Id.encode(add.key);
		const length = stats?.length ?? 0;
		return {
			moved,
			repo: {
				name,
				key,
				length,
				contiguousLength: stats?.contiguousLength ?? 0,
				held: stats?.held ?? 0,
				buckets: stats?.buckets ?? null,
				peers: stats?.peers ?? 0,
				writable: false,
				url: `git+pear://0.${length}.${key}/${name}`,
				syncing: true,
				error: add.error,
				head: null,
				ref: null,
				refCommit: null,
				commitCount: { count: 0, capped: false },
				branches: [],
				tags: [],
				release: null,
				pearApp: false,
				changes: 0
			},
			account: { joined: Boolean(await joined(locals)) },
			steward: await steward(locals, name)
		};
	}

	const gated = await held(locals, name);
	const library = gated && (await hasRefs(gated)) ? null : await openRepo(locals.db, name);
	const remote = library ?? gated;
	if (!remote) throw await missing(locals, name);

	// Pull latest state from peers if available — safe no-op for writable cores.
	try {
		await remote.update();
	} catch {
		// non-fatal; a stale view is fine
	}

	// Branch and tag rows carry their tip commit so the lists can show what
	// was last done on each ref. Branch metadata is denormalized on the record
	// already; tags cost one object read each. Both collections are scanned
	// here anyway — getAllRefs() walked them and dropped everything but names.
	const [branches, tags, head] = await Promise.all([
		getBranchRefs(remote),
		getTagRefs(remote),
		remote.getHead()
	]);

	// The active ref scopes everything the layout shows — commit card, count,
	// and the children below. Path param on /[repo]/[ref]/..., ?ref= on
	// /[repo]/commits, HEAD otherwise.
	const refName = params.ref ?? url.searchParams.get('ref') ?? head;
	const branchEntry = branches.find((b) => b.name === refName);
	const tagEntry = branchEntry ? undefined : tags.find((t) => t.name === refName);
	let entry = branchEntry ?? tagEntry;

	// Not a branch or tag: a commit oid, full or a short prefix, browses the
	// repo as it was at that commit.
	let kind: 'branch' | 'tag' | 'commit' = tagEntry ? 'tag' : 'branch';
	if (!entry && refName) {
		const target = await getCommitTarget(remote, refName);
		const [c] = target ? await getCommitHistory(remote, target.commit, 1) : [];
		if (c) {
			kind = 'commit';
			entry = {
				name: refName,
				oid: c.oid,
				commitOid: c.oid,
				commit: {
					author: c.author,
					message: parseCommitMessage(c.message),
					timestamp: c.timestamp
				}
			};
		}
	}

	const ref = refName ? { name: refName, kind, isHead: refName === head } : null;

	// Tip commit summary + count for the repo header, both scoped to the
	// active ref. The tip rides on the ref rows already loaded above; the
	// count walks parents, capped at 1000 — beyond that we render "1000+"
	// rather than blow the load budget on huge histories.
	let refCommit: {
		oid: string;
		author: string | null;
		message: ParsedCommit;
		timestamp: number;
	} | null = null;
	let commitCount = { count: 0, capped: false };
	if (entry?.commit) {
		refCommit = {
			oid: entry.commitOid,
			author: entry.commit.author,
			message: entry.commit.message,
			timestamp: entry.commit.timestamp
		};
		commitCount = await getCommitCount(remote, entry.commitOid, 1000);
	}

	const key = Id.encode(gated ? (remote as unknown as { key: Uint8Array }).key : remote.core.key);
	const length = remote.core.length;

	// The Releases tab label and the aside card, and whether the release
	// installs with pear.
	const releases = await getReleases(locals.db);
	const release = (await releases.byName())[name] ?? null;
	const pearApp = release ? ((await releases.app(name))?.pear ?? false) : false;

	return {
		moved,
		account: { joined: Boolean(await joined(locals)) },
		steward: await steward(locals, name),
		repo: {
			name,
			key,
			length,
			contiguousLength: remote.core.contiguousLength,
			held: remote.core.contiguousLength,
			buckets: null,
			peers: remote.core.peers.length,
			writable: remote.core.writable,
			url: `git+pear://0.${length}.${key}/${name}`,
			head,
			ref,
			refCommit,
			commitCount,
			branches,
			tags,
			syncing: false,
			error: null,
			release,
			pearApp,
			changes: await openChangeCount(locals.users, name)
		}
	};
};
