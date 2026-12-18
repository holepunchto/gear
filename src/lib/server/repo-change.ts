import { fail, redirect } from '@sveltejs/kit';
import z32 from 'z32';
import Entity from 'hyperentity';
import { getReleases, releaseByName } from '$lib/server/release-service';
import { releaseCuts, cutsByCommit } from '$lib/change.js';
import { getCommitHistory } from '$lib/server/repo';

type Holder = { id: Uint8Array; genesisBytes: Uint8Array };

export async function ownerOf(users: any, repo: string): Promise<Holder | null> {
	if (!users?.joined) return null;
	return users.ownerOf(repo);
}

export async function workingOn(users: any, repo: string): Promise<Holder | null> {
	if (!users?.joined) return null;

	for (const entity of users.list()) {
		const inbox = await users.inboxFor(entity).catch(() => null);
		if (!inbox) continue;
		const rows = await inbox.list(repo).catch(() => []);
		if (rows.length) return entity;
	}

	for (const entity of users.list()) {
		const held = await users.reviewPodsOf(entity).catch(() => []);
		if (held.some((one: { repo: string }) => one.repo === repo)) return entity;
	}

	return null;
}

export async function holderOf(users: any, repo: string): Promise<Holder | null> {
	const owner = await ownerOf(users, repo).catch(() => null);
	if (owner) return owner;

	const working = await workingOn(users, repo);
	if (working) return working;

	if (!users?.unopened?.length) return null;
	if (!(await users.heal().catch(() => 0))) return null;
	return (await ownerOf(users, repo).catch(() => null)) ?? workingOn(users, repo);
}

async function trail(users: any, holder: any, repo: string, cap = 400) {
	const read = async () => {
		const open = await users.repo(repo, await users.holdingOf(holder, repo)).catch(() => null);
		if (!open?.remote?.getAllRefs) return null;

		const refs = new Map<string, string>();
		for (const one of await open.remote.getAllRefs().catch(() => [])) {
			refs.set(String(one.ref ?? ''), String(one.oid ?? ''));
		}

		const head = await open.remote.getHead().catch(() => null);
		const from = head ? refs.get('refs/heads/' + head) : null;
		if (!from) return null;

		const walked = await getCommitHistory(open.remote, from, cap).catch(() => []);
		return walked.map((one: { oid: string }) => one.oid);
	};

	return Promise.race([
		read().catch(() => null),
		new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000))
	]);
}

async function noHolder(users: any, repo: string) {
	const seen = await users.resolve(repo).then(
		(out: { state: string }) => out.state,
		(err: Error) => err.message
	);
	if (seen === 'delisted') return repo + ' was delisted by the Arc that held it';
	if (seen === 'public' || seen === 'private' || seen === 'unknown') return 'Nothing here holds it';
	return seen;
}

