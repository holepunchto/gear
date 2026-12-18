// @ts-nocheck
import z32 from 'z32';
import { baseIdFor, ResolveError } from './resolve.js';

export const MAX_HOPS = 64;
export const MOVED_PREFIX = 'gear/moved-to/';

export function movedRefFor(publicKey) {
	return 'refs/tags/' + MOVED_PREFIX + z32.encode(publicKey);
}

export function movedTo(refs) {
	for (const row of refs || []) {
		const ref = row.ref || row;
		const at = ref.indexOf(MOVED_PREFIX);
		if (at === -1) continue;
		const encoded = ref.slice(at + MOVED_PREFIX.length);
		try {
			return z32.decode(encoded);
		} catch {
			continue;
		}
	}
	return null;
}

export function repoResolver({ readerFor, refsFor = null, maxHops = MAX_HOPS }) {
	return async function resolve(link) {
		if (!link || !link.key || !link.name) return null;

		const baseId = baseIdFor(link.name);
		const seen = new Set();
		let key = link.key;

		for (let hop = 0; hop <= maxHops; hop++) {
			const id = z32.encode(key);
			if (seen.has(id)) {
				throw new ResolveError(
					'REDIRECT_CYCLE',
					'the redirect for ' + link.name + ' loops at ' + id
				);
			}
			seen.add(id);

			const reader = await readerFor(key);
			if (reader) {
				const row = await reader.listingFor(baseId);
				if (row && row.revoked) return null;
				if (row && row.key && row.publisher) {
					key = row.key;
					continue;
				}
				if (row && row.key) return { key: row.key };
			}

			const moved = refsFor ? movedTo(await refsFor(key, link.name)) : null;
			if (!moved) return null;
			key = moved;
		}

		throw new ResolveError(
			'REDIRECT_TOO_DEEP',
			'the redirect for ' + link.name + ' passed ' + maxHops + ' hops without resolving'
		);
	};
}
