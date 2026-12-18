// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import z32 from 'z32';
import UserService, { OWN_POD } from './service.js';

async function held(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();
	return { store, users };
}

test('a new Dev governs itself through a Pod of one', async function (t) {
	const { users } = await held(t);
	const phrase = await users.createDev();
	t.ok(phrase, 'the Dev is made');

	const pod = users.dev.commissionFor(OWN_POD);
	t.ok(pod, 'and it holds a Pod of its own');
	t.is(pod.bar, 1, 'needing one approval');
	t.is(pod.members.length, 1, 'from the one member there is');
	t.absent(
		b4a.equals(pod.members[0].id, users.dev.id),
		'which is not the Dev itself: nothing countersigns for what it governs'
	);
	t.is(z32.encode(pod.members[0].id), users.seats(users.dev)[0], 'but the machine it signs with');
});

test('asking twice does not make a second one', async function (t) {
	const { users } = await held(t);
	await users.createDev();

	const first = users.dev.commissionFor(OWN_POD);
	const again = await users.ownPod();
	t.is(again.bar, first.bar, 'the Pod that was already there comes back');
	t.is(users.dev.commissionNames().filter((n) => n === OWN_POD).length, 1, 'named once');
});

test('a Dev opened again still has it', async function (t) {
	const { store, users } = await held(t);
	await users.createDev();
	await users.close();

	const again = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	t.teardown(() => again.close(), { order: -1 });
	await again.ready();

	t.ok(again.joined, 'the Dev comes back');
	t.ok(again.dev.commissionFor(OWN_POD), 'with its own Pod intact');
});

test('a Dev with no Pod is given one when it opens', async function (t) {
	const { store, users } = await held(t);
	await users.createDev();
	const id = users.dev.id;
	await users.system.retire(users.dev, OWN_POD);
	await users.dev.update();
	t.absent(users.dev.commissionFor(OWN_POD)?.members.length, 'the Pod is emptied');
	await users.close();

	const again = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	t.teardown(() => again.close(), { order: -1 });
	await again.ready();

	t.alike(again.dev.id, id, 'the same Dev opens');
	t.ok(again.dev.commissionFor(OWN_POD), 'and the Pod is there again');
});