export async function repoChange({ params, locals, depends, url }: any) {
	depends('releases');
	const users = locals.users ?? (await locals.usersReady?.()) ?? null;
	const opening = !users;
	const account = Boolean(users && users.joined);
	const repo = params.repo;

	const changes = [];
	const holders: { key: string; kind: string; label: string }[] = [];

	if (account) {
		for (const entity of users!.list() as { id: Uint8Array; genesisBytes: Uint8Array }[]) {
			const inbox = await users!.inboxFor(entity).catch(() => null);
			if (!inbox) continue;
			const rows = await inbox.list(repo).catch(() => []);
			if (!rows.length) continue;

			const key = z32.encode(Entity.founderPkOf(entity.genesisBytes));
			const names = (await users!.namesIn(entity).catch(() => ({}))) as Record<string, string>;
			const kind = users!.kindOf(entity);
			holders.push({
				key,
				kind,
				label: names[z32.encode(entity.id)] || (kind === 'Dev' ? 'Dev' : key.slice(0, 6))
			});

			for (const row of rows) {
				const commission = (
					entity as unknown as { commissionFor?: (name: string) => { members: unknown[] } | null }
				).commissionFor?.(row.pod);
				const held = await inbox.get(repo, row.id).catch(() => null);
				let votes = 0;
				if (commission && held?.sealed) {
					const gathered = await (
						entity as unknown as {
							gatherCosigs: (hash: unknown, opts: object) => Promise<{ cosigs?: unknown[] }>;
						}
					)
						.gatherCosigs(Entity.bodyHash(held.sealed), { voters: commission.members })
						.catch(() => null);
					votes = gathered?.cosigs?.length ?? 0;
				}
				changes.push({
					...row,
					arc: key,
					votes,
					oid: held?.value ? users!.headOf(held.value) : ''
				});
			}
		}
	}

	const service = await getReleases(locals.db);
	const live = releaseByName(await service.activeKeys());
	const release = live[repo] ?? null;
	const cut = release
		? await service
				.history(release.key, 20)
				.catch(() => [] as { tag: string; name: string; commit: string; timestamp: number }[])
		: [];

	const holder = account ? await holderOf(users, repo) : null;
	const walked = holder && cut.length ? await trail(users, holder, repo) : null;
	const cuts =
		(walked &&
			cutsByCommit(
				changes,
				cut.map((one: { tag: string; name: string; commit: string; timestamp: number }) => ({
					tag: one.tag,
					version: one.name,
					commit: one.commit,
					timestamp: one.timestamp
				})),
				walked
			)) ??
		releaseCuts(changes, cut);

	const holding = holder ? await users!.holdingOf(holder, repo).catch(() => null) : null;
	const edges = holder ? await users!.changeEdges(holder, repo).catch(() => []) : [];
	const branches = holder ? await users!.branchesOf(holder, repo).catch(() => []) : [];
	const visibility = holder
		? await users!.visibility(holder, repo).catch(() => ({ state: 'unpublished', key: null }))
		: { state: 'unpublished', key: null };

	const asked = String(url?.searchParams?.get('cr') ?? '')
		.trim()
		.replace(/^refs\/heads\//, '');
	const on = asked
		? (branches as { name: string; subject: string; head: boolean }[]).find(
				(one) => one.name === asked
			)
		: null;
	const open = asked
		? changes.find(
				(row: { ref?: string }) => String(row.ref ?? '').replace(/^refs\/heads\//, '') === asked
			)
		: null;

	if (asked && open?.number) redirect(303, '/' + repo + '/change/' + open.number);

	const cr = on && !on.head ? { branch: on.name, says: on.subject || on.name } : null;
	const crWhy = !asked
		? ''
		: !holder
			? await noHolder(users, repo)
			: !on
				? 'no ref named ' + asked + ' is here'
				: on.head
					? asked + ' is the trunk'
					: '';

	return {
		account,
		opening,
		repo,
		cr,
		crWhy,
		holders,
		changes,
		edges,
		branches,
		releases: cuts,
		released: release ? { tag: release.tag, version: release.version } : null,
		visibility: {
			state: visibility.state,
			key: Boolean(visibility.key),
			why: holder ? await users!.forwardKind(holder, repo).catch(() => '') : '',
			gate: holder ? await users!.gateOf(holder, repo).catch(() => null) : null
		},
		steward: holder
			? {
					key: z32.encode(Entity.founderPkOf(holder.genesisBytes)),
					kind: users!.kindOf(holder),
					governed: Boolean(holding?.pod)
				}
			: null,
		candidates: account
			? (users!.list() as Holder[]).map((entity) => ({
					id: z32.encode(entity.id),
					key: z32.encode(Entity.founderPkOf(entity.genesisBytes)),
					kind: users!.kindOf(entity)
				}))
			: [],
		publicUrl: holder ? users!.publicUrl(holder, repo) : null,
		releasePod: holder ? await users!.releasePod(holder, repo).catch(() => null) : null,
		reviews: holder
			? await users!.podFor(holder, repo).catch(() => ({ pod: '', why: 'own', bar: 1, also: [] }))
			: null,
		pods: holder ? users!.pods(holder) : []
	};
}

export const repoChangeActions = {
	ask: async ({ params, request, locals }: any) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { ask: { error: 'No Dev yet' } });
		const holder = await holderOf(users, params.repo);
		if (!holder) return fail(404, { ask: { error: await noHolder(users, params.repo) } });
		const form = await request.formData();
		try {
			const out = await users.askChange(holder, params.repo, String(form.get('says') ?? ''));
			return { ask: { ok: true, number: out?.number ?? 0 } };
		} catch (err) {
			return fail(400, { ask: { error: (err as Error).message } });
		}
	},

	task: async ({ params, request, locals }: any) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { task: { error: 'No Dev yet' } });
		const holder = await holderOf(users, params.repo);
		if (!holder) return fail(404, { task: { error: await noHolder(users, params.repo) } });
		const form = await request.formData();
		try {
			const out = await users.taskChange(
				holder,
				params.repo,
				String(form.get('says') ?? ''),
				String(form.get('task') ?? '')
			);
			return { task: { ok: true, number: out?.number ?? 0 } };
		} catch (err) {
			return fail(400, { task: { error: (err as Error).message } });
		}
	},

	sketch: async ({ params, request, locals }: any) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { sketch: { error: 'No Dev yet' } });
		const holder = await holderOf(users, params.repo);
		if (!holder) return fail(404, { sketch: { error: await noHolder(users, params.repo) } });
		const form = await request.formData();
		const kind = String(form.get('kind') ?? '').toLowerCase();
		const to = Number(form.get('to') ?? 0);
		const then = String(form.get('then') ?? '');
		let made: { number: number } | null = null;
		try {
			made = await users.sketchChange(holder, params.repo, {
				says: String(form.get('says') ?? ''),
				ref: String(form.get('ref') ?? '')
			});
			if (kind && to && made) {
				await users.linkChange(holder, params.repo, made.number, kind, to);
			}
		} catch (err) {
			return fail(400, { sketch: { error: (err as Error).message } });
		}
		if (then === 'change' && made) redirect(303, '/' + params.repo + '/change/' + made.number);
		return { sketch: { ok: true, number: made?.number ?? 0 } };
	},

	hold: async ({ params, request, locals }: any) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { hold: { error: 'No Dev yet' } });
		const form = await request.formData();
		const entity = users.held(String(form.get('entity') ?? ''));
		if (!entity) return fail(404, { hold: { error: 'Nothing held here under that id' } });
		const taken = await users.ownerOf(params.repo).catch(() => null);
		if (taken && !users.sameEntity(taken, entity)) {
			return fail(409, {
				hold: { error: params.repo + ' is already held by a ' + users.kindOf(taken) }
			});
		}

		try {
			const holding = await users.holdingOf(entity, params.repo);
			await users.repo(params.repo, holding);
			if (holding.pod) await users.setReviewPod(entity, holding.pod, params.repo);
			return { hold: { ok: true, pod: holding.pod } };
		} catch (err) {
			return fail(400, { hold: { error: (err as Error).message } });
		}
	},

	handover: async ({ params, request, locals }: any) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { handover: { error: 'No Dev yet' } });
		const form = await request.formData();
		const entity = users.held(String(form.get('entity') ?? ''));
		if (!entity) return fail(404, { handover: { error: 'Nothing held here under that id' } });
		const holder = await holderOf(users, params.repo).catch(() => null);
		if (!holder) return fail(404, { handover: { error: await noHolder(users, params.repo) } });
		if (users.sameEntity(holder, entity)) {
			return fail(409, { handover: { error: params.repo + ' is already held there' } });
		}

		try {
			const out = await users.transfer(holder, entity, params.repo);
			return { handover: { ok: true, refs: out.refs.length, holder: out.holder } };
		} catch (err) {
			return fail(400, { handover: { error: (err as Error).message } });
		}
	},

	setReviewPod: async ({ params, request, locals }: any) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { setReviewPod: { error: 'No Dev yet' } });
		const holder = await holderOf(users, params.repo);
		if (!holder) return fail(404, { setReviewPod: { error: await noHolder(users, params.repo) } });
		const form = await request.formData();
		const pod = String(form.get('pod') ?? '').trim();
		try {
			if (pod) await users.setReviewPod(holder, pod, params.repo);
			else await users.clearReviewPod(holder, String(form.get('was') ?? ''), params.repo);
			return { setReviewPod: { ok: true, pod } };
		} catch (err) {
			return fail(400, { setReviewPod: { error: (err as Error).message } });
		}
	},

	setReleasePod: async ({ params, request, locals }: any) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { setReleasePod: { error: 'No Dev yet' } });
		const holder = await holderOf(users, params.repo);
		if (!holder) return fail(404, { setReleasePod: { error: await noHolder(users, params.repo) } });
		const form = await request.formData();
		const pod = String(form.get('pod') ?? '').trim();
		try {
			await users.setReleasePod(holder, params.repo, pod || null);
			return { setReleasePod: { ok: true, pod: pod || null } };
		} catch (err) {
			return fail(400, { setReleasePod: { error: (err as Error).message } });
		}
	}
};
