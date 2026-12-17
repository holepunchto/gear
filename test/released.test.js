import test from 'brittle';
import { served, post, said } from './helpers/driven.js';
import { seedPushedRepo, seedHeldChange } from './helpers/seed.js';

test('a repo pipeline is where it goes public', async function (t) {
	t.timeout(180000);
	const dir = await t.tmp();
	const seeded = await seedPushedRepo(t, dir);
	const { text, base } = await served(t, { storage: dir });

	const made = await said(await post(base, '/gear/change?/ask', { says: 'a thing' }));
	await post(base, '/?/createPod', { arc: seeded.arc, name: 'platform', approvals: '1' });

	const { body } = await text('/gear/change');
	t.ok(body.includes('Reviewed by'), 'the repo says which Pod reviews it');
	t.ok(body.includes('held by'), 'and who holds it');

	const pod = await said(await post(base, '/gear/change?/setReleasePod', { pod: 'platform' }));
	t.ok(pod.ok, 'the signing Pod is taken: ' + pod.why);

	const stop = await post(base, '/gear/releases?/unpublish', {});
	t.ok(/error/.test(await stop.text()), 'and stopping an unpublished repo is refused');
});

test('a change cannot be released before it is signed for', async function (t) {
	t.timeout(180000);
	const dir = await t.tmp();
	const seeded = await seedHeldChange(t, dir);
	const { text, base } = await served(t, { storage: dir });

	const page = await text(seeded.at);
	t.ok(page.body.includes('/2'), 'the Pod wants two signatures');

	const sent = await post(base, seeded.at + '?/publish', { key: 'whatever' });
	const said = await sent.text();
	t.ok(
		/signed for it so far/.test(said),
		'publishing is refused until they are in: ' + said.slice(0, 120)
	);
});

test('a phase is not reached by asking for it', async function (t) {
	t.timeout(180000);
	const dir = await t.tmp();
	const seeded = await seedPushedRepo(t, dir);
	const { text, base } = await served(t, { storage: dir });

	const made = await said(await post(base, '/gear/change?/ask', { says: 'a thing' }));

	const list = await text('/gear/change');
	const asked = Number(/\/gear\/change\/(\d+)/.exec(list.body)[1]);
	const at = '/gear/change/' + asked;

	const forward = await said(await post(base, at + '?/phase', { to: 'review' }));
	t.ok(/choosing the Pod/.test(forward.why), 'review is not reached by asking: ' + forward.why);

	const sketched = await said(
		await post(base, '/gear/change?/sketch', { ref: 'refs/heads/x', says: 'a sketch' })
	);
	const two = '/gear/change/' + Number(sketched.data.sketch.number);

	const landed = await said(await post(base, two + '?/phase', { to: 'landed' }));
	t.ok(/meeting the Pod bar/.test(landed.why), 'landing is reached by meeting the bar');

	const nonsense = await post(base, at + '?/phase', { to: 'elsewhere' });
	t.ok(/no phase called/.test(await nonsense.text()), 'and a phase that does not exist is said so');

	const dropped = await said(await post(base, at + '?/phase', { to: 'dropped' }));
	t.ok(dropped.ok, 'dropping it is always allowed: ' + dropped.why);

	const back = await said(await post(base, at + '?/phase', { to: 'ask' }));
	t.ok(back.ok, 'and a dropped change can come back: ' + back.why);

	const after = await text(at);
	t.ok(after.body.includes('aria-label="Task"'), 'which puts it back where it needs something');
});

test('the change screen only offers the moves that are free', async function (t) {
	t.timeout(180000);
	const dir = await t.tmp();
	const seeded = await seedPushedRepo(t, dir);
	const { text, base } = await served(t, { storage: dir });

	const made = await said(await post(base, '/gear/change?/ask', { says: 'a thing' }));
	const list = await text('/gear/change');
	const asked = Number(/\/gear\/change\/(\d+)/.exec(list.body)[1]);
	await post(base, '/gear/change/' + asked + '?/task', { task: 'do it' });

	const { body } = await text('/gear/change/' + asked);
	t.ok(body.includes('?/phase'), 'the only phase move offered is one form');
	t.ok(body.includes('Drop this change'), 'which is dropping it');
	t.absent(/value="released"/.test(body), 'Released is not a button');
});

test('a tag on the gated base is carried out, listed, and closes its changes', async function (t) {
	t.timeout(180000);
	const dir = await t.tmp();

	const { GipLocalDB } = await import('gip-transport');
	const z32 = (await import('z32')).default;
	const b4a = (await import('b4a')).default;
	const crypto = (await import('hypercore-crypto')).default;
	const UserService = (await import('../src/lib/server/users/service.js')).default;
	const { repo } = await import('../src/lib/server/users/git-fixtures.js');

	const db = new GipLocalDB({ dir });
	await db.ready();
	t.teardown(() => db.close(), { order: -3 });

	const users = new UserService(db._store);
	await users.ready();
	t.teardown(() => users.close(), { order: -1 });
	await users.createDev();
	const arc = await users.createArc();
	await users.system.pod(arc, 'p', [{ id: users.dev.id, weight: 1 }], 1);
	await users.setReviewPod(arc, 'p', 'kept');

	const open = await users.repo('kept', await users.holdingOf(arc, 'kept'));
	const one = repo('one');
	await open.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	await open.remote.setHead('main');
	await open.remote.pushRef('refs/tags/v1.0.0', one.commit.oid, one.objects);

	const inbox = await users.inboxFor(arc);
	const landed = (await inbox.list('kept')).filter((row) => row.phase === 'landed');
	t.ok(landed.length, 'the pushes landed as changes: ' + landed.length);

	const signable = await db.createRemote('kept');
	await users.carryRelease(arc, 'kept', { tag: 'v1.0.0', to: signable });

	t.is(await signable.getHead(), 'main', 'the signable core has a head to clone');
	const refs = await signable.getAllRefs();
	t.ok(
		refs.some((ref) => ref.ref === 'refs/tags/v1.0.0'),
		'and the release in it'
	);
	t.is(
		refs.find((ref) => ref.ref === 'refs/heads/main')?.oid,
		one.commit.oid,
		'at the released commit'
	);

	const key = crypto.keyPair().publicKey;
	const listed = await users.publish(arc, 'kept', key);
	t.ok(listed.listed, 'publishing lists the release key');

	const seen = await users.visibility(arc, 'kept');
	t.is(seen.state, 'published', 'so the name is public');
	t.ok(b4a.equals(seen.key, key), 'at the key that was signed');
	t.ok(
		users.publicUrl(arc, 'kept').includes(z32.encode(key)) === false,
		'under the Arc, not the key'
	);

	const covered = [];
	for (const row of landed) {
		const held = await inbox.get('kept', row.id);
		if (users.headOf(held.value) === one.commit.oid) covered.push(row.number);
	}
	t.ok(covered.length, 'the release covers what carries its commit: ' + covered.join(', '));

	const released = await users.markReleased(arc, 'kept', new Set([one.commit.oid]));
	t.alike(released.sort(), covered.sort(), 'and those are the ones released');

	const after = await inbox.list('kept');
	t.is(
		after.filter((row) => row.phase === 'released').length,
		covered.length,
		'which is what the pipeline now shows'
	);
	t.ok(
		after.some((row) => row.phase === 'landed'),
		'a head move is not a change a release closes'
	);
});
