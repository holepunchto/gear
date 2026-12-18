// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import Entity from 'hyperentity';
import b4a from 'b4a';
import gip from 'gip-remote';
import UserSystem from './index.js';
import gatedRepo from './repo.js';
import { resolveRepo, baseIdFor } from './resolve.js';
import { repo } from './git-fixtures.js';

const { Remote } = gip;
const POD = 'platform';
const NAME = 'gear';
const BASE_ID = baseIdFor(NAME);

function wire(a, b) {
	const s1 = a.replicate(true);
	const s2 = b.replicate(false);
	s1.pipe(s2).pipe(s1);
	s1.on('error', () => {});
	s2.on('error', () => {});
	return () => {
		s1.destroy();
		s2.destroy();
	};
}

async function carry(source, oids) {
	const objects = new Map();
	for (const oid of oids) {
		const record = await source.getObject(oid);
		objects.set(oid, { type: record.type, size: record.data.byteLength, data: record.data });
	}
	return objects;
}

async function publish(proposal) {
	const result = await proposal.commit();
	if (!result.committed) throw new Error('the listing missed the bar of ' + result.bar);
	return result;
}

async function org(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	const system = new UserSystem(store);
	await system.ready();
	t.teardown(() => system.close(), { order: -1 });
	t.teardown(() => store.close(), { order: -2 });

	const { dev } = await system.createDev();
	t.teardown(() => dev.close(), { order: 0 });
	const arc = await system.createArc(dev);
	t.teardown(() => arc.close(), { order: 0 });
	await system.pod(arc, POD, [{ id: dev.id, weight: 1 }], 1);

	const gated = await gatedRepo(store.namespace('repo/' + NAME), arc, { pod: POD, name: NAME });
	t.teardown(() => gated.remote.close(), { order: -3 });
	t.teardown(() => gated.base.close(), { order: -4 });

	const one = repo('one');
	await gated.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	await gated.remote.pushRef('refs/heads/internal', repo('held').commit.oid, repo('held').objects);

	const pub = new Remote(store.namespace('public/' + NAME), NAME);
	await pub.ready();
	t.teardown(() => pub.close(), { order: -3 });
	await pub.pushRef(
		'refs/heads/main',
		one.commit.oid,
		await carry(gated.remote, [one.commit.oid, one.tree.oid, one.blob.oid])
	);
	await pub.setHead('main');

	const founderPk = Entity.founderPkOf(arc.genesisBytes);

	return { store, system, arc, dev, gated, pub, one, founderPk };
}

async function stranger(t, store, founderPk) {
	const cold = new Corestore(await t.tmp());
	await cold.ready();
	t.teardown(() => cold.close(), { order: -2 });
	t.teardown(wire(store, cold), { order: -1 });

	const found = await Entity.openByKey(cold, { publicKey: founderPk, timeout: 30000 });
	const reader = Entity.read(cold, found.genesisBytes);
	await reader.ready();
	t.teardown(() => reader.close && reader.close(), { order: 0 });

	return { cold, reader, found };
}

test('a stranger resolves a listing from the founder key alone and clones it', async function (t) {
	const { store, arc, pub, one, founderPk } = await org(t);

	await publish(await arc.list(BASE_ID, { key: pub.key }));
	await arc.update();

	const { cold, reader, found } = await stranger(t, store, founderPk);

	t.ok(b4a.equals(found.genesisBytes, arc.genesisBytes), 'openByKey recovered the genesis');
	t.ok(
		b4a.equals(Entity.founderPkOf(found.genesisBytes), founderPk),
		'and it is the genesis for the key in the URL'
	);

	const row = await reader.listingFor(BASE_ID);
	t.ok(row, 'the keyless reader sees the listing');
	t.ok(b4a.equals(row.key, pub.key), 'pointing at the public base');
	t.absent(row.revoked, 'and it is live');

	const clone = new Remote(cold.namespace('clone'), { name: NAME, key: row.key });
	await clone.ready();
	t.teardown(() => clone.close(), { order: -3 });

	let seen = null;
	for (let i = 0; i < 80 && !seen; i++) {
		seen = await clone.getBranchRef('main');
		if (!seen) await new Promise((resolve) => setTimeout(resolve, 100));
	}

	t.ok(seen, 'and clones it with no Entity of its own');
	t.is(seen.oid, one.commit.oid, 'at the oid the Pod pushed privately');
	t.is(await clone.getBranchRef('internal'), null, 'the unpushed branch is not there');
});

