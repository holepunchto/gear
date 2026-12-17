import Id from 'hypercore-id-encoding';
import z32 from 'z32';
import Entity from 'hyperentity';
import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getAllSourceRepos } from '$lib/server/source';
import { events } from '$lib/server/events';
import { startAdd, getPendingAdds } from '$lib/server/pending';
import { getReleases, repoReleases } from '$lib/server/release-service';
import { benchUsers } from '$lib/server/bench';
import { askedFor } from '$lib/asked.js';

const repoNameRegex = /^[a-zA-Z0-9_-]+$/;

export const load: PageServerLoad = async ({ locals, depends, url }) => {
	depends('releases');

	const names = await locals.db.getRepoNames();

	// getCore with server:false/client:false → pure local metadata, no swarm
	// join and nothing to wait on. seedLibrary() in hooks.server.ts owns the
	// announce; this listing must never be what decides a repo's swarm state.
	const entries = await Promise.all(
		(names as string[]).map((name) => locals.db.getCore(name, { server: false, client: false }))
	);

	const repos = (entries as ({ name: string; core: any } | null)[])
		.filter((e): e is { name: string; core: any } => e !== null)
		.map((entry) => {
			const key = Id.encode(entry.core.key);
			return {
				name: entry.name,
				key,
				length: entry.core.length,
				contiguousLength: entry.core.contiguousLength,
				peers: entry.core.peers.length,
				writable: entry.core.writable,
				url: `git+pear://0.${entry.core.length}.${key}/${entry.name}`,
				syncing: false
			};
		});

	// Repos still being added have no record yet. List the ones in flight so
	// the library shows them filling up; a failed add only shows on its page.
	for (const add of getPendingAdds()) {
		if (add.error !== null || repos.some((r) => r.name === add.name)) continue;
		const stats = events.getRepoStats(add.name);
		const key = Id.encode(add.key);
		const length = stats?.length ?? 0;
		repos.push({
			name: add.name,
			key,
			length,
			contiguousLength: stats?.contiguousLength ?? 0,
			peers: stats?.peers ?? 0,
			writable: false,
			url: `git+pear://0.${length}.${key}/${add.name}`,
			syncing: true
		});
	}

	if (locals.users?.joined) {
		const held = (await locals.users.repoNames().catch(() => [])) as string[];
		for (const name of held) {
			if (repos.some((one) => one.name === name)) continue;
			const owner = await locals.users.ownerOf(name).catch(() => null);
			if (!owner) continue;
			const open = await locals.users
				.repo(name, await locals.users.holdingOf(owner, name))
				.catch(() => null);
			if (!open) continue;

			const key = Id.encode(open.base.key);
			repos.push({
				name,
				key,
				length: open.base.view?.core?.length ?? 0,
				contiguousLength: open.base.view?.core?.contiguousLength ?? 0,
				peers: 0,
				writable: false,
				url: `git+pear://${key}/${name}`,
				syncing: false
			});
		}
	}

	// The discover manifest streams in from the layout load (hyperconf: baked
	// config + OTA core) — the page filters out what's already in the library.
	// Network stats seed the hero panel; /api/events keeps them live.
	const users = locals.users;
	const bench = await benchUsers(users as never, {
		looking: url.searchParams.get('as') ?? '',
		names: repos.map((one) => one.name).filter(Boolean)
	});

	const releases = await (await getReleases(locals.db)).activeKeys();
	return {
		available: true,
		...bench,
		repos,
		stats: events.getStats(),
		blindPeersConfigured: ((await locals.db.getBlindPeers()) as string[]).length,
		releases,
		badges: repoReleases(releases)
	};
};

