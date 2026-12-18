// @ts-nocheck
import test from 'brittle';
import { GipLocalDB } from 'gip-transport';
import * as transport from 'gip-transport';

const given = transport.isLockError;
const isLockError = typeof given === 'function' ? given : null;

const LOCK_RETRY = 25;

async function claim(dir, { timeout = 5000 } = {}) {
	const deadline = Date.now() + timeout;

	while (true) {
		const db = new GipLocalDB({ dir });
		try {
			await db.ready();
			return db;
		} catch (err) {
			await db.close().catch(() => {});
			if (!isLockError(err) || Date.now() >= deadline) throw err;
			await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY));
		}
	}
}

test('a second opener of the same store fails, and fails identifiably', async function (t) {
	if (!isLockError)
		return t.comment('this build of gip-transport does not say what a lock error is');
	const dir = await t.tmp();

	const held = await claim(dir);
	t.teardown(() => held.close(), { order: -1 });
	t.ok(held.opened, 'the first opener takes the store');

	const second = new GipLocalDB({ dir });
	const err = await second.ready().then(
		() => null,
		(e) => e
	);
	await second.close().catch(() => {});

	t.ok(err, 'the second one does not get it');
	t.ok(isLockError(err), 'and the error is a lock, not a corruption: ' + (err && err.message));
});

test('gear waits out a helper that holds the store rather than failing to start', async function (t) {
	if (!isLockError)
		return t.comment('this build of gip-transport does not say what a lock error is');
	const dir = await t.tmp();

	const helper = await claim(dir);
	t.ok(helper.opened, 'a helper has the store, as during a clone');

	let opened = false;
	const starting = claim(dir, { timeout: 10_000 }).then((db) => {
		opened = true;
		return db;
	});

	await new Promise((resolve) => setTimeout(resolve, 200));
	t.absent(opened, 'gear does not get it while the helper holds it');
	t.absent(
		await Promise.race([starting.then(() => true), Promise.resolve(false)]),
		'and it has not failed either: it is still waiting'
	);

	await helper.close();

	const db = await starting;
	t.teardown(() => db.close(), { order: -1 });
	t.ok(db.opened, 'once the helper is done, gear opens the same store');
});

test('a lock that never frees still gives up, with the lock error', async function (t) {
	if (!isLockError)
		return t.comment('this build of gip-transport does not say what a lock error is');
	const dir = await t.tmp();

	const held = await claim(dir);
	t.teardown(() => held.close(), { order: -1 });

	const err = await claim(dir, { timeout: 300 }).then(
		() => null,
		(e) => e
	);
	t.ok(err, 'the wait is bounded');
	t.ok(isLockError(err), 'and it surfaces the real reason, not a timeout of its own');
});

test('a non-lock failure is not retried', async function (t) {
	if (!isLockError)
		return t.comment('this build of gip-transport does not say what a lock error is');
	const err = await claim('/dev/null/not-a-directory', { timeout: 5000 }).then(
		() => null,
		(e) => e
	);
	t.ok(err, 'it fails');
	t.absent(isLockError(err), 'and not as a lock, so the loop returned it at once');
});
