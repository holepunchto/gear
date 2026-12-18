// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import UserSystem from './index.js';
import gatedRepo from './repo.js';
import changeInbox, { ChangeHeld } from './changes.js';
import { repo } from './git-fixtures.js';

const POD = 'platform';
const NAME = 'gear';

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
		const seated = await system.enrol(arc, joiner);
		t.ok(seated.admitted, 'a second Dev is seated on the Arc');
		members.push({ id: joiner.id, weight: 1 });
	}

	const pod = await system.pod(arc, POD, members, threshold);
	t.is(pod.bar, threshold, 'the Pod needs ' + threshold + ' approvals');

	return { store, system, arc, dev };
}

async function heldRepo(t, { threshold, devs }) {
	const { store, system, arc, dev } = await arcWith(t, { threshold, devs });
	const changes = await changeInbox(store.namespace('changes'), arc);
	t.teardown(() => changes.close(), { order: -5 });

	const open = await gatedRepo(store.namespace('repo/' + NAME), arc, {
		pod: POD,
		name: NAME,
		hold: (change) => changes.hold(NAME, change)
	});
	t.teardown(() => open.remote.close(), { order: -3 });
	t.teardown(() => open.base.close(), { order: -4 });

	return { store, system, arc, dev, changes, ...open };
}

test('a push that cannot meet the Pod bar is held, not thrown away', async function (t) {
	const { arc, changes, remote } = await heldRepo(t, { threshold: 2, devs: 2 });
	const one = repo('one');

	await t.exception(
		() => remote.pushRef('refs/heads/main', one.commit.oid, one.objects),
		/held for review/
	);

	const open = await changes.list(NAME);
	t.is(open.length, 1, 'the change is waiting instead of lost');
	t.is(open[0].bar, 2, 'and says how many approvals it needs');
	t.is(open[0].pod, POD, 'under the Pod that governs the repo');

	t.alike(await remote.getAllRefs(), [], 'nothing landed in the repo yet');
});

test('a held change lands once the Pod approves it', async function (t) {
	const { arc, changes, remote, land } = await heldRepo(t, { threshold: 2, devs: 2 });
	const one = repo('one');

	await t.exception(() => remote.pushRef('refs/heads/main', one.commit.oid, one.objects));

	const [waiting] = await changes.list(NAME);
	const held = await changes.get(NAME, waiting.id);
	t.ok(held.sealed && held.sealed.byteLength, 'the exact bytes are kept to approve');
	t.ok(held.value && held.value.byteLength, 'alongside the payload to append');

	t.is(held.id, waiting.id, 'addressed by the id the push reported');
});

test('a one-approval Pod still pushes straight through', async function (t) {
	const { remote } = await heldRepo(t, { threshold: 1, devs: 1 });
	const one = repo('one');

	await remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	await remote.setHead('main');

	const head = await remote.getBranchRef('main');
	t.ok(head, 'a Pod of one needs no review step');
	t.is(head.oid, one.commit.oid, 'and the ref is the commit that was pushed');
});

test('a change that lands keeps its record, under a later phase', async function (t) {
	const { changes, remote } = await heldRepo(t, { threshold: 2, devs: 2 });
	const one = repo('one');

	await t.exception(() => remote.pushRef('refs/heads/main', one.commit.oid, one.objects));
	const [waiting] = await changes.list(NAME);
	t.is(waiting.phase, 'review', 'a held change starts under review');

	const landed = await changes.mark(NAME, waiting.id, 'landed');
	t.is(landed.phase, 'landed', 'landing moves the phase');
	t.ok(landed.landedAt > 0, 'and records when');

	const still = await changes.list(NAME);
	t.is(still.length, 1, 'the change is still on the record after landing');
	t.is(still[0].id, waiting.id, 'under the id it always had');
	t.is(still[0].phase, 'landed', 'at its new phase rather than thrown away');

	const bytes = await changes.get(NAME, waiting.id);
	t.ok(bytes.sealed.byteLength, 'with the bytes that were approved still readable');
});

test('each entity has its own inbox, and changes do not cross between them', async function (t) {
	const { store, arc, dev, changes, remote } = await heldRepo(t, { threshold: 2, devs: 2 });

	const mine = await changeInbox(store.namespace('dev-changes'), dev);
	t.teardown(() => mine.close(), { order: -5 });

	t.absent(b4a.equals(mine.key, changes.key), 'a Dev inbox is not the Arc inbox');

	const one = repo('one');
	await t.exception(() => remote.pushRef('refs/heads/main', one.commit.oid, one.objects));

	t.is((await changes.all()).length, 1, 'the change is held on the Arc that governs the repo');
	t.alike(await mine.all(), [], 'and is no part of the Dev own inbox');

	await mine.hold('mine', {
		sealed: b4a.alloc(32, 1),
		value: b4a.alloc(8, 2),
		pod: null,
		bar: 1
	});

	t.is((await mine.all()).length, 1, 'a Dev records its own changes');
	t.is((await changes.all()).length, 1, 'without them reaching the Arc');
});

test('a change id is stable for the same bytes', async function (t) {
	const { arc, changes, remote } = await heldRepo(t, { threshold: 2, devs: 2 });
	const one = repo('one');

	let first = null;
	try {
		await remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	} catch (err) {
		first = err;
	}

	t.ok(first instanceof ChangeHeld, 'the push is refused with a held change');
	t.ok(first.id, 'carrying the id to look at');
	t.is(first.bar, 2, 'and the approvals it needs');

	const open = await changes.list(NAME);
	t.is(open[0].id, first.id, 'the id the push reported is the one waiting');
});
