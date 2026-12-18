// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import Entity from 'hyperentity';
import gip from 'gip-remote';
import { Hop } from 'gip-transport';
import UserService from './service.js';
import { repo } from './git-fixtures.js';

const { Remote } = gip;

const NAME = 'thing';

async function published(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const svc = new UserService(store);
	await svc.ready();
	t.teardown(() => svc.close(), { order: -2 });
	await svc.createDev();

	const gated = await svc.repo(NAME, await svc.holdingOf(svc.dev, NAME));
	const made = repo('one');
	await gated.remote.pushRef('refs/heads/main', made.commit.oid, made.objects);

	const mirror = new Remote(store.namespace('mirror/' + NAME), NAME);
	await mirror.ready();
	t.teardown(() => mirror.close(), { order: -3 });

	await svc.publish(svc.dev, NAME, mirror.key);

	const away = new Corestore(await t.tmp());
	await away.ready();
	t.teardown(() => away.close(), { order: -2 });
	const left = store.replicate(true);
	const right = away.replicate(false);
	left.pipe(right).pipe(left);
	t.teardown(() => {
		left.destroy();
		right.destroy();
	});

	return { svc, store, away, mirror, key: Entity.founderPkOf(svc.dev.genesisBytes) };
}

test('a repo key is read off a Dev key by a store that holds nothing else', async function (t) {
	const { away, mirror, key } = await published(t);

	const hop = new Hop(away, key);
	const found = await hop.to(NAME);

	t.ok(found, 'the listing is found from the Dev key alone');
	t.ok(b4a.equals(found.key, mirror.key), 'at the key the Dev published, byte for byte');
	t.absent(found.revoked, 'live, not delisted');
	t.absent(found.publisher, 'and named as a repo, not another publisher');
	t.ok(hop.writers.length > 1, 'a writer was discovered off the log: ' + hop.writers.length);
});

test('a name the Dev never published reads as nothing', async function (t) {
	const { away, key } = await published(t);
	t.is(await new Hop(away, key).to('other'), null, 'no listing, no redirect');
});

test('a delisted repo reads as nothing', async function (t) {
	const { svc, away, key } = await published(t);

	await svc.unpublish(svc.dev, NAME);
	t.is(await new Hop(away, key).to(NAME), null, 'the revocation is what a reader sees');
});

test('a key that published nothing at all reads as nothing', async function (t) {
	const { away } = await published(t);
	const nobody = (await new Corestore(await t.tmp()).createKeyPair('nobody')).publicKey;
	t.is(await new Hop(away, nobody).to(NAME), null, 'nothing is served there');
});
