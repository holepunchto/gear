// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import z32 from 'z32';
import Entity from 'hyperentity';
import gip from 'gip-remote';
import UserService from './service.js';
import { repo, blob, tree, commit, toObjects } from './git-fixtures.js';

const { Remote } = gip;

const POD = 'platform';
const NAME = 'gear';

async function service(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const svc = new UserService(store);
	await svc.ready();
	t.teardown(() => svc.close(), { order: -2 });

	return { store, svc };
}

async function arcWithPod(svc) {
	const arc = await svc.createArc();
	await svc.system.pod(arc, POD, [{ id: svc.dev.id, weight: 1 }], 1);
	return arc;
}

async function pushed(svc, arc, name = NAME) {
	const gated = await svc.repo(name, { entity: arc, pod: POD });
	const made = repo('one');
	await gated.remote.pushRef('refs/heads/main', made.commit.oid, made.objects);
	return gated;
}

test('an Arc that never touched the name claims nothing', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();
	const arc = await arcWithPod(svc);

	t.is(await svc.claimOf(arc, NAME), null, 'no record, so no claim');
	t.is(await svc.ownerOf(NAME), null, 'and no owner: unclaimed means the Dev holds it');
	t.is((await svc.resolve(NAME)).state, 'unknown', 'the name resolves to nothing');
});

test('the gated base is the private claim, written down before anything is published', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();
	const arc = await arcWithPod(svc);
	const gated = await pushed(svc, arc);

	t.is(await svc.claimOf(arc, NAME), 'gated', 'the grant records which Arc minted it');
	t.ok(b4a.equals((await svc.ownerOf(NAME)).id, arc.id), 'so ownership is read, not inferred');

	const seen = await svc.resolve(NAME);
	t.is(seen.state, 'private', 'a member resolves it privately');
	t.ok(b4a.equals(seen.key, gated.base.key), 'at the gated base, not a listing');
});

test('a listing is the public claim and outlives being delisted', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();
	const arc = await arcWithPod(svc);
	await pushed(svc, arc);

	const source = await svc.repo(NAME, {});
	await svc.publish(arc, NAME, source.base.key);
	t.is(await svc.claimOf(arc, NAME), 'listed', 'the row is the claim');

	await svc.unpublish(arc, NAME);
	t.is(await svc.claimOf(arc, NAME), 'listed', 'and delisting does not hand it back');
	t.ok(b4a.equals((await svc.ownerOf(NAME)).id, arc.id), 'the Arc still owns it');
});

test('two Arcs claiming one name is a conflict, not a race to pick from', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();
	const one = await arcWithPod(svc);
	const two = await arcWithPod(svc);

	await pushed(svc, one);
	await pushed(svc, two);

	const err = await svc.ownerOf(NAME).then(
		() => null,
		(e) => e
	);
	t.ok(err, 'it refuses to choose');
	t.is(err.code, 'OWNER_CONFLICT', 'as a named failure the screen can report');
	t.ok(/gated by 2/.test(err.message), 'saying how many, and how: ' + err.message);
});

test('a carry puts the refs it names into the core it is handed', async function (t) {
	const { store, svc } = await service(t);
	await svc.createDev();
	const arc = await arcWithPod(svc);
	await pushed(svc, arc);

	const plain = new Remote(store.namespace('plain/' + NAME), NAME);
	await plain.ready();
	t.teardown(() => plain.close(), { order: -3 });

	const out = await svc.carry(arc, NAME, { refs: ['refs/heads/main'], pod: POD, to: plain });
	t.is(out.refs.length, 1, 'the ref is carried');

	const refs = await plain.getAllRefs();
	t.ok(
		refs.some((one) => one.ref === 'refs/heads/main'),
		'into the core it was given, which a release key can sign'
	);
	t.ok(await plain.getObject(out.refs[0].oid), 'with the objects behind it');

	const err = await svc.carry(arc, NAME, { refs: ['refs/heads/main'], pod: POD }).then(
		() => null,
		(e) => e
	);
	t.ok(err, 'and a carry with nowhere to go is refused rather than guessing');
});

