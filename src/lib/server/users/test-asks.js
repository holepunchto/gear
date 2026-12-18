// @ts-nocheck
import test from 'brittle';
import { isAsk, hasCode } from '../../change.js';
import Corestore from 'corestore';
import z32 from 'z32';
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
	const inbox = await users.inboxFor(arc);
	await inbox.base.update();
	t.teardown(() => inbox.close().catch(() => {}), { order: 0 });
	return { users, arc, inbox };
}

test('an ask and a work are told apart by where they opened', async function (t) {
	const { inbox } = await held(t);

	const ask = await inbox.ask('gear', { says: 'the keystore is slow' });
	const task = await inbox.open('gear', { phase: 'task', says: 'speed it up', task: 'profile it' });
	const sketch = await inbox.open('gear', { phase: 'sketch', says: 'a go at it', ref: 'faster' });

	t.ok(isAsk(ask), 'an Ask is an ask');
	t.ok(isAsk(task), 'and so is a Task opened as one');
	t.ok(hasCode(sketch), 'a Sketch carries code');
	t.is(sketch.ref, 'faster', 'and carries the branch it is on');
});

test('numbers run through one repo whatever kind each one is', async function (t) {
	const { inbox } = await held(t);

	const first = await inbox.ask('gear', { says: 'one' });
	const second = await inbox.open('gear', { phase: 'sketch', says: 'two', ref: 'b' });
	const third = await inbox.open('gear', { phase: 'task', says: 'three' });

	t.alike([first.number, second.number, third.number], [1, 2, 3], 'one after another');

	const elsewhere = await inbox.ask('other', { says: 'one of its own' });
	t.is(elsewhere.number, 1, 'and start again in another repo');
});

test('a reference is a row, and comes back for the repo it is in', async function (t) {
	const { inbox } = await held(t);

	await inbox.ask('gear', { says: 'a want' });
	await inbox.open('gear', { phase: 'sketch', says: 'work', ref: 'b' });
	await inbox.ask('other', { says: 'elsewhere' });

	await inbox.link('gear', 2, 'closes', 1);
	t.alike(
		await inbox.edges('gear'),
		[{ repo: 'gear', from: 2, kind: 'closes', to: 1 }],
		'read back as written'
	);
	t.alike(await inbox.edges('other'), [], 'and never from another repo');

	await inbox.link('gear', 2, 'partial', 1);
	t.is((await inbox.edges('gear')).length, 2, 'two kinds about one want are two rows');

	await inbox.unlink('gear', 2, 'partial', 1);
	t.alike(
		await inbox.edges('gear'),
		[{ repo: 'gear', from: 2, kind: 'closes', to: 1 }],
		'dropping one leaves the other'
	);
});

test('a reference that is not one', async function (t) {
	const { inbox } = await held(t);
	await inbox.ask('gear', { says: 'a want' });

	await t.exception(() => inbox.link('gear', 2, 'fixes', 1), 'there is no such kind');
	await t.exception(() => inbox.link('gear', 0, 'closes', 1), 'nor change zero');
	await t.exception(() => inbox.link('gear', 2, 'closes', 2), 'nor a change about itself');
});

test('every reference this install holds, across repos', async function (t) {
	const { inbox } = await held(t);

	await inbox.ask('gear', { says: 'a' });
	await inbox.open('gear', { phase: 'sketch', says: 'b', ref: 'x' });
	await inbox.ask('other', { says: 'c' });
	await inbox.open('other', { phase: 'sketch', says: 'd', ref: 'y' });

	await inbox.link('gear', 2, 'closes', 1);
	await inbox.link('other', 2, 'unlocks', 1);

	const all = await inbox.edgesAll();
	t.is(all.length, 2, 'both');
	t.alike(
		all.map((one) => one.repo).sort(),
		['gear', 'other'],
		'each saying which repo it belongs to'
	);
});

test('a scope that is not a repo name passes through unchanged', async function (t) {
	const { users, inbox } = await held(t);
	const scope = 'arc:' + z32.encode(users.dev.id);

	await inbox.ask('gear', { says: 'about the repo' });
	await inbox.ask(scope, { says: 'about the Arc' });
	await inbox.link(scope, 1, 're', 1).catch(() => null);

	const repoRows = await inbox.list('gear');
	const arcRows = await inbox.list(scope);
	t.is(repoRows.length, 1, 'the repo keeps its own');
	t.is(arcRows.length, 1, 'and the Arc keeps its own');
	t.is(arcRows[0].says, 'about the Arc', 'read back as written');
	t.is(arcRows[0].number, 1, 'numbered in its own scope');
});

test('a Sketch picks up the references typed in its body', async function (t) {
	const { users, arc, inbox } = await held(t);

	const want = await users.askChange(arc, 'gear', 'the keystore is slow');
	const sketch = await users.sketchChange(arc, 'gear', {
		says: 'caches the derivation\ncloses:#' + want.number,
		ref: 'faster-keystore'
	});

	t.ok(hasCode(sketch), 'the Sketch carries code');
	t.alike(
		await inbox.edges('gear'),
		[{ repo: 'gear', from: sketch.number, kind: 'closes', to: want.number }],
		'and the line in its body became the reference'
	);
});

test('a reference nobody can point at is not made', async function (t) {
	const { users, arc, inbox } = await held(t);

	const sketch = await users.sketchChange(arc, 'gear', {
		says: 'closes:#99',
		ref: 'nowhere'
	});
	t.alike(await inbox.edges('gear'), [], 'there is no change 99 to close');
	t.is(sketch.number, 1, 'the Sketch is still made');
});

test('any change references any other, and never itself', async function (t) {
	const { users, arc } = await held(t);

	const asked = await users.askChange(arc, 'gear', 'an ask');
	const other = await users.askChange(arc, 'gear', 'another ask');
	const sketch = await users.sketchChange(arc, 'gear', { says: 'a sketch', ref: 'b' });

	const made = await users.linkChange(arc, 'gear', sketch.number, 'closes', asked.number);
	t.is(made.kind, 'closes', 'a sketch closes an ask');

	const across = await users.linkChange(arc, 'gear', asked.number, 're', other.number);
	t.is(across.kind, 're', 'and an ask may reference another ask');

	await t.exception(
		() => users.linkChange(arc, 'gear', asked.number, 'closes', asked.number),
		'a change does not reference itself'
	);
	await t.exception(
		() => users.linkChange(arc, 'gear', sketch.number, 'closes', 99),
		'and there has to be something to point at'
	);
});

test('what a change says can be rewritten, and the references follow', async function (t) {
	const { users, arc, inbox } = await held(t);

	const want = await users.askChange(arc, 'gear', 'a want');
	const sketch = await users.sketchChange(arc, 'gear', { says: 'work', ref: 'b' });
	t.alike(await inbox.edges('gear'), [], 'nothing referenced yet');

	await users.describeChange(arc, 'gear', sketch.id, 'work\ncloses:#' + want.number);
	t.alike(
		await inbox.edges('gear'),
		[{ repo: 'gear', from: sketch.number, kind: 'closes', to: want.number }],
		'saying it is making it'
	);

	const row = await inbox.byNumber('gear', sketch.number);
	t.ok(row.says.includes('closes:#' + want.number), 'and the body keeps the line');
});
