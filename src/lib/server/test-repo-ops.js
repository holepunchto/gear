// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import b4a from 'b4a';
import c from 'compact-encoding';
import Autobee from 'autobee';
import HyperDB from 'hyperdb';
import def from '../../../node_modules/gip-remote/schema/hyperdb/index.js';

const Op = c.json;
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

async function tipOf(db, name) {
	const row = await db.get('@gip/branches', { name });
	return row ? row.commitOid : null;
}

async function applyOp(op, db, host) {
	if (op.addWriter) {
		await host.addWriter(op.addWriter, { weight: 3 });
		return 'seated';
	}

	const tx = db.transaction();
	try {
		for (const obj of op.objects || []) {
			await tx.insert('@gip/objects', {
				oid: obj.oid,
				type: obj.type,
				size: obj.size,
				data: b4a.from(obj.data)
			});
		}
		let outcome = 'applied';
		if (op.ref) {
			const tip = await tipOf(db, op.ref.name);
			if (tip === op.ref.expected) {
				await tx.insert('@gip/branches', {
					name: op.ref.name,
					commitOid: op.ref.oid,
					treeOid: EMPTY_TREE
				});
			} else {
				outcome = 'dropped';
			}
		}
		await tx.flush();
		return outcome;
	} catch (err) {
		tx.close();
		throw err;
	}
}

async function create(t, key, opts = {}) {
	if (!t.tick) t.tick = 0;
	const store = new Corestore(await t.tmp(), { manifestVersion: 2 });
	const log = [];
	const base = new Autobee(store, key, {
		name: '#' + t.tick++,
		bootstrapWeight: 3,
		ackThreshold: Infinity,
		open: (bee) => HyperDB.bee2(bee, def, { autoUpdate: opts.stale !== true }),
		apply: async (nodes, view, host) => {
			for (const node of nodes) {
				const op = c.decode(Op, node.value);
				const outcome = await applyOp(op, view.view ?? view, host);
				if (op.ref) log.push(op.ref.name + '@' + op.ref.oid.slice(0, 4) + ':' + outcome);
			}
		}
	});
	base.log = log;
	t.teardown(() => base.close());
	await base.ready();
	return base;
}

function append(base, op) {
	return base.append(c.encode(Op, op));
}

function replicate(...bases) {
	const streams = [];
	for (let i = 0; i < bases.length; i++) {
		for (let j = i + 1; j < bases.length; j++) {
			const a = bases[i].replicate(true);
			const b = bases[j].replicate(false);
			a.pipe(b).pipe(a);
			a.on('error', () => {});
			b.on('error', () => {});
			streams.push(a, b);
		}
	}
	return () => {
		for (const stream of streams) stream.destroy();
	};
}