test('publishing lists the key it is handed, which is the release key', async function (t) {
	const { store, svc } = await service(t);
	await svc.createDev();
	const arc = await arcWithPod(svc);
	await pushed(svc, arc);

	const signed = new Remote(store.namespace('signed/' + NAME), NAME);
	await signed.ready();
	t.teardown(() => signed.close(), { order: -3 });

	await svc.publish(arc, NAME, signed.key);
	const live = await svc.visibility(arc, NAME);
	t.is(live.state, 'published', 'it reads as published');
	t.ok(b4a.equals(live.key, signed.key), 'at the key it was handed, not a repo of its own');
});

test('a release marks the landed changes its commits cover, and only those', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();
	const arc = await arcWithPod(svc);

	const gated = await svc.repo(NAME, { entity: arc, pod: POD });
	const one = repo('one');
	await gated.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	const two = repo('two');
	await gated.remote.pushRef('refs/heads/side', two.commit.oid, two.objects);

	const inbox = await svc.inboxFor(arc);
	const rows = await inbox.list(NAME);
	t.ok(
		rows.every((row) => row.phase === 'landed'),
		'the pushes landed on a one-seat Pod'
	);

	const oids = [];
	for (const row of rows) oids.push(svc.headOf((await inbox.get(NAME, row.id)).value));
	t.ok(oids.includes(one.commit.oid), 'a change is addressed by its own commit, not a ref tip');

	const mine = rows.filter((row, i) => oids[i] === one.commit.oid).map((row) => row.number);
	const released = await svc.markReleased(arc, NAME, new Set([one.commit.oid]));
	t.alike(released.sort(), mine.sort(), 'the release takes what its commits cover');

	const after = await inbox.list(NAME);
	const by = Object.fromEntries(after.map((row) => [row.number, row.phase]));
	t.ok(
		released.every((number) => by[number] === 'released'),
		'those are released'
	);
	t.ok(
		after.some((row) => row.phase === 'landed'),
		'and what the release does not reach is left landed'
	);

	t.alike(
		await svc.markReleased(arc, NAME, new Set([one.commit.oid])),
		[],
		'and it is not released twice'
	);
});

test('one entity and one name is one core, however the caller spells it', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();
	const arc = await arcWithPod(svc);

	const made = await svc.repo(NAME, { entity: arc, pod: POD });
	const again = await svc.repo(NAME, { entity: arc, pod: POD });
	t.ok(made === again, 'the same call hands back the same open repo');

	const one = repo('one');
	await made.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);

	const branches = await svc.branchesOf(arc, NAME);
	t.ok(
		branches.some((row) => row.name === 'main'),
		'what was pushed is what branchesOf sees'
	);

	t.is(
		svc.heldAt(arc, NAME, POD),
		svc.heldAt(arc, NAME, 'another'),
		'the Pod governing it does not move it'
	);
	t.not(svc.heldAt(arc, NAME, POD), svc.heldAt(svc.dev, NAME, POD), 'but the entity does');
});

test('a Dev holds a repo at its own address, not at a kind', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();

	const own = svc.pods(svc.dev).filter((pod) => !pod.builtIn)[0];
	t.ok(own, 'a Dev comes with a Pod of its own: ' + own?.name);

	const held = svc.heldAt(svc.dev, NAME);
	t.ok(held.includes(z32.encode(svc.dev.id)), 'addressed by the Dev id, like any other entity');
	t.absent(/^(dev|arc)\//.test(held), 'and the address says nothing about which it is');
});

test('a Dev holds its own repo, pushes to it and publishes it', async function (t) {
	const { store, svc } = await service(t);
	await svc.createDev();

	const holding = await svc.holdingOf(svc.dev, NAME);
	t.is(holding.pod, svc.defaultPod(svc.dev), 'a Dev holds through its own Pod, like any entity');
	t.is(
		svc.heldAt(svc.dev, NAME),
		'held/' + z32.encode(svc.dev.id) + '/' + NAME,
		'at an address naming the entity, not a kind'
	);

	const open = await svc.repo(NAME, holding);
	const one = repo('one');
	await open.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	t.alike(
		(await svc.branchesOf(svc.dev, NAME)).map((row) => row.name),
		['main'],
		'a push lands and the reader sees the same core'
	);

	const signed = new Remote(store.namespace('signed/' + NAME), NAME);
	await signed.ready();
	t.teardown(() => signed.close(), { order: -3 });

	await svc.carry(svc.dev, NAME, { refs: ['refs/heads/main'], to: signed });
	const out = await svc.publish(svc.dev, NAME, signed.key);
	t.ok(out.listed, 'a Dev lists on its own authority: ' + out.authority);

	const live = await svc.visibility(svc.dev, NAME);
	t.is(live.state, 'published', 'and it reads as published');
	t.ok(b4a.equals(live.key, signed.key), 'at the key it published');
	t.ok(svc.publicUrl(svc.dev, NAME).endsWith('/' + NAME), 'under git+pear://<dev>/' + NAME);
});

