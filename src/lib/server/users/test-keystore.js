// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import z32 from 'z32';
import UserSystem from './index.js';
import devKeystore, { publicKeyOf } from './keystore.js';
import { PASSWORD, signingBlob } from './key-fixtures.js';

async function holder(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	const system = new UserSystem(store);
	await system.ready();
	t.teardown(() => system.close(), { order: -1 });
	t.teardown(() => store.close(), { order: -2 });

	const { dev, mnemonic } = await system.createDev();
	t.teardown(() => dev.close(), { order: 0 });

	return { store, system, dev, mnemonic };
}

test('a signing key created for a Dev is listed by its public key', async function (t) {
	const { store, dev } = await holder(t);

	const keys = await devKeystore(store.namespace('dev-keys'), dev);
	t.teardown(() => keys.close(), { order: -3 });

	t.alike(await keys.keys(), [], 'a new Dev holds no signing keys');

	const made = await keys.add('platform', signingBlob(0));
	t.ok(made.publicKey, 'adding one reports its public key');

	const listed = await keys.keys();
	t.is(listed.length, 1, 'and it is the one key the Dev holds');
	t.is(listed[0].name, 'platform', 'under the name it was given');
	t.is(listed[0].publicKey, made.publicKey, 'with the same public key');
});

test('an existing pear multisig key is carried into a Dev unchanged', async function (t) {
	const { store, dev } = await holder(t);

	const keys = await devKeystore(store.namespace('dev-keys'), dev);
	t.teardown(() => keys.close(), { order: -3 });

	const blob = signingBlob(0);
	const added = await keys.add('mine', blob);

	t.is(
		added.publicKey,
		z32.encode(publicKeyOf(blob)),
		'the key keeps the public key it already had'
	);
	t.alike(await keys.blobFor('mine'), blob, 'and the encrypted bytes are stored verbatim');
});

test('a Dev keystore reopens holding the keys it was given', async function (t) {
	const { store, dev } = await holder(t);

	const here = await devKeystore(store.namespace('dev-keys'), dev);
	const made = await here.add('platform', signingBlob(1));
	const blob = await here.blobFor('platform');
	const held = here.key;
	await here.close();

	const again = await devKeystore(store.namespace('dev-keys'), dev);
	t.teardown(() => again.close(), { order: -3 });

	t.ok(b4a.equals(again.key, held), 'the keystore is the same base on reopen');
	t.alike(await again.blobFor('platform'), blob, 'holding the same encrypted bytes');

	const listed = await again.keys();
	t.is(listed.length, 1, 'and exactly the keys it was given');
	t.is(listed[0].publicKey, made.publicKey, 'under the public key it was created with');
});

test('a key name is checked, and empty bytes are refused', async function (t) {
	const { store, dev } = await holder(t);

	const keys = await devKeystore(store.namespace('dev-keys'), dev);
	t.teardown(() => keys.close(), { order: -3 });

	await t.exception(() => keys.add('has spaces', b4a.alloc(8)), /letters, digits/);
	await t.exception(() => keys.add('fine', b4a.alloc(0)), /encrypted bytes/);
	await t.exception(() => keys.create('nopw', ''), /needs a password/);
});
