// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import crypto from 'hypercore-crypto';
import UserSystem from './index.js';
import { listRelease, unpublishRepo } from './publish.js';
import { baseIdFor } from './resolve.js';

const NAME = 'gear';

async function arcOf(t, { devs = 1, threshold = 1, pod = 'tsc' } = {}) {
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
		await system.enrol(arc, joiner);
		members.push({ id: joiner.id, weight: 1 });
	}

	await system.pod(arc, pod, members, threshold);
	return { store, system, arc, dev, pod };
}

test('a listing governed by a Pod of one commits and names its authority', async function (t) {
	const { arc, pod } = await arcOf(t);
	const key = crypto.randomBytes(32);

	const out = await listRelease(arc, NAME, key, pod);
	t.ok(out.listed, 'it publishes');
	t.is(out.authority, pod, 'and the Pod is reported as the authority, not the constitution');
	t.ok(await arc.listingFor(baseIdFor(NAME)), 'the name resolves');
});

test('a listing governed by a 2-of-2 Pod does NOT commit on one approval', async function (t) {
	const { arc, pod } = await arcOf(t, { devs: 2, threshold: 2 });
	const key = crypto.randomBytes(32);

	const out = await listRelease(arc, NAME, key, pod);
	t.absent(out.listed, 'one approval of two does not publish');
	t.is(out.bar, 2, 'the bar it fell short of is the Pod bar, not the entity bar of 1');
	t.is(out.authority, pod, 'named so the UI can say who still has to approve');
	t.is(await arc.listingFor(baseIdFor(NAME)), null, 'and nothing resolves');
});

test('the seats row is what readers get, authority included', async function (t) {
	const { arc, pod } = await arcOf(t);
	await listRelease(arc, NAME, crypto.randomBytes(32), pod);

	const row = await arc.listingFor(baseIdFor(NAME));
	t.is(row.authority, pod, 'the row carries the Pod that admitted it');
});

test('naming a Pod the Arc does not seat is refused outright', async function (t) {
	const { arc } = await arcOf(t);

	const err = await listRelease(arc, NAME, crypto.randomBytes(32), 'ghosts').then(
		() => null,
		(e) => e
	);
	t.ok(err, 'it throws rather than falling back to a weaker bar');
	t.ok(/commission not registered/.test(err.message), 'saying which: ' + err.message);
});

test('with no Pod named it still falls back to the constitution', async function (t) {
	const { arc } = await arcOf(t);

	const out = await listRelease(arc, NAME, crypto.randomBytes(32), null);
	t.ok(out.listed, 'an entity with no release Pod publishes as it always did');
	t.is(out.authority, 'constitution', 'reported as the constitution');
});

test('withdrawing inherits the authority, so it is no easier than publishing', async function (t) {
	const { arc, pod } = await arcOf(t);
	await listRelease(arc, NAME, crypto.randomBytes(32), pod);

	const gone = await unpublishRepo(arc, NAME);
	t.ok(gone.delisted, 'a Pod of one withdraws');
	t.is(gone.authority, pod, 'through the same Pod that published it');

	const tomb = await arc.listingFor(baseIdFor(NAME), { includeRevoked: true });
	t.is(tomb.authority, pod, 'and the tombstone records it too');
});