test('the public name holds the release, and nothing landed after it', async function (t) {
	const { store, svc } = await service(t);
	await svc.createDev();
	const holding = await svc.holdingOf(svc.dev, NAME);
	const open = await svc.repo(NAME, holding);

	const first = repo('one');
	await open.remote.pushRef('refs/heads/main', first.commit.oid, first.objects);
	await open.remote.pushRef('refs/tags/v1.0.0', first.commit.oid, first.objects);

	const signed = new Remote(store.namespace('signed/' + NAME), NAME);
	await signed.ready();
	t.teardown(() => signed.close(), { order: -3 });
	await svc.carry(svc.dev, NAME, { refs: ['refs/tags/v1.0.0'], to: signed });

	const after = blob('after the release');
	const top = tree([{ mode: '100644', name: 'after.txt', oid: after.oid }]);
	const next = commit({ tree: top.oid, parents: [first.commit.oid], message: 'unreleased' });
	await open.remote.pushRef('refs/heads/main', next.oid, toObjects([after, top, next]));

	await svc.publish(svc.dev, NAME, signed.key);

	const resolve = svc.resolver();
	const found = await resolve({
		key: Entity.founderPkOf(svc.dev.genesisBytes),
		name: NAME
	});
	t.ok(found && b4a.equals(found.key, signed.key), 'the name resolves to the key that was signed');

	const refs = await signed.getAllRefs();
	t.ok(
		refs.some((one) => one.ref === 'refs/tags/v1.0.0'),
		'the release is there'
	);
	t.ok(await signed.getObject(first.commit.oid), 'with the commit it tagged');
	t.absent(await signed.getObject(next.oid), 'and the commit that landed after it is not');

	const trunk = await open.remote.getAllRefs();
	t.is(
		trunk.find((one) => one.ref === 'refs/heads/main')?.oid,
		next.oid,
		'while the trunk you work on has moved on'
	);
});

test('a carried release lands branch-first, so the signed length holds all of it', async function (t) {
	const { store, svc } = await service(t);
	await svc.createDev();
	const holding = await svc.holdingOf(svc.dev, NAME);
	const open = await svc.repo(NAME, holding);

	const first = repo('one');
	await open.remote.pushRef('refs/heads/main', first.commit.oid, first.objects);
	await open.remote.setHead('main');

	const after = blob('after the release');
	const top = tree([{ mode: '100644', name: 'after.txt', oid: after.oid }]);
	const next = commit({ tree: top.oid, parents: [first.commit.oid], message: 'unreleased' });
	await open.remote.pushRef('refs/heads/main', next.oid, toObjects([after, top, next]));
	await open.remote.pushRef('refs/tags/v1.0.0', first.commit.oid, first.objects);

	const signed = new Remote(store.namespace('signed/' + NAME), NAME);
	await signed.ready();
	t.teardown(() => signed.close(), { order: -3 });

	const out = await svc.carryRelease(svc.dev, NAME, { tag: 'v1.0.0', to: signed });
	t.alike(
		out.refs.map((one) => one.ref),
		['refs/heads/main', 'refs/tags/v1.0.0'],
		'the branch goes first and the tag last'
	);

	t.is(await signed.getHead(), 'main', 'the public core has a head to clone');
	const refs = await signed.getAllRefs();
	t.is(
		refs.find((one) => one.ref === 'refs/heads/main')?.oid,
		first.commit.oid,
		'pointed at the released commit, not the trunk ahead of it'
	);
	t.ok(await signed.getObject(first.commit.oid), 'with the release in it');
	t.absent(await signed.getObject(next.oid), 'and nothing that landed after it');
});

