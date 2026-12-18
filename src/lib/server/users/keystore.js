// @ts-nocheck
import Autobee from 'autobee';
import b4a from 'b4a';
import c from 'compact-encoding';
import z32 from 'z32';
import sodium from 'sodium-native';
import { generateKeys, getKeyInfo } from 'hypercore-sign-lib';
import { LINKED } from './repo.js';

export const KEYSTORE = 'gear/dev-keys';

const NAME = /^[\w-]+$/;
const PREFIX = 'k/';
const PREFIX_END = 'k0';

const Stored = {
	preencode(state, value) {
		c.string.preencode(state, value.name);
		c.buffer.preencode(state, value.blob);
		c.uint.preencode(state, value.addedAt);
	},
	encode(state, value) {
		c.string.encode(state, value.name);
		c.buffer.encode(state, value.blob);
		c.uint.encode(state, value.addedAt);
	},
	decode(state) {
		return {
			name: c.string.decode(state),
			blob: c.buffer.decode(state),
			addedAt: c.uint.decode(state)
		};
	}
};

export function publicKeyOf(blob) {
	return getKeyInfo(blob).publicKey;
}

function secure(password) {
	const bytes = b4a.from(password);
	const pwd = sodium.sodium_malloc(bytes.byteLength);
	pwd.set(bytes);
	sodium.sodium_memzero(bytes);
	return pwd;
}

export default async function devKeystore(store, dev, { key = null } = {}) {
	const gate = dev.gate({
		id: KEYSTORE,
		writers: LINKED,
		open: (bee) => bee,
		apply: async (op, view) => {
			const bee = view.view ?? view;
			const record = c.decode(Stored, op.value);
			const w = bee.write();
			w.tryPut(b4a.from(PREFIX + record.name), op.value);
			await w.flush();
		}
	});

	const base = new Autobee(store, key, gate);
	await base.ready();

	const described = (record) => ({
		name: record.name,
		publicKey: z32.encode(publicKeyOf(record.blob)),
		addedAt: record.addedAt
	});

	return {
		base,
		gate,

		get key() {
			return base.key;
		},

		async add(name, blob) {
			if (!NAME.test(name)) {
				throw new Error('a key name is letters, digits, dashes and underscores');
			}
			if (!blob || !blob.byteLength) throw new Error('a key needs its encrypted bytes');
			publicKeyOf(blob);

			await gate.append(c.encode(Stored, { name, blob, addedAt: Date.now() }), {
				scope: KEYSTORE,
				id: name
			});
			await base.update();

			return described({ name, blob, addedAt: Date.now() });
		},

		async create(name, password) {
			if (!password) throw new Error('a new signing key needs a password');
			const made = await generateKeys(secure(password));
			return this.add(name, made.secretKey);
		},

		async keys() {
			await base.update();
			const out = [];
			const range = { gte: b4a.from(PREFIX), lt: b4a.from(PREFIX_END) };
			for await (const node of base.view.createReadStream(range)) {
				out.push(described(c.decode(Stored, node.value)));
			}
			return out;
		},

		async blobFor(name) {
			await base.update();
			const node = await base.view.get(b4a.from(PREFIX + name));
			return node ? c.decode(Stored, node.value).blob : null;
		},

		close() {
			return base.close();
		}
	};
}
