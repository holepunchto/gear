// @ts-nocheck
import Entity from 'hyperentity';
import b4a from 'b4a';
import z32 from 'z32';
import UserSystem from './index.js';
import gatedRepo from './repo.js';
import { exportRefs, releaseInto, syncRef, tombstone } from './publish.js';
import { resolverFor } from './readers.js';
import { BASE_NS, baseIdFor, nameOf, resolveRepo, ResolveError } from './resolve.js';
import { seatIdFor } from './authority.js';
import Lobby from './lobby.js';
import devKeystore from './keystore.js';
import changeInbox, { ChangeHeld, INBOX } from './changes.js';
import { carried, commitOf, decode as decodeHeld, describeHeld, headOf, refOp } from './held.js';
import { readThreshold } from '../../threshold.js';
import { parseEdges, parseCr, KINDS } from '../../edges.js';
import { commit as commitObject } from './git-fixtures.js';
import c from 'compact-encoding';

function barFor(approvals, members) {
	const text = String(approvals ?? '').trim();
	if (!text) return members;
	const read = readThreshold(text);
	if (!read) {
		throw new Error('a threshold is a count like 2, or a share like 80%, 50%+1 or 100%-1');
	}
	if (read.percent === 0 && (read.modifier < 1 || read.modifier > members)) {
		throw new Error('approvals must be between 1 and ' + members);
	}
	return text;
}

export const ARC_POD = 'tsc';
export const OWN_POD = ARC_POD;
const WAS_OWN = 'own';
const REACH_MS = 4000;

function brief(key) {
	return String(key || '').slice(0, 6);
}

const PairRequest = {
	preencode(state, value) {
		c.fixed32.preencode(state, value.signerPk);
		c.fixed32.preencode(state, value.writerPk);
		c.buffer.preencode(state, value.writerAttestation);
		c.buffer.preencode(state, value.consent);
	},
	encode(state, value) {
		c.fixed32.encode(state, value.signerPk);
		c.fixed32.encode(state, value.writerPk);
		c.buffer.encode(state, value.writerAttestation);
		c.buffer.encode(state, value.consent);
	},
	decode(state) {
		return {
			signerPk: c.fixed32.decode(state),
			writerPk: c.fixed32.decode(state),
			writerAttestation: c.buffer.decode(state),
			consent: c.buffer.decode(state)
		};
	}
};

export default class UserService {
	constructor(store, opts = {}) {
		this.store = store;
		this.known = opts.known || null;
		this.swarm = opts.swarm || null;
		this.keyPair = opts.keyPair || null;
		this.onchange = opts.onchange || null;
		this._lobby = null;
		this._keystore = null;
		this._inboxes = new Map();
		this.system = new UserSystem(store);
		this.dev = null;
		this.arcs = new Map();
		this.repos = new Map();
		this.opening = null;
		this.unreadable = [];
		this.unopened = [];
		this._healing = null;
		this._healed = 0;
		this._topics = new Map();
		this._shut = new Map();
		this._releases = null;
	}

	useReleases(releases) {
		this._releases = releases || null;
	}

	ready() {
		if (!this.opening) this.opening = this._open();
		return this.opening;
	}

	async _open() {
		await this.system.ready();
		const devs = await this.system.entities('dev');
		if (devs.length) {
			const held = await this.system.openDev(devs[0].id);
			this.dev = held.dev;
		}

		await this._claimMemberships().catch(() => []);
		await this.announce().catch(() => 0);

		const opened = await Promise.allSettled(
			(await this.system.entities('arc')).map((row) =>
				this.system.openArc(row.id, this.dev, { timeout: REACH_MS })
			)
		);
		for (const row of opened) {
			if (row.status !== 'fulfilled') {
				this.unopened.push(row.reason?.message ?? String(row.reason));
				continue;
			}
			this.arcs.set(z32.encode(Entity.founderPkOf(row.value.genesisBytes)), row.value);
		}

		await this.ownPod().catch(() => null);
		await this.announce().catch(() => 0);

		return this;
	}

	async _claimMemberships() {
		if (!this.dev) return [];

		const known = new Set((await this.system.entities()).map((row) => z32.encode(row.id)));
		known.add(z32.encode(this.dev.id));

		const claimed = [];
		for await (const row of this.dev.feed('memberships')) {
			if (!row?.groupId || !row?.genesis) continue;
			const id = z32.encode(row.groupId);
			if (known.has(id)) continue;
			known.add(id);
			await this.system.remember({ id: row.groupId, genesisBytes: row.genesis }, 'arc');
			claimed.push(id);
		}
		return claimed;
	}

	_joinTopic(topic) {
		if (!topic || typeof this.swarm?.join !== 'function') return false;
		const id = z32.encode(topic);
		if (this._topics.has(id)) return false;
		this._topics.set(id, this.swarm.join(topic, { server: true, client: true }));
		return true;
	}

	async announce() {
		if (typeof this.swarm?.join !== 'function') return 0;

		let joined = 0;
		for (const entity of this.list()) {
			if (this._joinTopic(entity.discoveryTopic)) joined++;
		}

		if (this.dev) {
			for (const kind of ['memberships', 'lobbies']) {
				for await (const row of this.dev.feed(kind)) {
					if (this._joinTopic(row?.discoveryTopic)) joined++;
				}
			}
		}

		if (joined && typeof this.swarm.flush === 'function') {
			this.swarm.flush().catch(() => {});
		}
		return joined;
	}

	async heal() {
		if (!this.dev || !this.unopened.length) return 0;
		if (this._healing) return this._healing;
		if (Date.now() - this._healed < REACH_MS) return 0;

		this._healing = this.reopen()
			.catch(() => 0)
			.finally(() => {
				this._healed = Date.now();
				this._healing = null;
			});
		return this._healing;
	}

	async reopen() {
		if (!this.dev) return 0;
		const before = this.arcs.size;
		const missing = [];

		await this._claimMemberships().catch(() => []);
		await this.announce().catch(() => 0);

		for (const row of await this.system.entities('arc')) {
			const already = [...this.arcs.values()].some((arc) => b4a.equals(arc.id, row.id));
			if (already) continue;
			const arc = await this.system
				.openArc(row.id, this.dev, { timeout: REACH_MS })
				.catch((err) => {
					missing.push(err?.message ?? String(err));
					return null;
				});
			if (arc) this.arcs.set(z32.encode(Entity.founderPkOf(arc.genesisBytes)), arc);
		}

		this.unopened = missing;
		if (this.arcs.size !== before) this._changed();
		return this.arcs.size - before;
	}

	get joined() {
		return this.dev !== null;
	}

	list() {
		return this.dev ? [this.dev, ...this.arcs.values()] : [...this.arcs.values()];
	}

	isArc(entity) {
		return Boolean(entity) && (!this.dev || !b4a.equals(entity.id, this.dev.id));
	}

	sameEntity(one, two) {
		return Boolean(one) && Boolean(two) && b4a.equals(one.id, two.id);
	}

	kindOf(entity) {
		return this.isArc(entity) ? 'Arc' : 'Dev';
	}

	held(key) {
		const want = typeof key === 'string' ? key : z32.encode(key);
		const found = this.arcs.get(want);
		if (found) return found;
		return (
			this.list().find(
				(entity) =>
					z32.encode(entity.id) === want ||
					z32.encode(Entity.founderPkOf(entity.genesisBytes)) === want
			) || null
		);
	}

	resolver() {
		return resolverFor(this.store, {
			held: async (key) => this.held(key),
			known: this.known
		});
	}

	async createDev() {
		await this.ready();
		if (this.dev) throw new Error('this install already has an identity');

		const { dev, mnemonic } = await this.system.createDev();
		this.dev = dev;
		await this.ownPod();
		return mnemonic;
	}

	async ownPod() {
		if (!this.dev) return null;
		return this.govern(this.dev);
	}

	async createArc() {
		await this.ready();
		if (!this.dev) throw new Error('an Arc needs an identity to found it');

		const arc = await this.track(await this.system.createArc(this.dev));
		await this.arcPod(arc);

		return arc;
	}

	async govern(entity, founder = null) {
		const name = this.defaultPod(entity);
		const held = entity.commissionFor?.(name);
		if (held) return held;

		const was = entity.commissionFor?.(WAS_OWN);
		if (was?.members?.length) {
			const moved = await this.system
				.pod(entity, name, was.members, was.threshold ?? was.bar ?? 1)
				.catch(() => null);
			await this.system.retire(entity, WAS_OWN).catch(() => null);
			if (moved) return moved;
		}

		const seats = entity._seats?.() ?? [];
		const who = founder ?? this.dev;
		const members = seats.length
			? seats.map((seat) => ({ id: seat.id, weight: 1 }))
			: who
				? [{ id: who.id, weight: 1 }]
				: [];
		if (!members.length) return null;

		return this.system.pod(entity, name, members, 1);
	}

	async arcPod(arc, founder = null) {
		return this.govern(arc, founder);
	}

	async syncPod(entity, { bar = null } = {}) {
		const name = this.defaultPod(entity);
		const pod = entity.commissionFor?.(name);
		const seats = entity._seats().map((seat) => ({ id: seat.id, weight: 1 }));
		if (!seats.length) return null;

		const already = new Set((pod?.members ?? []).map((member) => z32.encode(member.id)));
		const wanted = seats.map((seat) => z32.encode(seat.id));
		const same = pod && wanted.length === already.size && wanted.every((id) => already.has(id));
		if (same && bar === null) return null;

		const threshold = pod?.threshold ?? null;
		const want = bar ?? (threshold === null || threshold === undefined ? seats.length : threshold);
		const out = await this.system.pod(entity, name, seats, want);
		this._changed();
		return out;
	}

	async syncArcPod(arc) {
		return this.syncPod(arc);
	}

	async arcPods() {
		const out = [];
		for (const entity of this.list()) {
			out.push(await this.govern(entity).catch(() => null));
		}
		return out;
	}

	adminRule(entity) {
		const admin = entity.commissionFor?.('admin');
		if (!admin) return null;
		return {
			bar: admin.bar,
			members: admin.members.length,
			threshold: admin.threshold ?? null,
			ids: admin.members.map((member) => z32.encode(member.id))
		};
	}

	pods(arc) {
		return arc
			.commissionNames()
			.filter((name) => name !== 'admin')
			.map((name) => {
				const pod = arc.commissionFor(name);
				const members = pod ? pod.members : [];
				return {
					name,
					members: members.length,
					approvals: pod ? pod.bar : 0,
					threshold: pod?.threshold ?? null,
					ids: members.map((member) => z32.encode(member.id)),
					builtIn: name === 'admin' || name === 'indexers'
				};
			});
	}

	async setPodMembers(arc, name, ids, approvals) {
		if (!name) throw new Error('a Pod needs a name');
		const wanted = new Set(ids);
		const members = (await this.podPool(arc))
			.filter((one) => wanted.has(one.id))
			.map((one) => ({ id: z32.decode(one.id), weight: 1 }));
		if (!members.length) throw new Error('a Pod needs at least one member');

		return this.system.pod(arc, name, members, barFor(approvals, members.length));
	}

