// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import z32 from 'z32';
import UserService from './service.js';
import { repo } from './git-fixtures.js';
import { signingBlob } from './key-fixtures.js';

async function held(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	await users.ready();
	await users.createDev();
	const arc = await users.createArc();
	const done = async () => {
		await users.close().catch(() => {});
		await store.close().catch(() => {});
	};
	return { users, arc, done };
}

test('a retired repo takes no more writes, and says where it went', async function (t) {
	const { users, arc, done } = await held(t);
	const where = z32.encode(await users.dev.id);

	const open = await users.repo('gear', { entity: arc, pod: 'tsc' });
	const one = repo('one');
	await open.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);

	const out = await users.retireRepo(arc, 'gear', where);
	t.is(out.destination, where, 'the tombstone points somewhere');

	const gone = await users.movedTo(arc, 'gear');
	t.ok(gone, 'and every writer here can read it');
	t.is(gone.destination, where, 'pointing at the same place');

	const two = repo('two');
	const failed = await open.remote.pushRef('refs/heads/main', two.commit.oid, two.objects).then(
		() => null,
		(err) => err
	);
	t.ok(failed, 'a push after it is refused');
	t.is(failed.code, 'REPO_MOVED', 'as a move rather than a failure');
	t.ok(failed.message.includes(where), 'saying where to push instead');

	await done();
});

test('retiring twice is the same tombstone', async function (t) {
	const { users, arc, done } = await held(t);
	const where = z32.encode(users.dev.id);
	const open = await users.repo('gear', { entity: arc, pod: 'tsc' });
	const one = repo('one');
	await open.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);

	const first = await users.retireRepo(arc, 'gear', where);
	const again = await users.retireRepo(arc, 'gear', where);
	t.is(again.destination, first.destination, 'the one already there comes back');
	t.is((await (await users.inboxFor(arc)).tombstones()).length, 1, 'written once');

	await done();
});

test('a retired repo is a Safety row on the Slate', async function (t) {
	const { users, arc, done } = await held(t);
	const where = z32.encode(users.dev.id);
	const open = await users.repo('gear', { entity: arc, pod: 'tsc' });
	const one = repo('one');
	await open.remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	await users.retireRepo(arc, 'gear', where);

	const rows = await users.slate();
	const tomb = rows.find((row) => row.id.startsWith('tomb/'));
	t.ok(tomb, 'the retirement is waiting on a decision');
	t.ok(tomb.irreversible, 'marked as having no undo');
	t.ok(tomb.says.includes('gear'), 'naming the repo: ' + tomb.says);

	await done();
});

test('a suspect key raises one alarm across the repos it signed', async function (t) {
	const { users, done } = await held(t);
	await users.addSigningKey('platform', signingBlob(0));

	const raised = await users.suspectKey('platform', 'laptop went missing');
	t.ok(raised.key, 'the key is named');

	const alarms = await users.alarms();
	t.is(alarms.length, 1, 'one alarm, not one per repo');
	t.is(alarms[0].why, 'laptop went missing', 'carrying why');

	const rows = await users.slate();
	const row = rows.find((r) => r.id.startsWith('alarm/'));
	t.ok(row, 'and it is on the Slate');
	t.ok(row.irreversible, 'as something with no undo');
	t.ok(row.external, 'wanting an external signature');

	await done();
});

test('a key the Dev does not hold cannot be suspected', async function (t) {
	const { users, done } = await held(t);
	await t.exception(() => users.suspectKey('nothing'), /no signing key called nothing/);
	await done();
});
