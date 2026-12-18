// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import Entity from 'hyperentity';
import b4a from 'b4a';
import crypto from 'hypercore-crypto';
import z32 from 'z32';
import UserService from './service.js';
import { exportRefs, listRelease } from './publish.js';
import { baseIdFor } from './resolve.js';
import { repo } from './git-fixtures.js';
import { signingBlob } from './key-fixtures.js';
import gip from 'gip-remote';

const { Remote } = gip;
const POD = 'platform';
const NAME = 'gear';

async function service(t, opts) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const svc = new UserService(store, opts);
	await svc.ready();
	t.teardown(() => svc.close(), { order: -2 });

	return { store, svc };
}

test('a fresh install joins nothing: no Dev, no Arc, nothing opened', async function (t) {
	const { svc } = await service(t);

	t.absent(svc.joined, 'there is no identity until one is made');
	t.is(svc.dev, null, 'no Dev is opened');
	t.alike(svc.list(), [], 'and nothing held');
});

test('the resolver on a fresh install leaves every link alone', async function (t) {
	const { svc } = await service(t);
	const resolve = svc.resolver();

	const key = b4a.alloc(32, 7);
	t.is(await resolve({ key, name: NAME }), null, 'an ordinary repo link is untouched');
});

test('a key the install already knows is never probed as an Arc', async function (t) {
	const known = b4a.alloc(32, 9);
	let probed = false;

	const { svc } = await service(t, {
		known: async (key) => {
			probed = true;
			return b4a.equals(key, known);
		}
	});

	t.is(await svc.resolver()({ key: known, name: NAME }), null, 'it passes straight through');
	t.ok(probed, 'the known check ran, so an ordinary clone pays no entity probe');
});

test('a Dev and its Arcs are reopened on the next start', async function (t) {
	const { store, svc } = await service(t);

	const { dev } = await svc.system.createDev();
	const arc = await svc.system.createArc(dev);
	await svc.system.pod(arc, POD, [{ id: dev.id, weight: 1 }], 1);
	const founderPk = Entity.founderPkOf(arc.genesisBytes);
	await arc.close();
	await dev.close();

	const again = new UserService(store);
	await again.ready();
	t.teardown(() => again.close(), { order: -1 });

	t.ok(again.joined, 'the Dev comes back');
	t.is(again.list().filter((e) => again.isArc(e)).length, 1, 'and so does its Arc');
	t.ok(again.held(founderPk), 'addressed by the founder key the public URL carries');
});

test('a held Arc resolves its own published repo with no probe', async function (t) {
	const { store, svc } = await service(t);

	const { dev } = await svc.system.createDev();
	svc.dev = dev;
	const arc = await svc.track(await svc.system.createArc(dev));
	await svc.system.pod(arc, POD, [{ id: dev.id, weight: 1 }], 1);

	const gated = await svc.repo(NAME, { entity: arc, pod: POD });
	const one = repo('one');
	await gated.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);

	const released = new Remote(store.namespace('release/' + NAME), NAME);
	await released.ready();
	t.teardown(() => released.close(), { order: -3 });
	await exportRefs(gated.remote, released, ['refs/heads/main']);
	await listRelease(arc, NAME, released.key);

	const out = await svc.resolver()({
		key: Entity.founderPkOf(arc.genesisBytes),
		name: NAME
	});

	t.ok(out, 'the Arc key resolves');
	t.ok(b4a.equals(out.key, released.key), 'to the key it published');
});

test('the same repo is opened once and shared', async function (t) {
	const { svc } = await service(t);

	const { dev } = await svc.system.createDev();
	svc.dev = dev;

	const first = await svc.repo(NAME);
	const second = await svc.repo(NAME);
	t.ok(first === second, 'two callers get one repo, not two bases');

	const arc = await svc.track(await svc.system.createArc(dev));
	await svc.system.pod(arc, POD, [{ id: dev.id, weight: 1 }], 1);
	const theirs = await svc.repo(NAME, { entity: arc, pod: POD });
	t.absent(first === theirs, 'and the Arc repo of that name is a different one');

	const one = repo('one');
	await theirs.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	t.ok(await theirs.remote.getBranchRef('main'), 'both are usable, not just distinct');
});

test('an identity is created once, and the phrase is handed back once', async function (t) {
	const { svc } = await service(t);

	const phrase = await svc.createDev();
	t.ok(
		typeof phrase === 'string' && phrase.split(' ').length >= 12,
		'a recovery phrase comes back'
	);
	t.ok(svc.joined, 'and the install now has an identity');

	const again = await svc.createDev().then(
		() => null,
		(e) => e
	);
	t.ok(again, 'a second identity is refused');
	t.ok(/already has an identity/.test(again.message), 'saying why: ' + again.message);
});

