import z32 from 'z32';
import Entity from 'hyperentity';

type Entityish = { id: Uint8Array; genesisBytes: Uint8Array; update?: () => Promise<unknown> };

type Pod = {
	name: string;
	builtIn: boolean;
	ids: string[];
	members: number;
	approvals: number;
	threshold: unknown;
};

type Candidate = { id: string; key: string; kind: string };

type Seat = { id: string; pillar: boolean; kind: string };

type Rule = { bar: number; members: number; threshold: unknown; ids: string[] };

type Context = {
	id: string;
	key: string;
	kind: string;
	invite: string;
	name: string;
	names: Record<string, string>;
	pods: Pod[];
	reviews: { pod: string; repo: string }[];
	governs: string;
	avatar: string;
	seats: string[];
	pool: Seat[];
	admin: Rule | null;
	pending: { id: string; kind: string }[];
	candidates: Candidate[];
	waiting: { id: string; label: string }[];
	within: string;
};

type Users = {
	joined: boolean;
	dev: { id: Uint8Array } | null;
	list: () => Entityish[];
	kindOf: (entity: unknown) => string;
	pods: (entity: unknown) => Pod[];
	seats: (entity: unknown) => string[];
	podPool: (entity: unknown) => Promise<Seat[]>;
	adminRule: (entity: unknown) => Rule | null;
	candidates: (entity: unknown) => Candidate[];
	defaultPod: (entity: unknown) => string;
	inviteLink: (entity: unknown) => string;
	namesIn: (entity: unknown) => Promise<Record<string, string>>;
	fieldIn: (entity: unknown, subject: string, field: string) => Promise<string>;
	avatarOf: (entity: unknown) => Promise<string>;
	reviewPodsOf: (entity: unknown) => Promise<{ pod: string; repo: string }[]>;
	guests: (entity: unknown) => Promise<{ id: string; label: string }[]>;
	seatFor: (entity: unknown) => Promise<Uint8Array | null>;
	holders: (names: string[]) => Promise<Record<string, string>>;
	visibility: (entity: unknown, repo: string) => Promise<{ state: string; key: string | null }>;
	signingKeys: () => Promise<{ name: string; publicKey: string }[]>;
	system: { proposals: (entity: unknown) => Promise<{ id: string; kind: string }[]> };
};

export type Bench = {
	open: boolean;
	dev: { joined: true; key: string } | null;
	contexts: Context[];
	seated: Record<string, string>;
	holders: Record<string, string>;
	outside: Record<string, boolean>;
	keys: { name: string; publicKey: string }[];
};

const EMPTY: Bench = {
	open: false,
	dev: null,
	contexts: [],
	seated: {},
	holders: {},
	outside: {},
	keys: []
};

function podsOf(users: Users, entity: unknown) {
	const pods = users.pods(entity);
	const shown = pods.filter((pod) => pod.name !== 'admin' && pod.name !== 'indexers');
	return [
		...shown.filter((pod) => pod.name === 'tsc'),
		...shown.filter((pod) => !pod.builtIn && pod.name !== 'tsc')
	];
}

export async function benchUsers(
	users: Users | null,
	{ looking = '', names = [] }: { looking?: string; names?: string[] } = {}
): Promise<Bench> {
	if (!users) return EMPTY;
	if (!users.joined) return { ...EMPTY, open: true };

	const entities = users.list();

	if (looking) {
		const entity = entities.find((one) => z32.encode(one.id) === looking);
		await entity?.update?.().catch(() => {});
	}

	const read = await Promise.all(
		entities.map(async (entity) => {
			const id = z32.encode(entity.id);
			const [names, reviews, waiting, held, seat, avatar, pool] = await Promise.all([
				users.namesIn(entity).catch(() => ({}) as Record<string, string>),
				users.reviewPodsOf(entity).catch(() => []),
				users.guests(entity).catch(() => []),
				users.system.proposals(entity).catch(() => []),
				users.seatFor(entity).catch(() => null),
				users.avatarOf(entity).catch(() => ''),
				users.podPool(entity).catch(() => [] as Seat[])
			]);
			return { entity, id, names, reviews, waiting, held, seat, avatar, pool };
		})
	);

	const seated: Record<string, string> = {};
	for (const one of read) if (one.seat) seated[one.id] = z32.encode(one.seat);

	const holders = await users.holders(names).catch(() => ({}) as Record<string, string>);

	const outside: Record<string, boolean> = {};
	for (const one of read) {
		for (const repo of Object.keys(holders)) {
			if (holders[repo] !== one.id) continue;
			const seen = await users.visibility(one.entity, repo).catch(() => ({ state: '' }));
			outside[repo] = seen.state === 'published' || seen.state === 'forwarded';
		}
	}

	const here = new Set(read.map((one) => one.id));
	const own = users.dev ? z32.encode(users.dev.id) : '';
	const enclosing: Record<string, string> = {};
	for (const one of read) {
		for (const seated of one.pool) {
			if (seated.id === one.id || !seated.pillar || !here.has(seated.id)) continue;
			if (seated.id === own) continue;
			if (enclosing[one.id] === seated.id) continue;
			enclosing[seated.id] ??= one.id;
		}
	}

	const contexts = read.map((one) => {
		const kind = users.kindOf(one.entity);
		return {
			id: one.id,
			key: z32.encode(Entity.founderPkOf(one.entity.genesisBytes)),
			kind,
			invite: users.inviteLink(one.entity),
			name: one.names[one.id] ?? '',
			names: one.names,
			pods: podsOf(users, one.entity),
			reviews: one.reviews,
			governs: users.defaultPod(one.entity),
			avatar: one.avatar ?? '',
			seats: users.seats(one.entity),
			pool: one.pool,
			admin: users.adminRule(one.entity),
			pending: one.held
				.filter((row) => row.kind === 'enlist' || row.kind === 'admit')
				.map((row) => ({ id: row.id.slice(0, 10), kind: row.kind })),
			candidates: users
				.candidates(one.entity)
				.filter((maybe) => !one.pool.some((already) => already.id === maybe.id)),
			waiting: one.waiting,
			within: enclosing[one.id] ?? ''
		};
	});

	return {
		open: true,
		dev: users.dev ? { joined: true, key: z32.encode(users.dev.id) } : null,
		contexts,
		seated,
		holders,
		outside,
		keys: await users.signingKeys().catch(() => [])
	};
}
