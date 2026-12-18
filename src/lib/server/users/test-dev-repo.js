// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import UserSystem from './index.js';
import gatedRepo, { LINKED } from './repo.js';
import { repo } from './git-fixtures.js';

const NAME = 'gear';

async function holder(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	const system = new UserSystem(store);
	await system.ready();
	t.teardown(() => system.close(), { order: -1 });
	t.teardown(() => store.close(), { order: -2 });

	const { dev } = await system.createDev();
	t.teardown(() => dev.close(), { order: 0 });

	return { store, system, dev };
}

test('a Dev repo needs no Pod: any of that Dev devices writes it', async function (t) {
	const { store, dev } = await holder(t);

	const own = await gatedRepo(store.namespace('dev/' + NAME), dev, {
		writers: LINKED,
		name: NAME
	});
	t.teardown(() => own.remote.close(), { order: -3 });
	t.teardown(() => own.base.close(), { order: -4 });

	const one = repo('one');
	await own.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	await own.remote.setHead('main');

	const head = await own.remote.getBranchRef('main');
	t.ok(head, 'the push landed with no commission in the way');
	t.is(head.oid, one.commit.oid, 'at the oid it pushed');
	t.ok(
		b4a.equals((await own.remote.getObject(one.blob.oid)).data, one.blob.data),
		'and its objects are readable'
	);
});

test('a Dev repo and an Arc repo of the same name are different bases', async function (t) {
	const { store, system, dev } = await holder(t);

	const arc = await system.createArc(dev);
	t.teardown(() => arc.close(), { order: 0 });
	await system.pod(arc, 'platform', [{ id: dev.id, weight: 1 }], 1);

	const mine = await gatedRepo(store.namespace('dev/' + NAME), dev, {
		writers: LINKED,
		name: NAME
	});
	t.teardown(() => mine.remote.close(), { order: -3 });
	t.teardown(() => mine.base.close(), { order: -4 });

	const ours = await gatedRepo(store.namespace('arc/' + NAME), arc, {
		pod: 'platform',
		name: NAME
	});
	t.teardown(() => ours.remote.close(), { order: -3 });
	t.teardown(() => ours.base.close(), { order: -4 });

	t.absent(b4a.equals(mine.base.key, ours.base.key), 'one name, two owners, two addresses');

	const held = repo('held');
	await ours.remote.pushRef('refs/heads/main', held.commit.oid, held.objects);
	t.is(await mine.remote.getBranchRef('main'), null, 'and nothing leaks between them');
});

test('a repo with no writer policy is refused rather than left ungoverned', async function (t) {
	const { store, dev } = await holder(t);

	const err = await gatedRepo(store.namespace('nope'), dev, { name: NAME }).then(
		() => null,
		(e) => e
	);
	t.ok(err, 'it does not open');
	t.ok(/writer policy/.test(err.message), 'and says what is missing: ' + err.message);
});