test('visibility reads unpublished, published and unlisted', async function (t) {
	const { store, svc } = await service(t);
	await svc.createDev();
	const arc = await svc.createArc();
	await svc.system.pod(arc, POD, [{ id: svc.dev.id, weight: 1 }], 1);

	t.is((await svc.visibility(arc, NAME)).state, 'unpublished', 'nothing listed yet');
	t.ok(svc.publicUrl(arc, NAME).startsWith('git+pear://'), 'the public URL is the Arc key');
	t.ok(svc.publicUrl(arc, NAME).endsWith('/' + NAME), 'and the repo name');

	const gated = await svc.repo(NAME, { entity: arc, pod: POD });
	const one = repo('one');
	await gated.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);

	const released = new Remote(store.namespace('signed/' + NAME), NAME);
	await released.ready();
	t.teardown(() => released.close(), { order: -3 });
	await svc.carry(arc, NAME, { refs: ['refs/heads/main'], pod: POD, to: released });
	await svc.publish(arc, NAME, released.key);

	const live = await svc.visibility(arc, NAME);
	t.is(live.state, 'published', 'it reads as published');
	t.ok(b4a.equals(live.key, released.key), 'at the signed key');

	await svc.unpublish(arc, NAME);
	t.is((await svc.visibility(arc, NAME)).state, 'unlisted', 'and unlisting is its own state');
});

test('publishing without a signed key is refused', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();
	const arc = await svc.createArc();

	const err = await svc.publish(arc, NAME, null).then(
		() => null,
		(e) => e
	);
	t.ok(err, 'it refuses rather than listing something unclonable');
	t.ok(/signed release key/.test(err.message), 'naming what it needs: ' + err.message);
});

test('the release Pod falls back to the Arc default and can be set per repo', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();
	const arc = await svc.createArc();

	t.is(await svc.releasePod(arc, NAME), 'tsc', 'the Arc default governs releases');

	await svc.setReleasePod(arc, NAME, POD);
	t.is(await svc.releasePod(arc, NAME), POD, 'a repo can name its own');

	await svc.setReleasePod(arc, NAME, null);
	t.is(await svc.releasePod(arc, NAME), 'tsc', 'and clearing it falls back');
});

test('an Arc hands out an invite link, and another account knocks with it', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();
	const arc = await svc.createArc();

	const link = svc.inviteLink(arc);
	t.ok(typeof link === 'string' && link.length > 40, 'the link is a string you can paste');
	t.absent(/[^a-z0-9]/.test(link), 'z32 only, so it survives being copied around');

	const joiner = await service(t);
	await joiner.svc.createDev();
	const entered = await joiner.svc.knock(link);
	t.ok(entered, 'the joiner enters the lobby');
	t.ok(entered.groupId, 'knowing which Arc it knocked on');
	t.ok(entered.discoveryTopic, 'and the topic to find it on');
});

test('knocking without an account is refused, and so is an empty link', async function (t) {
	const { svc } = await service(t);

	const no = await svc.knock('abc').then(
		() => null,
		(e) => e
	);
	t.ok(/needs an account/.test(no.message), 'no account, no knock: ' + no.message);

	await svc.createDev();
	const empty = await svc.knock('   ').then(
		() => null,
		(e) => e
	);
	t.ok(
		/invite link is required/.test(empty.message),
		'and an empty link is named: ' + empty.message
	);
});

test('a Pod is created with a name and the approvals it needs', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();
	const arc = await svc.createArc();

	t.ok(
		svc.pods(arc).some((pod) => pod.name === 'tsc'),
		'a new Arc arrives with the Pod that approves work'
	);

	await svc.setPod(arc, 'tsc', 1);
	const made = svc.pods(arc).find((pod) => pod.name === 'tsc');
	t.ok(made, 'the Pod is there under the name it was given');
	t.is(made.members, 1, 'with the Arc members in it');
	t.is(made.approvals, 1, 'and the approvals it needs');

	const tooMany = await svc.setPod(arc, 'tsc', 9).then(
		() => null,
		(e) => e
	);
	t.ok(/between 1 and 1/.test(tooMany.message), 'more approvals than members is refused');

	const nameless = await svc.setPod(arc, '', 1).then(
		() => null,
		(e) => e
	);
	t.ok(/needs a name/.test(nameless.message), 'and so is a nameless Pod');
});

test('a signing key is registered against the Arc and reads back', async function (t) {
	const { svc } = await service(t);
	await svc.createDev();
	const arc = await svc.createArc();
	await svc.setPod(arc, 'tsc', 1);

	t.is(await svc.seatFor(arc), null, 'no signing key registered yet');

	const own = await svc.addSigningKey('platform', signingBlob(0));
	await svc.registerSeat(arc, own.publicKey);

	const seat = await svc.seatFor(arc);
	t.is(seat && z32.encode(seat), own.publicKey, 'the key it registered comes back');

	const seats = await svc.system.releaseSeats(arc, baseIdFor('gear'));
	t.is(seats.name, 'tsc', 'and the release Pod now resolves');
	t.is(seats.seats.length, 1, 'with a seat per member');
	t.is(z32.encode(seats.seats[0].publicKey), own.publicKey, 'carrying that key');
});