	async membersOf(entity) {
		const out = [];
		const seen = new Set();
		const self = z32.encode(entity.id);
		for await (const row of entity.feed('members')) {
			if (row.status !== 'active') continue;
			const id = z32.encode(row.memberPk);
			if (id === self || seen.has(id)) continue;
			seen.add(id);
			const local = this.list().find((one) => z32.encode(one.id) === id);
			out.push({
				id,
				role: row.role ?? '',
				kind: local ? this.kindOf(local) : row.publisherGenesis ? 'Arc' : 'Dev'
			});
		}
		return out;
	}

	async podPool(entity) {
		const out = [];
		const seen = new Set();
		for (const id of this.seats(entity)) {
			if (seen.has(id)) continue;
			seen.add(id);
			const local = this.list().find((one) => z32.encode(one.id) === id);
			out.push({ id, pillar: true, kind: local ? this.kindOf(local) : 'Dev' });
		}
		for (const one of await this.membersOf(entity)) {
			if (seen.has(one.id)) continue;
			seen.add(one.id);
			out.push({ id: one.id, pillar: false, kind: one.kind });
		}
		return out;
	}

	seats(arc) {
		return arc._seats().map((seat) => z32.encode(seat.id));
	}

	async seat(entity, id, opts = {}) {
		return this.system.seat(entity, id, opts);
	}

	async unseat(entity, id) {
		return this.system.unseat(entity, id);
	}

	async setBar(entity, threshold) {
		return this.system.setBar(entity, threshold);
	}

	async setWeights(entity, weights) {
		return this.system.setWeights(entity, weights);
	}

	async setTenure(entity, tenure) {
		return this.system.setTenure(entity, tenure);
	}

	async setVouching(entity, { pod = '', bar = '' } = {}) {
		const name = String(pod ?? '').trim();
		if (name && !this.pods(entity).some((one) => one.name === name)) {
			throw new Error('that Pod is not one this Arc has');
		}
		const said = String(bar ?? '').trim();
		return this.system.setVouching(entity, { commission: name, bar: said || null });
	}

	vouching(entity) {
		return this.system.vouching(entity);
	}

	async willsIn(entity, { within = 8000 } = {}) {
		const rows = [];
		for (const one of await this.podPool(entity).catch(() => [])) {
			const fields = await this.fieldsIn(entity, one.id, { within }).catch(() => ({}));
			if (fields.successor) rows.push([one.id, fields.successor]);
		}
		return Object.fromEntries(rows);
	}

	async listingsOf(entity) {
		const out = [];
		if (!entity?.records) return out;

		const range = { gte: { baseId: BASE_NS }, lt: { baseId: BASE_NS + '￿' } };
		const found = entity.records.find('@hyperentity/public/listings', range);
		for await (const row of found) {
			const baseId = String(row.baseId ?? '');
			if (!baseId.startsWith(BASE_NS)) continue;
			out.push({
				name: nameOf(baseId),
				key: row.key ? z32.encode(row.key) : '',
				revoked: Boolean(row.revoked),
				publisher: Boolean(row.publisher)
			});
		}
		return out;
	}

	async attestSuccession(entity, from, to) {
		const read = (said) => {
			const text = String(said ?? '').trim();
			let key = null;
			try {
				key = z32.decode(text);
			} catch {
				key = null;
			}
			if (!key || key.length !== 32) throw new Error('a succession names two keys');
			return key;
		};

		const was = read(from);
		const now = read(to);
		const out = await this.system.attestSuccession(entity, was, now);
		if (!out.committed) return { ...out, carried: [] };

		return { ...out, carried: await this.carrySuccession(entity, from, to) };
	}

	async carrySuccession(entity, from, to) {
		const was = String(from ?? '').trim();
		const now = String(to ?? '').trim();
		const carried = [];

		const inbox = await this.inboxFor(entity).catch(() => null);
		if (inbox) await inbox.setField(was, 'succeeded-by', now).catch(() => null);

		const leaving = await this.founderKeyOf(entity, was).catch(() => '');
		const arriving = await this.founderKeyOf(entity, now).catch(() => '');
		if (!leaving || !arriving) return carried;

		for (const listing of await this.listingsOf(entity).catch(() => [])) {
			if (listing.revoked || listing.key !== leaving) continue;
			const done = await this.forward(entity, listing.name, arriving).catch(() => null);
			if (!done?.listed) continue;
			carried.push(listing.name);
			if (inbox) await inbox.setField(listing.name, 'succeeded', now).catch(() => null);
		}

		this._changed();
		return carried;
	}

	async founderKeyOf(entity, id) {
		const held = this.list().find((one) => z32.encode(one.id) === id);
		if (held) return z32.encode(Entity.founderPkOf(held.genesisBytes));

		for await (const row of entity.feed('members')) {
			if (z32.encode(row.memberPk) !== id) continue;
			if (!row.publisherGenesis) return '';
			return z32.encode(Entity.founderPkOf(row.publisherGenesis));
		}
		return '';
	}

	async succeededBy(entity, subject, { within = 8000 } = {}) {
		const fields = await this.fieldsIn(entity, subject, { within }).catch(() => ({}));
		return fields['succeeded-by'] ?? '';
	}

	async forwardKind(entity, name, { within = 8000 } = {}) {
		const seen = await this.visibility(entity, name).catch(() => ({ state: '' }));
		if (seen.state !== 'forwarded') return '';
		const fields = await this.fieldsIn(entity, name, { within }).catch(() => ({}));
		return fields.succeeded ? 'succeeded' : 'moved';
	}

	async standDown(entity, id) {
		return this.system.standDown(entity, id ? z32.decode(id) : null);
	}

	async dropDevice(entity, signerPk) {
		return this.system.dropDevice(entity, z32.decode(signerPk));
	}

	recoveryRequest(entity) {
		const made = entity.recoveryRequest?.();
		if (!made) return '';
		return JSON.stringify({
			payload: z32.encode(made.payload),
			attestation: z32.encode(made.attestation),
			genesis: z32.encode(made.genesis)
		});
	}

	readRecoveryRequest(text) {
		let said = null;
		try {
			said = JSON.parse(String(text ?? '').trim());
		} catch {
			said = null;
		}
		if (!said || !said.payload || !said.attestation || !said.genesis) {
			throw new Error('that is not a recovery request');
		}
		return {
			payload: z32.decode(said.payload),
			attestation: z32.decode(said.attestation),
			genesis: z32.decode(said.genesis)
		};
	}

	async recoverDevice(entity, memberPk, request) {
		return this.system.recoverDevice(
			entity,
			z32.decode(memberPk),
			this.readRecoveryRequest(request)
		);
	}

	async setAdmin(entity, ids, approvals) {
		return this.setPodMembers(entity, 'admin', ids, approvals);
	}

	async setIndexers(entity, ids, approvals) {
		return this.setPodMembers(entity, 'indexers', ids, approvals);
	}

	indexing(entity) {
		return this.pods(entity).find((pod) => pod.name === 'indexers') ?? null;
	}

	async setAdminBar(entity, approvals) {
		const rule = this.adminRule(entity);
		if (!rule) throw new Error('this Arc has no Administration yet');
		return this.setPodMembers(entity, 'admin', rule.ids, approvals);
	}

	custody(entity) {
		const seats = entity._seats?.() ?? [];
		const pool = seats.reduce((sum, seat) => sum + (seat.weight ?? 1), 0);
		return {
			seats: seats.map((seat) => ({ id: z32.encode(seat.id), weight: seat.weight ?? 1 })),
			pool,
			threshold: entity._bar?.() ?? null,
			tenure: entity.epoch?.effective?.tenure ?? null
		};
	}

	async setPod(arc, name, approvals) {
		if (!name) throw new Error('a Pod needs a name');
		const members = arc._seats().map((seat) => ({ id: seat.id, weight: 1 }));
		if (!members.length) throw new Error('a Pod needs members');

		return this.system.pod(arc, name, members, barFor(approvals, members.length));
	}

	_changed() {
		if (this.onchange) {
			try {
				this.onchange();
			} catch {}
		}
	}

	async inboxFor(entity) {
		const id = z32.encode(entity.id);
		if (this._shut.has(id)) throw new Error(this._shut.get(id));

		const held = await entity.baseFor(INBOX).catch(() => null);
		const open = this._inboxes.get(id);
		if (open && held) {
			const on = await open.then(
				(inbox) => inbox.key,
				() => null
			);
			if (on && !b4a.equals(on, held)) {
				this._inboxes.delete(id);
				const stale = await open.catch(() => null);
				if (stale) await stale.base.close().catch(() => {});
			}
		}

		if (!this._inboxes.has(id)) {
			this._inboxes.set(
				id,
				changeInbox(this.store.namespace('changes/' + id), entity, { key: held }).catch((err) => {
					this._shut.set(id, err.message);
					this._inboxes.delete(id);
					const key = z32.encode(Entity.founderPkOf(entity.genesisBytes));
					if (!this.unreadable.some((one) => one.key === key)) {
						this.unreadable.push({ key, kind: this.kindOf(entity), why: err.message });
					}
					throw err;
				})
			);
		}
		return this._inboxes.get(id);
	}

	async tryInbox(entity) {
		try {
			return await this.inboxFor(entity);
		} catch {
			return null;
		}
	}

	async openChanges(entity, name) {
		if (!this.dev) return [];
		return (await this.inboxFor(entity)).list(name);
	}

	async changeInbox() {
		if (!this.dev) return [];
		const out = [];
		for (const arc of this.list()) {
			const key = z32.encode(Entity.founderPkOf(arc.genesisBytes));
			const inbox = await this.tryInbox(arc);
			if (!inbox) continue;
			for (const row of await inbox.all()) {
				const commission = arc.commissionFor(row.pod);
				let votes = 0;
				if (commission) {
					const held = await inbox.get(row.repo, row.id).catch(() => null);
					if (held?.sealed) {
						const gathered = await arc
							.gatherCosigs(Entity.bodyHash(held.sealed), { voters: commission.members })
							.catch(() => null);
						votes = (gathered && gathered.cosigs && gathered.cosigs.length) || 0;
					}
				}
				out.push({ ...row, arc: key, votes });
			}
		}
		return out;
	}

	mine(entity) {
		const out = [];
		if (this.dev) out.push(z32.encode(this.dev.id));
		for (const arc of this.arcs.values()) out.push(z32.encode(arc.id));
		if (entity) out.push(z32.encode(entity.id));
		return new Set(out);
	}

	canNote(entity, row) {
		if (!this.dev) return false;
		const pod = row.pod ? entity.commissionFor?.(row.pod) : null;
		if (!pod) return true;
		const held = this.mine(null);
		return pod.members.some((member) => held.has(z32.encode(member.id)));
	}

	async noteChange(entity, repo, number, { text, path = '', line = 0, col = 0 } = {}) {
		if (!this.dev) throw new Error('a note needs an account');
		const inbox = await this.inboxFor(entity);
		const row = await inbox.byNumber(repo, number);
		if (!row) throw new Error('no change under that number');
		if (!this.canNote(entity, row)) {
			throw new Error('only the owner and the Pod that governs it can note here');
		}
		const out = await inbox.note(repo, number, {
			author: z32.encode(this.dev.id),
			text,
			path,
			line,
			col
		});
		this._changed();
		return out;
	}

