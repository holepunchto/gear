// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import UserService from './service.js';
import { repo } from './git-fixtures.js';

const POD = 'platform';
const NAME = 'gear';

async function pair(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const keyPair = await store.createKeyPair('gip');
	const users = new UserService(store, { keyPair, swarm: { connections: [] } });
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();

	await users.createDev();
	const arc = await users.createArc();

	const other = new Corestore(await t.tmp());
	await other.ready();
	t.teardown(() => other.close(), { order: -2 });
	const side = new UserService(other, { keyPair: await other.createKeyPair('gip') });
	t.teardown(() => side.close(), { order: -1 });
	await side.ready();
	await side.createDev();

	const seated = await users.system.enrol(arc, side.dev);
	t.ok(seated.admitted, 'a second Dev is seated so a change can need two approvals');

	const pod = await users.system.pod(
		arc,
		POD,
		[
			{ id: users.dev.id, weight: 1 },
			{ id: side.dev.id, weight: 1 }
		],
		2
	);
	t.is(pod.bar, 2, 'the Pod needs two approvals');

	return { store, users, arc };
}

test('a change that cannot land on its own is what the Slate is waiting on', async function (t) {
	const { users, arc } = await pair(t);

	t.alike(await users.slate(), [], 'nothing is waiting before anything is pushed');

	const open = await users.repo(NAME, { entity: arc, pod: POD });
	t.teardown(() => open.remote.close(), { order: -3 });
	t.teardown(() => open.base.close(), { order: -4 });

	const one = repo('one');
	await t.exception(
		() => open.remote.pushRef('refs/heads/main', one.commit.oid, one.objects),
		/held for review/
	);

	const rows = await users.slate();
	t.is(rows.length, 1, 'the held change is on the Slate');
	t.is(rows[0].kind, 'change', 'as a change');
	t.is(rows[0].where, NAME, 'naming the repo it belongs to');
	t.is(rows[0].pod, POD, 'and the Pod that governs it');
	t.is(rows[0].needs, 2, 'wanting two approvals');
	t.is(rows[0].approvals, 1, 'and already holding the one the pusher cast');
	t.ok(rows[0].says.includes(NAME), 'saying what approving would do: ' + rows[0].says);
	t.ok(rows[0].id.startsWith('change/'), 'under an id that says where the decision lives');
});

test('approving from the Slate is the same approval the Pod counts', async function (t) {
	const { users, arc } = await pair(t);

	const open = await users.repo(NAME, { entity: arc, pod: POD });
	t.teardown(() => open.remote.close(), { order: -3 });
	t.teardown(() => open.base.close(), { order: -4 });

	const one = repo('one');
	await t.exception(() => open.remote.pushRef('refs/heads/main', one.commit.oid, one.objects));

	const [row] = await users.slate();
	const result = await users.approve(row.id);
	t.ok(result.done, 'the Slate hands the approval through');
	t.is(result.landed, false, 'and one Dev of two does not land it');
	t.is(result.votes, 1, 'the Dev vote is what the Pod counts, not the Arc');
	t.is(result.bar, 2, 'saying how many approvals it is still held against');

	const after = await users.slate();
	t.is(after.length, 1, 'so the change is still waiting');
	t.is(after[0].id, row.id, 'under the id it always had');

	const inbox = await users.inboxFor(arc);
	t.is((await inbox.list(NAME)).length, 1, 'and the held change is untouched');
	t.alike(await inbox.denied(), [], 'with nothing recorded as refused');
});

