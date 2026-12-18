import { fail, redirect } from '@sveltejs/kit';
import z32 from 'z32';
import Entity from 'hyperentity';
import { describeHeld, heldDiff, heldText, refDiff } from '$lib/server/users/held.js';
import { diff } from '$lib/diff.js';
import { highlightLines, languageFor } from '$lib/highlight';
import { askState, KINDS } from '$lib/edges.js';
import { isAsk, ASK, CODE, OFF as OFF_STAGES, FLOW as FLOW_STAGES } from '$lib/change.js';

type Users = {
	joined: boolean;
	list: () => { id: Uint8Array; genesisBytes: Uint8Array }[];
	held: (key: string) => { id: Uint8Array; genesisBytes: Uint8Array } | null;
	isArc: (entity: unknown) => boolean;
	kindOf: (entity: unknown) => string;
	inboxFor: (entity: unknown) => Promise<Inbox>;
	signOff: (entity: unknown, row: unknown) => Promise<unknown>;
	canNote: (entity: unknown, row: unknown) => boolean;
	noteChange: (
		entity: unknown,
		repo: string,
		number: number,
		opts: { text: string; path: string; line: number; col: number }
	) => Promise<unknown>;
	notesOf: (
		entity: unknown,
		repo: string,
		number: number
	) => Promise<
		{
			note: string;
			author: string;
			name: string;
			avatar: string;
			at: number;
			text: string;
			path: string;
			line: number;
			col: number;
		}[]
	>;
	signingKeys: () => Promise<{ name: string; publicKey: string }[]>;
	repo: (name: string, opts: object) => Promise<{ remote: Opened }>;
	holdingOf: (entity: unknown, name: string) => Promise<{ entity: unknown; pod: string | null }>;
	approveChange: (
		entity: unknown,
		repo: string,
		id: string,
		opts?: { as?: string }
	) => Promise<unknown>;
	signersFor: (entity: unknown, pod: string) => { id: string; kind: string }[];
	defineTask: (entity: unknown, repo: string, id: string, text: string) => Promise<unknown>;
	startSketch: (entity: unknown, repo: string, id: string, ref: string) => Promise<unknown>;
	setTarget: (entity: unknown, repo: string, id: string, ref: string) => Promise<unknown>;
	landChange: (entity: unknown, repo: string, id: string) => Promise<unknown>;
	squashTo: (
		entity: unknown,
		repo: string,
		id: string,
		target: string
	) => Promise<{ target: string; commit: string; held?: boolean; number?: number }>;
	autoland: (entity: unknown, repo: string) => Promise<boolean>;
	setAutoland: (entity: unknown, repo: string, on: boolean) => Promise<unknown>;
	askReview: (entity: unknown, repo: string, id: string, pod: string) => Promise<unknown>;
	pods: (
		entity: unknown
	) => { name: string; members: number; approvals: number; threshold: unknown; builtIn: boolean }[];
	denyChange: (entity: unknown, repo: string, id: string) => Promise<unknown>;
	publish: (entity: unknown, repo: string, key: string) => Promise<unknown>;
	linkChange: (
		entity: unknown,
		repo: string,
		from: number,
		kind: string,
		to: number
	) => Promise<unknown>;
	unlinkChange: (
		entity: unknown,
		repo: string,
		from: number,
		kind: string,
		to: number
	) => Promise<unknown>;
	syncEdges: (entity: unknown, repo: string, from: number, text: string) => Promise<unknown>;
	describeChange: (entity: unknown, repo: string, id: string, says: string) => Promise<unknown>;
	branchesOf: (entity: unknown, repo: string) => Promise<{ name: string }[]>;
	podFor: (
		entity: unknown,
		repo: string
	) => Promise<{ pod: string; why: string; bar: number; also: string[] }>;
};

type Getter = (oid: string) => Promise<unknown>;

type Opened = {
	getObject: Getter;
	getAllRefs?: () => Promise<{ ref: string; oid: string }[]>;
	getHead?: () => Promise<string | null>;
};

type Edge = { repo: string; from: number; kind: string; to: number };

type Row = {
	id: string;
	number: number;
	kind?: string;
	repo: string;
	pod: string | null;
	bar: number;
	phase: string;
	entry: string;
	at: number;
	says?: string;
	task?: string;
	ref?: string;
	target?: string;
	sealed?: Uint8Array | null;
	value: Uint8Array | null;
};