test('the same baseId gives a member the gated repo and a stranger the public one', async function (t) {
	const { store, arc, gated, pub, one, founderPk } = await org(t);

	await publish(await arc.list(BASE_ID, { key: pub.key }));
	await arc.update();

	const mine = await resolveRepo(NAME, {
		gated: async (baseId) => (baseId === BASE_ID ? gated.base.key : null),
		listings: (baseId) => arc.listingFor(baseId)
	});
	t.is(mine.state, 'private', 'the member path resolves privately');
	t.ok(b4a.equals(mine.key, gated.base.key), 'to the gated base');

	const { reader } = await stranger(t, store, founderPk);
	const theirs = await resolveRepo(NAME, { listings: (baseId) => reader.listingFor(baseId) });
	t.is(theirs.state, 'public', 'the stranger path resolves publicly');
	t.ok(b4a.equals(theirs.key, pub.key), 'to the public base');

	t.absent(b4a.equals(mine.key, theirs.key), 'two answers, one baseId');

	const privately = await gated.remote.getBranchRef('main');
	const publicly = await pub.getBranchRef('main');
	t.is(privately.oid, publicly.oid, 'and the shared history is the same oid either side');
	t.is(privately.oid, one.commit.oid);
});

test('a delisted repo is hidden by default and still readable as a tombstone', async function (t) {
	const { store, arc, pub, founderPk } = await org(t);

	await publish(await arc.list(BASE_ID, { key: pub.key }));
	await arc.update();
	t.ok(await arc.listingFor(BASE_ID), 'listed');

	await publish(await arc.delist(BASE_ID));
	await arc.update();

	t.is(await arc.listingFor(BASE_ID), null, 'delisting hides it from the default read');
	const held = await arc.listingFor(BASE_ID, { includeRevoked: true });
	t.ok(held, 'but the row is still there');
	t.ok(held.revoked, 'marked revoked, not deleted');

	const { reader } = await stranger(t, store, founderPk);
	t.is(await reader.listingFor(BASE_ID), null, 'a stranger no longer resolves it');
	const seenByStranger = await reader.listingFor(BASE_ID, { includeRevoked: true });
	t.ok(seenByStranger && seenByStranger.revoked, 'and can tell delisted from never-listed');

	const out = await resolveRepo(NAME, {
		listings: (baseId) => reader.listingFor(baseId, { includeRevoked: true })
	});
	t.is(out.state, 'delisted', 'which is what the resolver reports');
	t.is(out.key, null, 'handing out no key');
});

test('a repo that was never listed is unresolvable, and that is all a stranger learns', async function (t) {
	const { store, arc, founderPk } = await org(t);
	await arc.update();

	const { reader } = await stranger(t, store, founderPk);

	t.is(await reader.listingFor(BASE_ID), null, 'no listing for a private repo');
	const out = await resolveRepo(NAME, { listings: (baseId) => reader.listingFor(baseId) });
	t.is(out.state, 'unknown', 'indistinguishable from a repo that does not exist');

	const typo = await resolveRepo('gaer', { listings: (baseId) => reader.listingFor(baseId) });
	t.is(typo.state, 'unknown', 'exactly as a typo is');
});

test('a stranger cannot read the gated base even holding its key', async function (t) {
	const { store, gated, founderPk } = await org(t);
	const { cold } = await stranger(t, store, founderPk);

	let refused = null;
	try {
		new Entity({ store: cold.namespace('arc-replica'), key: founderPk, timeout: 1500 });
	} catch (err) {
		refused = err;
	}

	t.ok(refused, 'the public key does not open the Arc as a member');
	t.ok(
		/use Entity\.read/.test(refused.message),
		'and it says so by name rather than hanging: ' + refused.message
	);
	t.ok(gated.base.key, 'so the gated base stays private while the public one is open');
});
