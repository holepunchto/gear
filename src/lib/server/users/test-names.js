// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import z32 from 'z32';
import UserService from './service.js';

async function held(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	await users.ready();
	await users.createDev();
	const done = async () => {
		await users.close().catch(() => {});
		await store.close().catch(() => {});
	};
	return { store, users, done };
}

test('a Dev names itself on its own base', async function (t) {
	const { users, done } = await held(t);

	t.is(await users.nameOwn(users.dev), '', 'a new Dev calls itself nothing');

	const out = await users.setOwnName('dmc');
	t.is(out.name, 'dmc', 'the name it was given comes back');
	t.alike(out.shortfall, [], 'with no Arc refusing it');
	t.is(await users.nameOwn(users.dev), 'dmc', 'and its own base says so');
	await done();
});

test('the name reaches every Arc the Dev belongs to', async function (t) {
	const { users, done } = await held(t);
	const one = await users.createArc();
	const two = await users.createArc();

	await users.setOwnName('dmc');

	const subject = z32.encode(users.dev.id);
	for (const [arc, which] of [
		[one, 'the first Arc'],
		[two, 'the second Arc']
	]) {
		const names = await users.namesIn(arc);
		t.is(names[subject], 'dmc', which + ' carries the name as it perceives it');
	}
	await done();
});

test('an Arc is named on its own base, apart from its members', async function (t) {
	const { users, done } = await held(t);
	const arc = await users.createArc();

	await users.setEntityName(arc, 'holepunch');
	t.is(await users.nameOwn(arc), 'holepunch', 'the Arc calls itself what it was called');

	await users.setOwnName('dmc');
	const names = await users.namesIn(arc);
	t.is(names[z32.encode(arc.id)], 'holepunch', 'the Arc name is still its own');
	t.is(names[z32.encode(users.dev.id)], 'dmc', 'alongside what it calls its member');
	await done();
});

test('a name has to be something', async function (t) {
	const { users, done } = await held(t);
	await t.exception(() => users.setOwnName(''), /cannot be empty/);
	await t.exception(() => users.setOwnName('   '), /cannot be empty/);
	await t.exception(() => users.setOwnName('x'.repeat(65)), /64 characters/);
	await done();
});

test('naming needs a Dev', async function (t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();
	await t.exception(() => users.setOwnName('dmc'), /needs an account/);
});

test('an Arc name is an Admin act, not an inbox row anyone seated can write', async function (t) {
	const { users, done } = await held(t);
	t.teardown(done, { order: -1 });

	const bar = await users.createArc();
	const foo = await users.createArc();
	await users.seatHeld(bar, z32.encode(foo.id));
	await bar.update();

	const first = await users.setEntityName(bar, 'Bar');
	t.is(first.waiting, false, 'the Dev that holds it clears its own Admin bar');
	await bar.update();
	t.is(await users.nameRuled(bar), 'Bar', 'and the name is on the record Admin rules');
	t.is(
		(await users.namesIn(bar))[z32.encode(bar.id)],
		'Bar',
		'with the inbox row as its projection'
	);

	const narrow = await bar.commission({
		name: 'admin',
		members: [{ id: foo.id, weight: 1 }],
		threshold: 1
	});
	await bar.commit('commission', { body: narrow.body, cosigs: [bar.vote(narrow.body)] });
	await bar.update();

	const held2 = await users.setEntityName(bar, 'Barn');
	t.is(held2.waiting, true, 'a rename by someone Admin does not name is held');
	await bar.update();
	t.is(await users.nameRuled(bar), 'Bar', 'and the name it had stands');
});

test('an Arc avatar answers to Admin the same way its name does', async function (t) {
	const { users, done } = await held(t);
	t.teardown(done, { order: -1 });

	const bar = await users.createArc();
	const foo = await users.createArc();
	await users.seatHeld(bar, z32.encode(foo.id));
	await bar.update();

	const tiny =
		'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
	const set = await users.setAvatar(bar, tiny);
	t.is(set.waiting, false, 'the Dev that holds it clears its own Admin bar');
	await bar.update();
	t.is(await users.avatarOf(bar), tiny, 'and the face is there');

	const narrow = await bar.commission({
		name: 'admin',
		members: [{ id: foo.id, weight: 1 }],
		threshold: 1
	});
	await bar.commit('commission', { body: narrow.body, cosigs: [bar.vote(narrow.body)] });
	await bar.update();

	const blocked = await users.setAvatar(bar, '');
	t.is(blocked.waiting, true, 'clearing it by someone Admin does not name is held');
	await bar.update();
	t.is(await users.avatarOf(bar), tiny, 'and the face it had stands');
});