	async notesOf(entity, repo, number) {
		const inbox = await this.inboxFor(entity).catch(() => null);
		if (!inbox) return [];
		const rows = await inbox.notes(repo, number).catch(() => []);
		if (!rows.length) return [];

		const names = await this.namesIn(entity).catch(() => ({}));
		const seen = new Map();
		const out = [];

		for (const row of rows) {
			if (!seen.has(row.author)) {
				const held = await inbox.field(row.author, 'avatar').catch(() => '');
				seen.set(row.author, held || '');
			}
			out.push({
				...row,
				name: names[row.author] ?? '',
				avatar: seen.get(row.author) || ''
			});
		}

		return out;
	}

	signersFor(arc, pod) {
		const commission = arc.commissionFor?.(pod);
		if (!commission) return [];
		const seated = new Set(commission.members.map((member) => z32.encode(member.id)));
		const out = [];
		for (const entity of this.list()) {
			const id = z32.encode(entity.id);
			if (!seated.has(id)) continue;
			out.push({ id, kind: this.kindOf(entity) });
		}
		return out;
	}

	async approveChange(arc, name, id, { as = '' } = {}) {
		const inbox = await this.inboxFor(arc);
		const held = await inbox.get(name, id);
		if (!held) throw new Error('no change is waiting under that name');
		if (!held.sealed) {
			throw new Error(
				held.ref
					? 'there is nothing to sign yet — push to ' + held.ref + ' first'
					: 'there is nothing to sign yet — push the branch this is on first'
			);
		}

		const wanted = String(as ?? '').trim();
		const voter = wanted
			? this.list().find((entity) => z32.encode(entity.id) === wanted)
			: this.dev;
		if (!voter) throw new Error('nothing held here signs as ' + wanted);

		await voter.publishVote(held.sealed, { groupId: arc.id });
		return this.advanceChange(arc, name, id, { apply: await this.autoland(arc, name) });
	}

	ownRule() {
		if (!this.dev) return null;
		const held = this.dev.commissionFor(OWN_POD);
		if (!held) return null;
		const seats = this.seats(this.dev);
		return {
			threshold: held.threshold,
			bar: held.bar,
			members: held.members.length,
			machines: seats.length
		};
	}

	async setOwnRule(threshold) {
		if (!this.dev) throw new Error('a rule needs an account');
		const seats = this.dev._seats();
		if (!seats.length) throw new Error('there are no machines to sign with');
		const out = await this.syncPod(this.dev, { bar: barFor(threshold, seats.length) });
		if (!out) throw new Error('that rule was written and refused: it is not in force');
		return out;
	}

	async askChange(entity, repo, says) {
		if (!this.dev) throw new Error('an Ask needs an account');
		const text = String(says ?? '')
			.trim()
			.replace(/\r\n/g, '\n');
		if (!text) throw new Error('an Ask needs a line about what should happen');
		if (text.length > 280) throw new Error('an Ask is a line or two, not an essay');
		if (!String(repo ?? '').trim()) throw new Error('an Ask needs a repo');

		const inbox = await this.inboxFor(entity);
		const out = await inbox.ask(String(repo).trim(), { says: text });
		this._changed();
		return out;
	}

	async taskChange(entity, repo, says, task) {
		if (!this.dev) throw new Error('a Task needs an account');
		const line = String(says ?? '')
			.trim()
			.replace(/\r\n/g, '\n');
		const brief = String(task ?? '')
			.trim()
			.replace(/\r\n/g, '\n');
		if (!line) throw new Error('a Task needs a line about what should happen');
		if (line.length > 280) throw new Error('a Task opens with a line, not an essay');
		if (brief.length > 5000) throw new Error('a description is 5000 characters or fewer');
		if (!String(repo ?? '').trim()) throw new Error('a Task needs a repo');

		const inbox = await this.inboxFor(entity);
		const out = await inbox.open(String(repo).trim(), { phase: 'task', says: line, task: brief });
		this._changed();
		return out;
	}

	async sketchChange(entity, repo, { says, ref } = {}) {
		if (!this.dev) throw new Error('a Sketch needs an account');
		const on = String(ref ?? '').trim();
		const line = String(says ?? '')
			.trim()
			.replace(/\r\n/g, '\n');
		if (!on) throw new Error('a Sketch needs the ref it is on');
		if (!/^[\w./-]+$/.test(on))
			throw new Error('a ref is letters, digits, dots, dashes and slashes');
		if (line.length > 500) throw new Error('a Sketch opens with a few lines, not a document');
		if (!String(repo ?? '').trim()) throw new Error('a Sketch needs a repo');

		const name = String(repo).trim();
		const inbox = await this.inboxFor(entity);
		const out = await inbox.open(name, { phase: 'sketch', says: line, ref: on });
		await this.syncEdges(entity, name, out.number, line);
		this._changed();
		return out;
	}

	async syncEdges(entity, repo, from, text) {
		const inbox = await this.inboxFor(entity);
		const want = parseEdges(text);
		if (!want.length) return [];
		const already = (await inbox.edges(repo)).filter((one) => one.from === Number(from));
		const made = [];
		for (const one of want) {
			if (one.to === Number(from)) continue;
			const had = already.some((was) => was.kind === one.kind && was.to === one.to);
			if (had) continue;
			if (!(await inbox.byNumber(repo, one.to))) continue;
			made.push(await inbox.link(repo, from, one.kind, one.to));
		}
		return made;
	}

	async linkChange(entity, repo, from, kind, to) {
		if (!this.dev) throw new Error('a reference needs an account');
		const how = String(kind ?? '').toLowerCase();
		if (!KINDS.includes(how)) throw new Error('there is no reference called ' + kind);
		const inbox = await this.inboxFor(entity);
		const one = await inbox.byNumber(repo, from);
		if (!one) throw new Error('there is no change ' + from + ' in ' + repo);
		const other = await inbox.byNumber(repo, to);
		if (!other) throw new Error('there is no change ' + to + ' in ' + repo);
		if (one.number === other.number) throw new Error('a change does not reference itself');
		const out = await inbox.link(repo, one.number, how, other.number);
		this._changed();
		return out;
	}

	async unlinkChange(entity, repo, from, kind, to) {
		if (!this.dev) throw new Error('a reference needs an account');
		const inbox = await this.inboxFor(entity);
		const out = await inbox.unlink(repo, from, kind, to);
		this._changed();
		return out;
	}

	async describeChange(entity, repo, id, says) {
		if (!this.dev) throw new Error('a change needs an account');
		const line = String(says ?? '')
			.trim()
			.replace(/\r\n/g, '\n');
		if (!line) throw new Error('a change needs a line about what it is');
		if (line.length > 500) throw new Error('a change says a few lines, not a document');
		const inbox = await this.inboxFor(entity);
		const row = await inbox.detail(repo, id, { says: line });
		if (!row) throw new Error('no change waiting under that name');
		await this.syncEdges(entity, repo, row.number, line);
		this._changed();
		return row;
	}

	async changeEdges(entity, repo) {
		if (!this.dev) return [];
		return (await this.inboxFor(entity)).edges(repo);
	}

	async allEdges() {
		if (!this.dev) return [];
		const out = [];
		for (const entity of this.list()) {
			const inbox = await this.tryInbox(entity);
			if (!inbox) continue;
			for (const edge of await inbox.edgesAll().catch(() => [])) out.push(edge);
		}
		return out;
	}

	candidates(arc) {
		const seated = new Set(this.seats(arc));
		const self = z32.encode(arc.id);
		const out = [];
		for (const entity of this.list()) {
			const id = z32.encode(entity.id);
			if (id === self || seated.has(id)) continue;
			out.push({
				id,
				key: z32.encode(Entity.founderPkOf(entity.genesisBytes)),
				kind: this.kindOf(entity)
			});
		}
		return out;
	}

	async seatHeld(arc, id) {
		if (!this.dev) throw new Error('seating needs an account');
		const entity = this.list().find((one) => z32.encode(one.id) === id);
		if (!entity) throw new Error('nothing held here under that id');
		if (z32.encode(entity.id) === z32.encode(arc.id)) throw new Error('it is already that one');
		const out = await this.system.enrol(arc, entity);
		await arc.update();
		const held = await this.seatedIn(arc, entity.id).catch(() => false);
		if (held) await this.syncArcPod(arc).catch(() => null);
		this._changed();
		return { ...out, state: held ? 'member' : out.admitted ? 'refused' : 'awaiting-approvals' };
	}

	async defineTask(entity, repo, id, text) {
		const task = String(text ?? '').trim();
		if (!task) throw new Error('a task needs a line about what has to be done');
		if (task.length > 5000) throw new Error('a description is 5000 characters or fewer');
		const inbox = await this.inboxFor(entity);
		const was = await inbox.get(repo, id).catch(() => null);
		const onward = !was || was.phase === 'ask' ? { phase: 'task' } : {};
		const row = await inbox.detail(repo, id, { task, ...onward });
		if (!row) throw new Error('no change waiting under that name');
		this._changed();
		return row;
	}

	async startSketch(entity, repo, id, ref) {
		const on = String(ref ?? '').trim();
		if (!on) throw new Error('a sketch needs the ref it is on');
		if (!/^[\w./-]+$/.test(on))
			throw new Error('a ref is letters, digits, dots, dashes and slashes');
		const inbox = await this.inboxFor(entity);
		const was = await inbox.get(repo, id).catch(() => null);
		const early = !was || was.phase === 'ask' || was.phase === 'task';
		const row = await inbox.detail(repo, id, { ref: on, ...(early ? { phase: 'sketch' } : {}) });
		if (!row) throw new Error('no change waiting under that name');
		this._changed();
		return row;
	}

	async setTarget(entity, repo, id, ref) {
		const on = String(ref ?? '').trim();
		if (!on) throw new Error('a target needs a branch');
		if (!/^[\w./-]+$/.test(on))
			throw new Error('a ref is letters, digits, dots, dashes and slashes');
		const inbox = await this.inboxFor(entity);
		const row = await inbox.detail(repo, id, { target: on });
		if (!row) throw new Error('no change waiting under that name');
		this._changed();
		return row;
	}

	defaultPod() {
		return ARC_POD;
	}

	async reviewPodsOf(entity) {
		if (!this.dev) return [];
		const inbox = await this.tryInbox(entity);
		return inbox ? inbox.reviewPods() : [];
	}

	async setReviewPod(entity, pod, repo) {
		if (!this.dev) throw new Error('setting the review Pod needs an account');
		const name = String(pod ?? '').trim();
		if (!entity.commissionFor?.(name)) throw new Error('there is no Pod called ' + name + ' here');
		const out = await (await this.inboxFor(entity)).setReviewPod(name, String(repo ?? '').trim());
		this._changed();
		return out;
	}

	async clearReviewPod(entity, pod, repo) {
		if (!this.dev) throw new Error('clearing the review Pod needs an account');
		const out = await (await this.inboxFor(entity)).clearReviewPod(pod, repo);
		this._changed();
		return out;
	}

