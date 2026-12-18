// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import Entity from 'hyperentity';
import b4a from 'b4a';
import UserSystem, { deviceFor } from './index.js';
import gatedRepo from './repo.js';
import { repo } from './git-fixtures.js';

const POD = 'platform';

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

async function settle(base, read, rounds = 60) {
	for (let i = 0; i < rounds; i++) {
		await base.update();
		const seen = await read();
		if (seen) return seen;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	return null;
}

async function arcWith(t, { threshold = 1, devs = 1 } = {}) {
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

	const members = [{ id: dev.id, weight: 1 }];
	for (let i = 1; i < devs; i++) {
		const own = new Corestore(await t.tmp());
		await own.ready();
		t.teardown(() => own.close(), { order: -2 });
		const side = new UserSystem(own);
		await side.ready();
		t.teardown(() => side.close(), { order: -1 });
		const { dev: joiner } = await side.createDev();
		t.teardown(() => joiner.close(), { order: 0 });
		const result = await system.enrol(arc, joiner);
		t.ok(result.admitted, 'a second Dev is seated on the Arc');
		members.push({ id: joiner.id, weight: 1 });
	}

	const pod = await system.pod(arc, POD, members, threshold);
	t.ok(pod, 'the Pod is commissioned with a bar of ' + pod.bar);

	return { store, system, arc, dev };
}

async function gearRepo(t, arc, store, name = 'gear') {
	const { remote, base, gate } = await gatedRepo(store.namespace('repo/' + name), arc, {
		pod: POD,
		name
	});
	t.teardown(() => remote.close(), { order: -3 });
	t.teardown(() => base.close(), { order: -4 });
	return { remote, base, gate };
}

test('a repo owned by a Pod is addressed by its base key', async function (t) {
	const { store, arc } = await arcWith(t);
	const { remote, base } = await gatedRepo(store.namespace('repo'), arc, {
		pod: POD,
		name: 'gear'
	});
	t.teardown(() => remote.close(), { order: -3 });
	t.teardown(() => base.close(), { order: -4 });

	t.ok(base.key, 'the base has a bootstrap key');
	t.ok(b4a.equals(remote.key, base.key), 'and it is what the repo is addressed by');
	t.absent(
		b4a.equals(remote.key, base.bee.core.key),
		'not the view core key, which moves with the writers'
	);
});

test('a Pod member pushes a real ref through the gate', async function (t) {
	const { store, arc } = await arcWith(t);
	const { remote } = await gearRepo(t, arc, store);
	const one = repo('one');

	await remote.pushRef('refs/heads/main', one.commit.oid, one.objects);

	t.alike(
		await remote.getAllRefs(),
		[
			{ ref: 'HEAD', symref: 'refs/heads/main', oid: one.commit.oid },
			{ ref: 'refs/heads/main', oid: one.commit.oid }
		],
		'the ref landed, head and all'
	);
	t.ok(
		b4a.equals((await remote.getObject(one.blob.oid)).data, one.blob.data),
		'and its objects are readable'
	);

	const drive = await remote.toDrive('main');
	t.ok(b4a.equals(await drive.get('/one.txt'), one.blob.data), 'with a file index apply built');
	await drive.close();
});

test('compare-and-swap still rejects a stale push through the gate', async function (t) {
	const { store, arc } = await arcWith(t);
	const { remote } = await gearRepo(t, arc, store);
	const one = repo('one');
	const two = repo('two');

	await remote.pushRef('refs/heads/main', one.commit.oid, one.objects, { expect: null });

	const code = await remote
		.pushRef('refs/heads/main', two.commit.oid, two.objects, { expect: null })
		.then(
			() => null,
			(err) => err.code
		);
	t.is(code, 'STALE_REF', 'a push expecting absence is refused once the ref exists');
	t.is(await remote.getBranchRef('main').then((r) => r.oid), one.commit.oid, 'and nothing moved');

	await remote.pushRef('refs/heads/main', two.commit.oid, two.objects, {
		expect: one.commit.oid
	});
	t.is(await remote.getBranchRef('main').then((r) => r.oid), two.commit.oid, 'the right one lands');
});

test('an Arc member outside the Pod clones the repo but cannot push to it', async function (t) {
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

	const own = new Corestore(await t.tmp());
	await own.ready();
	t.teardown(() => own.close(), { order: -2 });
	const side = new UserSystem(own);
	await side.ready();
	t.teardown(() => side.close(), { order: -1 });
	const { dev: joiner } = await side.createDev();
	t.teardown(() => joiner.close(), { order: 0 });

	t.ok((await system.enrol(arc, joiner)).admitted, 'the second Dev is seated on the Arc');
	await system.pod(arc, POD, [{ id: dev.id, weight: 1 }], 1);
	t.absent(
		arc.commissionFor(POD).members.some((m) => b4a.equals(m.id ?? m.member, joiner.id)),
		'and is deliberately not in the repo Pod'
	);

	const { remote, base } = await gatedRepo(store.namespace('repo/gear'), arc, {
		pod: POD,
		name: 'gear'
	});
	t.teardown(() => remote.close(), { order: -3 });
	t.teardown(() => base.close(), { order: -4 });

	const one = repo('one');
	await remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	t.ok(await remote.getBranchRef('main'), 'the Pod member pushes');

	t.teardown(wire(store, own), { order: -1 });

	const replica = new Entity({
		store: own,
		genesis: arc.genesisBytes,
		device: await deviceFor(own),
		timeout: 4000
	});
	await replica.ready();
	t.teardown(() => replica.close(), { order: 0 });
	await replica.update();
	t.ok(replica.opened, 'the seated Dev opens the Arc from its own store');

	const mirror = await gatedRepo(own.namespace('repo/gear'), replica, {
		pod: POD,
		name: 'gear',
		key: base.key
	});
	t.teardown(() => mirror.remote.close(), { order: -3 });
	t.teardown(() => mirror.base.close(), { order: -4 });

	const seen = await settle(mirror.base, () => mirror.remote.getBranchRef('main'));
	t.ok(seen, 'reading a gated repo is Arc membership, not Pod membership');
	t.is(seen && seen.oid, one.commit.oid, 'at the oid the Pod member pushed');
	t.ok(await mirror.remote.getObject(one.blob.oid), 'objects included');

	const two = repo('two');
	await mirror.remote.pushRef('refs/heads/other', two.commit.oid, two.objects).catch(() => {});
	await mirror.base.update();
	await base.update();
	t.absent(await remote.getBranchRef('other'), 'but its push never lands for the Pod');
});

test('a write short of the Pod bar is not applied', async function (t) {
	const { store, arc } = await arcWith(t, { threshold: 2, devs: 2 });
	const { remote } = await gearRepo(t, arc, store);
	const one = repo('one');

	await remote.setHead('main');
	t.is(await remote.getHead(), null, 'one of two votes clears no head');

	await remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	t.alike(await remote.getAllRefs(), [], 'and no ref');
	t.is(await remote.getObject(one.blob.oid), null, 'and no objects');
});
