// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import Entity from 'hyperentity';
import b4a from 'b4a';
import UserSystem, { deviceFor } from './index.js';

async function users(t, dir) {
	const store = new Corestore(dir || (await t.tmp()));
	await store.ready();
	const system = new UserSystem(store);
	await system.ready();
	t.teardown(() => system.close(), { order: -1 });
	t.teardown(() => store.close(), { order: -2 });
	return system;
}

async function session(dir, fn) {
	const store = new Corestore(dir);
	await store.ready();
	const system = new UserSystem(store);
	await system.ready();
	try {
		return await fn(system);
	} finally {
		await system.close();
		await store.close();
	}
}

async function founded(t) {
	const system = await users(t);
	const { dev, mnemonic } = await system.createDev();
	t.teardown(() => dev.close(), { order: 0 });
	const arc = await system.createArc(dev);
	t.teardown(() => arc.close(), { order: 0 });
	return { system, dev, arc, mnemonic };
}

async function joined(t, system, arc, label = 'joiner') {
	const own = await users(t);
	const { dev } = await own.createDev();
	t.teardown(() => dev.close(), { order: 0 });
	const result = await system.enrol(arc, dev);
	t.ok(result.admitted, label + ' was admitted');
	return dev;
}

test('an install has one device identity, stable across opens', async function (t) {
	const dir = await t.tmp();
	const first = await deviceAt(dir);
	const again = await deviceAt(dir);
	const other = await deviceAt(await t.tmp());

	t.ok(b4a.equals(first, again), 'the same corestore yields the same device');
	t.absent(b4a.equals(first, other), 'a different install does not');

	async function deviceAt(dir) {
		const store = new Corestore(dir);
		await store.ready();
		try {
			return (await deviceFor(store)).identityKeyPair.publicKey;
		} finally {
			await store.close();
		}
	}
});

test('a Dev and its Arc reopen from the registry, not from the phrase', async function (t) {
	const dir = await t.tmp();
	const made = await before();
	const reopened = await after();

	t.is(reopened.dev, made.dev, 'the same Dev comes back');
	t.is(reopened.arc, made.arc, 'and the same Arc');
	t.is(reopened.bar, 1, 'with its Pod still seated');
	t.alike(reopened.kinds, ['arc', 'dev'], 'both are remembered by what they are');

	function before() {
		return session(dir, async (system) => {
			const { dev } = await system.createDev();
			const arc = await system.createArc(dev);
			await system.pod(arc, 'platform', [{ id: dev.id, weight: 1 }], 1);
			const out = { dev: b4a.toString(dev.id, 'hex'), arc: b4a.toString(arc.id, 'hex') };
			await arc.close();
			await dev.close();
			return out;
		});
	}

	function after() {
		return session(dir, async (system) => {
			const held = await system.entities();
			const { dev } = await system.openDev(b4a.from(made.dev, 'hex'));
			const arc = await system.openArc(b4a.from(made.arc, 'hex'));
			const out = {
				dev: b4a.toString(dev.id, 'hex'),
				arc: b4a.toString(arc.id, 'hex'),
				bar: arc.commissionFor('platform')?.bar,
				kinds: held.map((row) => row.kind).sort()
			};
			await arc.close();
			await dev.close();
			return out;
		});
	}
});

test('a new Dev hands back its phrase once, for another machine', async function (t) {
	const system = await users(t);
	const { dev, mnemonic } = await system.createDev();
	t.ok(mnemonic, 'a new Dev has a phrase');
	t.absent(dev.mnemonic, 'which hyperentity has dropped by the time it is open');
	const id = b4a.toString(dev.id, 'hex');
	await dev.close();

	const elsewhere = await users(t);
	const { dev: same } = await elsewhere.openDev(null, { mnemonic });
	t.teardown(() => same.close(), { order: 0 });
	t.is(b4a.toString(same.id, 'hex'), id, 'the phrase recovers the Dev on another install');
});

test('a Pod is a weighted commission with a bar', async function (t) {
	const { system, dev, arc } = await founded(t);

	const pod = await system.pod(arc, 'platform', [{ id: dev.id, weight: 1 }], 1);
	t.is(pod.members.length, 1, 'one Dev seated');
	t.is(pod.bar, 1, 'and a bar of one');
	t.alike(pod.threshold, { percent: 0, modifier: 1 }, 'an integer threshold reads as +1');
});

test('a commission naming a Dev the Arc never seated fails closed', async function (t) {
	const { system, dev, arc } = await founded(t);
	const stranger = b4a.alloc(32, 0x5a);

	const pod = await system.pod(
		arc,
		'platform',
		[
			{ id: dev.id, weight: 1 },
			{ id: stranger, weight: 1 }
		],
		1
	);
	t.is(pod, null, 'no Pod rather than a Pod with an unknown seat');
});

test('a threshold can be a share of the vote pool', async function (t) {
	const { system, dev, arc } = await founded(t);
	const joiner = await joined(t, system, arc);
	const members = [
		{ id: dev.id, weight: 3 },
		{ id: joiner.id, weight: 1 }
	];

	const bars = {};
	for (const threshold of [2, '80%', '50%+1', '100%-1']) {
		const pod = await system.pod(arc, 'share', members, threshold);
		t.ok(pod, 'threshold ' + threshold + ' commissions');
		bars[threshold] = pod.bar;
	}

	t.is(bars[2], 2, 'an integer is the bar itself');
	t.is(bars['80%'], 4, '80% of a pool of four rounds up');
	t.is(bars['50%+1'], 3, 'half the pool plus one');
	t.is(bars['100%-1'], 3, 'all but one');
});

