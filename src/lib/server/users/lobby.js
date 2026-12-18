// @ts-nocheck
import Entity from 'hyperentity';
import b4a from 'b4a';
import c from 'compact-encoding';
import z32 from 'z32';

const READ_TIMEOUT = 2000;

const Announcement = {
	preencode(state, value) {
		c.fixed32.preencode(state, value.memberPk);
		c.fixed32.preencode(state, value.signerPk);
		c.buffer.preencode(state, value.genesis);
		c.string.preencode(state, value.label);
	},
	encode(state, value) {
		c.fixed32.encode(state, value.memberPk);
		c.fixed32.encode(state, value.signerPk);
		c.buffer.encode(state, value.genesis);
		c.string.encode(state, value.label);
	},
	decode(state) {
		return {
			memberPk: c.fixed32.decode(state),
			signerPk: c.fixed32.decode(state),
			genesis: c.buffer.decode(state),
			label: c.string.decode(state)
		};
	}
};

function tryDecode(bytes) {
	if (!bytes) return null;
	try {
		return c.decode(Announcement, bytes);
	} catch {
		return null;
	}
}

export default class Lobby {
	constructor(store, { swarm = null, keyPair = null, timeout = READ_TIMEOUT } = {}) {
		this.store = store;
		this.swarm = swarm;
		this.keyPair = keyPair;
		this.timeout = timeout;
		this._core = null;
		this._readers = new Map();
	}

	async core() {
		if (!this.keyPair) throw new Error('a lobby announces on this device key');
		if (!this._core) {
			this._core = this.store.get({ keyPair: this.keyPair });
			await this._core.ready();
		}
		return this._core;
	}

	async announce(entity, { label = '' } = {}) {
		const core = await this.core();
		const memberPk = entity.id;

		for (let i = 0; i < core.length; i++) {
			const row = tryDecode(await core.get(i));
			if (row && b4a.equals(row.memberPk, memberPk) && row.label === label) return row;
		}

		const row = {
			memberPk,
			signerPk: entity.signer.publicKey,
			genesis: entity.genesisBytes,
			label
		};
		await core.append(c.encode(Announcement, row));
		return row;
	}

	async announcedBy(devicePk) {
		const id = z32.encode(devicePk);
		let core = this._readers.get(id);
		if (!core) {
			core = this.store.get({ key: Entity.writerCoreKeyFor(devicePk) });
			this._readers.set(id, core);
			try {
				await core.ready();
			} catch {
				return [];
			}
		}

		if (!core.length) {
			await Promise.race([
				core.update({ wait: true }).catch(() => {}),
				new Promise((resolve) => setTimeout(resolve, this.timeout))
			]);
		} else {
			await core.update().catch(() => {});
		}

		const out = [];
		for (let i = 0; i < core.length; i++) {
			let bytes = null;
			try {
				bytes = await core.get(i, { timeout: this.timeout });
			} catch {
				continue;
			}
			const row = tryDecode(bytes);
			if (row) out.push(row);
		}
		return out;
	}

	devices() {
		const out = [];
		if (this.keyPair) out.push(this.keyPair.publicKey);
		if (!this.swarm) return out;
		for (const socket of this.swarm.connections) {
			if (socket && socket.remotePublicKey) out.push(socket.remotePublicKey);
		}
		return out;
	}

	async guests(entity) {
		const out = [];
		const seen = new Set();

		for (const devicePk of this.devices()) {
			for (const row of await this.announcedBy(devicePk)) {
				const id = z32.encode(row.memberPk);
				if (seen.has(id)) continue;
				if (b4a.equals(row.memberPk, entity.id)) continue;
				if (await entity.has(row.memberPk)) continue;
				seen.add(id);
				out.push(row);
			}
		}

		return out;
	}

	async guestFor(entity, memberPk) {
		for (const row of await this.guests(entity)) {
			if (b4a.equals(row.memberPk, memberPk)) return row;
		}
		return null;
	}

	async close() {
		const cores = [...this._readers.values()];
		this._readers.clear();
		if (this._core) cores.push(this._core);
		this._core = null;
		for (const core of cores) await core.close().catch(() => {});
	}
}
