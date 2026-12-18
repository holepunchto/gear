// @ts-nocheck
import ReadyResource from 'ready-resource';
import Hyperbee from 'hyperbee2';
import Entity from 'hyperentity';
import crypto from 'hypercore-crypto';
import c from 'compact-encoding';
import b4a from 'b4a';
import { TSC, seatIdFor, releaseSeats } from './authority.js';

const NAMESPACE = 'gear/users/v1';
const DEVICE = 'gear-device';
const Pending = c.json;

export async function deviceFor(store) {
	const seed = crypto.hash(b4a.concat([b4a.from(DEVICE), store.primaryKey]));
	return Entity.IdentityKey.from({ seed });
}

export default class UserSystem extends ReadyResource {
	constructor(store) {
		super();
		this.store = store;
		this.bee = new Hyperbee(store.namespace(NAMESPACE));
		this.device = null;
	}

	async _open() {
		await this.bee.ready();
		this.device = await deviceFor(this.store);
	}

	async _close() {
		await this.bee.close();
	}

	async remember(entity, kind) {
		const w = this.bee.write();
		w.tryPut(
			b4a.from('entity/' + b4a.toString(entity.id, 'hex')),
			c.encode(Pending, { kind, genesis: b4a.toString(entity.genesisBytes, 'base64') })
		);
		await w.flush();
	}

	async genesisOf(id) {
		await this.ready();
		const row = await this.bee.get(b4a.from('entity/' + b4a.toString(id, 'hex')));
		if (!row) return null;
		const held = c.decode(Pending, row.value);
		return { kind: held.kind, genesis: b4a.from(held.genesis, 'base64') };
	}

	async entities(kind = null) {
		await this.ready();
		const out = [];
		const prefix = b4a.from('entity/');
		for await (const row of this.bee.createReadStream({
			gt: prefix,
			lt: b4a.concat([prefix, b4a.from([0xff])])
		})) {
			const held = c.decode(Pending, row.value);
			if (kind && held.kind !== kind) continue;
			out.push({
				id: b4a.from(b4a.toString(row.key.subarray(prefix.byteLength)), 'hex'),
				kind: held.kind,
				genesis: b4a.from(held.genesis, 'base64')
			});
		}
		return out;
	}

	async createDev() {
		await this.ready();
		const dev = new Entity.Member({ store: this.store, device: this.device });
		const mnemonic = dev.mnemonic;
		await dev.ready();
		await this.remember(dev, 'dev');
		return { dev, mnemonic };
	}

	async openDev(id, { mnemonic = null } = {}) {
		await this.ready();
		if (mnemonic) {
			const identity = await Entity.IdentityKey.from({ mnemonic });
			const dev = new Entity.Member({
				store: this.store,
				device: this.device,
				mnemonic
			});
			await dev.ready();
			await this.remember(dev, 'dev');
			return { dev, identity };
		}

		const held = await this.genesisOf(id);
		if (!held) throw new Error('not a Dev this install holds');
		const dev = new Entity.Member({
			store: this.store,
			device: this.device,
			genesis: held.genesis
		});
		await dev.ready();
		await dev.update();
		return { dev };
	}

	async createArc(dev) {
		await this.ready();
		const arc = new Entity({ store: this.store, device: this.device, entity: dev });
		await arc.ready();
		await this.remember(arc, 'arc');
		return arc;
	}

	async openArc(id, dev = null, { timeout = 0 } = {}) {
		await this.ready();
		const held = await this.genesisOf(id);
		if (!held) throw new Error('not an Arc this install holds');
		const arc = new Entity({
			store: this.store,
			device: this.device,
			genesis: held.genesis,
			...(timeout ? { timeout } : {}),
			...(dev ? { entity: dev } : {})
		});
		await arc.ready();
		await arc.update();
		return arc;
	}

	async propose(arc, kind, proposal, { signerPk = null } = {}) {
		await this.ready();
		const id = b4a.toString(arc.proposal(kind, proposal.body).hash, 'hex');
		const w = this.bee.write();
		w.tryPut(
			this._key(arc, id),
			c.encode(Pending, {
				kind,
				body: b4a.toString(proposal.body, 'base64'),
				invite: proposal.invite ? b4a.toString(proposal.invite, 'base64') : null,
				signerPk: signerPk ? b4a.toString(signerPk, 'hex') : null
			})
		);
		await w.flush();
		return id;
	}