export const actions: Actions = {
	createDev: async ({ request, locals }) => {
		if (!locals.users) return fail(503, { createDev: { error: 'Still starting up' } });
		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		try {
			const phrase = await locals.users.createDev();
			if (name) await locals.users.setOwnName(name).catch(() => null);
			return { createDev: { ok: true, phrase } };
		} catch (err) {
			return fail(400, { createDev: { error: (err as Error).message } });
		}
	},

	recoverDev: async ({ request, locals }) => {
		if (!locals.users) return fail(503, { recoverDev: { error: 'Still starting up' } });
		const form = await request.formData();
		try {
			const out = await locals.users.recover(String(form.get('phrase') ?? ''));
			return { recoverDev: { ok: true, id: out.id } };
		} catch (err) {
			return fail(400, { recoverDev: { error: (err as Error).message } });
		}
	},

	claim: async ({ request, locals }) => {
		if (!locals.users) return fail(503, { claim: { error: 'Still starting up' } });
		if (!locals.users.joined) return fail(403, { claim: { error: 'No Dev yet' } });
		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		const dev = locals.users.dev;
		if (!dev) return fail(403, { claim: { error: 'No Dev yet' } });
		const known = (await locals.db.getRepoNames().catch(() => [])) as string[];
		if (!known.includes(name)) {
			return fail(404, { claim: { error: 'nothing here is called ' + (name || '""') } });
		}
		try {
			const out = await locals.users.claim(dev, name);
			return { claim: { ok: true, repo: out.repo, pod: out.pod } };
		} catch (err) {
			return fail(400, { claim: { error: (err as Error).message } });
		}
	},

	listUnder: async ({ request, locals }) => {
		if (!locals.users) return fail(503, { listUnder: { error: 'Still starting up' } });
		const users = locals.users;
		if (!users.joined) return fail(403, { listUnder: { error: 'No Dev yet' } });

		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		const onto = String(form.get('entity') ?? '').trim();

		const to = users.held(onto);
		if (!to) return fail(404, { listUnder: { error: 'that one is not held here' } });

		try {
			const from = await users.ownerOf(name);
			if (!from) return fail(404, { listUnder: { error: 'nothing here holds ' + name } });
			const out = await users.transfer(from, to, name);
			return { listUnder: { ok: true, repo: name, carried: out?.refs?.length ?? 0 } };
		} catch (err) {
			return fail(400, { listUnder: { error: (err as Error).message } });
		}
	},

	createArc: async ({ locals }) => {
		if (!locals.users) return fail(503, { createArc: { error: 'Still starting up' } });
		try {
			const arc = await locals.users.createArc();
			return { createArc: { ok: true, id: z32.encode(arc.id) } };
		} catch (err) {
			return fail(400, { createArc: { error: (err as Error).message } });
		}
	},

	joinArc: async ({ request, locals }) => {
		if (!locals.users) return fail(503, { joinArc: { error: 'Still starting up' } });
		const form = await request.formData();
		const link = String(form.get('link') ?? '').trim();
		if (!link)
			return fail(400, { joinArc: { error: 'Paste an invite, a repo link or a request' } });

		let took;
		try {
			took = await locals.users.accept(link);
		} catch (err) {
			return fail(400, { joinArc: { error: (err as Error).message } });
		}

		if (took.kind === 'repo') {
			const asked = askedFor(took.url);
			let name;
			try {
				name = await startAdd(locals.db, asked.url, {});
			} catch (err) {
				return fail(400, { joinArc: { error: (err as Error).message } });
			}
			throw redirect(303, `/${name}${asked.at}`);
		}

		return { joinArc: { ok: true, ...took } };
	},

	createPod: async ({ request, locals }) => {
		if (!locals.users) return fail(503, { createPod: { error: 'Still starting up' } });
		const form = await request.formData();
		const arcId = String(form.get('arc') ?? '');
		const name = String(form.get('name') ?? '').trim();
		const approvals = String(form.get('approvals') ?? '');

		const arc = locals.users.held(arcId);
		if (!arc) return fail(404, { createPod: { error: 'Nothing held here under that id' } });

		try {
			const chosen = form
				.getAll('member')
				.map((one) => String(one))
				.filter(Boolean);

			const made = chosen.length
				? await locals.users.setPodMembers(arc, name, chosen, approvals)
				: await locals.users.setPod(arc, name, approvals);
			if (!made) {
				return fail(400, {
					createPod: { error: 'that Pod was refused: a member is not seated here' }
				});
			}
			return { createPod: { ok: true, name } };
		} catch (err) {
			return fail(400, { createPod: { error: (err as Error).message } });
		}
	},

	retireRepo: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { retireRepo: { error: 'No Dev yet' } });
		const form = await request.formData();
		const arcId = String(form.get('arc') ?? '');
		const name = String(form.get('name') ?? '').trim();
		const to = String(form.get('to') ?? '').trim();

		const arc = users.held(arcId);
		if (!arc) return fail(404, { retireRepo: { error: 'Nothing held here under that id' } });
		try {
			return { retireRepo: { ok: true, ...(await users.retireRepo(arc, name, to)) } };
		} catch (err) {
			return fail(400, { retireRepo: { error: (err as Error).message } });
		}
	},

	suspectKey: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { suspectKey: { error: 'No Dev yet' } });
		const form = await request.formData();
		try {
			const out = await users.suspectKey(
				String(form.get('name') ?? ''),
				String(form.get('why') ?? '')
			);
			return { suspectKey: { ok: true, ...out } };
		} catch (err) {
			return fail(400, { suspectKey: { error: (err as Error).message } });
		}
	},

	setName: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { setName: { error: 'No Dev yet' } });
		const form = await request.formData();
		const id = String(form.get('id') ?? '');
		const name = String(form.get('name') ?? '');
		const avatar = String(form.get('avatar') ?? '').trim();
		const clear = String(form.get('clearAvatar') ?? '') === '1';
		try {
			const one = users.dev && z32.encode(users.dev.id) === id ? users.dev : users.held(id);
			if (!one) return fail(404, { setName: { error: 'Nothing held here under that id' } });

			let facing = null;
			if (avatar || clear) {
				try {
					facing = await users.setAvatar(one, clear ? '' : avatar);
				} catch (err) {
					return fail(400, { setName: { error: (err as Error).message } });
				}
			}

			if (facing && !name) return { setName: { ok: true, waiting: Boolean(facing.waiting) } };

			if (users.dev && z32.encode(users.dev.id) === id) {
				return { setName: { ok: true, ...(await users.setOwnName(name)) } };
			}
			return { setName: { ok: true, ...(await users.setEntityName(one, name)) } };
		} catch (err) {
			return fail(400, { setName: { error: (err as Error).message } });
		}
	},

	setReviewPod: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { setReviewPod: { error: 'No Dev yet' } });
		const form = await request.formData();
		const entity = users.held(String(form.get('arc') ?? ''));
		if (!entity) return fail(404, { setReviewPod: { error: 'That one is not on this install' } });
		try {
			const out = await users.setReviewPod(
				entity,
				String(form.get('pod') ?? ''),
				String(form.get('repo') ?? '')
			);
			return { setReviewPod: { ok: true, ...out } };
		} catch (err) {
			return fail(400, { setReviewPod: { error: (err as Error).message } });
		}
	},

	clearReviewPod: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { clearReviewPod: { error: 'No Dev yet' } });
		const form = await request.formData();
		const entity = users.held(String(form.get('arc') ?? ''));
		if (!entity) return fail(404, { clearReviewPod: { error: 'That one is not on this install' } });
		try {
			const out = await users.clearReviewPod(
				entity,
				String(form.get('pod') ?? ''),
				String(form.get('repo') ?? '')
			);
			return { clearReviewPod: { ok: true, ...out } };
		} catch (err) {
			return fail(400, { clearReviewPod: { error: (err as Error).message } });
		}
	},

	callThem: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { callThem: { error: 'No Dev yet' } });
		const form = await request.formData();
		const entity = users.held(String(form.get('arc') ?? ''));
		if (!entity) return fail(404, { callThem: { error: 'Nothing held here under that id' } });
		const subject = String(form.get('subject') ?? '');
		const name = String(form.get('name') ?? '');
		try {
			const said = await users.callThem(entity, subject, name);
			if (!said.done) return fail(400, { callThem: { error: said.why } });
			return { callThem: { ok: true, subject, name } };
		} catch (err) {
			return fail(400, { callThem: { error: (err as Error).message } });
		}
	},

	seatMember: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { seatMember: { error: 'No Dev yet' } });
		const form = await request.formData();
		const arc = users.held(String(form.get('arc') ?? ''));
		if (!arc) return fail(404, { seatMember: { error: 'Nothing held here under that id' } });
		const member = String(form.get('seat') || form.get('member') || '');
		const from = String(form.get('from') ?? 'held');
		try {
			const out =
				from === 'guest' ? await users.admitGuest(arc, member) : await users.seatHeld(arc, member);
			return { seatMember: { ok: true, ...(out as object) } };
		} catch (err) {
			return fail(400, { seatMember: { error: (err as Error).message } });
		}
	},

	setPodMembers: async ({ request, locals }) => {
		if (!locals.users) return fail(503, { setPodMembers: { error: 'Still starting up' } });
		const form = await request.formData();
		const arcId = String(form.get('arc') ?? '');
		const name = String(form.get('name') ?? '').trim();
		const members = form.getAll('member').map(String);
		const approvals = String(form.get('approvals') ?? '');

		const entity = locals.users.held(arcId);
		if (!entity) return fail(404, { setPodMembers: { error: 'Nothing held here under that id' } });

		try {
			await locals.users.setPodMembers(entity, name, members, approvals);
			return { setPodMembers: { ok: true, name } };
		} catch (err) {
			return fail(400, { setPodMembers: { error: (err as Error).message } });
		}
	},

	registerSeat: async ({ request, locals }) => {
		if (!locals.users) return fail(503, { registerSeat: { error: 'Still starting up' } });
		const form = await request.formData();
		const arcId = String(form.get('arc') ?? '');
		const key = String(form.get('key') ?? '').trim();
		if (!key) return fail(400, { registerSeat: { error: 'No signing key to register' } });

		const arc = locals.users.held(arcId);
		if (!arc) return fail(404, { registerSeat: { error: 'No such Arc on this install' } });

		try {
			await locals.users.registerSeat(arc, Id.decode(key));
			return { registerSeat: { ok: true } };
		} catch (err) {
			return fail(400, { registerSeat: { error: (err as Error).message } });
		}
	},

	create: async ({ request, locals }) => {
		const form = await request.formData();
		const name = String(form.get('name') ?? '').trim();
		const visibility = String(form.get('visibility') ?? 'public');
		const owner = String(form.get('owner') ?? '');

		if (!name) return fail(400, { create: { error: 'Name is required' } });
		if (!repoNameRegex.test(name)) {
			return fail(400, {
				create: { error: 'Only alphanumeric, underscore and hyphen allowed' }
			});
		}

		if (visibility === 'private') {
			const users = locals.users;
			if (!users || !users.joined) {
				return fail(400, { create: { error: 'A private repo needs a Dev' } });
			}
			const arc = users.held(owner);
			const entity = arc ?? (users.dev && z32.encode(users.dev.id) === owner ? users.dev : null);
			if (!entity) return fail(404, { create: { error: 'Nothing held here under that id' } });

			const holding = await users.holdingOf(entity, name);
			if (users.isArc(entity) && !holding.pod) {
				return fail(400, { create: { error: 'That one has no Pod to govern it' } });
			}

			try {
				await users.repo(name, holding);
				return { create: { ok: true, name, visibility, pod: holding.pod } };
			} catch (e) {
				return fail(500, { create: { error: (e as Error).message } });
			}
		}

		try {
			await locals.db.createRemote(name);
		} catch (e) {
			return fail(500, { create: { error: (e as Error).message } });
		}

		throw redirect(303, `/${name}`);
	},

	add: async ({ request, locals }) => {
		const form = await request.formData();
		const url = String(form.get('url') ?? '').trim();

		if (!url || !url.startsWith('git+pear://')) {
			return fail(400, { add: { error: 'Must be a valid git+pear:// URL' } });
		}

		const asked = askedFor(url);

		if (asked.at.startsWith('/change?cr=')) {
			const said = /^git\+pear:\/\/(?:\d+\.\d+\.)?([a-z0-9]+)/i.exec(asked.url);
			const key = said ? said[1] : '';
			const keys = key ? await (await getReleases(locals.db)).activeKeys() : [];
			const back = keys.find((one) => one.key === key)?.repo?.name ?? '';
			if (back) throw redirect(303, `/${back}${asked.at}`);
		}

		let name;
		try {
			name = await startAdd(locals.db, asked.url, {});
		} catch (e) {
			return fail(400, { add: { error: (e as Error).message } });
		}

		throw redirect(303, `/${name}${asked.at}`);
	},

	addFromSource: async ({ request, locals }) => {
		const form = await request.formData();
		const url = String(form.get('url') ?? '').trim();
		const name = String(form.get('name') ?? '').trim();

		if (!url || !name) {
			return fail(400, { addFromSource: { error: 'Missing fields' } });
		}

		// @todo lookup different sources
		const { blindPeers } = await getAllSourceRepos(locals.db).catch(() => ({
			blindPeers: []
		}));

		let added;
		try {
			added = await startAdd(locals.db, url, {
				blindPeerKeys: blindPeers.map((k: string) => Id.decode(k))
			});
		} catch (e) {
			return fail(400, { addFromSource: { error: (e as Error).message } });
		}

		throw redirect(303, `/${added}`);
	},

	delete: async ({ request, locals }) => {
		const form = await request.formData();
		// A record can have an empty name (a clone of a link with no /<name>);
		// deleting it is how it goes away.
		const name = String(form.get('name') ?? '').trim();

		const ok = await locals.db.deleteRemote(name);
		if (!ok) return fail(404, { delete: { error: 'Repository not found' } });
		return { delete: { ok: true } };
	}
};
