import Corestore from 'corestore';
import z32 from 'z32';
import Entity from 'hyperentity';
import UserService from '../../src/lib/server/users/service.js';
import UserSystem from '../../src/lib/server/users/index.js';
import { blob, tree, commit, toObjects } from '../../src/lib/server/users/git-fixtures.js';

export function twoCommits() {
	const a1 = blob('one\ntwo\nthree\n');
	const b1 = blob('going\n');
	const first = tree([
		{ mode: '100644', name: 'a.txt', oid: a1.oid },
		{ mode: '100644', name: 'b.txt', oid: b1.oid }
	]);
	const one = commit({ tree: first.oid, message: 'first', time: 1700000000 });

	const a2 = blob('one\nTWO\nthree\n');
	const c2 = blob('fresh\n');
	const second = tree([
		{ mode: '100644', name: 'a.txt', oid: a2.oid },
		{ mode: '100644', name: 'c.txt', oid: c2.oid }
	]);
	const two = commit({
		tree: second.oid,
		parents: [one.oid],
		message: 'second change',
		time: 1700000100
	});

	return {
		head: two,
		objects: toObjects([a1, b1, first, one, a2, c2, second, two]),
		parts: { a2, c2, second }
	};
}

export function sketchedOn(fixture) {
	const a3 = blob('one\nTWO\nthree\nfour\n');
	const top = tree([
		{ mode: '100644', name: 'a.txt', oid: a3.oid },
		{ mode: '100644', name: 'c.txt', oid: fixture.parts.c2.oid }
	]);
	const three = commit({
		tree: top.oid,
		parents: [fixture.head.oid],
		message: 'sketch work',
		time: 1700000200
	});
	return { head: three, objects: toObjects([a3, top, three]) };
}

export async function seedArc(t, dir) {
	const store = new Corestore(dir);
	await store.ready();
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	await users.ready();
	await users.createDev();
	const arc = await users.createArc();

	const out = {
		dev: z32.encode(users.dev.id),
		arc: z32.encode(arc.id),
		key: z32.encode(Entity.founderPkOf(arc.genesisBytes)),
		pods: users.pods(arc).map((pod) => pod.name)
	};

	await users.close().catch(() => {});
	await store.close().catch(() => {});
	return out;
}

export async function seedManyArcs(t, dir, howMany = 9) {
	const store = new Corestore(dir);
	await store.ready();
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	await users.ready();
	await users.createDev();

	const arcs = [];
	for (let i = 0; i < howMany; i++) {
		const arc = await users.createArc();
		await users.setEntityName(arc, 'Arc ' + String.fromCharCode(65 + i)).catch(() => null);
		arcs.push(z32.encode(Entity.founderPkOf(arc.genesisBytes)));
	}

	const out = { dev: z32.encode(users.dev.id), arcs };
	await users.close().catch(() => {});
	await store.close().catch(() => {});
	return out;
}

export async function seedLibraryRepo(t, dir, { repo = 'gear' } = {}) {
	const { GipLocalDB } = await import('gip-transport');
	const db = new GipLocalDB({ dir });
	await db.ready();

	const remote = await db.createRemote(repo);
	const fixture = twoCommits();
	await remote.pushRef('refs/heads/main', fixture.head.oid, fixture.objects);
	await remote.setHead('main');
	await remote.pushRef('refs/heads/side', fixture.head.oid, fixture.objects);

	await db.close().catch(() => {});
	return { repo, fixture };
}

export async function seedPushedRepo(t, dir, { repo = 'gear' } = {}) {
	await seedLibraryRepo(t, dir, { repo });
	const store = new Corestore(dir);
	await store.ready();
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	await users.ready();
	await users.createDev();
	const arc = await users.createArc();
	await users.system.pod(arc, 'p', [{ id: users.dev.id, weight: 1 }], 1);

	const open = await users.repo(repo, { entity: arc, pod: 'p' });
	const fixture = twoCommits();
	await open.remote.pushRef('refs/heads/main', fixture.head.oid, fixture.objects).catch(() => null);
	await open.remote.setHead('main').catch(() => null);
	await open.remote.pushRef('refs/heads/side', fixture.head.oid, fixture.objects).catch(() => null);

	const work = sketchedOn(fixture);
	await open.remote.pushRef('refs/heads/work', work.head.oid, work.objects).catch(() => null);

	const key = z32.encode(Entity.founderPkOf(arc.genesisBytes));
	await users.close().catch(() => {});
	await store.close().catch(() => {});
	return { arc: key, repo, fixture, work };
}

export async function seedHeldChange(t, dir, { repo = 'gear' } = {}) {
	await seedLibraryRepo(t, dir, { repo });
	const store = new Corestore(dir);
	await store.ready();
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	await users.ready();
	await users.createDev();
	const arc = await users.createArc();

	const aside = new Corestore(await t.tmp());
	await aside.ready();
	const side = new UserService(aside, { keyPair: await aside.createKeyPair('gip') });
	await side.ready();
	await side.createDev();
	await users.system.enrol(arc, side.dev);
	await users.system.pod(
		arc,
		'p',
		[
			{ id: users.dev.id, weight: 1 },
			{ id: side.dev.id, weight: 1 }
		],
		2
	);

	const open = await users.repo(repo, { entity: arc, pod: 'p' });
	const fixture = twoCommits();
	await open.remote.pushRef('refs/heads/main', fixture.head.oid, fixture.objects).catch(() => null);

	const inbox = await users.inboxFor(arc);
	const [row] = await inbox.all();
	const key = z32.encode(Entity.founderPkOf(arc.genesisBytes));

	await side.close().catch(() => {});
	await aside.close().catch(() => {});
	await users.close().catch(() => {});
	await store.close().catch(() => {});

	return {
		arc: key,
		repo,
		change: row?.id ?? '',
		number: row?.number ?? 0,
		at: '/' + repo + '/change/' + (row?.number ?? 0),
		fixture
	};
}

