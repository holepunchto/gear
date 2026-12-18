// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import z32 from 'z32';
import Entity from 'hyperentity';
import UserService from './service.js';

async function machine(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const keyPair = await store.createKeyPair('gip');
	return { store, keyPair };
}

function serviceFor(t, machine, swarm) {
	const users = new UserService(machine.store, { swarm, keyPair: machine.keyPair });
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
	return {
		forHost: { connections: [{ remotePublicKey: b.keyPair.publicKey }] },
		forGuest: { connections: [{ remotePublicKey: a.keyPair.publicKey }] }
	};
}

test('a Dev joins an Arc from an invite link, with nothing handed over after it', async function (t) {
	const hostBox = await machine(t);
	const guestBox = await machine(t);
	const seen = wire(t, hostBox, guestBox);

	const host = serviceFor(t, hostBox, seen.forHost);
	await host.ready();
	const guest = serviceFor(t, guestBox, seen.forGuest);
	await guest.ready();

	await host.createDev();
	const arc = await host.createArc();
	await guest.createDev();

	t.alike(await host.guests(arc), [], 'nobody is waiting before an invite is used');

	const link = host.inviteLink(arc);
	t.ok(link, 'the Arc hands out an invite link');

	await guest.knock(link, { label: 'laptop' });

	const waiting = await host.guests(arc);
	t.is(waiting.length, 1, 'the Arc sees the knock');
	t.is(waiting[0].label, 'laptop', 'with what the guest said about itself');

	const first = await host.admitGuest(arc, waiting[0].id);
	t.is(first.state, 'awaiting-guest', 'the Arc enlists, then waits on the guest to answer');

	const answered = await guest.acceptInvites();
	t.is(answered.length, 1, 'the guest finds the enlistment addressed to it and answers');

	const seated = await host.admitGuest(arc, waiting[0].id);
	t.is(seated.state, 'member', 'and the Arc seats it');

	await arc.update();
	t.ok(await host.seatedIn(arc, guest.dev.id), 'the Dev is on the roster the Arc governs by');
	t.alike(await host.guests(arc), [], 'and is no longer waiting in the lobby');

	const pod = await host.system.pod(
		arc,
		'p',
		[
			{ id: host.dev.id, weight: 1 },
			{ id: guest.dev.id, weight: 1 }
		],
		2
	);
	t.ok(pod, 'so a Pod can name it, which is the whole point of seating one');
});

test('the install that joined holds the Arc, with nothing handed to it after', async function (t) {
	t.timeout(120000);
	const hostBox = await machine(t);
	const guestBox = await machine(t);
	const seen = wire(t, hostBox, guestBox);

	const host = serviceFor(t, hostBox, seen.forHost);
	await host.ready();
	const guest = serviceFor(t, guestBox, seen.forGuest);
	await guest.ready();

	await host.createDev();
	const arc = await host.createArc();
	await guest.createDev();

	await guest.knock(host.inviteLink(arc), { label: 'laptop' });
	const [waiting] = await host.guests(arc);
	await host.admitGuest(arc, waiting.id);
	await guest.acceptInvites();
	const seated = await host.admitGuest(arc, waiting.id);
	t.is(seated.state, 'member', 'the Arc seats the Dev that knocked');

	t.is(guest.arcs.size, 0, 'the Arc is not open on the guest the moment it is seated');
	t.ok(
		(await guest.system.entities('arc')).some((row) => b4a.equals(row.id, arc.id)),
		'but the install already knows it is one of its own'
	);

	await guest.reopen();
	t.ok(guest.held(z32.encode(arc.id)), 'and opens it once the keys are there');
	t.is(guest.unopened.length, 0, 'with nothing left unreachable');
});

test('admitting somebody who never knocked is refused', async function (t) {
	const hostBox = await machine(t);
	const host = serviceFor(t, hostBox, { connections: [] });
	await host.ready();

	await host.createDev();
	const arc = await host.createArc();

	await t.exception(() => host.admitGuest(arc, 'nobody'), /nobody is waiting/);
});

test('knocking needs an account', async function (t) {
	const box = await machine(t);
	const users = serviceFor(t, box, { connections: [] });
	await users.ready();

	await t.exception(() => users.knock('abc'), /needs an account/);
});

test('an Arc removes a member, and the roster it governs by says so', async function (t) {
	t.timeout(120000);
	const hostBox = await machine(t);
	const guestBox = await machine(t);
	const seen = wire(t, hostBox, guestBox);

	const host = serviceFor(t, hostBox, seen.forHost);
	await host.ready();
	const guest = serviceFor(t, guestBox, seen.forGuest);
	await guest.ready();

	await host.createDev();
	const arc = await host.createArc();
	await guest.createDev();

	await guest.knock(host.inviteLink(arc), { label: 'laptop' });
	const [waiting] = await host.guests(arc);
	await host.admitGuest(arc, waiting.id);
	await guest.acceptInvites();
	await host.admitGuest(arc, waiting.id);
	t.ok(await host.seatedIn(arc, guest.dev.id), 'the Dev is on the roster to begin with');

	const out = await host.removeMember(arc, z32.encode(guest.dev.id));
	t.ok(out.removed, 'the removal is reported from the roster, not the commit');
	t.absent(await host.seatedIn(arc, guest.dev.id), 'and the roster no longer carries it');
});

test('a Dev leaves an Arc, and the install stops holding it', async function (t) {
	t.timeout(120000);
	const hostBox = await machine(t);
	const guestBox = await machine(t);
	const seen = wire(t, hostBox, guestBox);

	const host = serviceFor(t, hostBox, seen.forHost);
	await host.ready();
	const guest = serviceFor(t, guestBox, seen.forGuest);
	await guest.ready();

	await host.createDev();
	const arc = await host.createArc();
	await guest.createDev();

	await guest.knock(host.inviteLink(arc), { label: 'laptop' });
	const [waiting] = await host.guests(arc);
	await host.admitGuest(arc, waiting.id);
	await guest.acceptInvites();
	await host.admitGuest(arc, waiting.id);

	await guest.reopen();
	const key = z32.encode(Entity.founderPkOf(arc.genesisBytes));
	t.ok(guest.held(key), 'the Arc it joined is held on the second install');

	const out = await guest.leaveArc(guest.held(key));
	t.ok(out.left, 'leaving reports it left');
	t.is(out.arc, key, 'naming the Arc it left');
	t.absent(guest.held(key), 'the install no longer holds it');
	t.absent(
		guest.list().some((one) => z32.encode(one.id) === z32.encode(arc.id)),
		'and it is gone from what the install lists'
	);
});
