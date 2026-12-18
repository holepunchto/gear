// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import UserService from './service.js';

async function held(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();
	await users.createDev();
	const arc = await users.createArc();
	return { users, arc, inbox: await users.inboxFor(arc) };
}

test('changes in a repo are numbered from one', async function (t) {
	const { users, arc } = await held(t);

	const first = await users.askChange(arc, 'gear', 'the first thing');
	const second = await users.askChange(arc, 'gear', 'the second thing');

	t.is(first.number, 1, 'the first is 1');
	t.is(second.number, 2, 'the second is 2');
});

test('each repo is numbered on its own', async function (t) {
	const { users, arc } = await held(t);

	await users.askChange(arc, 'one', 'a');
	const other = await users.askChange(arc, 'two', 'b');
	const back = await users.askChange(arc, 'one', 'c');

	t.is(other.number, 1, 'a second repo starts at 1 again');
	t.is(back.number, 2, 'and the first carries on from where it was');
});

test('a number addresses the change it was given to', async function (t) {
	const { users, arc, inbox } = await held(t);

	const made = await users.askChange(arc, 'gear', 'addressable');
	const found = await inbox.byNumber('gear', made.number);

	t.ok(found, 'the number finds a change');
	t.is(found.id, made.id, 'the one it was given to');
	t.is(found.says, 'addressable', 'with what it says');
	t.is(await inbox.byNumber('gear', 99), null, 'and a number nothing has finds nothing');
	t.is(await inbox.byNumber('gear', 0), null, 'nor does no number at all');
});

test('a number survives the change moving along', async function (t) {
	const { users, arc, inbox } = await held(t);

	const made = await users.askChange(arc, 'gear', 'moves');
	const moved = await inbox.mark('gear', made.id, 'task');

	t.is(moved.phase, 'task', 'the change moved');
	t.is(moved.number, made.number, 'and kept its number');

	const after = await inbox.byNumber('gear', made.number);
	t.is(after.phase, 'task', 'which still addresses it');
});

test('a number survives a reopen', async function (t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	let number = 0;
	{
		const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
		await users.ready();
		await users.createDev();
		const arc = await users.createArc();
		await users.askChange(arc, 'gear', 'before');
		number = (await users.askChange(arc, 'gear', 'after')).number;
		await users.close();
	}

	const again = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	t.teardown(() => again.close(), { order: -1 });
	await again.ready();
	const arc = again.list().find((entity) => again.isArc(entity));
	const inbox = await again.inboxFor(arc);

	t.is(number, 2, 'the second change was 2');
	const found = await inbox.byNumber('gear', 2);
	t.ok(found, 'and 2 still addresses it after a reopen');
	t.is(found.says, 'after', 'the same one');

	const next = await again.askChange(arc, 'gear', 'later');
	t.is(next.number, 3, 'and the next number carries on rather than starting over');
});