async function sync(...bases) {
	for (let round = 0; round < 60; round++) {
		let level = true;
		for (const a of bases) {
			await a.updated();
			for (const b of bases) {
				if (a === b) continue;
				await b.updated();
				const info = await b.system.get(a.local.key);
				if ((info ? info.length : 0) < a.local.length) level = false;
			}
		}
		if (level) {
			for (const base of bases) await base.flush();
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
	throw new Error('sync timed out');
}

async function dump(base) {
	await base.updated();
	const db = HyperDB.bee2(base.bee, def, { autoUpdate: true });
	await db.ready();
	const branches = await db.find('@gip/branches').toArray();
	const objects = await db.find('@gip/objects').toArray();
	return {
		branches: branches.map((row) => row.name + '=' + row.commitOid),
		objects: objects.map((row) => row.oid).sort()
	};
}

async function settle(t, a, b) {
	for (let round = 0; round < 40; round++) {
		const left = JSON.stringify(await dump(a));
		const right = JSON.stringify(await dump(b));
		if (left === right) {
			t.comment('converged after ' + round + ' settling rounds');
			return true;
		}
		await a.update();
		await b.update();
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	t.comment('A: ' + JSON.stringify((await dump(a)).branches));
	t.comment('B: ' + JSON.stringify((await dump(b)).branches));
	return false;
}

function obj(oid) {
	return { oid, type: 'blob', size: 3, data: [...b4a.from('abc')] };
}

async function pair(t, opts) {
	const a = await create(t, null, opts);
	const b = await create(t, a.key, opts);
	const stop = replicate(a, b);
	t.teardown(stop, { order: 1 });
	await append(a, { addWriter: b.local.id });
	await sync(a, b);
	t.ok(b.writable, 'the second writer is seated');
	return { a, b, stop };
}

test('an op whose expected tip does not match is dropped, not thrown', async function (t) {
	const base = await create(t);

	await append(base, {
		objects: [obj('a'.repeat(40))],
		ref: { name: 'main', expected: null, oid: 'a'.repeat(40) }
	});
	await base.update();

	await append(base, {
		objects: [obj('b'.repeat(40))],
		ref: { name: 'main', expected: null, oid: 'b'.repeat(40) }
	});
	await base.update();

	t.alike(base.log, ['main@aaaa:applied', 'main@bbbb:dropped'], 'the stale op is dropped');
	t.ok(base.opened, 'and the base is still open');

	const state = await dump(base);
	t.alike(state.branches, ['main=' + 'a'.repeat(40)], 'the ref did not move');
	t.alike(state.objects, ['a'.repeat(40), 'b'.repeat(40)], 'but its objects are kept');
});

test('two writers racing the same ref converge on one winner', async function (t) {
	const { a, b, stop } = await pair(t);

	await append(a, {
		objects: [obj('0'.repeat(40))],
		ref: { name: 'main', expected: null, oid: '0'.repeat(40) }
	});
	await sync(a, b);
	await stop();

	await append(a, {
		objects: [obj('a'.repeat(40))],
		ref: { name: 'main', expected: '0'.repeat(40), oid: 'a'.repeat(40) }
	});
	await append(b, {
		objects: [obj('b'.repeat(40))],
		ref: { name: 'main', expected: '0'.repeat(40), oid: 'b'.repeat(40) }
	});
	await a.update();
	await b.update();
	t.unlike(
		(await dump(a)).branches,
		(await dump(b)).branches,
		'while partitioned the two disagree'
	);

	const again = replicate(a, b);
	t.teardown(again, { order: 1 });
	await sync(a, b);

	const settled = await settle(t, a, b);
	t.ok(settled, 'after the merge both peers hold the same view');
	const left = await dump(a);
	const right = await dump(b);
	t.is(left.branches.length, 1, 'main points at exactly one commit');
	t.ok(
		left.branches[0] === 'main=' + 'a'.repeat(40) || left.branches[0] === 'main=' + 'b'.repeat(40),
		'and it is one of the two racers: ' + left.branches[0]
	);
	t.alike(
		left.objects,
		['0', 'a', 'b'].map((ch) => ch.repeat(40)),
		'both pushes kept their objects'
	);
});

test('a real fork and undo reapplies ops in a new order and still converges', async function (t) {
	const { a, b, stop } = await pair(t);
	await stop();

	for (let i = 0; i < 4; i++) {
		await append(a, { objects: [obj('a' + i + 'a'.repeat(38))] });
		await append(b, { objects: [obj('b' + i + 'b'.repeat(38))] });
	}
	await append(a, { ref: { name: 'left', expected: null, oid: 'a'.repeat(40) } });
	await append(b, { ref: { name: 'right', expected: null, oid: 'b'.repeat(40) } });
	await a.update();
	await b.update();

	const beforeA = (await dump(a)).objects.length;
	const again = replicate(a, b);
	t.teardown(again, { order: 1 });
	await sync(a, b);

	const left = await dump(a);
	const right = await dump(b);
	t.ok(left.objects.length > beforeA, 'the merge brought in the other writer');
	t.alike(left, right, 'both peers agree after a real reorder');
	t.is(left.objects.length, 8, 'every object op survived in either order');
	t.alike(left.branches.sort(), right.branches.sort(), 'and both refs landed');
});

test('an apply view without autoUpdate silently diverges on the same ops', async function (t) {
	const { a, b, stop } = await pair(t, { stale: true });

	await append(a, { ref: { name: 'main', expected: null, oid: '0'.repeat(40) } });
	await sync(a, b);
	await stop();

	await append(a, { ref: { name: 'main', expected: '0'.repeat(40), oid: 'a'.repeat(40) } });
	await append(b, { ref: { name: 'main', expected: '0'.repeat(40), oid: 'b'.repeat(40) } });
	await a.update();
	await b.update();

	const again = replicate(a, b);
	t.teardown(again, { order: 1 });
	await sync(a, b);

	t.absent(
		await settle(t, a, b),
		'reads in apply must follow autobase undo or two peers derive different views'
	);
});

test('replaying the same op twice leaves the same view', async function (t) {
	const base = await create(t);
	const op = {
		objects: [obj('c'.repeat(40))],
		ref: { name: 'main', expected: null, oid: 'c'.repeat(40) }
	};

	await append(base, op);
	await base.update();
	const once = await dump(base);

	await append(base, op);
	await base.update();
	const twice = await dump(base);

	t.alike(twice, once, 'the second copy changes nothing');
	t.is(base.log[1].endsWith(':dropped'), true, 'because its expected tip no longer matches');
});
