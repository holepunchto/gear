import Corestore from 'corestore';
import { mkdtempSync } from 'fs';
import { tmpdir, homedir } from 'os';
import { join } from 'path';
import UserService from '../src/lib/server/users/service.js';
import { repo } from '../src/lib/server/users/git-fixtures.js';

const DIR = process.env.GEAR_STORAGE ?? join(homedir(), '.gip');
const POD = 'platform';

const HELD = [
	{ name: 'gear', ref: 'refs/heads/main', seed: 'one' },
	{ name: 'gear', ref: 'refs/tags/v2.1.0', seed: 'two' },
	{ name: 'gear', ref: 'refs/heads/next', seed: 'three' },
	{ name: 'pear', ref: 'refs/heads/main', seed: 'four' },
	{ name: 'pear', ref: 'refs/tags/v1.4.2', seed: 'five' },
	{ name: 'autobase', ref: 'refs/heads/main', seed: 'six' },
	{ name: 'hyperbee', ref: 'refs/heads/main', seed: 'seven' }
];

const RELEASES = 2;

function tmp() {
	return mkdtempSync(join(tmpdir(), 'gear-seed-'));
}

function join2(a, b) {
	const left = a.replicate(true);
	const right = b.replicate(false);
	left.pipe(right).pipe(left);
	return () => {
		left.destroy();
		right.destroy();
	};
}

async function aside(connections = []) {
	const store = new Corestore(tmp());
	await store.ready();
	const keyPair = await store.createKeyPair('gip');
	const users = new UserService(store, { keyPair, swarm: { connections } });
	await users.ready();
	await users.createDev();
	return { store, users, keyPair };
}

async function main() {
	console.log('store: ' + DIR);
	const store = new Corestore(DIR);
	await store.ready();

	const keyPair = await store.createKeyPair('gip');
	const connections = [];
	const users = new UserService(store, { keyPair, swarm: { connections } });
	await users.ready();

	if (!users.joined) {
		console.log('made a Dev, recovery phrase: ' + (await users.createDev()));
	} else {
		console.log('using the Dev already here');
	}

	let arc = users.arcList()[0];
	if (!arc) {
		arc = await users.createArc();
		console.log('made an Arc');
	}

	const shut = [];

	const member = await aside();
	shut.push(join2(store, member.store));
	if (!arc.commissionFor(POD)) {
		await users.system.enrol(arc, member.users.dev);
		const pod = await users.system.pod(
			arc,
			POD,
			[
				{ id: users.dev.id, weight: 1 },
				{ id: member.users.dev.id, weight: 1 }
			],
			2
		);
		console.log('made the ' + POD + ' Pod, needing ' + pod.bar + ' approvals');
	}

	const open = [];
	for (const want of HELD) {
		const held = await users.repo(want.name, { arc, pod: POD });
		open.push(held);
		const fixture = repo(want.seed);
		try {
			await held.remote.pushRef(want.ref, fixture.commit.oid, fixture.objects);
			console.log('  landed ' + want.name + ' ' + want.ref + ' (no row)');
		} catch (err) {
			if (err.code !== 'CHANGE_HELD') throw err;
			console.log('  held ' + want.name + ' ' + want.ref);
		}
	}

	const inbox = await users.inboxFor(arc);
	const rows = await inbox.all();
	for (const row of rows.slice(0, RELEASES)) {
		await inbox.mark(row.repo, row.id, 'landed');
		console.log('  marked ' + row.repo + ' landed, so it wants a countersign');
	}

	const guests = [];
	for (const label of ['dmc', 'mafintosh', 'chm-diederik']) {
		const caller = await aside();
		guests.push(caller);
		shut.push(join2(store, caller.store));
		await caller.users.dev.enterLobby(arc.genesisBytes).catch(() => {});
		await caller.users.lobby().announce(caller.users.dev, { label });
		connections.push({ remotePublicKey: caller.users.keyPair.publicKey });
		console.log('  ' + label + ' is at the door (live only)');
	}

	const hosts = [];
	for (const name of ['holepunch', 'keet']) {
		const host = await aside([{ remotePublicKey: keyPair.publicKey }]);
		hosts.push(host);
		shut.push(join2(store, host.store));
		try {
			const theirs = await host.users.createArc();
			await users.knock(host.users.inviteLink(theirs), { label: 'this machine' });
			const knocks = await host.users.guests(theirs);
			if (!knocks.length) throw new Error('the knock did not reach ' + name);
			const step = await host.users.admitGuest(theirs, knocks[0].id);
			console.log('  ' + name + ' admitted this Dev (' + step.state + ')');
		} catch (err) {
			console.log('  invite from ' + name + ' failed: ' + err.message);
		}
	}

	await users.dev.update().catch(() => {});

	const slate = await users.slate();
	console.log('\nSlate holds ' + slate.length + ':');
	for (const row of slate) {
		console.log('  [' + row.kind + '] ' + row.says + '  ' + row.approvals + '/' + row.needs);
	}
	console.log(
		'\nWhat survives this script: invites and changes, because both are rows on a' +
			'\nbase. Knocks do not — a knock is read off a live connection, so the three' +
			'\nabove exist only while this process holds them. Safety rows need tombstones.'
	);

	for (const held of open) {
		await held.remote.close().catch(() => {});
		await held.base.close().catch(() => {});
	}
	for (const stop of shut) stop();
	for (const side of [member, ...guests, ...hosts]) {
		await side.users.close().catch(() => {});
		await side.store.close().catch(() => {});
	}
	await users.close().catch(() => {});
	await store.close().catch(() => {});
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});
