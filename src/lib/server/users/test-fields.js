// @ts-nocheck
import test from 'brittle';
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

test('a field is one value on a subject, read back by name', async function (t) {
	const { inbox } = await held(t);

	await inbox.setField('abc', 'name', 'Ada');
	await inbox.setField('abc', 'title', 'Signatory');
	await inbox.setField('def', 'name', 'Bo');

	t.is(await inbox.field('abc', 'name'), 'Ada', 'the name comes back');
	t.is(await inbox.field('abc', 'title'), 'Signatory', 'and so does another field');
	t.is(await inbox.field('abc', 'missing'), '', 'a field nobody set is empty, not an error');

	t.alike(await inbox.fields('abc'), { name: 'Ada', title: 'Signatory' }, 'all of one subject');
	t.alike(await inbox.fieldAll('name'), { abc: 'Ada', def: 'Bo' }, 'one field across subjects');
});

test('a field is written again rather than twice', async function (t) {
	const { inbox } = await held(t);

	await inbox.setField('abc', 'name', 'Ada');
	await inbox.setField('abc', 'name', 'Ada L');

	t.alike(await inbox.fieldAll('name'), { abc: 'Ada L' }, 'the last write is the value');
});

test('a field that is not a field, and a value that is not a value', async function (t) {
	const { inbox } = await held(t);

	await t.exception(() => inbox.setField('abc', 'Name', 'Ada'), 'a field is lowercase');
	await t.exception(() => inbox.setField('abc', '', 'Ada'), 'a field has a name');
	await t.exception(() => inbox.setField('abc', 'name', '   '), 'a value is not blank');
	await t.exception(() => inbox.setField('abc', 'name', 'x'.repeat(300)), 'nor is it a paragraph');
});

test('what a thing calls itself and what an Arc calls it are two questions', async function (t) {
	const { users, arc } = await held(t);
	const me = z32.encode(users.dev.id);

	const own = await users.setOwnName('Ada');
	t.is(own.name, 'Ada', 'the Dev names itself on its own base');
	t.is(await users.fieldIn(users.dev, me, 'name'), 'Ada', 'which is what it calls itself');

	const said = await users.callThem(arc, me, 'Ada from Platform');
	t.is(said.done, true, 'the Arc can call it something else');
	t.is(
		await users.fieldIn(arc, me, 'name'),
		'Ada from Platform',
		'and that is what the Arc calls it'
	);
	t.is(await users.fieldIn(users.dev, me, 'name'), 'Ada', 'without touching what it calls itself');
});

test("an Arc's own name is a question about the Arc", async function (t) {
	const { users, arc } = await held(t);
	const subject = z32.encode(arc.id);

	await users.setEntityName(arc, 'Platform');
	t.is(await users.fieldIn(arc, subject, 'name'), 'Platform', 'the Arc calls itself that');
	t.is((await users.namesIn(arc))[subject], 'Platform', 'and the name index agrees');
});

test('naming something that is not seated here is refused', async function (t) {
	const { users, arc } = await held(t);

	const said = await users.setFieldOn(arc, 'z'.repeat(52), 'name', 'Nobody');
	t.absent(said.done, 'it does not happen');
	t.ok(/not seated/.test(said.why), 'and says why: ' + said.why);
});

test('a read that cannot answer in time comes back empty rather than hanging', async function (t) {
	const { users, arc } = await held(t);
	const subject = z32.encode(arc.id);
	await users.setEntityName(arc, 'Platform');

	t.is(await users.fieldIn(arc, subject, 'name', { within: 0 }), '', 'no time, no answer');
	t.alike(await users.fieldsIn(arc, subject, { within: 0 }), {}, 'and the same for all of them');
});

test('a Pod that holds naming is found, and only for its own members', async function (t) {
	const { users, arc } = await held(t);

	t.is(users.namingHolder(arc), null, 'with no such Pod there is no holder');

	await users.setPod(arc, 'naming', '1');
	t.is(users.namingHolder(arc), 'naming', 'once there is one, this Dev is in it');
});
