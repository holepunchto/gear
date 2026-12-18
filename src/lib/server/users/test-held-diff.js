// @ts-nocheck
import test from 'brittle';
import gip from 'gip-remote';
import { blob, tree, commit } from './git-fixtures.js';
import { heldDiff, heldText, describeHeld, refDiff } from './held.js';

const { ops } = gip;

function push(objects) {
	return ops.encode('objects', {
		objects: objects.map(({ oid, type, size, data }) => ({ oid, type, size, data }))
	});
}

function store(objects) {
	const map = new Map();
	for (const object of objects) map.set(object.oid, object);
	return async (oid) => map.get(oid) ?? null;
}

function pair() {
	const a1 = blob('one\ntwo\nthree');
	const b1 = blob('going');
	const d1 = blob('deep');
	const deep = tree([{ mode: '100644', name: 'd.txt', oid: d1.oid }]);
	const root1 = tree([
		{ mode: '100644', name: 'a.txt', oid: a1.oid },
		{ mode: '100644', name: 'b.txt', oid: b1.oid },
		{ mode: '40000', name: 'deep', oid: deep.oid }
	]);
	const first = commit({ tree: root1.oid, message: 'first', time: 1700000000 });

	const a2 = blob('one\nTWO\nthree');
	const c2 = blob('fresh');
	const root2 = tree([
		{ mode: '100644', name: 'a.txt', oid: a2.oid },
		{ mode: '100644', name: 'c.txt', oid: c2.oid },
		{ mode: '40000', name: 'deep', oid: deep.oid }
	]);
	const second = commit({
		tree: root2.oid,
		parents: [first.oid],
		message: 'second',
		time: 1700000100
	});

	return {
		base: [a1, b1, d1, deep, root1, first],
		sent: [a2, c2, root2, second],
		blobs: { a1, a2, b1, c2 },
		commits: { first, second }
	};
}

test('a change says which files moved, not which files exist', async function (t) {
	const { base, sent } = pair();
	const seen = await heldDiff(push(sent), store(base));

	t.is(seen.base, 'commit', 'the parent was found');
	t.is(seen.files.length, 3, 'three paths moved');
	t.alike(
		seen.files.map((f) => f.path + ' ' + f.status),
		['a.txt changed', 'b.txt removed', 'c.txt added'],
		'and each is named with what happened to it'
	);
	t.absent(
		seen.files.some((f) => f.path.startsWith('deep/')),
		'a subtree that did not move is not walked into'
	);
});

test('a changed file carries both sides', async function (t) {
	const { base, sent, blobs } = pair();
	const seen = await heldDiff(push(sent), store(base));
	const moved = seen.files.find((f) => f.path === 'a.txt');

	t.is(moved.was, blobs.a1.oid, 'the object it was');
	t.is(moved.is, blobs.a2.oid, 'and the one it is');

	const before = await heldText(push(sent), moved.was, store(base));
	const after = await heldText(push(sent), moved.is, store(base));
	t.is(before.text, 'one\ntwo\nthree', 'the old text comes from the repo');
	t.is(after.text, 'one\nTWO\nthree', 'the new text comes off the change');
});

test('a removed file has no new side and an added one has no old side', async function (t) {
	const { base, sent } = pair();
	const seen = await heldDiff(push(sent), store(base));

	const gone = seen.files.find((f) => f.path === 'b.txt');
	t.is(gone.is, '', 'nothing on the new side');
	t.ok(gone.was, 'and an object on the old');

	const fresh = seen.files.find((f) => f.path === 'c.txt');
	t.is(fresh.was, '', 'nothing on the old side');
	t.ok(fresh.is, 'and an object on the new');
});

test('a first commit is all additions', async function (t) {
	const file = blob('hello');
	const root = tree([{ mode: '100644', name: 'r.txt', oid: file.oid }]);
	const only = commit({ tree: root.oid, message: 'root' });

	const seen = await heldDiff(push([file, root, only]), store([]));
	t.is(seen.base, 'root', 'there is no parent to compare against');
	t.is(seen.files.length, 1, 'and the one file it brought');
	t.is(seen.files[0].status, 'added');
});

test('a parent the install does not have is said so, not guessed at', async function (t) {
	const { sent } = pair();
	const seen = await heldDiff(push(sent), store([]));

	t.is(seen.base, 'missing', 'the parent could not be read');
	t.ok(seen.files.length > 0, 'the carried files are still listed');
	t.ok(
		seen.files.every((f) => f.status === 'carried'),
		'but none of them claims to have changed'
	);
});

test('a payload that is not a push diffs to nothing', async function (t) {
	const ref = ops.encode('ref', { ref: 'refs/heads/main', oid: 'a'.repeat(40) });
	const seen = await heldDiff(ref, store([]));
	t.is(seen.kind, 'ref');
	t.alike(seen.files, []);
	t.is(describeHeld(ref).refs[0].name, 'refs/heads/main', 'a ref op names the ref it moves');

	const junk = await heldDiff(Buffer.from('not an op'), store([]));
	t.is(junk.kind, 'unreadable');
	t.alike(junk.files, []);
});

test('text asked for by an object nobody has comes back null', async function (t) {
	const { sent, base } = pair();
	t.is(await heldText(push(sent), 'f'.repeat(40), store(base)), null);
	t.is(await heldText(push(sent), '', store(base)), null);
});

test('a branch diffs against where it left the trunk', async function (t) {
	const { base, sent, commits, blobs } = pair();
	const deep = base.find((one) => one.type === 'tree');
	const a3 = blob('one\nTWO\nthree\nfour');
	const top = tree([
		{ mode: '100644', name: 'a.txt', oid: a3.oid },
		{ mode: '100644', name: 'c.txt', oid: blobs.c2.oid },
		{ mode: '40000', name: 'deep', oid: deep.oid }
	]);
	const third = commit({
		tree: top.oid,
		parents: [commits.second.oid],
		message: 'third',
		time: 1700000200
	});

	const all = store([...base, ...sent, a3, top, third]);
	const seen = await refDiff(all, third.oid, commits.first.oid);

	t.is(seen.base, 'commit', 'the fork point was found');
	t.alike(
		seen.files.map((f) => f.path + ' ' + f.status),
		['a.txt changed', 'b.txt removed', 'c.txt added'],
		'everything between the fork and the tip is in it'
	);

	const near = await refDiff(all, third.oid, commits.second.oid);
	t.alike(
		near.files.map((f) => f.path + ' ' + f.status),
		['a.txt changed'],
		'and against its own parent, only what the tip commit did'
	);

	const before = await heldText(null, near.files[0].was, all);
	const after = await heldText(null, near.files[0].is, all);
	t.is(before.text, 'one\nTWO\nthree', 'the old side reads out of the repo');
	t.is(after.text, 'one\nTWO\nthree\nfour', 'and so does the new one');
});

test('a branch that is the trunk has nothing of its own', async function (t) {
	const { base, sent, commits } = pair();
	const all = store([...base, ...sent]);

	const same = await refDiff(all, commits.second.oid, commits.second.oid);
	t.alike(same.files, [], 'a branch sitting on the trunk tip changed nothing');

	const root = await refDiff(all, commits.first.oid, '');
	t.is(root.base, 'root', 'with no trunk to fork from it is read from nothing');
	t.is(root.files.length, 3, 'and everything on it counts as added');

	const nothing = await refDiff(all, '', commits.second.oid);
	t.is(nothing.base, 'none', 'a branch nobody has pushed reads as nothing');
	t.alike(nothing.files, []);
});
