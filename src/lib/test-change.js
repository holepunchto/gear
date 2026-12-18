// @ts-nocheck
import test from 'brittle';
import {
	FLOW,
	OFF,
	rank,
	phaseName,
	offFlow,
	external as seam,
	entryOf,
	reached,
	inferred,
	observed,
	byStage
} from './change.js';

const row = (over = {}) => ({
	id: 'c1',
	repo: 'gear',
	pod: 'platform',
	bar: 2,
	phase: 'review',
	entry: 'review',
	at: 1,
	...over
});

test('the states run ask to released, with dropped off that line', function (t) {
	t.alike(FLOW, ['ask', 'task', 'sketch', 'review', 'landed', 'released'], 'six, in order');
	t.alike(OFF, ['dropped'], 'and one where a change stops instead');
	t.is(rank('ask'), 0, 'ask is first');
	t.is(rank('released'), 5, 'released is last');
	t.is(rank('nonsense'), 0, 'anything unknown reads as the first rather than throwing');
	t.is(phaseName('sketch'), 'Sketch', 'and a name to show');
	t.ok(offFlow('dropped'), 'dropped is off the line');
	t.absent(offFlow('review'), 'review is on it');
});

test('released is the seam, where a key from outside the entity is spent', function (t) {
	t.ok(seam('released'), 'releasing crosses it');
	for (const phase of ['ask', 'task', 'sketch', 'review', 'landed']) {
		t.absent(seam(phase), phase + ' does not');
	}
});

test('a phase behind where a change is counts as reached', function (t) {
	const held = row({ phase: 'review', entry: 'task' });
	t.ok(reached(held, 'task'), 'the one it came through');
	t.ok(reached(held, 'review'), 'the one it is at');
	t.absent(reached(held, 'landed'), 'but not one it has not got to');
});

test('a change opened partway through has the phases below it implied, not done', function (t) {
	const straight = row({ phase: 'landed', entry: 'landed' });

	t.ok(reached(straight, 'review'), 'review is behind it');
	t.ok(inferred(straight, 'review'), 'but only by implication');
	t.absent(observed(straight, 'review'), 'so it is never shown as reviewed');
	t.ok(inferred(straight, 'ask'), 'nor as ever having been asked for');

	t.ok(observed(straight, 'landed'), 'where it opened is observed');
	t.absent(inferred(straight, 'landed'), 'and not implied');
});

test('a change that came the whole way has nothing implied', function (t) {
	const full = row({ phase: 'released', entry: 'ask' });
	t.ok(observed(full, 'ask'), 'the ask happened');
	t.ok(observed(full, 'sketch'), 'the sketch happened');
	t.ok(observed(full, 'review'), 'review happened');
	t.ok(observed(full, 'landed'), 'landing happened');
	t.ok(observed(full, 'released'), 'and so did releasing');
	t.absent(inferred(full, 'ask'), 'with nothing taken on trust');
});

test('a row with no entry recorded is read as having opened where it is', function (t) {
	const old = row({ phase: 'landed', entry: undefined });
	t.is(entryOf(old), 'landed', 'so an older row claims no history it cannot show');
	t.ok(inferred(old, 'review'), 'and what is behind it stays implied');
});

test('rows fall into one column each, newest first', function (t) {
	const columns = byStage([
		row({ id: 'a', phase: 'review', at: 1 }),
		row({ id: 'b', phase: 'review', at: 3 }),
		row({ id: 'c', phase: 'landed', entry: 'landed', at: 2 }),
		row({ id: 'd', phase: 'nonsense', at: 4 })
	]);

	t.is(columns.review.length, 3, 'an unknown phase falls back to review');
	t.alike(
		columns.review.map((r) => r.id),
		['d', 'b', 'a'],
		'newest first'
	);
	t.is(columns.landed.length, 1, 'and landed holds its own');
	t.is(columns.public, undefined, 'and no column for a state that is not one');
	t.is(columns.dropped.length, 0, 'with the off-line states still present');
});

test('a change that stopped is behind nothing', function (t) {
	const dropped = row({ phase: 'dropped', entry: 'review' });
	t.absent(reached(dropped, 'ask'), 'a dropped change claims no progress');
	t.absent(observed(dropped, 'review'), 'not even the state it stopped in');

	const stale = row({ phase: 'stale', entry: 'task' });
	t.absent(reached(stale, 'task'), 'and neither does a stale one');
});