test('weight decides the bar, not the head count', async function (t) {
	const { system, dev, arc } = await founded(t);
	const joiner = await joined(t, system, arc);

	const heavy = await system.pod(
		arc,
		'heavy',
		[
			{ id: dev.id, weight: 3 },
			{ id: joiner.id, weight: 1 }
		],
		'70%'
	);
	const even = await system.pod(
		arc,
		'even',
		[
			{ id: dev.id, weight: 1 },
			{ id: joiner.id, weight: 1 }
		],
		'70%'
	);

	t.is(heavy.bar, 3, 'a pool of four at 70% needs three');
	t.is(even.bar, 2, 'a pool of two at 70% needs two');
	t.is(heavy.members.find((m) => b4a.equals(m.id, dev.id)).weight, 3, 'weights are kept');
});

test('a Pod retires at threshold zero and can be seated again', async function (t) {
	const { system, dev, arc } = await founded(t);

	await system.pod(arc, 'platform', [{ id: dev.id, weight: 1 }], 1);
	t.ok(arc.commissionFor('platform'), 'seated');

	await system.retire(arc, 'platform');
	const retired = arc.commissionFor('platform');
	t.ok(!retired || retired.bar === 0, 'retired');

	const again = await system.pod(arc, 'platform', [{ id: dev.id, weight: 1 }], 1);
	t.is(again.bar, 1, 'and the name is reusable');
	t.is(again.members.length, 1, 'with its seats back');
});

test('a Dev enroled into an Arc can sit on its Pods', async function (t) {
	const { system, dev, arc } = await founded(t);
	const joiner = await joined(t, system, arc);

	const pod = await system.pod(
		arc,
		'platform',
		[
			{ id: dev.id, weight: 1 },
			{ id: joiner.id, weight: 1 }
		],
		2
	);
	t.is(pod.members.length, 2, 'both Devs are seated');
	t.is(pod.bar, 2, 'and both are needed');
});

test('a proposal survives being put down and picked up', async function (t) {
	const { system, arc } = await founded(t);
	const other = await users(t);
	const { dev: joiner } = await other.createDev();
	t.teardown(() => joiner.close(), { order: 0 });

	const enlist = await arc.enlist(joiner.id, { signerPk: joiner.signer.publicKey });
	const id = await system.propose(arc, 'enlist', enlist, { signerPk: joiner.signer.publicKey });

	const held = await system.held(arc, id);
	t.ok(held, 'the body is held under its hash');
	t.is(held.kind, 'enlist', 'with its kind');
	t.ok(b4a.equals(held.body, enlist.body), 'and byte for byte the same body');
	t.ok(held.invite, 'the invite is held with it');
	t.ok(held.signerPk, 'and the signer the commit will need');

	const rebuilt = arc.proposal(held.kind, held.body);
	t.ok(b4a.equals(rebuilt.hash, enlist.hash), 'so the proposal rebuilds to the same hash');

	t.is((await system.proposals(arc)).length, 1, 'and it is listed');
	await system.drop(arc, id);
	t.is((await system.proposals(arc)).length, 0, 'until it is dropped');
});

test('a held proposal survives a restart and still rebuilds', async function (t) {
	const dir = await t.tmp();
	const made = await before();
	const found = await after();

	t.ok(found.held, 'the proposal outlives the process that made it');
	t.is(found.hash, made.hash, 'and rebuilds to the same hash, so votes already cast still count');
	t.ok(found.signerPk, 'with the signer the commit needs');

	async function before() {
		const own = await users(t);
		const { dev: joiner } = await own.createDev();
		t.teardown(() => joiner.close(), { order: 0 });

		return session(dir, async (system) => {
			const { dev } = await system.createDev();
			const arc = await system.createArc(dev);
			const enlist = await arc.enlist(joiner.id, { signerPk: joiner.signer.publicKey });
			const id = await system.propose(arc, 'enlist', enlist, {
				signerPk: joiner.signer.publicKey
			});
			const out = {
				id,
				arc: b4a.toString(arc.id, 'hex'),
				hash: b4a.toString(enlist.hash, 'hex')
			};
			await arc.close();
			await dev.close();
			return out;
		});
	}

	function after() {
		return session(dir, async (system) => {
			const arc = await system.openArc(b4a.from(made.arc, 'hex'));
			const held = await system.held(arc, made.id);
			const out = {
				held: !!held,
				hash: held ? b4a.toString(arc.proposal(held.kind, held.body).hash, 'hex') : null,
				signerPk: held ? !!held.signerPk : false
			};
			await arc.close();
			return out;
		});
	}
});

test('a held proposal is keyed per Arc', async function (t) {
	const { system, dev, arc } = await founded(t);
	const second = await system.createArc(dev);
	t.teardown(() => second.close(), { order: 0 });
	const other = await users(t);
	const { dev: joiner } = await other.createDev();
	t.teardown(() => joiner.close(), { order: 0 });

	const enlist = await arc.enlist(joiner.id, { signerPk: joiner.signer.publicKey });
	await system.propose(arc, 'enlist', enlist, { signerPk: joiner.signer.publicKey });

	t.is((await system.proposals(arc)).length, 1, 'the first Arc holds it');
	t.is((await system.proposals(second)).length, 0, 'the second does not');
});

test('a Dev reopened from its phrase derives the same release seat', async function (t) {
	const { mnemonic } = await founded(t);
	const arcId = b4a.alloc(32, 9);

	const seatFor = async () => {
		const identity = await Entity.IdentityKey.from({ mnemonic });
		const scope = b4a.concat([arcId, b4a.from('release/platform')]);
		return Entity.deriveWriterKeyPair(identity.identityKeyPair, arcId, scope);
	};

	const first = await seatFor();
	const again = await seatFor();
	t.ok(b4a.equals(first.publicKey, again.publicKey), 'the seat key is the phrase, not the device');
});