	async proposals(arc) {
		await this.ready();
		const out = [];
		const prefix = this._key(arc, '');
		for await (const row of this.bee.createReadStream({
			gt: prefix,
			lt: b4a.concat([prefix, b4a.from([0xff])])
		})) {
			const held = c.decode(Pending, row.value);
			out.push({
				id: b4a.toString(row.key.subarray(prefix.byteLength)),
				kind: held.kind,
				body: b4a.from(held.body, 'base64'),
				invite: held.invite ? b4a.from(held.invite, 'base64') : null,
				signerPk: held.signerPk ? b4a.from(held.signerPk, 'hex') : null
			});
		}
		return out;
	}

	async held(arc, id) {
		const all = await this.proposals(arc);
		return all.find((row) => row.id === id) || null;
	}

	async drop(arc, id) {
		await this.ready();
		const w = this.bee.write();
		w.tryDelete(this._key(arc, id));
		await w.flush();
	}

	async advance(arc, id, { voters = null } = {}) {
		const held = await this.held(arc, id);
		if (!held) return null;

		await arc.update();
		const proposal = arc.proposal(held.kind, held.body);
		const gathered = await proposal.gather({ voters: voters || this.voters(arc) });
		if (!gathered || !gathered.cosigs || gathered.cosigs.length === 0) return null;

		const opts = { body: held.body, cosigs: gathered.cosigs };
		if (held.signerPk) opts.signerPk = held.signerPk;

		const result = await arc.commit(held.kind, opts);
		if (result && result.committed === false) return null;

		await this.drop(arc, id);
		await arc.update();
		return { committed: true, result };
	}

	async invite(arc, dev) {
		await arc.update();
		const enlist = await arc.enlist(dev.id, { signerPk: dev.signer.publicKey });
		const id = await this.propose(arc, 'enlist', enlist, { signerPk: dev.signer.publicKey });
		const cleared = await this.advance(arc, id);
		return { invite: cleared ? cleared.result : null, id };
	}

	async admit(arc, accept) {
		await arc.update();
		const admit = await arc.admit(accept);
		const id = await this.propose(arc, 'admit', admit);
		const cleared = await this.advance(arc, id);
		return { admitted: cleared !== null, id };
	}

	async enrol(arc, dev) {
		const offered = await this.invite(arc, dev);
		if (!offered.invite) return offered;
		const accept = await dev.respondToEnlistment(offered.invite);
		return this.admit(arc, accept);
	}

	inviteGuest(arc, memberPk, signerPk) {
		if (!signerPk) throw new Error('a guest can only be invited with the signer it announced');
		return this.invite(arc, { id: memberPk, signer: { publicKey: signerPk } });
	}

	async pendingInvites(dev) {
		const out = [];
		for await (const lobby of dev.feed('lobbies')) {
			const rows = await dev.enlistmentsIn(lobby.genesis).catch(() => []);
			for (const row of rows) {
				out.push({
					groupId: lobby.groupId,
					genesis: lobby.genesis,
					sealedEnlistment: row.sealedEnlistment
				});
			}
		}
		return out;
	}

	async acceptInvites(dev) {
		const out = [];
		for await (const lobby of dev.feed('lobbies')) {
			const rows = await dev.enlistmentsIn(lobby.genesis).catch(() => []);
			for (const row of rows) {
				const accept = await dev.respondToEnlistment(row.sealedEnlistment).catch(() => null);
				if (accept) out.push({ groupId: lobby.groupId, accept });
			}
		}
		return out;
	}

	async acceptanceFrom(genesis, arc) {
		const reader = Entity.read(this.store, genesis);
		try {
			await reader.ready();
			if (reader.update) await reader.update().catch(() => {});
			const row = await reader.acceptanceFor(arc.id);
			return row ? row.accept : null;
		} catch {
			return null;
		} finally {
			if (reader.close) await reader.close().catch(() => {});
		}
	}

	voters(arc) {
		const admin = arc.commissionFor('admin');
		return admin ? admin.members : null;
	}

	_key(arc, id) {
		return b4a.from('proposal/' + b4a.toString(arc.id, 'hex') + '/' + id);
	}

	_releaseKey(arc, repo) {
		return b4a.from('release/' + b4a.toString(arc.id, 'hex') + '/' + (repo || ''));
	}

	async setReleaseCommission(arc, commission, { repo = null } = {}) {
		await this.ready();
		const w = this.bee.write();
		w.tryPut(this._releaseKey(arc, repo), c.encode(Pending, { commission }));
		await w.flush();
	}

