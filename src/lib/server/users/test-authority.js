// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import crypto from 'hypercore-crypto';
import b4a from 'b4a';
import UserSystem from './index.js';
import { TSC, AuthorityError, seatIdFor } from './authority.js';

const POD = 'platform';
const NAME = 'gear/repo/gear';

async function org(t, { pod = POD } = {}) {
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
	await system.pod(arc, pod, [{ id: dev.id, weight: 1 }], 1);

	return { store, system, arc, dev };
}

test('the Arc default is TSC until it is set or cleared', async function (t) {
	const { system, arc } = await org(t);

	t.is(await system.releaseCommission(arc, NAME), TSC, 'unset means TSC');

	await system.setReleaseCommission(arc, 'council');
	t.is(await system.releaseCommission(arc, NAME), 'council', 'the default is settable');

	await system.clearReleaseCommission(arc);
	t.is(await system.releaseCommission(arc, NAME), null, 'and clearing it is not the same as unset');
});

test('a per-repo commission overrides the default, and dropping it falls back', async function (t) {
	const { system, arc } = await org(t);

	await system.setReleaseCommission(arc, 'platform', { repo: NAME });
	t.is(await system.releaseCommission(arc, NAME), 'platform', 'the repo names its own');
	t.is(await system.releaseCommission(arc, 'gear/repo/other'), TSC, 'another repo still defaults');

	await system.clearReleaseCommission(arc, { repo: NAME });
	t.is(await system.releaseCommission(arc, NAME), TSC, 'dropping the repo setting falls back');
});

test('with the default cleared a repo must name one before release', async function (t) {
	const { system, arc } = await org(t);
	await system.clearReleaseCommission(arc);

	const err = await system.releaseSeats(arc, NAME).then(
		() => null,
		(e) => e
	);
	t.ok(err instanceof AuthorityError, 'releasing is refused, not guessed at');
	t.is(err.code, 'NO_RELEASE_COMMISSION');
	t.ok(/default is cleared/.test(err.message), 'and the message says why: ' + err.message);

	await system.setReleaseCommission(arc, POD, { repo: NAME });
	const err2 = await system.releaseSeats(arc, NAME).then(
		() => null,
		(e) => e
	);
	t.not(err2 && err2.code, 'NO_RELEASE_COMMISSION', 'naming one clears that refusal');
});

test('a commission that is not seated is its own refusal', async function (t) {
	const { system, arc } = await org(t);
	await system.setReleaseCommission(arc, 'ghosts');

	const err = await system.releaseSeats(arc, NAME).then(
		() => null,
		(e) => e
	);
	t.is(err.code, 'UNKNOWN_COMMISSION', 'not reported as a missing seat');
	t.ok(/ghosts/.test(err.message), 'naming the commission that is missing');
});

test('seats come from registered release keys, never from a phrase', async function (t) {
	const { system, arc, dev } = await org(t);
	await system.setReleaseCommission(arc, POD, { repo: NAME });

	const short = await system.releaseSeats(arc, NAME).then(
		() => null,
		(e) => e
	);
	t.is(short.code, 'UNREGISTERED_SEAT', 'a Dev with no registered key cannot be seated');
	t.ok(
		short.message.includes(b4a.toString(dev.id, 'hex')),
		'and the message names which Dev has to register'
	);

	const own = crypto.keyPair();
	await system.registerReleaseSeat(arc, dev.id, own.publicKey);

	const row = await arc.listingFor(seatIdFor(dev.id));
	t.ok(row, 'the seat is an ordinary listing');
	t.ok(b4a.equals(row.key, own.publicKey), 'carrying the release public key');

	const resolved = await system.releaseSeats(arc, NAME);
	t.is(resolved.name, POD, 'the commission that governs the release');
	t.is(resolved.seats.length, 1, 'one seat per Dev');
	t.ok(b4a.equals(resolved.seats[0].publicKey, own.publicKey), 'the key it registered');
	t.is(resolved.quorum, arc.commissionFor(POD).bar, 'and the quorum is the commission bar');
});

test('a weighted commission cannot be a release commission', async function (t) {
	const { system, arc, dev } = await org(t);
	await system.pod(arc, 'weighted', [{ id: dev.id, weight: 3 }], 1);
	await system.setReleaseCommission(arc, 'weighted', { repo: NAME });
	await system.registerReleaseSeat(arc, dev.id, crypto.keyPair().publicKey);

	const err = await system.releaseSeats(arc, NAME).then(
		() => null,
		(e) => e
	);
	t.is(err.code, 'WEIGHTED_COMMISSION', 'a manifest counts signatures, it cannot weight them');
	t.ok(/weights/.test(err.message), 'said plainly rather than silently flattened');
});
