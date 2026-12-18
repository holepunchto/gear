// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import UserService from './service.js';
import { signingBlob, PASSWORD } from './key-fixtures.js';

async function held(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	await users.ready();
	await users.createDev();
	const done = async () => {
		await users.close().catch(() => {});
		await store.close().catch(() => {});
	};
	return { users, done };
}

test('a key the Dev carries is found by name and decrypted', async function (t) {
	const { users, done } = await held(t);
	const added = await users.addSigningKey('platform', signingBlob(0));
	t.ok(added.publicKey, 'the Dev carries it');

	await t.exception(
		() => users.signRelease('platform', b4a.alloc(64, 7), PASSWORD),
		/signing request/i
	);
	await done();
});

test('nothing is signed without a password', async function (t) {
	const { users, done } = await held(t);
	await users.addSigningKey('platform', signingBlob(0));
	await t.exception(() => users.signRelease('platform', b4a.alloc(64, 7), ''), /.+/);
	await t.exception(() => users.signRelease('platform', b4a.alloc(64, 7), 'wrong'), /.+/);
	await done();
});

test('a key the Dev does not carry is refused by name', async function (t) {
	const { users, done } = await held(t);
	await t.exception(
		() => users.signRelease('nothing', b4a.alloc(64, 7), PASSWORD),
		/no signing key called nothing/
	);
	await done();
});

test('signing needs a Dev', async function (t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	await users.ready();
	await t.exception(
		() => users.signRelease('platform', b4a.alloc(64), PASSWORD),
		/needs an account/
	);
	await users.close().catch(() => {});
	await store.close().catch(() => {});
});
