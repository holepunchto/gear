// @ts-nocheck
import test from 'brittle';
import { releaseCuts, cutsByCommit, hasCode, isAsk, ASK, CODE } from './change.js';

const tag = (name, seconds) => ({ tag: 'refs/tags/' + name, name, timestamp: seconds });
const row = (number, phase, landedAt = 0) => ({ number, phase, landedAt, at: landedAt });

test('a release holds the changes that landed before it was cut', function (t) {
	const tags = [tag('v1.0.0', 1000), tag('v1.1.0', 2000)];
	const rows = [
		row(1, 'released', 500 * 1000),
		row(2, 'released', 1500 * 1000),
		row(3, 'released', 1800 * 1000)
	];

	const cuts = releaseCuts(rows, tags);
	t.is(cuts.length, 2, 'two releases hold them');
	t.is(cuts[0].version, 'v1.1.0', 'newest first');
	t.alike(cuts[0].numbers, [2, 3], 'which took the two after v1.0.0');
	t.alike(cuts[1].numbers, [1], 'and v1.0.0 took the one before it');
});

test('a landed change is in no release until one is cut over it', function (t) {
	const cuts = releaseCuts([row(1, 'landed', 500 * 1000)], [tag('v1.0.0', 1000)]);
	t.alike(cuts, [], 'landing is not releasing');
});

test('a released change past every tag is held on its own', function (t) {
	const cuts = releaseCuts([row(1, 'released', 5000 * 1000)], [tag('v1.0.0', 1000)]);
	t.is(cuts.length, 1, 'one group');
	t.is(cuts[0].tag, null, 'with no tag');
	t.alike(cuts[0].numbers, [1], 'holding it');
});

test('no tags at all leaves every released change in one untagged group', function (t) {
	const cuts = releaseCuts([row(1, 'released', 10), row(2, 'released', 20)], []);
	t.is(cuts.length, 1, 'one group');
	t.alike(cuts[0].numbers, [1, 2], 'holding both');
	t.is(cuts[0].version, null, 'and no version to call it');
});

test('a tag that holds nothing is not a group', function (t) {
	const cuts = releaseCuts([row(1, 'released', 1500 * 1000)], [tag('v1', 1000), tag('v2', 2000)]);
	t.is(cuts.length, 1, 'only the one that holds something');
	t.is(cuts[0].version, 'v2', 'which is v2');
});

test('a timestamp in milliseconds is read as milliseconds', function (t) {
	const cuts = releaseCuts(
		[row(1, 'released', 1_700_000_000_000)],
		[{ tag: 'refs/tags/v1', name: 'v1', timestamp: 1_700_000_001_000 }]
	);
	t.alike(cuts[0].numbers, [1], 'and still holds the change');
});

test('a row is a want or work by where it opened', function (t) {
	t.ok(isAsk({ entry: 'ask', phase: 'ask' }), 'an Ask');
	t.ok(isAsk({ entry: 'task', phase: 'task' }), 'a Task');
	t.ok(hasCode({ entry: 'sketch', phase: 'review' }), 'a Sketch');
	t.ok(hasCode({ entry: 'landed', phase: 'landed' }), 'a push that landed on the spot');
	t.ok(isAsk({ entry: 'ask', phase: 'ask' }), 'the same question asked the short way');
});

test('the lanes are two sets, not one line', function (t) {
	t.alike(ASK, ['ask', 'task'], 'asks are a stack');
	t.alike(CODE, ['sketch', 'review', 'landed', 'released'], 'the phases with code in them');
	t.absent(
		ASK.some((one) => CODE.includes(one)),
		'and nothing is in both'
	);
});

const HISTORY = ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'];
const sealedAt = (name, commit, seconds = 0) => ({
	tag: 'refs/tags/' + name,
	name,
	commit,
	timestamp: seconds
});
const landedAt = (number, commit, phase = 'released') => ({ number, commit, oid: commit, phase });

test('a release holds the changes its tag has in its history', function (t) {
	const cuts = cutsByCommit(
		[landedAt(1, 'b'), landedAt(2, 'd'), landedAt(3, 'f')],
		[sealedAt('v1.0.0', 'c'), sealedAt('v1.1.0', 'e')],
		HISTORY
	);

	t.is(cuts.length, 3, 'two releases and what is not in one yet');
	t.is(cuts[0].version, 'v1.1.0', 'newest first');
	t.alike(cuts[0].numbers, [2], 'holding the change between the two tags');
	t.alike(cuts[1].numbers, [1], 'and the older tag holds what came before it');
	t.is(cuts[2].tag, null, 'the change ahead of both tags is in neither');
	t.alike(cuts[2].numbers, [3], 'and waits on its own');
});

test('a change after the newest tag is held on its own, not folded into it', function (t) {
	const cuts = cutsByCommit([landedAt(9, 'g')], [sealedAt('v1.0.0', 'c')], HISTORY);
	t.is(cuts[0].tag, null, 'the first group has no tag');
	t.alike(cuts[0].numbers, [9], 'and holds it');
});

test('a tag cut later than a change still holds it when it is behind the tag', function (t) {
	const cuts = cutsByCommit(
		[landedAt(1, 'b')],
		[sealedAt('v1.0.0', 'c', 10), sealedAt('v2.0.0', 'd', 5)],
		HISTORY
	);
	t.is(cuts.length, 1, 'one group holds it');
	t.is(cuts[0].version, 'v1.0.0', 'the first release it was in, whatever the clocks said');
});

test('a change whose commit is nowhere in the history is not quietly released', function (t) {
	const cuts = cutsByCommit([landedAt(1, 'zz')], [sealedAt('v1.0.0', 'c')], HISTORY);
	t.is(cuts.length, 1, 'it is reported');
	t.is(cuts[0].tag, null, 'as unreleased');
	t.alike(cuts[0].numbers, [1], 'rather than attributed to a release it is not in');
});

test('nothing to place against is no answer at all, so the caller can fall back', function (t) {
	t.is(cutsByCommit([landedAt(1, 'b')], [], HISTORY), null, 'no tags');
	t.is(cutsByCommit([landedAt(1, 'b')], [sealedAt('v1', 'zz')], HISTORY), null, 'no tag placed');
});

test('a landed change is in no release until a tag is cut over it', function (t) {
	const cuts = cutsByCommit([landedAt(1, 'b', 'landed')], [sealedAt('v1.0.0', 'c')], HISTORY);
	t.alike(cuts, [], 'landing is not releasing');
});
