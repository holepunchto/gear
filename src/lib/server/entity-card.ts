import { error, fail } from '@sveltejs/kit';
import z32 from 'z32';
import Entity from 'hyperentity';

type Service = {
	joined: boolean;
	dev: { id: Uint8Array } | null;
	held: (key: string) => { id: Uint8Array; genesisBytes: Uint8Array } | null;
	kindOf: (entity: unknown) => string;
	isArc: (entity: unknown) => boolean;
	namesIn: (entity: unknown) => Promise<Record<string, string>>;
	fieldsIn: (entity: unknown, subject: string) => Promise<Record<string, string>>;
	pods: (entity: unknown) => {
		name: string;
		members: number;
		approvals: number;
		ids: string[];
		builtIn: boolean;
	}[];
	seats: (entity: unknown) => string[];
	custody: (entity: unknown) => {
		seats: { id: string; weight: number }[];
		pool: number;
		threshold: { percent: number; modifier: number } | null;
		tenure: { percent: number; modifier: number } | null;
	};
	successorOf: (entity: unknown, opts?: { arc?: string }) => Promise<string>;
	successorsPerArc: (
		entity: unknown
	) => Promise<{ arc: string; name: string; successor: string }[]>;
	continuesFrom: (entity: unknown) => Promise<string[]>;
	setSuccessor: (entity: unknown, key: string, opts?: { arc?: string }) => Promise<{ key: string }>;
	removeMember: (
		entity: unknown,
		id: string
	) => Promise<{
		removed: boolean;
		votes: number | null;
		bar: number | null;
	}>;
	leaveArc: (entity: unknown) => Promise<{ left: boolean; arc: string }>;
	unseat: (
		entity: unknown,
		id: Uint8Array
	) => Promise<{ committed: boolean; votes: number | null; bar: number | null }>;
	seat: (
		entity: unknown,
		id: Uint8Array,
		opts?: { weight?: number }
	) => Promise<{ committed: boolean; votes: number | null; bar: number | null }>;
	setBar: (
		entity: unknown,
		threshold: string
	) => Promise<{ committed: boolean; votes: number | null; bar: number | null }>;
	setWeights: (
		entity: unknown,
		weights: { id: Uint8Array; weight: number }[]
	) => Promise<{ committed: boolean; votes: number | null; bar: number | null }>;
	setTenure: (
		entity: unknown,
		tenure: string
	) => Promise<{ committed: boolean; votes: number | null; bar: number | null }>;
	membersOf: (entity: unknown) => Promise<{ id: string; kind: string; role: string }[]>;
	adminRule: (entity: unknown) => {
		bar: number;
		members: number;
		threshold: { percent: number; modifier: number } | null;
		ids: string[];
	} | null;
	setAdmin: (entity: unknown, ids: string[], approvals: string) => Promise<unknown>;
	setIndexers: (entity: unknown, ids: string[], approvals: string) => Promise<unknown>;
	indexing: (entity: unknown) => {
		name: string;
		members: number;
		approvals: number;
		threshold: { percent: number; modifier: number } | null;
		ids: string[];
	} | null;
	setAdminBar: (entity: unknown, approvals: string) => Promise<unknown>;
	setVouching: (
		entity: unknown,
		opts: { pod?: string; bar?: string }
	) => Promise<{ committed: boolean; votes: number | null; bar: number | null }>;
	vouching: (
		entity: unknown
	) => { pod: string; bar: { percent: number; modifier: number } | null } | null;
	willsIn: (entity: unknown) => Promise<Record<string, string>>;
	attestSuccession: (
		entity: unknown,
		from: string,
		to: string
	) => Promise<{ committed: boolean; votes: number | null; bar: number | null }>;
	recoveryRequest: (entity: unknown) => string;
	recoverDevice: (
		entity: unknown,
		memberPk: string,
		request: string
	) => Promise<{ invite: unknown; id: string }>;
	reviewPodsOf: (entity: unknown) => Promise<{ pod: string; repo: string }[]>;
	setReviewPod: (entity: unknown, pod: string, repo: string) => Promise<unknown>;
	clearReviewPod: (entity: unknown, pod: string, repo: string) => Promise<unknown>;
	defaultPod: (entity: unknown) => string;
	inviteLink: (entity: unknown) => string;
	devices: () => Promise<{ id: string; revoked: boolean; here: boolean }[]>;
	setFieldOn: (
		entity: unknown,
		subject: string,
		field: string,
		value: string
	) => Promise<{ done: boolean; why?: string }>;
};