	async clearReleaseCommission(arc, { repo = null } = {}) {
		await this.ready();
		const w = this.bee.write();
		if (repo) w.tryDelete(this._releaseKey(arc, repo));
		else w.tryPut(this._releaseKey(arc, null), c.encode(Pending, { commission: null }));
		await w.flush();
	}

	async releaseCommission(arc, repo) {
		await this.ready();
		const own = repo ? await this.bee.get(this._releaseKey(arc, repo)) : null;
		if (own) return c.decode(Pending, own.value).commission;

		const held = await this.bee.get(this._releaseKey(arc, null));
		if (!held) return TSC;
		return c.decode(Pending, held.value).commission;
	}

	async registerReleaseSeat(arc, devId, publicKey) {
		await arc.update();
		const result = await (await arc.list(seatIdFor(devId), { key: publicKey })).commit();
		await arc.update();
		return result;
	}

	async releaseSeats(arc, repo) {
		await arc.update();
		return releaseSeats(arc, await this.releaseCommission(arc, repo));
	}

	async pod(arc, name, members, threshold) {
		await arc.update();
		const proposal = await arc.commission({ name, members, threshold });
		const result = await proposal.commit();
		await arc.update();

		if (!result?.committed) {
			if (result?.ungatherable?.length) {
				throw new Error(
					'that Pod is waiting on ' + result.ungatherable.length + ' more to sign for it'
				);
			}
			if (result && result.votes !== null && result.bar) {
				throw new Error(
					'that Pod was not written: ' + result.votes + ' of ' + result.bar + ' signed'
				);
			}
			throw new Error('that Pod was not written: this install could not sign for it');
		}
		return arc.commissionFor(name) ?? null;
	}

	async retire(arc, name) {
		return this.pod(arc, name, arc.commissionFor(name)?.members || [], 0);
	}

	async _settle(entity, proposal) {
		const result = await proposal.commit();
		await entity.update();
		const votes = result?.votes ?? null;
		const bar = result?.bar ?? null;
		if (result?.committed) return { committed: true, votes, bar, waiting: false };
		return {
			committed: false,
			votes,
			bar,
			waiting: true,
			short: result?.ungatherable?.length ?? 0
		};
	}

	async seat(arc, id, { weight = 1 } = {}) {
		await arc.update();
		return this._settle(arc, await arc.supersede({ seat: id, weight }));
	}

	async unseat(arc, id) {
		await arc.update();
		return this._settle(arc, await arc.supersede({ unseat: id }));
	}

	async standDown(entity, id) {
		await entity.update();
		const own = id ?? entity.id;
		return this._settle(entity, await entity.supersede({ unseat: own }));
	}

	async dropDevice(entity, signerPk) {
		await entity.update();
		return entity.unpair(signerPk);
	}

	async setBar(entity, threshold) {
		await entity.update();
		return this._settle(entity, await entity.supersede({ threshold }));
	}

	async setWeights(entity, weights) {
		await entity.update();
		return this._settle(entity, await entity.supersedeWeights(weights));
	}

	async setTenure(entity, tenure) {
		await entity.update();
		return this._settle(entity, await entity.supersede({ tenure }));
	}

	async setAdminPod(arc, members, threshold) {
		return this.pod(arc, 'admin', members, threshold);
	}

	async setVouching(arc, { commission = '', bar = null } = {}) {
		await arc.update();
		return this._settle(arc, await arc.accession({ commission, bar }));
	}

	vouching(arc) {
		const rule = arc.constitution?.()?.accession ?? null;
		if (!rule) return null;
		return { pod: rule.commission, bar: rule.threshold ?? null };
	}

	async attestSuccession(arc, from, to) {
		await arc.update();
		return this._settle(arc, await arc.succeed(from, to));
	}

	async removeMember(arc, memberPk) {
		await arc.update();
		return this._settle(arc, await arc.remove(memberPk));
	}

	async leaveEntity(dev, groupId) {
		return dev.leave({ of: groupId });
	}

	async recoverDevice(arc, memberPk, request) {
		const signerPk = Entity.verifyRecoveryRequest(memberPk, request);
		if (!signerPk) {
			throw new Error('that recovery request is not attested by this member, or has lapsed');
		}
		await arc.update();
		const enlist = await arc.enlist(memberPk, { recovery: request, relink: true });
		const id = await this.propose(arc, 'enlist', enlist, { signerPk });
		const cleared = await this.advance(arc, id);
		return { invite: cleared ? cleared.result : null, id };
	}
}
