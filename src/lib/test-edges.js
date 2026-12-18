// @ts-nocheck
import test from 'brittle';
import { parseEdges, showEdge, withEdge, withoutEdge, askState, edgeKind } from './edges.js';

test('a reference is read out of the body it was typed in', function (t) {
	t.alike(parseEdges('closes:#2'), [{ kind: 'closes', to: 2 }], 'on its own');
	t.alike(
		parseEdges('tidies the keystore\n\ncloses:#2 partial:#7'),
		[
			{ kind: 'closes', to: 2 },
			{ kind: 'partial', to: 7 }
		],
		'and several in prose'
	);
	t.alike(parseEdges('CLOSES:#2'), [{ kind: 'closes', to: 2 }], 'however it was cased');
	t.alike(parseEdges('re:#12'), [{ kind: 're', to: 12 }], 'a quote is a reference too');
});

test('what is not a reference', function (t) {
	t.alike(parseEdges('fixes #2'), [], 'no prefix, no link');
	t.alike(parseEdges('closes #2'), [], 'a space instead of a colon is prose');
	t.alike(parseEdges('closes:2'), [], 'and so is a number without a hash');
	t.alike(parseEdges('unblocks:#2'), [], 'the word is unlocks');
	t.alike(parseEdges('closes:#0'), [], 'there is no change zero');
	t.alike(parseEdges(''), [], 'nothing says nothing');
	t.alike(parseEdges(null), [], 'and neither does nothing at all');
});

test('the same reference twice is one reference', function (t) {
	t.alike(parseEdges('closes:#2 and also closes:#2'), [{ kind: 'closes', to: 2 }], 'once');
	t.is(parseEdges('closes:#2 partial:#2').length, 2, 'two kinds about one want are two');
});

test('a reference goes into the body and comes back out', function (t) {
	t.is(withEdge('', { kind: 'closes', to: 2 }), 'closes:#2', 'into an empty body');
	t.is(
		withEdge('does a thing', { kind: 'closes', to: 2 }),
		'does a thing\ncloses:#2',
		'onto prose'
	);
	t.is(
		withEdge('does a thing\ncloses:#2', { kind: 'closes', to: 2 }),
		'does a thing\ncloses:#2',
		'and never twice'
	);
	t.is(
		withoutEdge('does a thing\ncloses:#2', { kind: 'closes', to: 2 }),
		'does a thing',
		'and out'
	);
	t.is(
		withoutEdge('closes:#2 partial:#7', { kind: 'closes', to: 2 }),
		'partial:#7',
		'leaving the others'
	);
});

test('a kind is one of four', function (t) {
	t.is(edgeKind('closes'), 'closes', 'closes');
	t.is(edgeKind('PARTIAL'), 'partial', 'however it was written');
	t.is(edgeKind('fixes'), null, 'and nothing else');
	t.is(showEdge({ kind: 'unlocks', to: 9 }), 'unlocks:#9', 'shown as it is typed');
});

test('a want is done only when something says closes', function (t) {
	const phaseOf = (n) => ({ 6: 'landed', 7: 'sketch', 8: 'released' })[n] ?? '';

	t.is(
		askState(2, [{ from: 6, kind: 'closes', to: 2 }], phaseOf).state,
		'done',
		'a landed closes closes it'
	);
	t.is(
		askState(2, [{ from: 8, kind: 'closes', to: 2 }], phaseOf).state,
		'done',
		'and so does a released one'
	);
	t.is(
		askState(2, [{ from: 7, kind: 'closes', to: 2 }], phaseOf).state,
		'open',
		'a closes that has not landed closes nothing'
	);
	t.is(askState(2, [], phaseOf).state, 'open', 'and nothing pointing at it leaves it open');
});

test('partials never close, however many there are', function (t) {
	const phaseOf = () => 'landed';
	const many = [
		{ from: 6, kind: 'partial', to: 2 },
		{ from: 7, kind: 'partial', to: 2 },
		{ from: 8, kind: 'partial', to: 2 }
	];
	const said = askState(2, many, phaseOf);
	t.is(said.state, 'partial', 'three landed partials is still partial');
	t.is(said.partials, 3, 'and it says how many');

	const last = askState(2, [...many, { from: 9, kind: 'closes', to: 2 }], phaseOf);
	t.is(last.state, 'done', 'the last one had to say closes');
	t.alike(last.by, [9], 'and that is what closed it');
});

test('a want waits on what unlocks it', function (t) {
	const phaseOf = (n) => (n === 6 ? 'sketch' : 'landed');

	const waiting = askState(2, [{ from: 6, kind: 'unlocks', to: 2 }], phaseOf);
	t.is(waiting.state, 'waiting', 'while the work is unlanded it is waiting');
	t.alike(waiting.waiting, [6], 'on that one');

	const freed = askState(2, [{ from: 7, kind: 'unlocks', to: 2 }], phaseOf);
	t.is(freed.state, 'open', 'once it lands the want is merely open');
});

test('a quote changes nothing about a want', function (t) {
	const phaseOf = () => 'released';
	t.is(askState(2, [{ from: 6, kind: 're', to: 2 }], phaseOf).state, 'open', 'a quote is a quote');
});

test('references to other wants are not this want', function (t) {
	const phaseOf = () => 'landed';
	t.is(
		askState(2, [{ from: 6, kind: 'closes', to: 3 }], phaseOf).state,
		'open',
		'closing #3 leaves #2 alone'
	);
});
