// @ts-nocheck
import Entity from 'hyperentity';
import gip from 'gip-remote';
import z32 from 'z32';
import { repoResolver } from './resolver.js';

const { Remote } = gip;

function expire(ms) {
	return new Promise((resolve) => setTimeout(() => resolve(null), ms));
}

export const PROBE_TIMEOUT = 1500;
export const MISS_TTL = 300_000;

export function arcReaders(store, { held = null, known = null, timeout = PROBE_TIMEOUT } = {}) {
	const cache = new Map();
	const misses = new Map();

	return async function readerFor(key) {
		const id = z32.encode(key);
		if (cache.has(id)) return cache.get(id);

		const mine = held ? await held(key) : null;
		if (mine) {
			cache.set(id, mine);
			return mine;
		}

		if (known && (await known(key))) return null;

		const missed = misses.get(id);
		if (missed && Date.now() - missed < MISS_TTL) return null;

		const open = (async () => {
			const found = await Entity.openByKey(store, { publicKey: key, timeout });
			const reader = Entity.read(store, found.genesisBytes);
			await reader.ready();
			return reader;
		})().catch(() => null);

		const reader = await Promise.race([open, expire(timeout)]);
		if (reader) cache.set(id, reader);
		else misses.set(id, Date.now());
		return reader;
	};
}

export function repoRefs(store, { timeout = 15000 } = {}) {
	const cache = new Map();

	return async function refsFor(key, name) {
		const id = z32.encode(key);
		if (cache.has(id)) return cache.get(id);

		const remote = new Remote(store.namespace('moved/' + id), { name, key, timeout });
		try {
			await remote.ready();
			const refs = await remote.getAllRefs();
			cache.set(id, refs);
			return refs;
		} catch {
			return [];
		} finally {
			await remote.close().catch(() => {});
		}
	};
}

export function resolverFor(store, { held = null, known = null, timeout, maxHops } = {}) {
	return repoResolver({
		readerFor: arcReaders(store, { held, known, timeout }),
		refsFor: repoRefs(store),
		maxHops
	});
}
