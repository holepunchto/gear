// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import z32 from 'z32';
import Entity from 'hyperentity';
import UserService from './service.js';

async function held(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const users = new UserService(store);
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();
	await users.createDev();

	return users;
}

test('a Custodian is seated, and the seat shows on the public record', async function (t) {
	const users = await held(t);
	const arc = await users.createArc();
	const joiner = await users.createArc();

	t.ok((await users.system.enrol(arc, joiner)).admitted, 'the second Arc is a member first');

	const was = users.seats(arc).length;
	const out = await users.system.seat(arc, joiner.id);

	t.ok(out.committed, 'the seat was written');
	t.is(out.waiting, false, 'and nothing is waiting on it');
	t.is(users.seats(arc).length, was + 1, 'the Custody roster grew by one');
});

test('a Custodian carries a weight, and the weight decides the bar', async function (t) {
	const users = await held(t);
	const arc = await users.createArc();
	const joiner = await users.createArc();
	await users.system.enrol(arc, joiner);

	t.ok((await users.system.seat(arc, joiner.id, { weight: 3 })).committed, 'seated at 3');

	const seat = arc._seats().find((one) => z32.encode(one.id) === z32.encode(joiner.id));
	t.is(seat?.weight, 3, 'the weight it was seated at is the weight it holds');
});

test('the bar is set in hyperentity grammar, not as a count', async function (t) {
	const users = await held(t);
	const arc = await users.createArc();

	const out = await users.system.setBar(arc, '100%');
	t.ok(out.committed, 'the bar was written');
	t.is(out.bar, 1, 'and the bar it cleared is a vote count over the pool, not the string');
});

test('the tenure bar is its own price, apart from the seating bar', async function (t) {
	const users = await held(t);
	const arc = await users.createArc();

	const out = await users.setTenure(arc, '100%');
	t.ok(out.committed, 'the tenure bar was written');
	t.is(users.custody(arc).tenure?.percent, 100, 'and it reads back as the share it was set to');
});

test('an entity seated in another is held by that one too', async function (t) {
	const users = await held(t);
	const outer = await users.createArc();
	const inner = await users.createArc();

	await users.system.enrol(outer, inner);
	t.ok((await users.system.seat(outer, inner.id)).committed, 'the seat is written');

	t.ok(users.seats(outer).includes(z32.encode(inner.id)), 'the one outside holds the one within');
	t.absent(
		users.seats(inner).includes(z32.encode(outer.id)),
		'and the holding runs one way: the one within does not hold what encloses it'
	);
	t.ok(
		(await users.podPool(outer)).some((one) => one.id === z32.encode(inner.id) && one.pillar),
		'so the pool of the one outside carries the one within, which is what the screen draws'
	);
});

test('vouching names a Pod that can clear a succession', async function (t) {
	const users = await held(t);
	const arc = await users.createArc();

	await users.system.pod(arc, 'friends', [{ id: users.dev.id, weight: 1 }], 1);
	const out = await users.setVouching(arc, { pod: 'friends' });

	t.ok(out.committed, 'the vouching was written');
	t.is(users.vouching(arc)?.pod, 'friends', 'and it names the Pod');
});

test('vouching refuses a Pod this Arc does not have', async function (t) {
	const users = await held(t);
	const arc = await users.createArc();

	await t.exception(users.setVouching(arc, { pod: 'nobody' }), /not one this Arc has/);
	t.is(users.vouching(arc), null, 'and nothing was written');
});

test('Administration takes its members and its own bar', async function (t) {
	const users = await held(t);
	const arc = await users.createArc();
	const joiner = await users.createArc();
	await users.system.enrol(arc, joiner);

	const mine = z32.encode(users.dev.id);
	await users.setAdmin(arc, [mine, z32.encode(joiner.id)], 2);
	t.is(users.adminRule(arc)?.members, 2, 'both administer');
	t.is(users.adminRule(arc)?.bar, 2, 'and the bar is both of them');

	await users.setAdminBar(arc, 1);
	t.is(users.adminRule(arc)?.bar, 1, 'the bar moved without touching who');
	t.is(users.adminRule(arc)?.members, 2, 'and both still administer');
});

