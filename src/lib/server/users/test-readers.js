// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import Entity from 'hyperentity';
import b4a from 'b4a';
import gip from 'gip-remote';
import UserSystem from './index.js';
import gatedRepo from './repo.js';
import { exportRefs, listRelease, tombstone } from './publish.js';
import { resolverFor } from './readers.js';
import { repo } from './git-fixtures.js';

const { Remote } = gip;
const POD = 'platform';
const NAME = 'gear';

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

async function published(t) {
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

	const released = new Remote(store.namespace('release/' + NAME), NAME);
	await released.ready();
	t.teardown(() => released.close(), { order: -3 });
	await exportRefs(gated.remote, released, ['refs/heads/main']);

	await listRelease(arc, NAME, released.key);

	return {
		store,
		system,
		arc,
		dev,
		gated,
		released,
		one,
		founderPk: Entity.founderPkOf(arc.genesisBytes)
	};
}

async function cold(t, store) {
	const away = new Corestore(await t.tmp());
	await away.ready();
	t.teardown(() => away.close(), { order: -2 });
	t.teardown(wire(store, away), { order: -1 });
	return away;
}

test('the hook resolves an Arc link to the published key from the Arc key alone', async function (t) {
	const { store, released, founderPk } = await published(t);
	const away = await cold(t, store);

	const resolve = resolverFor(away, { timeout: 30000 });
	const out = await resolve({ key: founderPk, name: NAME });

	t.ok(out, 'the link redirected');
	t.ok(b4a.equals(out.key, released.key), 'to the key the Arc listed');
	t.absent(b4a.equals(out.key, founderPk), 'which is not the Arc key the URL carried');
});

test('a resolved link clones, and carries only what was exported', async function (t) {
	const { store, released, one, founderPk } = await published(t);
	const away = await cold(t, store);

	const resolve = resolverFor(away, { timeout: 30000 });
	const out = await resolve({ key: founderPk, name: NAME });

	const clone = new Remote(away.namespace('clone'), { name: NAME, key: out.key });
	await clone.ready();
	t.teardown(() => clone.close(), { order: -3 });

	let seen = null;
	for (let i = 0; i < 100 && !seen; i++) {
		seen = await clone.getBranchRef('main');
		if (!seen) await new Promise((resolve) => setTimeout(resolve, 100));
	}

	t.ok(seen, 'the stranger clones with no Arc of its own');
	t.is(seen.oid, one.commit.oid, 'at the oid the Pod pushed privately');
	t.is(await clone.getBranchRef('internal'), null, 'and the unexported branch is not there');
});

test('a name the Arc never listed is left alone, not failed', async function (t) {
	const { store, founderPk } = await published(t);
	const away = await cold(t, store);

	const resolve = resolverFor(away, { timeout: 30000 });
	t.is(await resolve({ key: founderPk, name: 'other' }), null, 'an unlisted name passes through');
});

test('a held Arc answers without any network walk at all', async function (t) {
	const { store, arc, released, founderPk } = await published(t);

	let walked = false;
	const resolve = resolverFor(store, {
		held: async (key) => {
			walked = true;
			return b4a.equals(key, founderPk) ? arc : null;
		}
	});

	const out = await resolve({ key: founderPk, name: NAME });
	t.ok(walked, 'the held lookup ran first');
	t.ok(b4a.equals(out.key, released.key), 'and answered from the Arc we already hold');
});

test('a tombstoned key walks through the Arc to the key listed now', async function (t) {
	const { store, arc, dev, released, founderPk } = await published(t);

	const old = new Remote(store.namespace('old/' + NAME), NAME);
	await old.ready();
	t.teardown(() => old.close(), { order: -3 });

	const one = repo('one');
	await old.pushRef('refs/heads/main', one.commit.oid, one.objects);
	await tombstone(old, founderPk);

	const resolve = resolverFor(store, {
		held: async (key) => (b4a.equals(key, founderPk) ? arc : null),
		timeout: 1500
	});
	const out = await resolve({ key: old.key, name: NAME });

	t.ok(out, 'the old key still resolves');
	t.ok(b4a.equals(out.key, released.key), 'to the key the Arc lists now');
});
