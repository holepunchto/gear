// @ts-nocheck
export const BASE_NS = 'gear/repo/';

export function baseIdFor(name) {
	if (!name || typeof name !== 'string') throw new Error('a repo name is required');
	return BASE_NS + name;
}

export function nameOf(baseId) {
	return baseId.startsWith(BASE_NS) ? baseId.slice(BASE_NS.length) : baseId;
}

export class ResolveError extends Error {
	constructor(code, message) {
		super(message);
		this.name = 'ResolveError';
		this.code = code;
	}
}

export async function resolveRepo(name, { gated = null, listings = null } = {}) {
	const baseId = baseIdFor(name);

	if (gated) {
		const held = await gated(baseId);
		if (held) return { state: 'private', baseId, key: held };
	}

	let row = null;
	if (listings) {
		try {
			row = await listings(baseId);
		} catch (err) {
			if (/no entity founded on that key|not reachable/.test(err.message)) {
				throw new ResolveError(
					'ARC_UNREACHABLE',
					'the Arc for ' + name + ' is not reachable: its bootstrap core needs seeding'
				);
			}
			throw err;
		}
	}

	if (row && row.revoked) return { state: 'delisted', baseId, key: null };
	if (row && row.key) return { state: 'public', baseId, key: row.key };

	return { state: 'unknown', baseId, key: null };
}