export async function seedTwoSignerDirs(t, { repo = 'gear', fixture = null, work = null } = {}) {
	const made = fixture ?? twoCommits();
	const top = work ?? sketchedOn(made);

	const dirA = await t.tmp();
	const dirB = await t.tmp();
	const sa = new Corestore(dirA);
	const sb = new Corestore(dirB);
	await sa.ready();
	await sb.ready();

	const s1 = sa.replicate(true);
	const s2 = sb.replicate(false);
	s1.pipe(s2).pipe(s1);
	s1.on('error', () => {});
	s2.on('error', () => {});

	const keyA = await sa.createKeyPair('gip');
	const keyB = await sb.createKeyPair('gip');
	const a = new UserService(sa, {
		keyPair: keyA,
		swarm: { connections: [{ remotePublicKey: keyB.publicKey }] }
	});
	await a.ready();
	const b = new UserService(sb, {
		keyPair: keyB,
		swarm: { connections: [{ remotePublicKey: keyA.publicKey }] }
	});
	await b.ready();

	await a.createDev();
	await b.createDev();
	const arc = await a.createArc();

	await b.knock(a.inviteLink(arc), { label: 'the other machine' });
	const [guest] = await a.guests(arc);
	if (!guest) throw new Error('the second machine never reached the lobby');

	const enlisted = await a.admitGuest(arc, guest.id);
	if (enlisted.state !== 'awaiting-guest') {
		throw new Error('the Arc did not enlist the guest: ' + enlisted.state);
	}
	const answered = await b.acceptInvites();
	if (!answered.length) throw new Error('the second machine found no enlistment to answer');
	const seated = await a.admitGuest(arc, guest.id);
	if (seated.state !== 'member') {
		throw new Error('the second machine was not seated: ' + seated.state);
	}

	await arc.update();
	if (!(await arc.has(b.dev.id))) throw new Error('the second Dev is not a member of the Arc');

	await a.system.pod(
		arc,
		'p',
		[
			{ id: a.dev.id, weight: 1 },
			{ id: b.dev.id, weight: 1 }
		],
		2
	);

	const open = await a.repo(repo, { entity: arc, pod: 'p' });
	await open.remote.pushRef('refs/heads/main', made.head.oid, made.objects).catch(() => null);
	await open.remote.setHead('main').catch(() => {});
	await open.remote.pushRef('refs/heads/work', top.head.oid, top.objects).catch(() => null);

	const inbox = await a.inboxFor(arc);
	const [row] = await inbox.all();
	const key = z32.encode(Entity.founderPkOf(arc.genesisBytes));

	await a.close().catch(() => {});
	await b.close().catch(() => {});
	await sa.close().catch(() => {});
	await sb.close().catch(() => {});

	for (const [which, dir, arcs] of [
		['first', dirA, 1],
		['second', dirB, 1]
	]) {
		const store = new Corestore(dir);
		await store.ready();
		const system = new UserSystem(store);
		await system.ready();
		const devs = await system.entities('dev');
		const held = await system.entities('arc');
		await system.close().catch(() => {});
		await store.close().catch(() => {});
		if (!devs.length) throw new Error('the ' + which + ' store reopened without an identity');
		if (held.length < arcs) {
			throw new Error('the ' + which + ' store reopened holding no Arc');
		}
	}

	return {
		dirA,
		dirB,
		repo,
		arc: key,
		change: row?.id ?? '',
		number: row?.number ?? 0,
		fixture: made,
		work: top
	};
}

export async function seedTwoSigners(t, { repo = 'gear' } = {}) {
	const dirA = await t.tmp();
	const dirB = await t.tmp();
	const sa = new Corestore(dirA);
	const sb = new Corestore(dirB);
	await sa.ready();
	await sb.ready();

	const s1 = sa.replicate(true);
	const s2 = sb.replicate(false);
	s1.pipe(s2).pipe(s1);
	s1.on('error', () => {});
	s2.on('error', () => {});

	const a = new UserService(sa, { keyPair: await sa.createKeyPair('gip') });
	await a.ready();
	await a.createDev();
	const b = new UserService(sb, { keyPair: await sb.createKeyPair('gip') });
	await b.ready();
	await b.createDev();

	const arc = await a.createArc();
	await a.system.enrol(arc, b.dev);
	await a.system.pod(
		arc,
		'p',
		[
			{ id: a.dev.id, weight: 1 },
			{ id: b.dev.id, weight: 1 }
		],
		2
	);

	t.teardown(async () => {
		await a.close().catch(() => {});
		await b.close().catch(() => {});
		await sa.close().catch(() => {});
		await sb.close().catch(() => {});
	});

	const open = await a.repo(repo, { entity: arc, pod: 'p' });
	const second = async (id) => {
		const inbox = await a.inboxFor(arc);
		const row = await inbox.get(repo, id);
		await b.dev.publishVote(row.sealed, { groupId: arc.id });
		await new Promise((wake) => setTimeout(wake, 1500));
		await arc.update();
	};

	return { a, b, arc, repo, open, second, dirA, dirB, stores: { a: sa, b: sb } };
}