	async podFor(entity, repo) {
		const fallback = this.defaultPod(entity);
		const where = String(repo ?? '').trim();
		const set = (await this.reviewPodsOf(entity)).filter((one) => one.repo === where);

		const held = set
			.map((one) => ({ pod: one.pod, commission: entity.commissionFor?.(one.pod) ?? null }))
			.filter((one) => one.commission);

		if (!held.length) {
			return {
				pod: fallback,
				why: 'own',
				bar: entity.commissionFor?.(fallback)?.bar ?? 1,
				also: []
			};
		}

		held.sort((a, b) => b.commission.bar - a.commission.bar || (a.pod < b.pod ? -1 : 1));
		return {
			pod: held[0].pod,
			why: 'set',
			bar: held[0].commission.bar,
			also: held.slice(1).map((one) => one.pod)
		};
	}

	async askReview(entity, repo, id, pod) {
		const holding = await this.holdingOf(entity, repo);
		if (!holding.pod) {
			throw new Error(
				'a ' +
					this.kindOf(entity) +
					' has no seated member but itself, so nothing here can countersign a review'
			);
		}
		const name = String(pod ?? '').trim() || (await this.podFor(entity, repo)).pod;
		if (!name) throw new Error('a review needs the Pod that governs it');
		const commission = entity.commissionFor?.(name);
		if (!commission) throw new Error('there is no Pod called ' + name + ' here');
		const inbox = await this.inboxFor(entity);
		const was = await inbox.get(repo, id).catch(() => null);
		const row = await inbox.detail(repo, id, { pod: name, bar: commission.bar, phase: 'review' });
		if (!row) throw new Error('no change waiting under that name');

		if (was && !was.sealed && row.ref) {
			await this.sealSketch(entity, repo, row, name, commission.bar).catch(() => null);
		}

		this._changed();
		return row;
	}