export async function entityCard(users: Service | null, id: string) {
	if (!users || !users.joined) throw error(404, 'No Dev on this install');

	const entity = users.held(id);
	if (!entity) throw error(404, 'Nothing held here under that id');

	const kind = users.kindOf(entity);

	const self = z32.encode(entity.id);
	const names = await users.namesIn(entity).catch(() => ({}) as Record<string, string>);
	const fields = await users.fieldsIn(entity, self).catch(() => ({}) as Record<string, string>);

	const claimed = await users.reviewPodsOf(entity).catch(() => []);

	const pods = users
		.pods(entity)
		.filter((pod) => pod.name !== 'admin' && pod.name !== 'indexers')
		.map((pod) => ({
			name: pod.name,
			members: pod.members,
			approvals: pod.approvals,
			builtIn: pod.builtIn,
			who: pod.ids.map((one) => ({ id: one, name: names[one] ?? '' })),
			repos: claimed.filter((one) => one.pod === pod.name).map((one) => one.repo)
		}));

	const custody = users.custody(entity);
	const seats = custody.seats.map((seat) => ({
		id: seat.id,
		name: names[seat.id] ?? '',
		weight: seat.weight
	}));
	const held = new Set(seats.map((seat) => seat.id));
	const successor = await users.successorOf(entity).catch(() => '');
	const overrides = (await users.successorsPerArc(entity).catch(() => [])).map((one) => ({
		arc: one.arc,
		name: one.name || names[one.arc] || '',
		successor: one.successor,
		who: names[one.successor] ?? ''
	}));
	const continues = await users.continuesFrom(entity).catch(() => [] as string[]);
	const members = (await users.membersOf(entity).catch(() => []))
		.filter((one) => !held.has(one.id))
		.map((one) => ({ id: one.id, name: names[one.id] ?? '', kind: one.kind }));
	const machines =
		kind === 'Dev' && users.dev && z32.encode(users.dev.id) === self
			? (await users.devices().catch(() => [])).filter((one) => !one.revoked).length
			: null;

	const rule = users.adminRule(entity);
	const administers = new Set(rule?.ids ?? []);
	const admin = rule
		? {
				bar: rule.bar,
				members: rule.members,
				threshold: rule.threshold,
				who: rule.ids.map((one) => ({ id: one, name: names[one] ?? '' }))
			}
		: null;
	const rows = users.indexing(entity);
	const indexers = new Set(rows?.ids ?? []);
	const indexing = rows
		? {
				approvals: rows.approvals,
				members: rows.members,
				threshold: rows.threshold,
				who: rows.ids.map((one) => ({ id: one, name: names[one] ?? '' }))
			}
		: null;
	const pool = [
		...seats.map((seat) => ({ id: seat.id, name: seat.name })),
		...members.map((one) => ({ id: one.id, name: one.name }))
	];
	const adminPool = pool.filter((one) => !administers.has(one.id));
	const indexPool = pool.filter((one) => !indexers.has(one.id));
	const vouching = kind === 'Arc' ? users.vouching(entity) : null;
	const wills = await users.willsIn(entity).catch(() => ({}) as Record<string, string>);
	const recovery =
		kind === 'Dev' && users.dev && z32.encode(users.dev.id) === self
			? ((() => {
					try {
						return users.recoveryRequest(entity);
					} catch {
						return '';
					}
				})() ?? '')
			: '';

	return {
		id: self,
		kind,
		key: z32.encode(Entity.founderPkOf(entity.genesisBytes)),
		name: names[self] ?? '',
		avatar: fields.avatar ?? '',
		governs: users.defaultPod(entity),
		invite: kind === 'Arc' ? users.inviteLink(entity) : null,
		mine: Boolean(users.dev && z32.encode(users.dev.id) === self),
		you: users.dev ? z32.encode(users.dev.id) : '',
		machines,
		seats,
		members,
		admin,
		pool,
		adminPool,
		indexing,
		indexPool,
		vouching,
		wills,
		recovery,
		custody: {
			pool: custody.pool,
			threshold: custody.threshold,
			tenure: custody.tenure
		},
		successor: successor ? { id: successor, name: names[successor] ?? '' } : null,
		overrides,
		continues: continues.map((one) => ({ id: one, name: names[one] ?? '' })),
		pods
	};
}

