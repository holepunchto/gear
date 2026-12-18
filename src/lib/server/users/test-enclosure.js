// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import z32 from 'z32';
import UserService from './service.js';

async function held(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();
	await users.createDev();

	return users;
}

async function seatIn(users, outer, inner) {
	await users.system.enrol(outer, inner);
	return users.system.seat(outer, inner.id);
}

test('an entity is seated in another, whichever one this install calls its own', async function (t) {
	const users = await held(t);
	const dev = users.dev;
	const other = await users.createArc();

	const out = await seatIn(users, dev, other);
	t.ok(out.committed, 'the seat on the Dev is written the same way an Arc takes one');

	t.ok(users.seats(dev).includes(z32.encode(other.id)), 'the Dev holds the entity seated in it');
	t.ok(
		(await users.podPool(dev)).some((one) => one.id === z32.encode(other.id) && one.pillar),
		'and reads it as a Custodian, which is what the screen draws'
	);
});

test('a Dev enclosing an entity is the same shape as an Arc enclosing one', async function (t) {
	const users = await held(t);
	const inDev = await users.createArc();
	const outer = await users.createArc();
	const inArc = await users.createArc();

	t.ok((await seatIn(users, users.dev, inDev)).committed, 'one is seated in the Dev');
	t.ok((await seatIn(users, outer, inArc)).committed, 'the other in an Arc');

	const onDev = (await users.podPool(users.dev)).find((one) => one.id === z32.encode(inDev.id));
	const onArc = (await users.podPool(outer)).find((one) => one.id === z32.encode(inArc.id));

	t.is(Boolean(onDev?.pillar), Boolean(onArc?.pillar), 'both read as Custodians');
	t.is(onDev?.kind, onArc?.kind, 'and under the same kind, because kind is not what decides this');
});

test('kind is only ever whether this install calls the entity its own', async function (t) {
	const users = await held(t);
	const other = await users.createArc();

	t.is(users.kindOf(users.dev), 'Dev', 'the identity this install holds reads as a Dev');
	t.is(users.kindOf(other), 'Arc', 'and every other entity reads as an Arc');
	t.absent(users.isArc(users.dev), 'so isArc is a question about whose it is');
	t.ok(users.isArc(other), 'not about what it is made of');
});

test('an entity seated in the Dev shows up as the enclosure the Bench draws', async function (t) {
	const users = await held(t);
	const inner = await users.createArc();
	await seatIn(users, users.dev, inner);

	const pool = await users.podPool(users.dev);
	const seated = pool.find((one) => one.id === z32.encode(inner.id));
	t.ok(seated, 'the pool the Bench reads carries it');
	t.ok(seated.pillar, 'as a Pillar of the Dev');

	const back = await users.podPool(inner);
	t.ok(
		back.some((one) => one.id === z32.encode(users.dev.id) && one.pillar),
		'and the holding is mutual, because founding it already seated the Dev in it'
	);
});

test('a Dev holding entities answers the same questions an Arc does', async function (t) {
	const users = await held(t);
	const dev = users.dev;
	const member = await users.createArc();
	const heir = await users.createArc();
	await seatIn(users, dev, member);

	await users.setFieldOn(dev, z32.encode(member.id), 'successor', z32.encode(heir.id));
	const wills = await users.willsIn(dev);
	t.is(
		wills[z32.encode(member.id)],
		z32.encode(heir.id),
		'wills are read off a Dev, not only an Arc'
	);

	const said = await users.attestSuccession(dev, z32.encode(member.id), z32.encode(heir.id)).then(
		(out) => out,
		(err) => err
	);
	t.absent(
		/only an Arc/.test(said.message ?? ''),
		'and a Dev is not refused the attestation for being a Dev: ' + (said.message ?? 'allowed')
	);
});

test('a successor override held on the Dev is listed with the rest', async function (t) {
	const users = await held(t);
	const heir = await users.createArc();
	const mine = z32.encode(users.dev.id);

	await users.setSuccessor(users.dev, z32.encode(heir.id), { arc: mine });
	const rows = await users.successorsPerArc(await users.createArc());
	t.ok(
		rows.some((row) => row.arc === mine),
		'the Dev appears among the entities a successor can be set per'
	);
});

test('an entity founded elsewhere and then seated is held one way only', async function (t) {
	const users = await held(t);
	const outer = await users.createArc();
	const inner = await users.createArc();
	await seatIn(users, outer, inner);

	t.ok(
		(await users.podPool(outer)).some((one) => one.id === z32.encode(inner.id) && one.pillar),
		'the pool of the one it went into carries it, so a pool lists who sits inside'
	);
	t.absent(
		(await users.podPool(inner)).some((one) => one.id === z32.encode(outer.id) && one.pillar),
		'and nothing runs back, so the enclosure is read from the pool of the one outside'
	);
});