type Inbox = {
	get: (repo: string, id: string) => Promise<Row | null>;
	byNumber: (repo: string, number: number) => Promise<Row | null>;
	list: (repo: string) => Promise<Row[]>;
	edges: (repo: string) => Promise<Edge[]>;
	mark: (repo: string, id: string, phase: string) => Promise<{ phase: string } | null>;
};

export type Found = {
	entity: { id: Uint8Array; genesisBytes: Uint8Array };
	inbox: Inbox;
	repo: string;
	change: string;
	row: Row;
};

export async function locate(
	users: Users,
	params: { repo?: string; n?: string }
): Promise<Found | null> {
	const repo = String(params.repo ?? '');
	const want = Number(params.n ?? 0);
	if (!repo || !want) return null;

	await (users as unknown as { heal?: () => Promise<number> }).heal?.().catch(() => 0);

	for (const entity of users.list()) {
		const inbox = await users.inboxFor(entity).catch(() => null);
		if (!inbox) continue;
		const numbered = await inbox.byNumber(repo, want).catch(() => null);
		if (!numbered) continue;
		const row = await inbox.get(repo, numbered.id);
		if (row) return { entity, inbox, repo, change: numbered.id, row };
	}
	return null;
}

async function opened(users: Users, name: string, entity: unknown) {
	if (!name || !entity) return null;
	try {
		const open = (await Promise.race([
			users.holdingOf(entity, name).then((holding) => users.repo(name, holding)),
			new Promise((resolve) => setTimeout(() => resolve(null), 4000))
		])) as { remote: Opened } | null;
		if (!open?.remote?.getObject) return null;
		return open.remote;
	} catch {
		return null;
	}
}

type Source = { refs: { ref: string; oid: string }[]; head: string; get: Getter };

async function sourceOf(remote: Opened | null): Promise<Source | null> {
	if (!remote?.getObject) return null;
	const refs = remote.getAllRefs ? await remote.getAllRefs().catch(() => []) : [];
	const head = (remote.getHead ? await remote.getHead().catch(() => null) : null) ?? '';
	return { refs, head, get: (oid: string) => remote.getObject(oid) };
}

function lightly(
	made: {
		binary: boolean;
		big: boolean;
		added: number;
		removed: number;
		hunks: { rows: { sign: string; text: string; old: number; now: number }[] }[];
	},
	lit: { now: string[]; old: string[] }
) {
	if (made.binary || made.big) return made;

	const hunks = made.hunks.map((hunk) => ({
		...hunk,
		rows: hunk.rows.map((one) => ({
			...one,
			html: one.sign === '-' ? (lit.old[one.old - 1] ?? null) : (lit.now[one.now - 1] ?? null)
		}))
	}));

	return { ...made, hunks };
}

