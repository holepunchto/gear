// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import z32 from 'z32';
import UserService from './service.js';
import { repo } from './git-fixtures.js';

const NAME = 'gear';

async function held(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const users = new UserService(store, {
		keyPair: await store.createKeyPair('gip'),
		swarm: { connections: [] }
	});
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();
	await users.createDev();

	return users;
}

test('an Arc is seated in another Arc, and a Pod there can draw on it', async function (t) {
	const users = await held(t);
	const bar = await users.createArc();
	const foo = await users.createArc();

	const fooId = z32.encode(foo.id);
	t.ok(
		users.candidates(bar).some((one) => one.id === fooId && one.kind === 'Arc'),
		'an Arc is offered as a candidate, like a Dev'
	);

	await users.seatHeld(bar, fooId);
	await bar.update();

	const members = await users.membersOf(bar);
	t.ok(
		members.some((one) => one.id === fooId && one.kind === 'Arc'),
		'and it reads back as a member of the Arc that seated it'
	);

	const pool = await users.podPool(bar);
	t.ok(
		pool.some((one) => one.id === fooId && one.pillar === false),
		'a member, not a Pillar: it was admitted, not founded'
	);
	t.ok(
		pool.some((one) => one.id === z32.encode(users.dev.id) && one.pillar === true),
		'while the Dev that made the Arc holds it'
	);

	await users.setPodMembers(
		bar,
		'platform',
		pool.map((one) => one.id),
		pool.length
	);
	await bar.update();

	const pod = bar.commissionFor('platform');
	t.is(pod.members.length, pool.length, 'the Pod carries every member it was given');
	t.ok(
		pod.members.some((one) => z32.encode(one.id) === fooId),
		'the Arc among them'
	);
	t.is(pod.bar, pool.length, 'and the bar it was set at');
});

test('a member the Arc already holds is not offered again', async function (t) {
	const users = await held(t);
	const bar = await users.createArc();
	const foo = await users.createArc();
	const fooId = z32.encode(foo.id);

	await users.seatHeld(bar, fooId);
	await bar.update();

	const pool = await users.podPool(bar);
	const twice = pool.filter((one) => one.id === fooId);
	t.is(twice.length, 1, 'the pool lists it once');

	const again = await users.seatHeld(bar, fooId).then(
		() => null,
		(err) => err
	);
	t.ok(
		again === null || /already|held/.test(again.message),
		'and seating it twice is not a second member: ' + (again ? again.message : 'accepted')
	);

	await bar.update();
	const after = await users.membersOf(bar);
	t.is(after.filter((one) => one.id === fooId).length, 1, 'still one member row for it');
});

test('an Arc in the Pod signs for the Pod, with its Pillars nested inside', async function (t) {
	const users = await held(t);
	const bar = await users.createArc();
	const foo = await users.createArc();
	const fooId = z32.encode(foo.id);
	const devId = z32.encode(users.dev.id);

	await users.seatHeld(bar, fooId);
	await bar.update();
	await users.setPodMembers(bar, 'platform', [devId, fooId], 2);
	await bar.update();

	const signers = users.signersFor(bar, 'platform');
	t.is(signers.length, 2, 'this machine holds both seats the Pod names');
	t.ok(
		signers.some((one) => one.id === fooId && one.kind === 'Arc'),
		'the Arc among them, as an Arc'
	);

	const open = await users.repo(NAME, { entity: bar, pod: 'platform' });
	const one = repo('one');
	const pushed = await open.remote.pushRef('refs/heads/main', one.commit.oid, one.objects).then(
		() => null,
		(err) => err
	);
	t.ok(pushed && /held for review/.test(pushed.message), 'a push above the bar is held');

	const inbox = await users.inboxFor(bar);
	const waiting = (await inbox.list(NAME))[0];
	t.is(waiting.bar, 2, 'needing both');

	const alone = await users.advanceChange(bar, NAME, waiting.id, { apply: false });
	t.is(alone.votes, 2, 'the pushing Dev alone already carries both seats');
	t.is(alone.ready, true, 'because it is the only Pillar either seat answers to');

	const signed = await users.approveChange(bar, NAME, waiting.id, { as: fooId });
	t.is(signed.ready, true, 'and the Arc can be the one that signs');
	t.is(signed.bar, 2, 'against the bar the Pod was set at');
});
