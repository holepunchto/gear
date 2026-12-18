// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import z32 from 'z32';
import UserService from './service.js';

async function machine(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });
	return { store, keyPair: await store.createKeyPair('gip') };
}

function serviceFor(t, box) {
	const users = new UserService(box.store, { keyPair: box.keyPair, swarm: { connections: [] } });
	t.teardown(() => users.close(), { order: -2 });
	return users;
}

function wire(t, a, b) {
	const one = a.store.replicate(true);
	const two = b.store.replicate(false);
	one.pipe(two).pipe(one);
	t.teardown(() => {
		one.destroy();
		two.destroy();
	});
}

test('a fresh account has exactly this machine as a device', async function (t) {
	const box = await machine(t);
	const users = serviceFor(t, box);
	await users.ready();
	await users.createDev();

	const devices = await users.devices();
	t.is(devices.length, 1, 'one device');
	t.ok(devices[0].here, 'and it is this machine');
	t.absent(devices[0].revoked, 'not revoked');
});

test('a second machine pairs into the same account', async function (t) {
	const firstBox = await machine(t);
	const secondBox = await machine(t);

	const first = serviceFor(t, firstBox);
	await first.ready();
	const mnemonic = await first.createDev();
	const id = b4a.from(first.dev.id);

	const second = serviceFor(t, secondBox);
	await second.ready();
	const joined = await second.recover(mnemonic);
	wire(t, firstBox, secondBox);
	t.ok(joined, 'the second machine opens the same account from the phrase');
	t.ok(b4a.equals(second.dev.id, id), 'with the same identity');

	const request = await second.deviceRequest();
	t.ok(request, 'the new machine states itself once');

	const paired = await first.pairDevice(request);
	t.ok(paired.paired, 'and the machine already in the account takes it in');

	const devices = await first.devices();
	t.is(devices.length, 2, 'the account now has two devices');
	t.is(devices.filter((d) => d.here).length, 1, 'one of which is this machine');
});

test('a device is removed, but never by itself', async function (t) {
	const firstBox = await machine(t);
	const secondBox = await machine(t);

	const first = serviceFor(t, firstBox);
	await first.ready();
	const mnemonic = await first.createDev();

	const second = serviceFor(t, secondBox);
	await second.ready();
	await second.recover(mnemonic);
	wire(t, firstBox, secondBox);
	await first.pairDevice(await second.deviceRequest());

	const mine = z32.encode(first.dev.signer.publicKey);
	await t.exception(() => first.unpairDevice(mine), /cannot remove itself/);

	const theirs = (await first.devices()).find((d) => !d.here);
	t.ok(theirs && theirs.id, 'the other device is addressable');

	await first.unpairDevice(theirs.id);
	const left = await first.devices();
	t.is(left.filter((d) => !d.revoked).length, 1, 'only this machine is left');
});

test('pairing refuses anything that is not a request', async function (t) {
	const box = await machine(t);
	const users = serviceFor(t, box);
	await users.ready();
	await users.createDev();

	await t.exception(() => users.pairDevice(''), /required/);
	await t.exception(() => users.pairDevice('not-a-request'), /not a pairing request/);
});