test('denying leaves a record the Pod can read, not a hidden row', async function (t) {
	const { users, arc } = await pair(t);

	const open = await users.repo(NAME, { entity: arc, pod: POD });
	t.teardown(() => open.remote.close(), { order: -3 });
	t.teardown(() => open.base.close(), { order: -4 });

	const one = repo('one');
	await t.exception(() => open.remote.pushRef('refs/heads/main', one.commit.oid, one.objects));

	const [row] = await users.slate();
	await users.deny(row.id);

	t.alike(await users.slate(), [], 'the denied change is off this Dev Slate');

	const inbox = await users.inboxFor(arc);
	const refused = await inbox.denied();
	t.is(refused.length, 1, 'and a denial is on the Arc for the Pod to read');
	t.is(refused[0].repo, NAME, 'naming the repo');
	t.ok(refused[0].by, 'and who refused');

	const held = await inbox.list(NAME);
	t.is(held.length, 1, 'while the change itself is untouched');
});

test('several changes go through on one gesture, but a release never does', async function (t) {
	const { users, arc } = await pair(t);

	for (const name of ['gear', 'pear']) {
		const open = await users.repo(name, { entity: arc, pod: POD });
		t.teardown(() => open.remote.close(), { order: -3 });
		t.teardown(() => open.base.close(), { order: -4 });
		const fixture = repo(name);
		await t.exception(() =>
			open.remote.pushRef('refs/heads/main', fixture.commit.oid, fixture.objects)
		);
	}

	const rows = await users.slate();
	t.is(rows.length, 2, 'two changes are waiting');

	const done = await users.approveMany(rows.map((row) => row.id));
	t.is(done.length, 2, 'both go through on the one call');
	t.absent(
		done.some((row) => row.error),
		'with neither refused'
	);

	const inbox = await users.inboxFor(arc);
	const held = await inbox.all();
	t.is(held.length, 2, 'and both are still held, waiting on the other Dev');

	await inbox.mark(held[0].repo, held[0].id, 'landed');
	const after = await users.slate();
	const release = after.find((row) => row.external);
	t.ok(release, 'one of them now wants a countersign');
	await t.exception(() => users.approveMany([release.id]), /cannot ride a batch/);

	await t.exception(
		() => users.approveMany([release.id, 'change/nope/nope/nope']),
		/nothing on the slate under that name/
	);
});

test('the Slate is empty with no account, and refuses to act', async function (t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();

	t.alike(await users.slate(), [], 'with no account there is nothing waiting');
	await t.exception(() => users.approve('change/a/b/c'), /needs an account/);
	await t.exception(() => users.deny('change/a/b/c'), /needs an account/);
});

test('a change arriving moves the mark, so the screen can be told', async function (t) {
	const { users, arc } = await pair(t);

	const quiet = await users.slateMark();
	t.ok(quiet, 'there is a mark before anything happens');
	t.is(await users.slateMark(), quiet, 'and it holds while nothing does');

	const open = await users.repo(NAME, { entity: arc, pod: POD });
	t.teardown(() => open.remote.close(), { order: -3 });
	t.teardown(() => open.base.close(), { order: -4 });
	const fixture = repo('one');
	await t.exception(() =>
		open.remote.pushRef('refs/heads/main', fixture.commit.oid, fixture.objects)
	);

	const after = await users.slateMark();
	t.not(after, quiet, 'a held change moves it');

	const [row] = await users.slate();
	await users.deny(row.id);
	t.not(await users.slateMark(), after, 'and so does a denial');
});

async function solo(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const keyPair = await store.createKeyPair('gip');
	const users = new UserService(store, { keyPair, swarm: { connections: [] } });
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();

	await users.createDev();
	const arc = await users.createArc();
	await users.system.pod(arc, POD, [{ id: users.dev.id, weight: 1 }], 1);

	const open = await users.repo(NAME, { entity: arc, pod: POD });
	t.teardown(() => open.remote.close(), { order: -3 });
	t.teardown(() => open.base.close(), { order: -4 });

	const one = repo('one');
	await open.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	await open.remote.setHead('main');

	const two = repo('two');
	await open.remote.pushRef('refs/heads/work', two.commit.oid, two.objects);

	return { users, arc, open, one, two };
}