test('a listing short of its Pod waits on the Slate rather than failing', async function (t) {
	const { store, svc } = await service(t);
	await svc.createDev();
	const arc = await svc.createArc();

	const aside = new Corestore(await t.tmp());
	await aside.ready();
	t.teardown(() => aside.close(), { order: -2 });
	const side = new UserService(aside);
	t.teardown(() => side.close(), { order: -1 });
	await side.ready();
	await side.createDev();

	const seated = await svc.system.enrol(arc, side.dev);
	t.ok(seated.admitted, 'a second Dev is seated');
	await svc.system.pod(
		arc,
		POD,
		[
			{ id: svc.dev.id, weight: 1 },
			{ id: side.dev.id, weight: 1 }
		],
		2
	);
	await svc.setReleasePod(arc, NAME, POD);

	const signed = new Remote(store.namespace('signed/' + NAME), NAME);
	await signed.ready();
	t.teardown(() => signed.close(), { order: -3 });

	const out = await svc.publish(arc, NAME, signed.key);
	t.absent(out.listed, 'one seat is not enough to make it public');
	t.is(out.bar, 2, 'it says what it wants');
	t.is((await svc.visibility(arc, NAME)).state, 'unpublished', 'and nothing is listed yet');

	const waiting = await svc.pendingListing(arc, NAME);
	t.ok(waiting, 'the listing is held, not lost');
	t.is(waiting.repo, NAME, 'and says which repo it would publish');

	const onSlate = (await svc.slate()).filter((row) => row.id.startsWith('listing/'));
	t.is(onSlate.length, 1, 'it is on the Slate to be countersigned');
	t.is(onSlate[0].says, 'Publish ' + NAME, 'saying what it does');
	t.is(onSlate[0].needs, 2, 'with the bar it has to meet');

	const again = await svc.advanceListing(arc, waiting.id);
	t.absent(again.listed, 'the seat that proposed it cannot also be the second');
	t.ok(await svc.pendingListing(arc, NAME), 'so it stays waiting for the other one');
	t.is((await svc.visibility(arc, NAME)).state, 'unpublished', 'and nothing went public');

	await svc.deny(onSlate[0].id);
	t.absent(await svc.pendingListing(arc, NAME), 'denying it drops the proposal');
	t.absent(
		(await svc.slate()).some((row) => row.id.startsWith('listing/')),
		'and it stays off the Slate'
	);
});

test('a Dev reviews its own work against the machines it holds', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();

	const holding = await svc.holdingOf(svc.dev, NAME);
	const open = await svc.repo(NAME, holding);
	const one = repo('one');
	await open.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);

	const made = await svc.askChange(svc.dev, NAME, 'something to do');
	const sent = await svc.askReview(svc.dev, NAME, made.id, '');

	t.is(sent.pod, svc.defaultPod(svc.dev), 'the review is held by the Pod the Dev governs with');
	t.is(sent.bar, 1, 'at the bar one machine meets');

	const rows = await (await svc.inboxFor(svc.dev)).list(NAME);
	t.ok(
		rows.some((row) => row.id === made.id && row.phase === 'review'),
		'and the change is the one sitting at review'
	);
});

test('a repo its own entity delisted reads as delisted, not as private', async function (t) {
	const { store, svc } = await service(t);
	await svc.createDev();
	const arc = await arcWithPod(svc);
	await pushed(svc, arc);

	t.is((await svc.resolve(NAME)).state, 'private', 'held and unlisted is private');

	const signed = new Remote(store.namespace('signed/' + NAME), NAME);
	await signed.ready();
	t.teardown(() => signed.close(), { order: -3 });

	await svc.publish(arc, NAME, signed.key);
	const open = await svc.resolve(NAME);
	t.is(open.state, 'public', 'published reads public even to a member');
	t.ok(b4a.equals(open.key, signed.key), 'at the listed key');

	await svc.unpublish(arc, NAME);
	t.is((await svc.resolve(NAME)).state, 'delisted', 'and delisting is its own answer');
	t.is((await svc.resolve(NAME)).key, null, 'with no key handed out');
});
