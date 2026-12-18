// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import Entity from 'hyperentity';
import b4a from 'b4a';
import UserSystem from './index.js';
import Lobby from './lobby.js';

async function machine(t, name) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	const system = new UserSystem(store);
	await system.ready();
	t.teardown(() => system.close(), { order: -1 });
	t.teardown(() => store.close(), { order: -2 });

	const keyPair = await store.createKeyPair('gip');
	return { name, store, system, keyPair };
}

function wire(t, a, b) {
	const one = a.store.replicate(true);
	const two = b.store.replicate(false);
	one.pipe(two).pipe(one);
	t.teardown(() => {
		one.destroy();
		two.destroy();
	});
	return {
		forHost: { connections: [{ remotePublicKey: b.keyPair.publicKey }] },
		forGuest: { connections: [{ remotePublicKey: a.keyPair.publicKey }] }
	};
}

test('an announce core is found from the device key alone', async function (t) {
	const here = await machine(t, 'here');

	const lobby = new Lobby(here.store, { keyPair: here.keyPair });
	t.teardown(() => lobby.close(), { order: -3 });

	const core = await lobby.core();
	t.ok(
		b4a.equals(core.key, Entity.writerCoreKeyFor(here.keyPair.publicKey)),
		'the core key is derivable from the public key a peer already sees'
	);
});

test('a Dev that knocks is seen by the Arc, with the signer an enlistment needs', async function (t) {
	const host = await machine(t, 'host');
	const guest = await machine(t, 'guest');

	const { dev: founder } = await host.system.createDev();
	t.teardown(() => founder.close(), { order: 0 });
	const arc = await host.system.createArc(founder);
	t.teardown(() => arc.close(), { order: 0 });

	const { dev: joiner } = await guest.system.createDev();
	t.teardown(() => joiner.close(), { order: 0 });

	const seen = wire(t, host, guest);

	const theirs = new Lobby(guest.store, { keyPair: guest.keyPair, swarm: seen.forGuest });
	t.teardown(() => theirs.close(), { order: -3 });
	await theirs.announce(joiner, { label: 'laptop' });

	const ours = new Lobby(host.store, { keyPair: host.keyPair, swarm: seen.forHost });
	t.teardown(() => ours.close(), { order: -4 });

	const guests = await ours.guests(arc);
	t.is(guests.length, 1, 'the Arc sees exactly one knock');
	t.ok(b4a.equals(guests[0].memberPk, joiner.id), 'and it is the Dev that knocked');
	t.ok(
		b4a.equals(guests[0].signerPk, joiner.signer.publicKey),
		'carrying the device signer that enlist seals to'
	);
	t.ok(guests[0].genesis && guests[0].genesis.byteLength, 'and the genesis to open it');
	t.is(guests[0].label, 'laptop', 'with whatever it said about itself');
});

test('an Arc does not see itself, nor anyone already a member', async function (t) {
	const host = await machine(t, 'host');

	const { dev: founder } = await host.system.createDev();
	t.teardown(() => founder.close(), { order: 0 });
	const arc = await host.system.createArc(founder);
	t.teardown(() => arc.close(), { order: 0 });

	const lobby = new Lobby(host.store, { keyPair: host.keyPair, swarm: { connections: [] } });
	t.teardown(() => lobby.close(), { order: -3 });

	await lobby.announce(arc, { label: 'the arc itself' });
	await lobby.announce(founder, { label: 'the founder' });

	const guests = await lobby.guests(arc);
	t.alike(guests, [], 'neither the Arc nor a seated member is a guest');
});

test('announcing twice does not double the knock', async function (t) {
	const here = await machine(t, 'here');
	const { dev } = await here.system.createDev();
	t.teardown(() => dev.close(), { order: 0 });

	const lobby = new Lobby(here.store, { keyPair: here.keyPair, swarm: { connections: [] } });
	t.teardown(() => lobby.close(), { order: -3 });

	await lobby.announce(dev, { label: 'one' });
	await lobby.announce(dev, { label: 'one' });

	const core = await lobby.core();
	t.is(core.length, 1, 'the same announcement is not appended twice');
});

test('with no swarm a lobby reports only what this machine announced', async function (t) {
	const here = await machine(t, 'here');
	const { dev } = await here.system.createDev();
	t.teardown(() => dev.close(), { order: 0 });
	const other = await here.system.createDev();
	t.teardown(() => other.dev.close(), { order: 0 });

	const lobby = new Lobby(here.store, { keyPair: here.keyPair });
	t.teardown(() => lobby.close(), { order: -3 });

	await lobby.announce(other.dev, { label: 'local' });

	const guests = await lobby.guests(dev);
	t.is(guests.length, 1, 'a lobby with no connections still reads its own core');
	t.ok(b4a.equals(guests[0].memberPk, other.dev.id), 'reporting the Dev held here');
});
