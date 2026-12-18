// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import c from 'compact-encoding';
import Autobee from 'autobee';
import HyperDB from 'hyperdb';
import Entity from 'hyperentity';
import def from '../../../node_modules/gip-remote/schema/hyperdb/index.js';

const POD = 'platform';
const Ops = c.json;

async function arcWithPod(t, threshold = 1) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });

	const device = await Entity.IdentityKey.from({ seed: b4a.alloc(32, 7) });
	const founder = new Entity.Member({ store: store.namespace('founder'), device });
	await founder.ready();
	t.teardown(() => founder.close(), { order: -1 });

	const arc = new Entity({ store: store.namespace('arc'), device, entity: founder });
	await arc.ready();
	t.teardown(() => arc.close(), { order: -1 });

	const members = [{ id: founder.id, weight: 1 }];
	if (threshold > 1) members.push({ id: b4a.alloc(32, 0x5a), weight: 1 });
	await (await arc.commission({ name: POD, members, threshold })).commit();
	await arc.update();

	return { store, arc };
}

function repoGate(arc, seen) {
	const opened = [];
	const gate = arc.gate({
		id: 'gear/repo/probe',
		writers: [POD],
		open: (bee) => {
			const db = HyperDB.bee2(bee, def, { autoUpdate: false });
			opened.push(db);
			return db;
		},
		apply: async (op, view) => {
			if (!(await op.meets(POD))) return seen.push('short-of-bar');
			seen.push(opened.includes(view.view) ? 'open-result' : 'substituted');
			const tx = view.view.transaction();
			for (const { collection, record } of c.decode(Ops, op.value)) {
				const row = { ...record };
				if (row.key) row.key = b4a.from(row.key, 'hex');
				await tx.insert(collection, row);
			}
			await tx.flush();
		}
	});
	gate.opened = opened;
	return gate;
}

function push(gate, id, records) {
	return gate.append(c.encode(Ops, records), { scope: POD, id });
}

async function readerFor(t, base, opts = {}) {
	const db = HyperDB.bee2(opts.pinned ? base.bee.snapshot() : base.bee, def, {
		autoUpdate: opts.autoUpdate === true
	});
	await db.ready();
	if (opts.pinned) t.teardown(() => db.close());
	return db;
}

function names(rows) {
	return rows.map((row) => row.name);
}

const REPO = (name, fill) => ({
	collection: '@gip/repos',
	record: { name, key: fill.repeat(32) }
});

test('apply is handed the typed view that open returned', async function (t) {
	const { store, arc } = await arcWithPod(t);
	const seen = [];
	const gate = repoGate(arc, seen);
	const base = new Autobee(store.namespace('repo'), null, gate);
	await base.ready();
	t.teardown(() => base.close(), { order: -2 });

	await push(gate, 'p1', [{ collection: '@gip/head', record: { branch: 'main' } }]);
	await base.update();

	t.is(seen[0], 'open-result', 'view.view in apply is a HyperDB that open() returned');
	t.is(typeof base.view.findOne, 'undefined', 'the gate view itself proxies only kv');
	t.ok(typeof base.view.view.get === 'function', 'and holds the typed view on .view');
	t.is(gate.opened.length, 2, 'open() runs twice: once for the read view, once for the apply view');
});

test('gip rows written in apply read back from a HyperDB over base.bee', async function (t) {
	const { store, arc } = await arcWithPod(t);
	const gate = repoGate(arc, []);
	const base = new Autobee(store.namespace('repo'), null, gate);
	await base.ready();
	t.teardown(() => base.close(), { order: -2 });

	await push(gate, 'p1', [
		REPO('gear', 'ab'),
		{
			collection: '@gip/branches',
			record: { name: 'main', commitOid: 'a'.repeat(40), treeOid: 'b'.repeat(40) }
		}
	]);
	await base.update();

	const first = await readerFor(t, base, { autoUpdate: true });
	t.is((await first.get('@gip/repos', { name: 'gear' }))?.name, 'gear', 'collection 0 reads back');
	t.is(
		(await first.get('@gip/branches', { name: 'main' }))?.commitOid,
		'a'.repeat(40),
		'and so does a second collection'
	);

	await push(gate, 'p2', [REPO('second', 'cd')]);
	await base.update();

	t.alike(
		names(await first.find('@gip/repos').toArray()),
		['gear', 'second'],
		'a reader built over base.bee tracks writes made after it was constructed'
	);
});

test('only an autoUpdate reader over base.bee tracks later writes', async function (t) {
	const { store, arc } = await arcWithPod(t);
	const gate = repoGate(arc, []);
	const base = new Autobee(store.namespace('repo'), null, gate);
	await base.ready();
	t.teardown(() => base.close(), { order: -2 });

	await push(gate, 'p1', [REPO('gear', 'ab')]);
	await base.update();

	const pinned = await readerFor(t, base, { pinned: true });
	const auto = await readerFor(t, base, { autoUpdate: true });
	const manual = await readerFor(t, base);
	t.alike(names(await pinned.find('@gip/repos').toArray()), ['gear'], 'all three start level');

	await push(gate, 'p2', [REPO('second', 'cd')]);
	await base.update();

	t.alike(
		names(await pinned.find('@gip/repos').toArray()),
		['gear'],
		'an explicit snapshot stays at the length it was constructed at'
	);
	t.alike(
		names(await auto.find('@gip/repos').toArray()),
		['gear', 'second'],
		'autoUpdate over base.bee tracks later writes'
	);
	t.alike(
		names(await manual.find('@gip/repos').toArray()),
		['gear'],
		'without autoUpdate it does not'
	);
	await manual.update();
	t.alike(
		names(await manual.find('@gip/repos').toArray()),
		['gear', 'second'],
		'until update() is called'
	);
});

test('a write short of the Pod bar writes no rows', async function (t) {
	const { store, arc } = await arcWithPod(t, 2);
	const seen = [];
	const gate = repoGate(arc, seen);
	const base = new Autobee(store.namespace('repo'), null, gate);
	await base.ready();
	t.teardown(() => base.close(), { order: -2 });

	await push(gate, 'p1', [REPO('gear', 'ab')]);
	await base.update();

	t.is(seen[0], 'short-of-bar', 'one of two votes does not meet the bar');
	const db = await readerFor(t, base);
	t.alike(await db.find('@gip/repos').toArray(), [], 'and nothing was written');
});