test('a successor is declared on your own base, with no Arc involved', async function (t) {
	const users = await held(t);
	const heir = await users.createArc();

	const out = await users.setSuccessor(users.dev, z32.encode(heir.id));
	t.is(out.key, z32.encode(heir.id), 'the key it was given comes back');
	t.is(await users.successorOf(users.dev), z32.encode(heir.id), 'and the base says so');
});

test('a successor is named by a key, and never by yourself', async function (t) {
	const users = await held(t);

	await t.exception(
		() => users.setSuccessor(users.dev, 'not-a-key'),
		/named by its key/,
		'a name is not a successor'
	);
	await t.exception(
		() => users.setSuccessor(users.dev, z32.encode(users.dev.id)),
		/succeeds themselves/,
		'and you are not your own'
	);
});

test('a per-Arc successor overrides the default for that Arc alone', async function (t) {
	const users = await held(t);
	const arc = await users.createArc();
	const first = await users.createArc();
	const second = await users.createArc();
	const within = z32.encode(arc.id);

	await users.setSuccessor(users.dev, z32.encode(first.id));
	await users.setSuccessor(users.dev, z32.encode(second.id), { arc: within });

	t.is(
		await users.successorOf(users.dev, { arc: within }),
		z32.encode(second.id),
		'that Arc reads the override'
	);
	t.is(
		await users.successorOf(users.dev),
		z32.encode(first.id),
		'and everywhere else reads the default'
	);
});

test('a succession carries the links people already hold', async function (t) {
	const users = await held(t);
	const arc = await users.createArc();
	const was = await users.createArc();
	const now = await users.createArc();
	await users.system.enrol(arc, was);
	await users.system.enrol(arc, now);

	const leaving = z32.encode(Entity.founderPkOf(was.genesisBytes));
	await users.forward(arc, 'gear', leaving);
	t.is(
		(await users.visibility(arc, 'gear')).state,
		'forwarded',
		'the Arc points at the one leaving'
	);
	t.is(await users.forwardKind(arc, 'gear'), 'moved', 'which so far reads as a move');

	const out = await users.attestSuccession(arc, z32.encode(was.id), z32.encode(now.id));
	t.ok(out.committed, 'the succession was attested: ' + JSON.stringify(out.carried ?? []));
	t.alike(out.carried, ['gear'], 'and it carried the listing across');

	const seen = await users.visibility(arc, 'gear');
	t.is(
		seen.key ? z32.encode(seen.key) : '',
		z32.encode(Entity.founderPkOf(now.genesisBytes)),
		'the key in the listing is the successor, so an old link still lands'
	);
	t.is(
		await users.forwardKind(arc, 'gear'),
		'succeeded',
		'and the Arc can say the forward is a succession, not a move'
	);
	t.is(
		await users.succeededBy(arc, z32.encode(was.id)),
		z32.encode(now.id),
		'with the edge itself on the record'
	);
});

test('a declared successor outlives an epoch rotation', async function (t) {
	const users = await held(t);
	const arc = await users.createArc();
	const joiner = await users.createArc();
	const heir = await users.createArc();
	await users.system.enrol(arc, joiner);

	const within = z32.encode(arc.id);
	const named = z32.encode(heir.id);
	await users.setSuccessor(joiner, named, { arc: within });
	t.is(await users.successorOf(joiner, { arc: within }), named, 'the will is on file');

	t.ok((await users.system.seat(arc, joiner.id)).committed, 'the epoch rotates under it');

	t.is(
		await users.successorOf(joiner, { arc: within }),
		named,
		'and the will is still there, because a succession declaration is never purged'
	);
});

test('a recovery request this member did not attest is refused', async function (t) {
	const users = await held(t);
	const arc = await users.createArc();
	const joiner = await users.createArc();
	await users.system.enrol(arc, joiner);

	await t.exception(
		() => users.system.recoverDevice(arc, joiner.id, { payload: null }),
		/not attested by this member/,
		'a request with nothing behind it is not a recovery'
	);
});