export async function changeData(
	users: Users,
	found: Found,
	url: URL,
	library: Opened | null = null
) {
	const { entity, row } = found;
	const carried = Boolean(row.value);

	const seen = carried
		? describeHeld(row.value)
		: { kind: 'none', refs: [], commits: [], files: [], partial: false, objects: 0 };

	const sources = (
		await Promise.all([sourceOf(await opened(users, row.repo, entity)), sourceOf(library)])
	).filter(Boolean) as Source[];

	const getObject: Getter | null = sources.length
		? async (oid: string) => {
				for (const one of sources) {
					const got = await one.get(oid).catch(() => null);
					if (got) return got;
				}
				return null;
			}
		: null;

	const on = String(row.ref ?? '').replace(/^refs\/heads\//, '');
	const tipIn = (source: Source, name: string) =>
		source.refs.find((one) => one.ref === 'refs/heads/' + name)?.oid ??
		(name === row.ref ? source.refs.find((one) => one.ref === name)?.oid : '') ??
		'';

	const where = on ? (sources.find((one) => tipIn(one, on)) ?? sources[0] ?? null) : sources[0];
	const trunk = where?.head ?? '';
	const heads = (where?.refs ?? []).filter((one) =>
		String(one.ref ?? '').startsWith('refs/heads/')
	);
	const tipOf = (name: string) => (where ? tipIn(where, name) : '');

	const target = String(row.target ?? '').replace(/^refs\/heads\//, '') || trunk;

	const moved = carried
		? await heldDiff(row.value, getObject)
		: on
			? await refDiff(getObject, tipOf(on), tipOf(on === target ? on : target))
			: { kind: 'none', base: 'none', files: [], unresolved: [] };

	const want = url.searchParams.get('file') ?? '';
	type Moved = { path: string; status: string; was?: string; is?: string };
	const files = moved.files as Moved[];
	const asked = want || (files[0]?.path ?? '');
	const picked = asked ? (files.find((f) => f.path === asked) ?? null) : null;

	let view = null;
	if (picked) {
		const before = picked.was ? await heldText(row.value, picked.was, getObject) : null;
		const after = picked.is ? await heldText(row.value, picked.is, getObject) : null;
		const lang = languageFor(picked.path);
		const lit = {
			now: highlightLines(after?.text ?? '', lang),
			old: highlightLines(before?.text ?? '', lang)
		};

		view =
			picked.status === 'carried'
				? {
						path: picked.path,
						status: picked.status,
						binary: false,
						big: false,
						hunks: [],
						added: 0,
						removed: 0,
						lines: lit.now,
						whole: after?.text ?? ''
					}
				: {
						path: picked.path,
						status: picked.status,
						...lightly(diff(before?.text ?? '', after?.text ?? ''), lit),
						lines: [],
						whole: null
					};
	}

	const notes = await users.notesOf(entity, row.repo, row.number).catch(() => []);
	const signOff = await users.signOff(entity, row).catch(() => null);
	const keys = await users.signingKeys().catch(() => []);
	const pods = users.pods(entity);

	const siblings = await found.inbox.list(row.repo).catch(() => [] as Row[]);
	const edges = await found.inbox.edges(row.repo).catch(() => [] as Edge[]);
	const phaseOf = (n: number) => siblings.find((one) => one.number === n)?.phase ?? '';
	const sayOf = (n: number) => siblings.find((one) => one.number === n)?.says ?? '';
	const asking = isAsk(row);

	const refs = edges
		.filter((one) => one.from === row.number)
		.map((one) => ({
			kind: one.kind,
			number: one.to,
			to: one.to,
			says: sayOf(one.to),
			phase: phaseOf(one.to)
		}));

	const pointed = edges
		.filter((one) => one.to === row.number)
		.map((one) => ({
			kind: one.kind,
			number: one.from,
			to: one.from,
			says: sayOf(one.from),
			phase: phaseOf(one.from)
		}));

	const others = siblings
		.filter((one) => one.number !== row.number)
		.map((one) => ({
			number: one.number,
			says: one.says ?? '',
			phase: one.phase,
			state: askState(one.number, edges, phaseOf).state
		}))
		.sort((a, b) => b.number - a.number);

	const everywhere = [
		...new Set(
			[...heads, ...sources.flatMap((one) => one.refs)]
				.map((one) => String(one.ref ?? ''))
				.filter((ref) => ref.startsWith('refs/heads/'))
				.map((ref) => ref.slice('refs/heads/'.length))
		)
	].sort((a, b) => (a === trunk ? -1 : b === trunk ? 1 : a < b ? -1 : 1));

	const branches = everywhere.map((name) => ({ name, head: name === trunk, subject: '' }));

	const governs = await users
		.podFor(entity, row.repo)
		.catch(() => ({ pod: '', why: 'own', bar: 1, also: [] }));

	return {
		asking,
		branches,
		governs,
		refs,
		pointed,
		others,
		state: asking ? askState(row.number, edges, phaseOf) : null,
		here: '/' + row.repo + '/change/' + row.number,
		keys,
		steward: {
			id: z32.encode(entity.id),
			key: z32.encode(Entity.founderPkOf(entity.genesisBytes)),
			kind: users.kindOf(entity),
			access: users.canNote(entity, row) ? 'rw' : 'r'
		},
		change: {
			id: row.id,
			number: row.number,
			repo: row.repo,
			pod: row.pod,
			bar: row.bar,
			phase: row.phase,
			entry: row.entry,
			at: row.at,
			says: row.says ?? '',
			task: row.task ?? '',
			ref: row.ref ?? ''
		},
		pods,
		signers: row.pod ? users.signersFor(entity, row.pod) : [],
		notes,
		canNote: users.canNote(entity, row),
		held: seen,
		signOff,
		autoland: await users.autoland(entity, row.repo).catch(() => false),
		moved: { base: moved.base, files: moved.files, unresolved: moved.unresolved.length },
		sketch: {
			ref: on,
			trunk,
			target,
			chosen: Boolean(row.target),
			pushed: Boolean(on && tipOf(on)),
			reachable: sources.length > 0,
			signable: Boolean(row.sealed)
		},
		view
	};
}

type Event = {
	params: { repo?: string; n?: string };
	locals: { users: Users | null };
	request: Request;
};

function phaseNeeds(to: string) {
	if (to === 'task') return 'a task is reached by saying what has to be done';
	if (to === 'sketch') return 'a sketch is reached by naming the ref it is on';
	if (to === 'review') return 'review is reached by choosing the Pod that governs it';
	if (to === 'landed') return 'landing is reached by meeting the Pod bar';
	if (to === 'released') return 'releasing is reached by countersigning with a release key';
	return 'that phase is reached by doing what it needs';
}

export const changeActions = {
	approve: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { approve: { error: 'No Dev yet' } });
		const found = await locate(users, params);
		if (!found) return fail(404, { approve: { error: 'Nothing held here under that id' } });
		const form = await request.formData().catch(() => null);
		const as = String(form?.get('as') ?? '').trim();
		try {
			return {
				approve: {
					ok: true,
					...((await users.approveChange(found.entity, found.repo, found.change, {
						as
					})) as object)
				}
			};
		} catch (err) {
			return fail(400, { approve: { error: (err as Error).message } });
		}
	},

	note: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { note: { error: 'No Dev yet' } });
		const form = await request.formData();
		const found = await locate(users, params);
		if (!found) return fail(404, { note: { error: 'Nothing held here under that id' } });
		try {
			await users.noteChange(found.entity, found.repo, found.row.number, {
				text: String(form.get('text') ?? ''),
				path: String(form.get('path') ?? ''),
				line: Number(form.get('line') ?? 0),
				col: Number(form.get('col') ?? 0)
			});
			return { note: { ok: true } };
		} catch (err) {
			return fail(400, { note: { error: (err as Error).message } });
		}
	},

	says: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { says: { error: 'No Dev yet' } });
		const form = await request.formData();
		const found = await locate(users, params);
		if (!found) return fail(404, { says: { error: 'Nothing held here under that id' } });
		try {
			await users.describeChange(
				found.entity,
				found.repo,
				found.change,
				String(form.get('says') ?? '')
			);
			return { says: { ok: true } };
		} catch (err) {
			return fail(400, { says: { error: (err as Error).message } });
		}
	},

	task: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { task: { error: 'No Dev yet' } });
		const form = await request.formData();
		const found = await locate(users, params);
		if (!found) return fail(404, { task: { error: 'Nothing held here under that id' } });
		try {
			await users.defineTask(
				found.entity,
				found.repo,
				found.change,
				String(form.get('task') ?? '')
			);
			return { task: { ok: true } };
		} catch (err) {
			return fail(400, { task: { error: (err as Error).message } });
		}
	},

	sketch: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { sketch: { error: 'No Dev yet' } });
		const form = await request.formData();
		const found = await locate(users, params);
		if (!found) return fail(404, { sketch: { error: 'Nothing held here under that id' } });
		try {
			await users.startSketch(
				found.entity,
				found.repo,
				found.change,
				String(form.get('ref') ?? '')
			);
			return { sketch: { ok: true } };
		} catch (err) {
			return fail(400, { sketch: { error: (err as Error).message } });
		}
	},

	land: async ({ params, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { land: { error: 'No Dev yet' } });
		const found = await locate(users, params);
		if (!found) return fail(404, { land: { error: 'Nothing held here under that id' } });
		try {
			await users.landChange(found.entity, found.repo, found.change);
			return { land: { ok: true } };
		} catch (err) {
			return fail(400, { land: { error: (err as Error).message } });
		}
	},

	squash: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { squash: { error: 'No Dev yet' } });
		const form = await request.formData();
		const found = await locate(users, params);
		if (!found) return fail(404, { squash: { error: 'Nothing held here under that id' } });
		let out: { target: string; commit: string; held?: boolean; number?: number };
		try {
			out = await users.squashTo(
				found.entity,
				found.repo,
				found.change,
				String(form.get('ref') ?? '')
			);
		} catch (err) {
			return fail(400, { squash: { error: (err as Error).message } });
		}

		if (out.number) redirect(303, '/' + found.repo + '/change/' + out.number);
		return { squash: { ok: true, ...out } };
	},

	autoland: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { autoland: { error: 'No Dev yet' } });
		const form = await request.formData();
		const found = await locate(users, params);
		if (!found) return fail(404, { autoland: { error: 'Nothing held here under that id' } });
		try {
			await users.setAutoland(found.entity, found.repo, String(form.get('on') ?? '') === 'on');
			return { autoland: { ok: true } };
		} catch (err) {
			return fail(400, { autoland: { error: (err as Error).message } });
		}
	},

	target: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { target: { error: 'No Dev yet' } });
		const form = await request.formData();
		const found = await locate(users, params);
		if (!found) return fail(404, { target: { error: 'Nothing held here under that id' } });
		try {
			await users.setTarget(found.entity, found.repo, found.change, String(form.get('ref') ?? ''));
			return { target: { ok: true } };
		} catch (err) {
			return fail(400, { target: { error: (err as Error).message } });
		}
	},

	review: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { review: { error: 'No Dev yet' } });
		const form = await request.formData();
		const found = await locate(users, params);
		if (!found) return fail(404, { review: { error: 'Nothing held here under that id' } });
		try {
			await users.askReview(found.entity, found.repo, found.change, String(form.get('pod') ?? ''));
			return { review: { ok: true } };
		} catch (err) {
			return fail(400, { review: { error: (err as Error).message } });
		}
	},

	deny: async ({ params, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { deny: { error: 'No Dev yet' } });
		const found = await locate(users, params);
		if (!found) return fail(404, { deny: { error: 'Nothing held here under that id' } });
		try {
			await users.denyChange(found.entity, found.repo, found.change);
			return { deny: { ok: true } };
		} catch (err) {
			return fail(400, { deny: { error: (err as Error).message } });
		}
	},

	publish: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { publish: { error: 'No Dev yet' } });
		const form = await request.formData();
		const key = String(form.get('key') ?? '').trim();
		if (!key) return fail(400, { publish: { error: 'A release repo key is required' } });

		const found = await locate(users, params);
		if (!found) return fail(404, { publish: { error: 'Nothing held here under that id' } });

		const signed = (await users.signOff(found.entity, found.row).catch(() => null)) as {
			votes: number;
			bar: number;
		} | null;
		if (signed && signed.votes < signed.bar) {
			return fail(409, {
				publish: { error: signed.votes + ' of ' + signed.bar + ' signed for it so far' }
			});
		}

		try {
			await users.publish(found.entity, found.repo, key);
			await found.inbox.mark(found.repo, found.change, 'released');
			return { publish: { ok: true } };
		} catch (err) {
			return fail(400, { publish: { error: (err as Error).message } });
		}
	},

	link: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { link: { error: 'No Dev yet' } });
		const form = await request.formData();
		const kind = String(form.get('kind') ?? 'closes').toLowerCase();
		const to = Number(form.get('to') ?? 0);
		if (!KINDS.includes(kind)) {
			return fail(400, { link: { error: 'there is no reference called ' + kind } });
		}
		const found = await locate(users, params);
		if (!found) return fail(404, { link: { error: 'Nothing held here under that id' } });
		try {
			await users.linkChange(found.entity, found.repo, found.row.number, kind, to);
			return { link: { ok: true } };
		} catch (err) {
			return fail(400, { link: { error: (err as Error).message } });
		}
	},

	unlink: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { unlink: { error: 'No Dev yet' } });
		const form = await request.formData();
		const kind = String(form.get('kind') ?? '').toLowerCase();
		const to = Number(form.get('to') ?? 0);
		const found = await locate(users, params);
		if (!found) return fail(404, { unlink: { error: 'Nothing held here under that id' } });
		try {
			await users.unlinkChange(found.entity, found.repo, found.row.number, kind, to);
			return { unlink: { ok: true } };
		} catch (err) {
			return fail(400, { unlink: { error: (err as Error).message } });
		}
	},

	phase: async ({ params, request, locals }: Event) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { phase: { error: 'No Dev yet' } });
		const form = await request.formData();
		const to = String(form.get('to') ?? '');
		const found = await locate(users, params);
		if (!found) return fail(404, { phase: { error: 'Nothing held here under that id' } });

		const FLOW = FLOW_STAGES as string[];
		const OFF = OFF_STAGES as string[];
		if (!FLOW.includes(to) && !OFF.includes(to)) {
			return fail(400, { phase: { error: 'there is no phase called ' + to } });
		}

		const back = OFF.includes(found.row.phase);
		const gated = to === 'landed' || to === 'released';
		if (!OFF.includes(to) && gated) {
			return fail(400, { phase: { error: phaseNeeds(to) } });
		}
		if (!OFF.includes(to) && !back && FLOW.indexOf(to) > FLOW.indexOf(found.row.phase)) {
			return fail(400, { phase: { error: phaseNeeds(to) } });
		}

		try {
			const moved = await found.inbox.mark(found.repo, found.change, to);
			if (!moved) return fail(404, { phase: { error: 'No change waiting under that name' } });
			return { phase: { ok: true, phase: moved.phase } };
		} catch (err) {
			return fail(400, { phase: { error: (err as Error).message } });
		}
	}
};