test('opening a review on a sketch puts the decision on the Slate', async function (t) {
	const { users, arc, open, two } = await solo(t);

	const asked = await users.askChange(arc, NAME, 'land the sketch');
	await users.defineTask(arc, NAME, asked.id, 'do it on work');
	await users.startSketch(arc, NAME, asked.id, 'work');

	const inbox = await users.inboxFor(arc);
	const before = await users.slate();
	t.absent(
		before.some((row) => row.id.endsWith(asked.id)),
		'a sketch nobody was asked about is not a decision'
	);

	await users.askReview(arc, NAME, asked.id, POD);

	const rows = await users.slate();
	const row = rows.find((one) => one.id.endsWith(asked.id));
	t.ok(row, 'asking for review puts it on the Slate: ' + rows.map((one) => one.says).join(', '));
	t.is(row.where, NAME, 'naming the repo');
	t.is(row.pod, POD, 'and the Pod that governs it');
	t.ok(row.says.includes('#' + asked.number), 'saying which change it is');

	const held = await inbox.get(NAME, asked.id);
	t.ok(held.sealed, 'the trunk move the Pod signs is sealed onto the change');

	const result = await users.approve(row.id);
	t.ok(result.done, 'the Slate hands the approval through');
	t.is(result.landed, false, 'and one of one is ready, not landed: autoland is opt-in');
	t.is(result.ready, true, 'so the bar is met and the Land button is live');

	const landed = await users.landChange(arc, NAME, asked.id);
	t.is(landed.landed, true, 'landing is the gesture that moves the trunk');

	await open.base.update();
	const refs = await open.remote.getAllRefs();
	const trunk = refs.find((one) => one.ref === 'refs/heads/main');
	t.is(trunk.oid, two.commit.oid, 'the trunk is now at the tip of the branch it reviewed');
});

test('a review on a branch nobody pushed is still a decision, not a silent nothing', async function (t) {
	const { users, arc } = await solo(t);

	const asked = await users.askChange(arc, NAME, 'nothing pushed');
	await users.defineTask(arc, NAME, asked.id, 'do it');
	await users.startSketch(arc, NAME, asked.id, 'never-pushed');
	await users.askReview(arc, NAME, asked.id, POD);

	const row = (await users.slate()).find((one) => one.id.endsWith(asked.id));
	t.ok(row, 'the review is on the Slate');
	t.is(row.approvals, 0, 'with nothing signed for it');

	await t.exception(() => users.approve(row.id), /nothing to sign yet/);
});

test('a release waiting to be signed is a Slate row of its own kind', async function (t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();
	await users.createDev();

	const dropped = [];
	users.useReleases({
		rows: async () => [
			{
				key: 'KEY',
				proposal: 'P1',
				repo: NAME,
				says: 'Sign v1.1.0 for ' + NAME,
				href: '/' + NAME + '/releases/v1.1.0',
				needs: 2,
				approvals: 1,
				at: 1700000000
			}
		],
		drop: async (key, id) => dropped.push([key, id])
	});

	const [row] = (await users.slate()).filter((one) => one.kind === 'release');
	t.ok(row, 'the release is on the Slate');
	t.is(row.id, 'release/KEY/P1', 'addressed by key and proposal');
	t.is(row.where, NAME, 'under the repo it releases');
	t.is(row.needs + '/' + row.approvals, '2/1', 'with the quorum it still wants');
	t.ok(row.external, 'countersigned, not approved: it spends a password');
	t.absent(row.irreversible, 'and it is not a safety decision');

	const err = await users.approve(row.id).then(
		() => null,
		(e) => e
	);
	t.ok(err, 'the strip cannot sign it');
	t.ok(/password/.test(err.message), 'saying what it takes: ' + err.message);

	await users.deny(row.id);
	t.alike(dropped, [['KEY', 'P1']], 'denying it withdraws the proposal');
	t.absent(
		(await users.slate()).some((one) => one.kind === 'release'),
		'and it stays off the Slate'
	);
});
