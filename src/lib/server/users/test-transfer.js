// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import Entity from 'hyperentity';
import gip from 'gip-remote';
import UserService from './service.js';
import { movedTo } from './resolver.js';
import { repo } from './git-fixtures.js';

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
	await svc.createDev();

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
	await gated.remote.pushRef('refs/tags/v1.0.0', made.commit.oid, new Map());
	await gated.remote.setHead('main');
	return { gated, made };
}

test('an Arc hands a repo to the Dev with its history', async function (t) {
	const { svc } = await service(t);
	const arc = await arcWithPod(svc);
	const { gated, made } = await pushed(svc, arc);

	const out = await svc.transfer(arc, svc.dev, NAME);
	t.ok(out.refs.length >= 2, 'the branch and the tag are carried: ' + out.refs.length);

	t.is(await svc.claimOf(arc, NAME), null, 'the Arc claims it no longer');
	const owner = await svc.ownerOf(NAME);
	t.ok(b4a.equals(owner.id, svc.dev.id), 'and the Dev owns the name');

	const held = await svc.repo(NAME, await svc.holdingOf(owner, NAME));
	const refs = await held.remote.getAllRefs();
	const main = refs.find((row) => row.ref === 'refs/heads/main');
	t.ok(main, 'main is there');
	t.is(main.oid, made.commit.oid, 'at the commit it had on the Arc');
	t.ok(
		refs.some((row) => row.ref === 'refs/tags/v1.0.0'),
		'and the tag came too'
	);
	t.is(await held.remote.getHead(), 'main', 'with the same head');
	t.ok(await held.remote.getObject(made.commit.oid), 'and the objects behind it');

	const two = repo('two');
	const failed = await gated.remote.pushRef('refs/heads/main', two.commit.oid, two.objects).then(
		() => null,
		(err) => err
	);
	t.ok(failed, 'a push to where it was is refused');
	t.is(failed.code, 'REPO_MOVED', 'as a move, not a failure');
});

test('the redirect left behind decodes to the key of the new holder', async function (t) {
	const { svc } = await service(t);
	const arc = await arcWithPod(svc);
	const { gated } = await pushed(svc, arc);

	await svc.transfer(arc, svc.dev, NAME);

	const where = movedTo(await gated.remote.getAllRefs());
	t.ok(where, 'the repo carries a moved-to ref a clone can read');
	t.ok(
		b4a.equals(where, Entity.founderPkOf(svc.dev.genesisBytes)),
		'and it decodes to the entity that holds it now, not to 52 bytes of text'
	);
});

test('a published repo keeps its key and changes hands', async function (t) {
	const { store, svc } = await service(t);
	const arc = await arcWithPod(svc);
	await pushed(svc, arc);

	const signed = new Remote(store.namespace('signed/' + NAME), NAME);
	await signed.ready();
	t.teardown(() => signed.close(), { order: -3 });

	await svc.publish(arc, NAME, signed.key);
	await svc.transfer(arc, svc.dev, NAME);

	const live = await svc.visibility(svc.dev, NAME);
	t.is(live.state, 'published', 'the Dev lists it now');
	t.ok(b4a.equals(live.key, signed.key), 'at the same key: the repo moved, the mirror did not');
	const was = await svc.visibility(arc, NAME);
	t.is(was.state, 'forwarded', 'and the Arc forwards the name rather than going quiet');
	t.ok(
		b4a.equals(was.key, Entity.founderPkOf(svc.dev.genesisBytes)),
		'pointing at the Dev that holds it now, so an old link still arrives'
	);

	const seen = await svc.resolve(NAME);
	t.is(seen.state, 'public', 'so the name still resolves');
	t.ok(b4a.equals(seen.key, signed.key), 'to the same key as before the transfer');
});

test('a repo an entity does not hold cannot be handed on', async function (t) {
	const { svc } = await service(t);
	const arc = await arcWithPod(svc);

	await t.exception(() => svc.transfer(arc, svc.dev, NAME), /does not hold gear/);
	await t.exception(() => svc.transfer(arc, arc, NAME), /already held there/);
});
