// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import z32 from 'z32';
import UserService from './service.js';
import { PASSWORD, signingBlob } from './key-fixtures.js';

async function held(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const keyPair = await store.createKeyPair('gip');
	const users = new UserService(store, { keyPair, swarm: { connections: [] } });
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();

	await users.createDev();
	const arc = await users.createArc();
	return { store, users, arc };
}

test('a seat is one of the account signing keys, not whatever this machine holds', async function (t) {
	const { users, arc } = await held(t);

	const stray = z32.encode(b4a.alloc(32, 7));
	await t.exception(() => users.registerSeat(arc, stray), /one of this account signing keys/);

	const made = await users.addSigningKey('platform', signingBlob(0));
	const result = await users.registerSeat(arc, made.publicKey);
	t.ok(result, 'a key the account holds is accepted');

	const seat = await users.seatFor(arc);
	t.ok(seat, 'the Arc records a seat for this Dev');
	t.is(z32.encode(seat), made.publicKey, 'and it is the account key, not a per-machine one');
});

test('registering again moves the seat to the replacement key', async function (t) {
	const { users, arc } = await held(t);

	const first = await users.addSigningKey('old', signingBlob(0));
	await users.registerSeat(arc, first.publicKey);

	const second = await users.addSigningKey('new', signingBlob(1));
	await users.registerSeat(arc, second.publicKey);

	const seat = await users.seatFor(arc);
	t.is(z32.encode(seat), second.publicKey, 'the seat points at the replacement');

	const keys = await users.signingKeys();
	t.is(keys.length, 2, 'and the account still holds both keys');
});

test('signing keys need an account', async function (t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();

	t.alike(await users.signingKeys(), [], 'with no account there are no signing keys');
	await t.exception(() => users.createSigningKey('x', PASSWORD), /belong to an account/);
});