export function cardActions() {
	return {
		setName: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { setName: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) {
				return fail(404, { setName: { error: 'Nothing held here under that id' } });
			}
			const form = await request.formData();
			const said = await users.setFieldOn(
				entity,
				z32.encode(entity.id),
				'name',
				String(form.get('name') ?? '')
			);
			if (!said.done)
				return fail(400, { setName: { error: said.why ?? 'that name did not take' } });
			return { setName: { ok: true } };
		},

		seat: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { seat: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { seat: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			const member = String(form.get('member') ?? '').trim();
			if (!member) return fail(400, { seat: { error: 'No member named' } });
			const weight = Number(form.get('weight') ?? 1);
			try {
				const out = await users.seat(entity, z32.decode(member), {
					weight: Number.isFinite(weight) && weight > 0 ? weight : 1
				});
				if (!out.committed) {
					return fail(400, {
						seat: { error: 'held at ' + (out.votes ?? 0) + ' of ' + (out.bar ?? 0), waiting: true }
					});
				}
				return { seat: { ok: true, member } };
			} catch (err) {
				return fail(400, { seat: { error: (err as Error).message } });
			}
		},

		setBar: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { setBar: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { setBar: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			try {
				const out = await users.setBar(entity, String(form.get('bar') ?? ''));
				if (!out.committed) {
					return fail(400, {
						setBar: {
							error: 'held at ' + (out.votes ?? 0) + ' of ' + (out.bar ?? 0),
							waiting: true
						}
					});
				}
				return { setBar: { ok: true } };
			} catch (err) {
				return fail(400, { setBar: { error: (err as Error).message } });
			}
		},

		setTenure: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { setTenure: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { setTenure: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			try {
				const out = await users.setTenure(entity, String(form.get('tenure') ?? ''));
				if (!out.committed) {
					return fail(400, {
						setTenure: {
							error: 'held at ' + (out.votes ?? 0) + ' of ' + (out.bar ?? 0),
							waiting: true
						}
					});
				}
				return { setTenure: { ok: true } };
			} catch (err) {
				return fail(400, { setTenure: { error: (err as Error).message } });
			}
		},

		setWeight: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { setWeight: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { setWeight: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			const seat = String(form.get('seat') ?? '').trim();
			const weight = Number(form.get('weight') ?? 0);
			if (!seat) return fail(400, { setWeight: { error: 'No Custodian named' } });
			if (!Number.isInteger(weight) || weight < 1) {
				return fail(400, { setWeight: { error: 'a weight is a whole number, one or more' } });
			}
			const weights = users.custody(entity).seats.map((one) => ({
				id: z32.decode(one.id),
				weight: one.id === seat ? weight : one.weight
			}));
			try {
				const out = await users.setWeights(entity, weights);
				if (!out.committed) {
					return fail(400, {
						setWeight: {
							error: 'held at ' + (out.votes ?? 0) + ' of ' + (out.bar ?? 0),
							waiting: true
						}
					});
				}
				return { setWeight: { ok: true, seat, weight } };
			} catch (err) {
				return fail(400, { setWeight: { error: (err as Error).message } });
			}
		},

		removeMember: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { removeMember: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) {
				return fail(404, { removeMember: { error: 'Nothing held here under that id' } });
			}
			const form = await request.formData();
			const member = String(form.get('member') ?? '').trim();
			if (!member) return fail(400, { removeMember: { error: 'No member named' } });
			try {
				const out = await users.removeMember(entity, member);
				if (!out.removed) {
					return fail(400, {
						removeMember: {
							error: 'held at ' + (out.votes ?? 0) + ' of ' + (out.bar ?? 0),
							waiting: true
						}
					});
				}
				return { removeMember: { ok: true } };
			} catch (err) {
				return fail(400, { removeMember: { error: (err as Error).message } });
			}
		},

		leaveArc: async ({ params, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { leaveArc: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { leaveArc: { error: 'Nothing held here under that id' } });
			try {
				await users.leaveArc(entity);
				return { leaveArc: { ok: true } };
			} catch (err) {
				return fail(400, { leaveArc: { error: (err as Error).message } });
			}
		},

		unseat: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { unseat: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { unseat: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			const seat = String(form.get('seat') ?? '').trim();
			if (!seat) return fail(400, { unseat: { error: 'No Custodian named' } });
			try {
				const out = await users.unseat(entity, z32.decode(seat));
				if (!out.committed) {
					return fail(400, {
						unseat: {
							error: 'held at ' + (out.votes ?? 0) + ' of ' + (out.bar ?? 0),
							waiting: true
						}
					});
				}
				return { unseat: { ok: true, seat } };
			} catch (err) {
				return fail(400, { unseat: { error: (err as Error).message } });
			}
		},

		setSuccessor: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { setSuccessor: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) {
				return fail(404, { setSuccessor: { error: 'Nothing held here under that id' } });
			}
			const form = await request.formData();
			try {
				const out = await users.setSuccessor(entity, String(form.get('successor') ?? ''), {
					arc: String(form.get('arc') ?? '')
				});
				return { setSuccessor: { ok: true, key: out.key } };
			} catch (err) {
				return fail(400, { setSuccessor: { error: (err as Error).message } });
			}
		},

		setPetname: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { setPetname: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { setPetname: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			const subject = String(form.get('subject') ?? '').trim();
			const name = String(form.get('name') ?? '').trim();
			if (!subject) return fail(400, { setPetname: { error: 'No one named' } });
			if (!name) return fail(400, { setPetname: { error: 'A name cannot be empty' } });
			const said = await users.setFieldOn(entity, subject, 'name', name);
			if (!said.done) {
				return fail(400, { setPetname: { error: said.why ?? 'that name did not take' } });
			}
			return { setPetname: { ok: true, subject, name } };
		},

		attest: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { attest: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { attest: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			const from = String(form.get('from') ?? '').trim();
			const to = String(form.get('to') ?? '').trim();
			if (!from || !to) return fail(400, { attest: { error: 'A succession names two keys' } });
			try {
				const out = await users.attestSuccession(entity, from, to);
				if (!out.committed) {
					return fail(400, {
						attest: {
							error: 'held at ' + (out.votes ?? 0) + ' of ' + (out.bar ?? 0),
							waiting: true
						}
					});
				}
				return { attest: { ok: true, from, to } };
			} catch (err) {
				return fail(400, { attest: { error: (err as Error).message } });
			}
		},

		recover: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { recover: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { recover: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			const member = String(form.get('member') ?? '').trim();
			const said = String(form.get('request') ?? '').trim();
			if (!member || !said)
				return fail(400, { recover: { error: 'A recovery names a member and a request' } });
			try {
				const out = await users.recoverDevice(entity, member, said);
				return { recover: { ok: true, invite: Boolean(out.invite) } };
			} catch (err) {
				return fail(400, { recover: { error: (err as Error).message } });
			}
		},

		setAdmin: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { setAdmin: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { setAdmin: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			const member = String(form.get('member') ?? '').trim();
			const drop = String(form.get('drop') ?? '') === 'yes';
			if (!member) return fail(400, { setAdmin: { error: 'No one named' } });
			const now = users.adminRule(entity)?.ids ?? [];
			const ids = drop ? now.filter((one) => one !== member) : [...new Set([...now, member])];
			if (!ids.length) {
				return fail(400, { setAdmin: { error: 'Administration cannot be left empty' } });
			}
			try {
				await users.setAdmin(entity, ids, String(form.get('bar') ?? ''));
				return { setAdmin: { ok: true, member, drop } };
			} catch (err) {
				return fail(400, { setAdmin: { error: (err as Error).message } });
			}
		},

		setIndexer: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { setIndexer: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { setIndexer: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			const member = String(form.get('member') ?? '').trim();
			const drop = String(form.get('drop') ?? '') === 'yes';
			if (!member) return fail(400, { setIndexer: { error: 'No one named' } });
			const now = users.indexing(entity)?.ids ?? [];
			const ids = drop ? now.filter((one) => one !== member) : [...new Set([...now, member])];
			if (!ids.length) {
				return fail(400, { setIndexer: { error: 'Indexing cannot be left empty' } });
			}
			try {
				await users.setIndexers(entity, ids, String(form.get('bar') ?? ''));
				return { setIndexer: { ok: true, member, drop } };
			} catch (err) {
				return fail(400, { setIndexer: { error: (err as Error).message } });
			}
		},

		setAdminBar: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { setAdminBar: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { setAdminBar: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			try {
				await users.setAdminBar(entity, String(form.get('bar') ?? ''));
				return { setAdminBar: { ok: true } };
			} catch (err) {
				return fail(400, { setAdminBar: { error: (err as Error).message } });
			}
		},

		setVouching: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { setVouching: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { setVouching: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			try {
				const out = await users.setVouching(entity, {
					pod: String(form.get('pod') ?? ''),
					bar: String(form.get('bar') ?? '')
				});
				if (!out.committed) {
					return fail(400, {
						setVouching: {
							error: 'held at ' + (out.votes ?? 0) + ' of ' + (out.bar ?? 0),
							waiting: true
						}
					});
				}
				return { setVouching: { ok: true } };
			} catch (err) {
				return fail(400, { setVouching: { error: (err as Error).message } });
			}
		},

		reviewRepo: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { reviewRepo: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) return fail(404, { reviewRepo: { error: 'Nothing held here under that id' } });
			const form = await request.formData();
			const pod = String(form.get('pod') ?? '').trim();
			const repo = String(form.get('repo') ?? '').trim();
			const drop = String(form.get('drop') ?? '') === 'yes';
			try {
				if (drop) await users.clearReviewPod(entity, pod, repo);
				else await users.setReviewPod(entity, pod, repo);
				return { reviewRepo: { ok: true, pod, repo } };
			} catch (err) {
				return fail(400, { reviewRepo: { error: (err as Error).message } });
			}
		},

		setAvatar: async ({ params, request, locals }: CardEvent) => {
			const users = locals.users as unknown as Service | null;
			if (!users || !users.joined) return fail(403, { setAvatar: { error: 'No Dev yet' } });
			const entity = users.held(String(params.key ?? ''));
			if (!entity) {
				return fail(404, { setAvatar: { error: 'Nothing held here under that id' } });
			}
			const form = await request.formData();
			const drop = String(form.get('clearAvatar') ?? '') === '1';
			const said = await users.setFieldOn(
				entity,
				z32.encode(entity.id),
				'avatar',
				drop ? '' : String(form.get('avatar') ?? '')
			);
			if (!said.done) {
				return fail(400, { setAvatar: { error: said.why ?? 'that picture did not take' } });
			}
			return { setAvatar: { ok: true } };
		}
	};
}

type CardEvent = {
	params: { key?: string };
	request: Request;
	locals: App.Locals;
};
