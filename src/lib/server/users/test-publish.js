// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import crypto from 'hypercore-crypto';
import b4a from 'b4a';
import z32 from 'z32';
import UserSystem from './index.js';
import gatedRepo from './repo.js';
import { devRepo, exportRefs, tombstone, listRelease, unpublishRepo } from './publish.js';
import { baseIdFor } from './resolve.js';
import { MOVED_PREFIX, movedTo } from './resolver.js';
import { repo } from './git-fixtures.js';

const POD = 'platform';
const NAME = 'gear';

async function arcRepo(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	const system = new UserSystem(store);
	await system.ready();
	t.teardown(() => system.close(), { order: -1 });
	t.teardown(() => store.close(), { order: -2 });

	const { dev } = await system.createDev();
	t.teardown(() => dev.close(), { order: 0 });
	const arc = await system.createArc(dev);
	t.teardown(() => arc.close(), { order: 0 });
	await system.pod(arc, POD, [{ id: dev.id, weight: 1 }], 1);

	const gated = await gatedRepo(store.namespace('repo/' + NAME), arc, { pod: POD, name: NAME });
	t.teardown(() => gated.remote.close(), { order: -3 });
	t.teardown(() => gated.base.close(), { order: -4 });

	return { store, system, arc, dev, gated };
}

async function mine(t, store, dev) {
	const own = await devRepo(store.namespace('own/' + NAME), dev, NAME);
	t.teardown(() => own.remote.close(), { order: -3 });
	t.teardown(() => own.base.close(), { order: -4 });
	return own.remote;
}

test('exporting is a git push: the commit oids are identical either side', async function (t) {
	const { store, dev, gated } = await arcRepo(t);
	const open = repo('open');

	await gated.remote.pushRef('refs/heads/main', open.commit.oid, open.objects);
	await gated.remote.pushRef('refs/tags/v1.0.0', open.commit.oid, open.objects);

	const own = await mine(t, store, dev);
	const carried = await exportRefs(gated.remote, own, ['refs/heads/main', 'refs/tags/v1.0.0']);

	t.is(carried.length, 2, 'both refs crossed');
	t.is(carried[0].oid, open.commit.oid, 'reporting the oid it carried');

	const before = await gated.remote.getBranchRef('main');
	const after = await own.getBranchRef('main');
	t.is(after.oid, before.oid, 'the Dev repo carries the same commit oid');
	t.is(after.oid, open.commit.oid, 'which is the oid git itself computed');

	t.ok(
		b4a.equals((await own.getObject(open.blob.oid)).data, open.blob.data),
		'and the blob bytes survive the crossing'
	);

	const tags = (await own.getAllRefs()).filter((r) => r.ref.startsWith('refs/tags/'));
	t.alike(
		tags.map((r) => r.ref),
		['refs/tags/v1.0.0'],
		'tags come across as ordinary refs'
	);
});

test('a ref that is not exported does not exist publicly, objects and all', async function (t) {
	const { store, dev, gated } = await arcRepo(t);
	const open = repo('open');
	const held = repo('held');

	await gated.remote.pushRef('refs/heads/main', open.commit.oid, open.objects);
	await gated.remote.pushRef('refs/heads/internal', held.commit.oid, held.objects);

	const own = await mine(t, store, dev);
	await exportRefs(gated.remote, own, ['refs/heads/main']);

	t.alike(
		(await own.getAllRefs()).filter((r) => r.ref.startsWith('refs/heads/')).map((r) => r.ref),
		['refs/heads/main'],
		'only the exported branch is there'
	);
	t.is(await own.getBranchRef('internal'), null, 'the held branch has no ref');
	t.is(
		await own.getObject(held.blob.oid),
		null,
		'and its objects were never carried: ref selection is the scope'
	);
});

test('exporting nothing is refused rather than publishing an empty repo', async function (t) {
	const { store, dev, gated } = await arcRepo(t);
	const own = await mine(t, store, dev);

	const err = await exportRefs(gated.remote, own, []).then(
		() => null,
		(e) => e
	);
	t.ok(err, 'it refuses');
	t.ok(/at least one ref/.test(err.message), 'saying what it needed: ' + err.message);
});

test('a redirect is a tag name, so the release that signs it signs the redirect', async function (t) {
	const { store, dev, gated } = await arcRepo(t);
	const open = repo('open');
	await gated.remote.pushRef('refs/heads/main', open.commit.oid, open.objects);

	const own = await mine(t, store, dev);
	await exportRefs(gated.remote, own, ['refs/heads/main']);

	const destination = crypto.randomBytes(32);
	const ref = await tombstone(own, destination);

	t.ok(ref.includes(MOVED_PREFIX), 'the marker is a tag: ' + ref);
	t.ok(ref.includes(z32.encode(destination)), 'and the destination is the name itself');

	const refs = await own.getAllRefs();
	t.ok(b4a.equals(movedTo(refs), destination), 'so reading the repo reads the redirect');

	const head = await own.getBranchRef('main');
	t.is(head.oid, open.commit.oid, 'and the branch is untouched by it');
});

test('listing points the Arc at the release key, and unlisting withdraws it', async function (t) {
	const { arc } = await arcRepo(t);
	const releaseKey = crypto.randomBytes(32);

	const listed = await listRelease(arc, NAME, releaseKey);
	t.ok(listed.listed, 'the listing committed');

	const row = await arc.listingFor(baseIdFor(NAME));
	t.ok(row, 'the Arc carries a listing for the repo');
	t.ok(b4a.equals(row.key, releaseKey), 'pointing at the release key, not the gated base');

	const gone = await unpublishRepo(arc, NAME);
	t.ok(gone.listed, 'there was something to unlist');
	t.ok(gone.delisted, 'and it withdrew');

	t.is(await arc.listingFor(baseIdFor(NAME)), null, 'the name no longer resolves');
	const tomb = await arc.listingFor(baseIdFor(NAME), { includeRevoked: true });
	t.ok(tomb && tomb.revoked, 'but the row is a tombstone, so clones can tell it moved');
});

test('unlisting a repo that was never listed is not an error', async function (t) {
	const { arc } = await arcRepo(t);
	const out = await unpublishRepo(arc, 'never');
	t.absent(out.listed, 'it reports there was nothing listed');
	t.absent(out.delisted, 'and withdraws nothing');
});

test('what publishing reports and what resolves always agree', async function (t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	const system = new UserSystem(store);
	await system.ready();
	t.teardown(() => system.close(), { order: -1 });
	t.teardown(() => store.close(), { order: -2 });

	const { dev } = await system.createDev();
	t.teardown(() => dev.close(), { order: 0 });
	const arc = await system.createArc(dev);
	t.teardown(() => arc.close(), { order: 0 });

	const own = new Corestore(await t.tmp());
	await own.ready();
	t.teardown(() => own.close(), { order: -2 });
	const side = new UserSystem(own);
	await side.ready();
	t.teardown(() => side.close(), { order: -1 });
	const { dev: joiner } = await side.createDev();
	t.teardown(() => joiner.close(), { order: 0 });

	const seated = await system.enrol(arc, joiner);
	t.ok(seated.admitted, 'a second Dev is seated in the Arc');

	const out = await listRelease(arc, NAME, crypto.randomBytes(32));
	t.ok(typeof out.bar === 'number', 'the approvals needed are reported: ' + out.bar);
	t.is(
		out.listed,
		Boolean(await arc.listingFor(baseIdFor(NAME))),
		'what it reports and what resolves agree'
	);
	t.is(out.bar, 1, 'with no Pod named it is the constitution bar, as it always was');
});