	async sealSketch(entity, repo, row, pod, bar) {
		if (!this.dev) throw new Error('a review needs an account');
		const open = await this.repo(repo, { entity, pod });

		const on = String(row.ref ?? '').replace(/^refs\/heads\//, '');
		const refs = await open.remote.getAllRefs().catch(() => []);
		const tip = refs.find((one) => one.ref === 'refs/heads/' + on)?.oid ?? '';
		if (!tip) throw new Error('nothing is pushed to ' + on + ' yet, so there is nothing to sign');

		const head = await open.remote.getHead().catch(() => null);
		const trunk = String(head ?? '');
		if (!trunk) throw new Error('this repo has no trunk for a sketch to land on');
		if (trunk === on) throw new Error('a sketch on the trunk has nothing to land');

		const value = refOp('refs/heads/' + trunk, tip);
		const sealed = entity.seal(value);
		await this.dev.publishVote(sealed, { groupId: entity.id });
		const inbox = await this.inboxFor(entity);
		await inbox.attach(repo, row.number, {
			sealed,
			value,
			pod,
			bar,
			phase: 'review',
			ref: row.ref
		});
		return { ref: 'refs/heads/' + trunk, oid: tip };
	}

	async denyChange(arc, name, id) {
		if (!this.dev) throw new Error('denying needs an account');
		const inbox = await this.inboxFor(arc);
		const out = await inbox.deny(name, id, z32.encode(this.dev.id));
		this._changed();
		return out;
	}

	async signOff(entity, row) {
		const commission = entity.commissionFor?.(row.pod) ?? null;
		if (!commission) return null;

		const signed = new Set();
		let ungatherable = 0;
		if (row.sealed) {
			const gathered = await entity
				.gatherCosigs(Entity.bodyHash(row.sealed), { voters: commission.members })
				.catch(() => null);
			for (const cosig of gathered?.cosigs ?? []) {
				if (cosig?.signer) signed.add(z32.encode(cosig.signer));
			}
			ungatherable = gathered?.ungatherable ?? 0;
		}

		const names = await this.namesIn(entity).catch(() => ({}));
		return {
			pod: row.pod,
			sealed: Boolean(row.sealed),
			threshold: commission.threshold,
			bar: commission.bar,
			votes: signed.size,
			ungatherable,
			members: commission.members.map((member) => {
				const id = z32.encode(member.id);
				return { id, name: names[id] ?? '', weight: member.weight ?? 1, signed: signed.has(id) };
			})
		};
	}

	async advanceChange(arc, name, id, { apply = true } = {}) {
		const inbox = await this.inboxFor(arc);
		const held = await inbox.get(name, id);
		if (!held) return null;

		await arc.update();
		const commission = arc.commissionFor(held.pod);
		if (!commission) throw new Error('the Pod that holds this change is gone');

		const gathered = await arc.gatherCosigs(Entity.bodyHash(held.sealed), {
			voters: commission.members
		});
		const cosigs = (gathered && gathered.cosigs) || [];
		if (cosigs.length < held.bar) {
			return { landed: false, ready: false, votes: cosigs.length, bar: held.bar };
		}

		if (!apply) return { landed: false, ready: true, votes: cosigs.length, bar: held.bar };

		const repo = await this.repo(name, { entity: arc, pod: held.pod });
		await repo.land({ sealed: held.sealed, value: held.value, cosigs });
		await repo.base.update();
		await inbox.mark(name, id, 'landed');

		return { landed: true, ready: true, votes: cosigs.length, bar: held.bar };
	}

	async squashTo(entity, name, id, target) {
		if (!this.dev) throw new Error('squashing needs an account');
		const inbox = await this.inboxFor(entity);
		const row = await inbox.get(name, id);
		if (!row) throw new Error('no change waiting under that name');

		const onto = String(target || row.target || '')
			.trim()
			.replace(/^refs\/heads\//, '');
		if (!onto) throw new Error('a squash needs a target branch');

		const objects = carried(decodeHeld(row.value));
		const head = headOf(objects);
		if (!head?.tree) throw new Error('that change carries no commit to squash');

		const open = await this.repo(name, await this.holdingOf(entity, name));
		const refs = await open.remote.getAllRefs().catch(() => []);
		const tip = refs.find((one) => one.ref === 'refs/heads/' + onto)?.oid ?? null;
		if (tip && tip === head.oid) throw new Error(onto + ' is already at that commit');

		const made = commitObject({
			tree: head.tree,
			parents: tip ? [tip] : [],
			message: row.says || row.task || 'change #' + row.number
		});

		const all = new Map();
		for (const [oid, entry] of objects) {
			all.set(oid, { type: entry.type, size: entry.size, data: entry.data });
		}
		all.set(made.oid, { type: made.type, size: made.size, data: made.data });

		const out = await open.remote
			.pushRef('refs/heads/' + onto, made.oid, all)
			.then(() => ({ held: false, number: 0, change: '' }))
			.catch((err) => {
				if (err instanceof ChangeHeld || /held for review/.test(err.message)) {
					return {
						held: true,
						why: err.message,
						number: err.number ?? 0,
						change: err.id ?? ''
					};
				}
				throw err;
			});

		if (out.number && row.number) {
			await this.linkChange(entity, name, out.number, 'closes', row.number).catch(() => null);
		}

		this._changed();
		return { target: onto, commit: made.oid, parent: tip, from: row.number ?? 0, ...out };
	}

	async landChange(arc, name, id) {
		if (!this.dev) throw new Error('landing needs an account');
		const out = await this.advanceChange(arc, name, id, { apply: true });
		if (!out) throw new Error('no change is waiting under that name');
		if (!out.landed) throw new Error(out.votes + ' of ' + out.bar + ' signed for it so far');
		this._changed();
		return out;
	}

	async autoland(entity, name) {
		const inbox = await this.tryInbox(entity);
		if (!inbox) return false;
		const set = await inbox.field('repo/' + String(name ?? '').trim(), 'autoland').catch(() => '');
		return set === 'on';
	}

	async setAutoland(entity, name, on) {
		if (!this.dev) throw new Error('changing autoland needs an account');
		const repo = String(name ?? '').trim();
		if (!repo) throw new Error('a repo is named to set autoland on it');
		const inbox = await this.inboxFor(entity);
		const out = await inbox.setField('repo/' + repo, 'autoland', on ? 'on' : 'off');
		this._changed();
		return { repo, autoland: out.value === 'on' };
	}

	async denials() {
		const out = new Set();
		if (!this.dev) return out;
		for (const entity of this.list()) {
			const inbox = await this.inboxFor(entity).catch(() => null);
			if (!inbox) continue;
			for (const row of await inbox.denied().catch(() => [])) {
				out.add(row.repo + '/' + row.id);
			}
		}
		return out;
	}

	_rowOf(id) {
		const parts = String(id || '').split('/');
		const kind = parts.shift();
		if (kind === 'invite') return { kind, group: parts[0] };
		if (kind === 'guest') return { kind, arc: parts[0], guest: parts[1] };
		if (kind === 'change') {
			return { kind, arc: parts[0], repo: parts.slice(1, -1).join('/'), change: parts.at(-1) };
		}
		if (kind === 'release') return { kind, key: parts[0], proposal: parts.slice(1).join('/') };
		if (kind === 'listing') return { kind, arc: parts[0], proposal: parts.slice(1).join('/') };
		return { kind: null };
	}

	_arcOf(key) {
		return this.held(key);
	}

	async approve(id) {
		if (!this.dev) throw new Error('approving needs an account');
		const row = this._rowOf(id);

		if (row.kind === 'invite') {
			await this.acceptInvites();
			this._changed();
			return { done: true };
		}
		if (row.kind === 'guest') {
			const arc = this._arcOf(row.arc);
			if (!arc) throw new Error('that Arc is not held here');
			const state = await this.admitGuest(arc, row.guest);
			this._changed();
			return { done: true, state };
		}
		if (row.kind === 'change') {
			const arc = this._arcOf(row.arc);
			if (!arc) throw new Error('that Arc is not held here');
			const result = await this.approveChange(arc, row.repo, row.change);
			this._changed();
			return { done: true, ...result };
		}
		if (row.kind === 'release') {
			throw new Error('signing a release takes its password: open the release to sign it');
		}
		if (row.kind === 'listing') {
			const entity = this._arcOf(row.arc);
			if (!entity) throw new Error('that entity is not held here');
			const out = await this.advanceListing(entity, row.proposal);
			return { done: out.listed, ...out };
		}
		throw new Error('nothing on the slate under that name');
	}

	async setOwnName(name) {
		if (!this.dev) throw new Error('naming needs an account');
		const subject = z32.encode(this.dev.id);
		const own = await this.inboxFor(this.dev);
		const mine = await own.setName(subject, name);
		await own.setField(subject, 'name', mine.name).catch(() => null);

		const shortfall = [];
		for (const arc of this.list().filter((entity) => this.isArc(entity))) {
			try {
				const inbox = await this.inboxFor(arc);
				await inbox.setName(subject, mine.name);
				await inbox.setField(subject, 'name', mine.name).catch(() => null);
			} catch (err) {
				shortfall.push({ arc: z32.encode(arc.id), why: err.message });
			}
		}

		this._changed();
		return {
			name: mine.name,
			arcs: this.list().filter((entity) => this.isArc(entity)).length,
			shortfall
		};
	}

	async nameOwn(entity) {
		const inbox = await this.inboxFor(entity);
		return inbox.nameOf(z32.encode(entity.id));
	}

	async nameRuled(entity) {
		const rows = await entity.resolutionsFor?.('admin').catch(() => []);
		if (!rows?.length) return '';
		for (let i = rows.length - 1; i >= 0; i--) {
			try {
				const said = JSON.parse(b4a.toString(rows[i].payload));
				if (typeof said?.name === 'string') return said.name;
			} catch {
				continue;
			}
		}
		return '';
	}

	async setEntityName(entity, name) {
		const subject = z32.encode(entity.id);
		const said = String(name ?? '').trim();
		if (said.length > 64) throw new Error('a name is 64 characters or fewer');

		if (this.isArc(entity)) {
			const rule = this.adminRule(entity);
			const proposal = await entity.resolution('admin', b4a.from(JSON.stringify({ name: said })));
			const id = await this.system.propose(entity, 'resolution', proposal);
			const cleared = await this.system.advance(entity, id);
			if (!cleared) {
				this._changed();
				return { name: said, bar: rule?.bar ?? 1, waiting: true };
			}

			const inbox = await this.inboxFor(entity);
			await inbox.setField(subject, 'name', said).catch(() => null);
			const out = await inbox.setName(subject, said).catch(() => null);
			this._changed();
			return { ...(out ?? { name: said }), bar: rule?.bar ?? 1, waiting: false };
		}

		const wrote = await this.setFieldOn(entity, subject, 'name', said);
		if (!wrote.done) throw new Error(wrote.why);
		const inbox = await this.inboxFor(entity);
		const out = await inbox.setName(subject, said);
		this._changed();
		return out;
	}

	async callThem(entity, subject, name) {
		const said = await this.setFieldOn(entity, subject, 'name', name);
		if (said.done) {
			const inbox = await this.inboxFor(entity);
			await inbox.setName(subject, name).catch(() => null);
		}
		return said;
	}

	namingHolder(entity) {
		const pods = this.pods(entity);
		const held = pods.find((pod) => pod.name === 'naming');
		if (!held) return null;
		const mine = this.dev ? z32.encode(this.dev.id) : '';
		return held.ids.includes(mine) ? held.name : null;
	}

	async setAvatar(entity, value) {
		if (!this.dev) throw new Error('setting an avatar needs an account');
		const subject = z32.encode(entity.id);
		const mine = subject === z32.encode(this.dev.id);
		if (!mine && !this.isArc(entity)) throw new Error('that one is not yours to change');

		if (this.isArc(entity)) {
			const rule = this.adminRule(entity);
			const proposal = await entity.resolution(
				'admin',
				b4a.from(JSON.stringify({ avatar: value || '' }))
			);
			const id = await this.system.propose(entity, 'resolution', proposal);
			const cleared = await this.system.advance(entity, id);
			if (!cleared) {
				this._changed();
				return { value: value || '', bar: rule?.bar ?? 1, waiting: true };
			}
		}

		const inbox = await this.inboxFor(entity);
		const out = value ? await inbox.setFace(subject, value) : await inbox.clearFace(subject);
		this._changed();
		return { ...out, waiting: false };
	}

	async setSuccessor(entity, key, { arc = '' } = {}) {
		if (!this.dev) throw new Error('naming a successor needs an account');
		const subject = z32.encode(entity.id);
		const mine = subject === z32.encode(this.dev.id);
		if (!mine && !this.isArc(entity)) throw new Error('that one is not yours to change');

		const said = String(key ?? '').trim();
		if (said) {
			let read = null;
			try {
				read = z32.decode(said);
			} catch {
				read = null;
			}
			if (!read || read.length !== 32) throw new Error('a successor is named by its key');
			if (said === subject) throw new Error('nobody succeeds themselves');
		}

		const within = arc ? this.list().find((one) => z32.encode(one.id) === arc) : null;
		if (arc && !within) throw new Error('that Arc is not one this install holds');

		const inbox = await this.inboxFor(within ?? entity);
		const out = said
			? await inbox.setField(subject, 'successor', said)
			: await inbox.clearField(subject, 'successor');
		this._changed();
		return { key: said, arc, ...out };
	}

	async successorOf(entity, { arc = '', within = 8000 } = {}) {
		const subject = z32.encode(entity.id);
		if (arc) {
			const held = this.list().find((one) => z32.encode(one.id) === arc);
			if (held) {
				const there = await this.fieldsIn(held, subject, { within });
				if (there.successor) return there.successor;
			}
		}
		const fields = await this.fieldsIn(entity, subject, { within });
		return fields.successor ?? '';
	}

	async successorsPerArc(entity, { within = 8000 } = {}) {
		const subject = z32.encode(entity.id);
		const out = [];
		for (const arc of this.list()) {
			const id = z32.encode(arc.id);
			if (id === subject) continue;
			const fields = await this.fieldsIn(arc, subject, { within }).catch(() => ({}));
			const own = await this.fieldsIn(arc, id, { within }).catch(() => ({}));
			out.push({ arc: id, name: own.name ?? '', successor: fields.successor ?? '' });
		}
		return out;
	}

	async continuesFrom(entity) {
		const out = [];
		for await (const row of entity.feed('predecessors')) {
			const was = row.from ?? row.predecessor ?? row.memberPk;
			if (was) out.push(z32.encode(was));
		}
		return out;
	}

	async avatarOf(entity, { within = 8000 } = {}) {
		const inbox = await this.tryInbox(entity);
		if (!inbox) return '';
		const read = inbox.faceOf(z32.encode(entity.id)).catch(() => '');
		const timer = new Promise((resolve) => setTimeout(() => resolve(''), within));
		return Promise.race([read, timer]);
	}

	async fieldsIn(entity, subject, { within = 8000 } = {}) {
		if (within <= 0) return {};
		const inbox = await this.inboxFor(entity).catch(() => null);
		if (!inbox) return {};
		const read = inbox.fields(subject).catch(() => ({}));
		const timer = new Promise((resolve) => setTimeout(() => resolve({}), within));
		return Promise.race([read, timer]);
	}

	async fieldIn(entity, subject, field, { within = 8000 } = {}) {
		if (within <= 0) return '';
		const inbox = await this.inboxFor(entity).catch(() => null);
		if (!inbox) return '';
		const read = inbox.field(subject, field).catch(() => '');
		const timer = new Promise((resolve) => setTimeout(() => resolve(''), within));
		return Promise.race([read, timer]);
	}

	async setFieldOn(entity, subject, field, value) {
		if (!this.dev) throw new Error('setting a field needs an account');
		const me = z32.encode(this.dev.id);
		const self = subject === me;
		const own = subject === z32.encode(entity.id);

		if (!self && !own && !this.seats(entity).includes(subject)) {
			return { done: false, why: 'that one is not seated here' };
		}
		if (own && !self) {
			const holder = this.namingHolder(entity);
			if (!holder && !entity.writable) {
				return { done: false, why: 'not a writer on this base yet' };
			}
		}

		const inbox = await this.inboxFor(entity);
		try {
			const said = String(value ?? '');
			const out = said
				? await inbox.setField(subject, field, said)
				: await inbox.clearField(subject, field);
			this._changed();
			return { done: true, ...out };
		} catch (err) {
			return { done: false, why: err.message };
		}
	}

	async namesIn(entity) {
		const inbox = await this.inboxFor(entity).catch(() => null);
		if (!inbox) return {};
		return inbox.names().catch(() => ({}));
	}

	async approveMany(ids) {
		if (!this.dev) throw new Error('approving needs an account');
		const want = new Set(ids);
		const rows = (await this.slate()).filter((row) => want.has(row.id));
		if (rows.length !== want.size) throw new Error('nothing on the slate under that name');

		for (const row of rows) {
			if (row.kind !== 'change') throw new Error('only changes can be approved together');
			if (row.external) throw new Error('an external signature cannot ride a batch');
			if (row.irreversible) throw new Error('a change with no undo is approved on its own');
		}

		const out = [];
		for (const row of rows) {
			try {
				out.push({ id: row.id, ...(await this.approve(row.id)) });
			} catch (err) {
				out.push({ id: row.id, error: err.message });
			}
		}
		return out;
	}

	async deny(id) {
		if (!this.dev) throw new Error('denying needs an account');
		const row = this._rowOf(id);
		const by = z32.encode(this.dev.id);

		const written = async () => {
			if (row.kind === 'invite') {
				return (await this.inboxFor(this.dev)).deny('invite', row.group, by);
			}
			if (row.kind === 'release') {
				const ref = row.key + '/' + row.proposal;
				const out = await (await this.inboxFor(this.dev)).deny('release', ref, by);
				if (this._releases) await this._releases.drop(row.key, row.proposal).catch(() => null);
				return out;
			}
			if (row.kind === 'listing') {
				const entity = this._arcOf(row.arc);
				if (!entity) throw new Error('that entity is not held here');
				const out = await (
					await this.inboxFor(this.dev)
				).deny('listing', row.arc + '/' + row.proposal, by);
				await this.system.drop(entity, row.proposal).catch(() => null);
				return out;
			}
			const arc = this._arcOf(row.arc);
			if (!arc) throw new Error('that Arc is not held here');
			if (row.kind === 'guest') return (await this.inboxFor(arc)).deny('guest', row.guest, by);
			if (row.kind === 'change') return (await this.inboxFor(arc)).deny(row.repo, row.change, by);
			throw new Error('nothing on the slate under that name');
		};

		const result = await written();
		this._changed();
		return result;
	}

	async slate() {
		if (!this.dev) return [];
		const rows = [];
		const refused = await this.denials();

		const called = {};
		for (const entity of this.list()) {
			Object.assign(called, await this.namesIn(entity).catch(() => ({})));
		}
		const callsItself = (key) => called[key] || brief(key);
		const spent = (repo, id) => refused.has(repo + '/' + id);

		for (const invite of await this.system.pendingInvites(this.dev).catch(() => [])) {
			const where = z32.encode(invite.groupId);
			if (spent('invite', where)) continue;
			rows.push({
				id: 'invite/' + where,
				kind: 'invite',
				says: 'Join ' + callsItself(where),
				href: '/settings',
				where: callsItself(where),
				from: callsItself(where),
				pod: null,
				needs: 1,
				approvals: 0,
				external: false,
				irreversible: false,
				at: 0
			});
		}

		for (const arc of this.list()) {
			const where = z32.encode(Entity.founderPkOf(arc.genesisBytes));
			for (const guest of await this.guests(arc).catch(() => [])) {
				if (spent('guest', guest.id)) continue;
				rows.push({
					id: 'guest/' + where + '/' + guest.id,
					kind: 'guest',
					says:
						'Let ' +
						(called[guest.id] || guest.label || brief(guest.id)) +
						' into ' +
						callsItself(where),
					href: '/settings',
					where: callsItself(where),
					from: called[guest.id] || brief(guest.id),
					pod: null,
					needs: 1,
					approvals: 0,
					external: false,
					irreversible: false,
					at: 0
				});
			}
		}

		for (const alarm of await this.alarms()) {
			if (spent('alarm', alarm.key)) continue;
			rows.push({
				id: 'alarm/' + alarm.key,
				kind: 'change',
				says: 'Rotate ' + brief(alarm.key) + ' across ' + alarm.repos.length + ' repos',
				href: '/settings#signing',
				where: brief(alarm.key),
				from: callsItself(alarm.by ?? ''),
				pod: null,
				needs: 1,
				approvals: 0,
				external: true,
				irreversible: true,
				at: alarm.at ?? 0
			});
		}

		for (const arc of this.list()) {
			const where = z32.encode(Entity.founderPkOf(arc.genesisBytes));
			const inbox = await this.tryInbox(arc);
			if (!inbox) continue;
			for (const tomb of await inbox.tombstones().catch(() => [])) {
				if (spent('tomb', tomb.repo)) continue;
				rows.push({
					id: 'tomb/' + where + '/' + tomb.repo,
					kind: 'change',
					says: 'Retire ' + tomb.repo + ' and point it at ' + brief(tomb.destination),
					href: '/' + tomb.repo,
					where: tomb.repo,
					from: callsItself(where),
					pod: null,
					needs: 1,
					approvals: 0,
					external: true,
					irreversible: true,
					at: tomb.at ?? 0
				});
			}
		}

		const inbox = await this.changeInbox();
		const newest = new Map();
		for (const change of inbox) {
			if (change.phase !== 'landed') continue;
			const held = newest.get(change.repo);
			if (!held || change.at > held.at) newest.set(change.repo, change);
		}

		for (const change of inbox) {
			if (spent(change.repo, change.id)) continue;
			if (change.phase === 'landed' && newest.get(change.repo) !== change) continue;
			if (change.phase !== 'landed' && change.phase !== 'review') continue;
			rows.push({
				id: 'change/' + change.arc + '/' + change.repo + '/' + change.id,
				kind: 'change',
				says:
					change.phase === 'landed'
						? 'Release ' + change.repo
						: 'Land #' + change.number + ' in ' + change.repo,
				href: '/' + change.repo + '/change/' + change.number,
				where: change.repo,
				from: callsItself(change.arc),
				pod: change.pod,
				needs: change.bar,
				approvals: change.votes,
				external: change.phase === 'landed',
				irreversible: false,
				at: change.at
			});
		}

		for (const entity of this.list()) {
			const where = z32.encode(Entity.founderPkOf(entity.genesisBytes));
			for (const row of await this.system.proposals(entity).catch(() => [])) {
				if (row.kind !== 'listing') continue;
				if (spent('listing', where + '/' + row.id)) continue;

				const state = await this.listingState(entity, row.id);
				rows.push({
					id: 'listing/' + where + '/' + row.id,
					kind: 'change',
					says:
						(state.what === 'delist' ? 'Stop publishing ' : 'Publish ') + (state.repo || 'a repo'),
					href: state.repo ? '/' + state.repo + '/releases' : '/settings',
					where: state.repo || brief(where),
					from: callsItself(where),
					pod: null,
					needs: state.needs,
					approvals: state.votes,
					external: true,
					irreversible: state.what === 'delist',
					at: 0
				});
			}
		}

		const waiting = this._releases ? await this._releases.rows().catch(() => []) : [];
		for (const held of waiting) {
			const ref = held.key + '/' + held.proposal;
			if (spent('release', ref)) continue;
			rows.push({
				id: 'release/' + ref,
				kind: 'release',
				says: held.says,
				href: held.href,
				where: held.repo,
				from: held.from || held.repo,
				pod: null,
				needs: held.needs,
				approvals: held.approvals,
				external: true,
				irreversible: false,
				at: held.at ?? 0
			});
		}

		return rows;
	}

	async recover(mnemonic) {
		await this.ready();
		if (this.dev) throw new Error('this install already has an identity');
		const value = String(mnemonic || '').trim();
		if (!value) throw new Error('a recovery phrase is required');

		const { dev } = await this.system.openDev(null, { mnemonic: value });
		this.dev = dev;
		await this.ownPod().catch(() => null);
		return { id: z32.encode(dev.id) };
	}

	async deviceRequest() {
		if (!this.dev) throw new Error('pairing a device needs an account');
		return z32.encode(c.encode(PairRequest, await this.dev.pairRequest()));
	}

	async pairDevice(request) {
		if (!this.dev) throw new Error('pairing a device needs an account');
		const value = String(request || '').trim();
		if (!value) throw new Error('a pairing request is required');

		let decoded = null;
		try {
			decoded = c.decode(PairRequest, z32.decode(value));
		} catch {
			throw new Error('that is not a pairing request');
		}

		const result = await this.dev.pair({
			id: decoded.signerPk,
			writerPk: decoded.writerPk,
			writerAttestation: decoded.writerAttestation,
			consent: decoded.consent
		});
		await this.dev.update();

		const id = z32.encode(decoded.signerPk);
		const paired = (await this.devices()).some((row) => row.id === id && !row.revoked);
		if (!paired && result && result.bar) {
			return { paired: false, bar: result.bar, votes: result.votes ?? 0 };
		}
		return { paired };
	}

	async devices() {
		if (!this.dev) return [];
		const mine = this.dev.signer ? z32.encode(this.dev.signer.publicKey) : null;
		const rows = await this.dev.devices(this.dev.base.key);
		const out = [];
		for (const row of rows.values()) {
			const id = row.devicePk ? z32.encode(row.devicePk) : null;
			const member = row.memberPk ? z32.encode(row.memberPk) : null;
			out.push({
				id,
				member,
				name: '',
				revoked: Boolean(row.revoked),
				here: Boolean(id && id === mine)
			});
		}

		const inbox = await this.inboxFor(this.dev).catch(() => null);
		if (!inbox) return out;

		for (const row of out) {
			if (!row.member) continue;
			row.name = await inbox.field(row.member, 'name').catch(() => '');
		}

		return out;
	}

	async nameDevice(member, name) {
		if (!this.dev) throw new Error('naming a machine needs an account');
		const subject = String(member || '').trim();
		if (!subject) throw new Error('a machine is required');
		const said = await this.setFieldOn(this.dev, subject, 'name', name);
		if (!said.done) throw new Error(said.why);
		return said;
	}

	async unpairDevice(id) {
		if (!this.dev) throw new Error('removing a device needs an account');
		const value = String(id || '').trim();
		if (!value) throw new Error('a device is required');
		if (this.dev.signer && value === z32.encode(this.dev.signer.publicKey)) {
			throw new Error('this machine cannot remove itself');
		}
		await this.dev.unpair(z32.decode(value));
		await this.dev.update();
		return { removed: true };
	}

	async keystore() {
		if (!this.dev) throw new Error('signing keys belong to an account');
		if (!this._keystore) {
			this._keystore = await devKeystore(this.store.namespace('dev-keys'), this.dev);
		}
		return this._keystore;
	}

	async signingKeys() {
		if (!this.dev) return [];
		return (await this.keystore()).keys();
	}

	async createSigningKey(name, password) {
		return (await this.keystore()).create(name, password);
	}

	async addSigningKey(name, blob) {
		return (await this.keystore()).add(name, blob);
	}

	async signRelease(name, request, password) {
		if (!this.dev) throw new Error('signing needs an account');
		const blob = await this.signingBlob(name);
		if (!blob) throw new Error('no signing key called ' + name);
		const { signWithBlob } = await import('../pear-keys.js');
		return signWithBlob(blob, request, password);
	}

	async signingBlob(name) {
		return (await this.keystore()).blobFor(name);
	}

	async registerSeat(arc, publicKey) {
		if (!this.dev) throw new Error('registering a signing key needs an account');

		const id = typeof publicKey === 'string' ? publicKey : z32.encode(publicKey);
		const held = await this.signingKeys();
		if (!held.some((key) => key.publicKey === id)) {
			throw new Error('a seat must be one of this account signing keys');
		}

		return this.system.registerReleaseSeat(arc, this.dev.id, z32.decode(id));
	}

	async seatFor(arc) {
		if (!this.dev) return null;
		const row = await arc.listingFor(seatIdFor(this.dev.id));
		return row ? row.key : null;
	}

	inviteLink(arc) {
		return z32.encode(arc.invite());
	}

	lobby() {
		if (!this._lobby) {
			this._lobby = new Lobby(this.store, { swarm: this.swarm, keyPair: this.keyPair });
		}
		return this._lobby;
	}

	async accept(link) {
		const value = String(link ?? '').trim();
		if (!value) throw new Error('nothing to accept');
		if (value.startsWith('git+pear://')) return { kind: 'repo', url: value };

		const paired = await this.pairDevice(value).then(
			(out) => out,
			() => null
		);
		if (paired) return { kind: 'device', ...paired };

		const entered = await this.knock(value);
		return { kind: 'arc', arc: z32.encode(entered.groupId) };
	}

	async knock(link, { label = '' } = {}) {
		if (!this.dev) throw new Error('joining an Arc needs an account');
		const value = String(link || '').trim();
		if (!value) throw new Error('an invite link is required');

		const entered = await this.dev.enterLobby(z32.decode(value));
		this._joinTopic(entered?.discoveryTopic);
		if (this.keyPair) await this.lobby().announce(this.dev, { label });
		return entered;
	}

	async guests(arc) {
		if (!this.keyPair) return [];
		const rows = await this.lobby().guests(arc);
		return rows.map((row) => ({
			id: z32.encode(row.memberPk),
			label: row.label || '',
			memberPk: row.memberPk,
			signerPk: row.signerPk,
			genesis: row.genesis
		}));
	}

	async removeMember(entity, id) {
		if (!this.dev) throw new Error('removing a member needs an account');
		const memberPk = typeof id === 'string' ? z32.decode(id) : id;
		if (b4a.equals(memberPk, entity.id)) throw new Error('an entity cannot remove itself');

		const out = await this.system.removeMember(entity, memberPk);
		await entity.update();
		const held = await this.seatedIn(entity, memberPk).catch(() => false);
		await this.syncPod(entity).catch(() => null);
		this._changed();

		return { ...out, removed: !held };
	}

	async leaveArc(entity) {
		if (!this.dev) throw new Error('leaving needs an account');
		if (!this.isArc(entity)) throw new Error('a Dev has nothing to leave');

		const key = z32.encode(Entity.founderPkOf(entity.genesisBytes));
		const id = b4a.from(entity.id);

		const inbox = this._inboxes.get(z32.encode(entity.id));
		if (inbox) {
			this._inboxes.delete(z32.encode(entity.id));
			const open = await inbox.catch(() => null);
			if (open) await open.base.close().catch(() => {});
		}

		this.arcs.delete(key);
		await entity.close().catch(() => {});

		await this.system.leaveEntity(this.dev, id);
		this._changed();
		return { left: true, arc: key };
	}

	async seatedIn(entity, memberPk) {
		if (!entity?.feed) return false;
		for await (const row of entity.feed('members')) {
			if (row?.status !== 'active' || !row.memberPk) continue;
			if (b4a.equals(row.memberPk, memberPk)) return true;
		}
		return false;
	}

	async outstandingFor(arc, memberPk) {
		if (!arc?.pending) return null;
		for await (const row of arc.pending({ enlistments: true })) {
			if (row?.memberPk && b4a.equals(row.memberPk, memberPk)) return row;
		}
		return null;
	}

	async admitGuest(arc, id) {
		if (!this.dev) throw new Error('admitting needs an account');

		const guest = (await this.guests(arc)).find((row) => row.id === id);
		if (!guest) throw new Error('nobody is waiting under that name');

		await arc.update();
		const waiting = await this.outstandingFor(arc, guest.memberPk).catch(() => null);
		const offered = waiting
			? { invite: waiting.sealedEnlistment, id: null }
			: await this.system.inviteGuest(arc, guest.memberPk, guest.signerPk);
		if (!offered.invite) return { state: 'awaiting-approvals', id: offered.id };

		const accept = await this.system.acceptanceFrom(guest.genesis, arc);
		if (!accept) return { state: 'awaiting-guest', id: offered.id };

		const seated = await this.system.admit(arc, accept);
		await arc.update();
		const held = await this.seatedIn(arc, guest.memberPk).catch(() => false);
		if (held) await this.syncArcPod(arc).catch(() => null);
		if (held) return { state: 'member', id: seated.id };
		return { state: seated.admitted ? 'refused' : 'awaiting-approvals', id: seated.id };
	}

	async acceptInvites() {
		if (!this.dev) return [];
		const answered = await this.system.acceptInvites(this.dev);
		if (!answered.length) return answered;

		await this._claimMemberships().catch(() => []);
		await this.announce().catch(() => 0);
		this._changed();
		return answered;
	}

	async releasePod(arc, name) {
		const held = await this.system.releaseCommission(arc, baseIdFor(name));
		if (held && held !== ARC_POD) return held;
		return (await this.podFor(arc, name)).pod;
	}

	async setReleasePod(arc, name, pod) {
		if (pod) return this.system.setReleaseCommission(arc, pod, { repo: baseIdFor(name) });
		return this.system.clearReleaseCommission(arc, { repo: baseIdFor(name) });
	}

	async claimOf(entity, name) {
		const baseId = baseIdFor(name);

		const inbox = await this.tryInbox(entity);
		const gone = inbox ? await inbox.tombstoneOf(name).catch(() => null) : null;
		if (gone) return null;

		const row = await entity.listingFor(baseId, { includeRevoked: true }).catch(() => null);
		if (row) return 'listed';
		return (await entity.baseFor(baseId)) ? 'gated' : null;
	}

	async ownerOf(name) {
		const held = [];
		for (const entity of this.list()) {
			const claim = await this.claimOf(entity, name);
			if (claim) held.push({ entity, claim });
		}

		const listed = held.filter((one) => one.claim === 'listed');
		const claimed = listed.length ? listed : held;

		if (claimed.length > 1) {
			throw new ResolveError(
				'OWNER_CONFLICT',
				name +
					' is ' +
					claimed[0].claim +
					' by ' +
					claimed.length +
					' here: ' +
					claimed
						.map((one) => brief(z32.encode(Entity.founderPkOf(one.entity.genesisBytes))))
						.join(', ')
			);
		}

		return claimed[0]?.entity ?? null;
	}

	async holders(names) {
		const out = {};
		for (const name of names) if (name) out[name] = '';
		if (!this.joined) return out;

		const wanted = Object.keys(out);
		if (!wanted.length) return out;

		const read = [];
		for (const entity of this.list()) {
			const inbox = await this.tryInbox(entity);
			const [reviews, tombs, rows, gated] = await Promise.all([
				inbox ? inbox.reviewPods().catch(() => []) : [],
				inbox ? inbox.tombstones().catch(() => []) : [],
				inbox ? inbox.all().catch(() => []) : [],
				this.heldNames(entity).catch(() => [])
			]);
			read.push({
				entity,
				id: z32.encode(entity.id),
				arc: this.isArc(entity),
				reviewed: new Set(reviews.map((one) => one.repo)),
				gone: new Set(tombs.map((one) => one.repo)),
				working: new Set(rows.map((one) => one.repo)),
				gated: new Set(gated)
			});
		}

		for (const name of wanted) {
			const held = [];
			for (const one of read) {
				if (one.gone.has(name)) continue;
				if (one.gated.has(name)) {
					held.push(one);
					continue;
				}
				const listed = await one.entity
					.listingFor(baseIdFor(name), { includeRevoked: true })
					.catch(() => null);
				if (listed) held.push(one);
			}
			const arc = held.find((one) => one.arc);
			if (arc ?? held[0]) out[name] = (arc ?? held[0]).id;
		}

		for (const name of wanted) {
			if (out[name]) continue;
			const working = read.find((one) => one.working.has(name));
			const reviewed = read.find((one) => one.reviewed.has(name));
			if (working ?? reviewed) out[name] = (working ?? reviewed).id;
		}

		return out;
	}

	async claim(entity, name) {
		if (!this.dev) throw new Error('claiming a repo needs an account');
		const repo = String(name ?? '').trim();
		if (!repo) throw new Error('a repo is named to claim it');

		const taken = await this.holders([repo]);
		if (taken[repo]) {
			const already = this.held(taken[repo]);
			throw new Error(
				repo + ' is already held by ' + (already ? this.kindOf(already) : 'something else')
			);
		}

		const pod = this.defaultPod(entity);
		if (!entity.commissionFor?.(pod)) await this.govern(entity);
		if (!entity.commissionFor?.(pod)) {
			throw new Error('that ' + this.kindOf(entity) + ' has no ' + pod + ' Pod to review it');
		}

		return this.setReviewPod(entity, pod, repo);
	}

	async heldNames(entity) {
		const out = [];
		if (!entity?.records) return out;

		const range = { gte: { baseId: BASE_NS }, lt: { baseId: BASE_NS + '￿' } };
		const found = entity.records.find('@hyperentity/public/writerGrants-by-baseId', range);
		for await (const row of found) {
			const baseId = String(row.baseId ?? '');
			if (row.revoked || !baseId.startsWith(BASE_NS)) continue;
			const name = nameOf(baseId);
			if (!out.includes(name)) out.push(name);
		}
		return out;
	}

	async repoNames() {
		if (!this.dev) return [];
		const out = new Set();
		for (const entity of this.list()) {
			for (const name of await this.heldNames(entity).catch(() => [])) out.add(name);

			const inbox = await this.tryInbox(entity);
			if (!inbox) continue;
			for (const row of await inbox.all().catch(() => [])) if (row.repo) out.add(row.repo);
			for (const row of await inbox.reviewPods().catch(() => [])) if (row.repo) out.add(row.repo);
		}
		return [...out];
	}

	async ownerKey(name) {
		const owner = await this.ownerOf(name).catch(() => null);
		return owner ? z32.encode(Entity.founderPkOf(owner.genesisBytes)) : null;
	}

	async resolve(name) {
		const owner = await this.ownerOf(name);

		if (owner) {
			const row = await owner
				.listingFor(baseIdFor(name), { includeRevoked: true })
				.catch(() => null);
			if (row?.revoked) return { state: 'delisted', baseId: baseIdFor(name), key: null };
			if (row?.key) return { state: 'public', baseId: baseIdFor(name), key: row.key };
		}

		return resolveRepo(name, {
			gated: async (baseId) => {
				for (const entity of this.list()) {
					const held = await entity.baseFor(baseId);
					if (held) return held;
				}
				return null;
			},
			listings: owner ? (baseId) => owner.listingFor(baseId, { includeRevoked: true }) : null
		});
	}

	async visibility(arc, name) {
		const row = await arc.listingFor(baseIdFor(name), { includeRevoked: true });
		if (!row) return { state: 'unpublished', key: null };
		if (row.revoked) return { state: 'unlisted', key: null };
		if (row.publisher) return { state: 'forwarded', key: row.key };
		return { state: 'published', key: row.key };
	}

	async gateOf(entity, name) {
		const pod = await this.releasePod(entity, name).catch(() => null);
		const rule = pod ? entity.commissionFor?.(pod) : null;
		if (!rule) return null;
		return {
			pod,
			bar: rule.bar ?? null,
			members: rule.members?.length ?? 0,
			threshold: rule.threshold ?? null
		};
	}

	publicUrl(arc, name) {
		return 'git+pear://' + z32.encode(Entity.founderPkOf(arc.genesisBytes)) + '/' + name;
	}

	async carry(entity, name, { refs, to }) {
		if (!to) throw new Error('carrying a release needs the core it is carried to');
		const gated = await this.repo(name, await this.holdingOf(entity, name));
		return { refs: await exportRefs(gated.remote, to, refs) };
	}

	async carryRelease(entity, name, { tag, to }) {
		if (!to) throw new Error('carrying a release needs the core it is carried to');
		const gated = await this.repo(name, await this.holdingOf(entity, name));
		const trunk = await gated.remote.getHead().catch(() => null);
		return { refs: await releaseInto(gated.remote, to, 'refs/tags/' + tag, trunk) };
	}

	headOf(value) {
		try {
			const seen = describeHeld(value);
			return String(seen?.commits?.[0]?.oid || seen?.refs?.[0]?.oid || '');
		} catch {
			return '';
		}
	}

	async markReleased(entity, name, oids) {
		if (!oids?.size) return [];
		const inbox = await this.inboxFor(entity);
		const out = [];

		for (const row of await inbox.list(name).catch(() => [])) {
			if (row.phase !== 'landed') continue;
			const held = await inbox.get(name, row.id).catch(() => null);
			const oid = held?.value ? this.headOf(held.value) : '';
			if (!oid || !oids.has(oid)) continue;
			await inbox.mark(name, row.id, 'released');
			out.push(row.number);
		}

		if (out.length) this._changed();
		return out;
	}

	async _govern(entity, name) {
		const { pod } = await this.holdingOf(entity, name);
		const named = pod && entity.commissionFor(pod) ? pod : null;
		const commission = named ? entity.commissionFor(named) : null;
		return { pod: named, commission, voters: commission ? commission.members : null };
	}

	async _listing(entity, name, proposal, what) {
		const { commission, voters } = await this._govern(entity, name);
		const bar = commission ? commission.bar : 1;
		const id = await this.system.propose(entity, 'listing', proposal);
		const cleared = await this.system.advance(entity, id, { voters }).catch(() => null);

		if (cleared) {
			await entity.update();
			this._changed();
			return { listed: true, id, bar, votes: bar };
		}

		const inbox = await this.inboxFor(entity).catch(() => null);
		if (inbox) {
			await inbox.setField('listing/' + id, 'repo', name).catch(() => null);
			await inbox.setField('listing/' + id, 'what', what).catch(() => null);
		}

		const gathered = await proposal.gather({ voters }).catch(() => null);
		this._changed();
		return { listed: false, id, bar, votes: gathered?.cosigs?.length ?? 0 };
	}

	async publish(entity, name, key) {
		if (!key) throw new Error('publishing needs the signed release key');
		const { pod } = await this._govern(entity, name);
		await entity.update();
		return this._listing(entity, name, await entity.list(baseIdFor(name), { key, pod }), 'list');
	}

	async forward(entity, name, to) {
		const onto = typeof to === 'string' ? z32.decode(to) : to;
		if (!onto) throw new Error('forwarding needs somewhere to point');
		const { pod } = await this._govern(entity, name);
		await entity.update();
		return this._listing(
			entity,
			name,
			await entity.list(baseIdFor(name), { key: onto, pod, publisher: true }),
			'forward'
		);
	}

	async listingState(entity, id) {
		const inbox = await this.inboxFor(entity).catch(() => null);
		const about = inbox ? await inbox.fields('listing/' + id).catch(() => ({})) : {};
		const name = about.repo || '';
		const { commission, voters } = name
			? await this._govern(entity, name)
			: { commission: null, voters: null };

		const held = await this.system.held(entity, id).catch(() => null);
		let votes = 0;
		if (held && voters) {
			const gathered = await entity
				.gatherCosigs(Entity.bodyHash(held.body), { voters })
				.catch(() => null);
			votes = gathered?.cosigs?.length ?? 0;
		}

		return {
			repo: name,
			what: about.what || 'list',
			needs: commission ? commission.bar : 1,
			votes
		};
	}

	async pendingListing(entity, name) {
		for (const row of await this.system.proposals(entity).catch(() => [])) {
			if (row.kind !== 'listing') continue;
			const state = await this.listingState(entity, row.id);
			if (state.repo === name) return { id: row.id, ...state };
		}
		return null;
	}

	async advanceListing(entity, id) {
		const state = await this.listingState(entity, id);
		const { voters } = state.repo ? await this._govern(entity, state.repo) : { voters: null };

		const held = await this.system.held(entity, id).catch(() => null);
		if (held && this.dev) {
			await this.dev.publishVote(held.body, { groupId: entity.id }).catch(() => null);
		}

		const cleared = await this.system.advance(entity, id, { voters }).catch(() => null);
		this._changed();
		if (!cleared) return { listed: false, ...(await this.listingState(entity, id)) };
		return { listed: true, ...state, votes: state.needs };
	}

	async retireRepo(arc, name, destination) {
		if (!this.dev) throw new Error('retiring a repo needs an account');
		if (!destination) throw new Error('a tombstone needs somewhere to point');

		const inbox = await this.inboxFor(arc);
		const held = await inbox.tombstoneOf(name);
		if (held) return held;

		const where = typeof destination === 'string' ? z32.decode(destination) : destination;
		const said = typeof destination === 'string' ? destination : z32.encode(destination);

		const open = await this.repo(name, await this.holdingOf(arc, name));
		const ref = await tombstone(open.remote, where).catch((err) => {
			if (/no branch/.test(err.message)) return null;
			throw err;
		});

		const row = await inbox.tombstone(name, said, z32.encode(this.dev.id));
		this._changed();
		return { ...row, ref };
	}

	async movedTo(arc, name) {
		return (await this.inboxFor(arc)).tombstoneOf(name);
	}

	async transfer(from, to, name) {
		if (!this.dev) throw new Error('transferring a repo needs an account');
		if (this.sameEntity(from, to)) throw new Error(name + ' is already held there');

		const baseId = baseIdFor(name);
		const key = await from.baseFor(baseId);
		const listed = await from.listingFor(baseId).catch(() => null);
		if (!key && !listed) {
			throw new Error('that ' + this.kindOf(from) + ' does not hold ' + name);
		}

		const onto = await this.repo(name, await this.holdingOf(to, name));
		const carried = [];

		if (key) {
			const giving = await this.holdingOf(from, name);
			const open = await this.repo(name, giving);

			for (const row of await open.remote.getAllRefs().catch(() => [])) {
				if (row.ref === 'HEAD') continue;
				carried.push(await syncRef(open.remote, onto.remote, row.ref));
			}
			const head = await open.remote.getHead().catch(() => null);
			if (head) await onto.remote.setHead(head);

			await this.retireRepo(from, name, Entity.founderPkOf(to.genesisBytes));

			for (const grant of await from.grants(key).catch(() => [])) {
				await from.revoke(key, grant.writerCoreKey).catch(() => null);
			}
			await from.update();
			this.repos.delete(this.heldAt(from, name));
		}

		const handed = listed ? await this.publish(to, name, listed.key) : null;
		const forwarded = handed?.listed
			? await this.forward(from, name, Entity.founderPkOf(to.genesisBytes)).catch(() => null)
			: null;

		this._changed();
		return {
			refs: carried,
			listing: handed,
			forwarded: Boolean(forwarded?.listed),
			holder: z32.encode(Entity.founderPkOf(to.genesisBytes))
		};
	}

	async suspectKey(name, why = '') {
		if (!this.dev) throw new Error('raising an alarm needs an account');
		const keys = await this.signingKeys();
		const held = keys.find((key) => key.name === name || key.publicKey === name);
		if (!held) throw new Error('no signing key called ' + name);

		const repos = [];
		for (const arc of this.list()) {
			const seat = await this.seatFor(arc).catch(() => null);
			if (!seat || z32.encode(seat) !== held.publicKey) continue;
			const held2 = await this.tryInbox(arc);
			if (!held2) continue;
			for (const row of await held2.all().catch(() => [])) {
				if (!repos.includes(row.repo)) repos.push(row.repo);
			}
		}

		const out = await (
			await this.inboxFor(this.dev)
		).raise(held.publicKey, why, repos, z32.encode(this.dev.id));
		this._changed();
		return out;
	}

	async slateMark() {
		if (!this.dev) return '';
		let held = 0;
		let refused = 0;
		let stamp = 0;
		for (const entity of this.list()) {
			const inbox = await this.inboxFor(entity).catch(() => null);
			if (!inbox) continue;
			for (const row of await inbox.all().catch(() => [])) {
				held++;
				if (row.at > stamp) stamp = row.at;
			}
			refused += (await inbox.denied().catch(() => [])).length;
			refused += (await inbox.tombstones().catch(() => [])).length;
		}
		return held + ':' + refused + ':' + stamp;
	}

	async alarms() {
		if (!this.dev) return [];
		return (await this.inboxFor(this.dev)).alarms().catch(() => []);
	}

	async unpublish(entity, name) {
		await entity.update();
		const proposal = await entity.delist(baseIdFor(name));
		if (!proposal) return { listed: false, delisted: false, bar: null };

		const out = await this._listing(entity, name, proposal, 'delist');
		return { listed: true, delisted: out.listed, bar: out.bar, votes: out.votes };
	}

	async track(arc) {
		this.arcs.set(z32.encode(Entity.founderPkOf(arc.genesisBytes)), arc);
		this._joinTopic(arc.discoveryTopic);
		return arc;
	}

	async branchesOf(entity, name, { limit = 12, within = 4000 } = {}) {
		if (!this.dev || !name) return [];

		const read = async () => {
			const open = await this.repo(name, await this.holdingOf(entity, name)).catch(() => null);
			if (!open?.remote?.getAllRefs) return [];

			const refs = await open.remote.getAllRefs().catch(() => []);
			const head = await open.remote.getHead().catch(() => null);
			const heads = refs.filter((one) => String(one.ref ?? '').startsWith('refs/heads/'));

			const out = [];
			for (const one of heads.slice(0, 40)) {
				const branch = String(one.ref).slice('refs/heads/'.length);
				const object = await open.remote.getObject(one.oid).catch(() => null);
				const top = object ? commitOf(object.data) : { when: 0, subject: '' };
				out.push({
					name: branch,
					oid: String(one.oid ?? ''),
					when: top.when,
					subject: top.subject,
					head: branch === head
				});
			}
			return out.sort((a, b) => b.when - a.when).slice(0, limit);
		};

		return Promise.race([
			read().catch(() => []),
			new Promise((resolve) => setTimeout(() => resolve([]), within))
		]);
	}

	attachTarget(value) {
		let seen = null;
		try {
			seen = describeHeld(value);
		} catch {
			return { number: 0, ref: '' };
		}

		for (const ref of seen?.refs ?? []) {
			const found = /^refs\/changes\/(\d+)(?:\/|$)/.exec(String(ref?.name ?? ''));
			if (found) return { number: Number(found[1]), ref: String(ref.name) };
		}

		for (const commit of seen?.commits ?? []) {
			const said = [commit?.message?.subject ?? '', commit?.message?.body ?? ''].join('\n');
			const number = parseCr(said);
			if (number) return { number, ref: String(seen?.refs?.[0]?.name ?? '') };
		}

		return { number: 0, ref: '' };
	}

	async holdingOf(entity, name) {
		const chosen = await this.releasePod(entity, name).catch(() => null);
		return { entity, pod: chosen ?? this.defaultPod(entity) };
	}

	heldAt(entity, name) {
		return 'held/' + z32.encode(entity.id) + '/' + name;
	}

	async repo(name, { entity = null, pod = null } = {}) {
		const held = entity ?? this.dev;
		if (!held) throw new Error('a repo is held by an entity, and there is none here');

		const want = pod ?? this.defaultPod(held);
		const id = this.heldAt(held, name);
		const standing = await held.baseFor(baseIdFor(name)).catch(() => null);

		const already = this.repos.get(id);
		if (already && standing) {
			const on = await already.then(
				(open) => open.base?.key ?? null,
				() => null
			);
			if (on && !b4a.equals(on, standing)) {
				this.repos.delete(id);
				const stale = await already.catch(() => null);
				if (stale) {
					await stale.remote.close().catch(() => {});
					await stale.base.close().catch(() => {});
				}
			}
		}
		if (this.repos.has(id)) return this.repos.get(id);

		const opening = gatedRepo(this.store.namespace(id), held, {
			pod: want,
			name,
			key: standing,
			voter: this.dev,
			attach: (value) => this.attachTarget(value),
			reading: async (id) => {
				const inbox = await this.inboxFor(held).catch(() => null);
				return inbox ? inbox.get(name, id).catch(() => null) : null;
			},
			link: (number) =>
				number ? this.publicUrl(held, name) + '?/change/' + number : this.publicUrl(held, name),
			hold: async (change) => {
				const inbox = await this.inboxFor(held);
				const onto = change.onto ?? null;
				if (onto?.number) {
					const got = await inbox.attach(name, onto.number, { ...change, ref: onto.ref });
					if (got) return got;
				}
				return inbox.hold(name, change);
			},
			moved: async () => (await this.inboxFor(held)).tombstoneOf(name)
		});

		this.repos.set(id, opening);
		return opening;
	}

	async close() {
		for (const discovery of this._topics.values()) {
			if (discovery && typeof discovery.destroy === 'function') {
				await Promise.resolve(discovery.destroy()).catch(() => {});
			}
		}
		this._topics.clear();

		if (this._lobby) await this._lobby.close().catch(() => {});
		this._lobby = null;

		if (this._keystore) await this._keystore.close().catch(() => {});
		this._keystore = null;

		for (const opening of this._inboxes.values()) {
			const inbox = await opening.catch(() => null);
			if (inbox) await inbox.close().catch(() => {});
		}
		this._inboxes.clear();
		this._inboxes = new Map();

		for (const held of this.repos.values()) {
			const open = await held.catch(() => null);
			if (!open) continue;
			await open.base.ready().catch(() => {});
			await open.remote.close().catch(() => {});
			await open.base.close().catch(() => {});
		}
		this.repos.clear();

		for (const arc of this.arcs.values()) await arc.close().catch(() => {});
		this.arcs.clear();

		if (this.dev) await this.dev.close().catch(() => {});
		this.dev = null;

		await this.system.close().catch(() => {});
	}
}
