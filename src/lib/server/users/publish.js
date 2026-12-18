// @ts-nocheck
import b4a from 'b4a';
import ReleaseKey from '../releases/index.js';
import gatedRepo, { LINKED } from './repo.js';
import { baseIdFor } from './resolve.js';
import { movedRefFor } from './resolver.js';

export const RELEASE_NS = 'gear/releases/';

export function devRepo(store, dev, name) {
	return gatedRepo(store, dev, { writers: LINKED, name });
}

export async function syncRef(from, to, ref) {
	const refs = await from.getAllRefs();
	const held = refs.find((row) => row.ref === ref);
	if (!held) throw new Error('no such ref: ' + ref);

	const objects = new Map();
	for await (const object of from.refObjects(held.oid)) {
		objects.set(object.oid, { type: object.type, size: object.size, data: object.data });
	}

	const expect = await to.getAllRefs().then((rows) => {
		const there = rows.find((row) => row.ref === ref);
		return there ? there.oid : null;
	});

	await to.pushRef(ref, held.oid, objects, { expect });
	return { ref, oid: held.oid, objects: objects.size };
}

export async function exportRefs(from, to, refs) {
	if (!refs || !refs.length) throw new Error('publishing needs at least one ref');

	const carried = [];
	for (const ref of refs) carried.push(await syncRef(from, to, ref));

	const branch = refs.find((ref) => ref.startsWith('refs/heads/'));
	if (branch) await to.setHead(branch.slice('refs/heads/'.length));

	return carried;
}

export async function releaseInto(from, to, tag, trunk) {
	const refs = await from.getAllRefs();
	const held = refs.find((row) => row.ref === tag);
	if (!held) throw new Error('no such ref: ' + tag);
	if (!trunk) throw new Error('a release needs the branch it is cut from');

	const objects = new Map();
	for await (const object of from.refObjects(held.oid)) {
		objects.set(object.oid, { type: object.type, size: object.size, data: object.data });
	}

	const there = await to.getAllRefs();
	const at = (name) => there.find((row) => row.ref === name)?.oid ?? null;
	const branch = 'refs/heads/' + trunk;

	await to.pushRef(branch, held.oid, objects, { expect: at(branch) });
	await to.setHead(trunk);
	await to.pushRef(tag, held.oid, new Map(), { expect: at(tag) });

	return [
		{ ref: branch, oid: held.oid, objects: objects.size },
		{ ref: tag, oid: held.oid, objects: 0 }
	];
}

export async function tombstone(repo, destination) {
	const refs = await repo.getAllRefs();
	const head = refs.find((row) => row.ref.startsWith('refs/heads/'));
	if (!head) throw new Error('nothing to redirect: the repo has no branch');

	const ref = movedRefFor(destination);
	await repo.pushRef(ref, head.oid, new Map());
	return ref;
}

export async function releaseFor(system, arc, name, { store, swarm, blind = null, timeout }) {
	const { seats, quorum, name: pod } = await system.releaseSeats(arc, baseIdFor(name));

	const key = new ReleaseKey(store, swarm, {
		signers: seats.map((seat) => seat.publicKey),
		namespace: RELEASE_NS + name,
		quorum,
		blind,
		timeout
	});
	await key.ready();

	return { key, pod, seats, quorum };
}

export async function listRelease(arc, name, key, pod = null) {
	const baseId = baseIdFor(name);
	await arc.update();
	const result = await (await arc.list(baseId, { key, pod })).commit();
	await arc.update();

	const row = result.committed ? await arc.listingFor(baseId).catch(() => null) : null;

	return {
		listed: Boolean(row) && !row.revoked && sameKey(row.key, key),
		bar: result.bar,
		authority: result.authority,
		votes: result.votes
	};
}

function sameKey(one, two) {
	if (!one || !two) return false;
	const of = (value) => (typeof value === 'string' ? value : b4a.toString(b4a.from(value), 'hex'));
	return of(one) === of(two);
}

export async function unpublishRepo(arc, name) {
	await arc.update();
	const proposal = await arc.delist(baseIdFor(name));
	if (!proposal) return { listed: false, delisted: false, bar: null };

	const result = await proposal.commit();
	await arc.update();

	const row = result.committed
		? await arc.listingFor(baseIdFor(name), { includeRevoked: true }).catch(() => null)
		: null;

	return {
		listed: true,
		delisted: Boolean(result.committed) && (!row || Boolean(row.revoked)),
		bar: result.bar,
		authority: result.authority,
		votes: result.votes
	};
}
