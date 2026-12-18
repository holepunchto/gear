// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import UserService from './service.js';
import { repo } from './git-fixtures.js';
import { describeHeld, heldFile } from './held.js';

async function held(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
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

	const open = await users.repo('gear', { entity: arc, pod: 'p' });
	t.teardown(() => open.remote.close(), { order: -3 });
	t.teardown(() => open.base.close(), { order: -4 });
	const fixture = repo('one');
	await t.exception(() =>
		open.remote.pushRef('refs/heads/main', fixture.commit.oid, fixture.objects)
	);

	const inbox = await users.inboxFor(arc);
	const [row] = await inbox.all();
	return { users, arc, inbox, row, fixture };
}

test('a held change says what it is without the repo having it', async function (t) {
	const { inbox, row, fixture } = await held(t);
	const bytes = await inbox.get(row.repo, row.id);
	const seen = describeHeld(bytes.value);

	t.is(seen.kind, 'objects', 'a push carries the objects themselves');
	t.ok(seen.objects > 0, 'and there are some: ' + seen.objects);
	t.is(seen.commits.length, 1, 'one commit is in it');
	t.is(seen.commits[0].oid, fixture.commit.oid, 'the one that was pushed');
	t.ok(seen.commits[0].tree, 'naming the tree it points at');
	t.ok(seen.commits[0].message.subject, 'with a subject: ' + seen.commits[0].message.subject);
});

test('the files a change touches are readable off the payload', async function (t) {
	const { inbox, row } = await held(t);
	const bytes = await inbox.get(row.repo, row.id);
	const seen = describeHeld(bytes.value);

	t.ok(seen.files.length > 0, 'the change lists its files');
	t.ok(
		seen.files.every((file) => file.path && file.oid),
		'each with a path and an object'
	);

	const file = heldFile(bytes.value, seen.files[0].oid);
	t.ok(file, 'and the contents come back');
	t.is(file.oid, seen.files[0].oid, 'for the object asked for');
	t.ok(file.text.length > 0, 'with something in it');
});

test('a payload that cannot be read says so rather than throwing', function (t) {
	const seen = describeHeld(Buffer.from('not an op'));
	t.is(seen.kind, 'unreadable', 'an unreadable payload is named as one');
	t.alike(seen.commits, [], 'with nothing claimed about it');
	t.is(heldFile(Buffer.from('not an op'), 'abc'), null, 'and no file comes out of it');
});
