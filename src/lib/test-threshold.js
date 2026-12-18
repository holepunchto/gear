// @ts-nocheck
import test from 'brittle';
import { readThreshold, showThreshold, thresholdVotes } from './threshold.js';

test('a threshold reads as a count or as a share', function (t) {
	t.alike(readThreshold('2'), { percent: 0, modifier: 2 }, 'a plain count');
	t.alike(readThreshold('80%'), { percent: 80, modifier: 0 }, 'a share');
	t.alike(readThreshold('50%+1'), { percent: 50, modifier: 1 }, 'a share and one more');
	t.alike(readThreshold('100%-1'), { percent: 100, modifier: -1 }, 'a share less one');
	t.alike(readThreshold(' 60 % + 2 '), { percent: 60, modifier: 2 }, 'spaced out');
});

test('what is not a threshold is refused rather than guessed at', function (t) {
	t.is(readThreshold('50%+'), null, 'a step with no integer');
	t.is(readThreshold('half'), null, 'a word');
	t.is(readThreshold(''), null, 'nothing');
	t.is(readThreshold('-1'), null, 'a negative count');
});

test('a share keeps its shape when shown', function (t) {
	t.is(showThreshold({ percent: 60, modifier: 1 }), '60%+1', 'plus survives');
	t.is(showThreshold({ percent: 100, modifier: -1 }), '100%−1', 'minus survives');
	t.is(showThreshold({ percent: 80, modifier: 0 }), '80%', 'a bare share');
	t.is(showThreshold({ percent: 0, modifier: 2 }), '2', 'a count is just a count');
	t.is(showThreshold(null), '', 'nothing to show');
});

test('the votes a share comes to match what hyperentity would count', function (t) {
	t.is(thresholdVotes({ percent: 50, modifier: 0 }, 4), 2, 'half of four');
	t.is(thresholdVotes({ percent: 50, modifier: 1 }, 4), 3, 'half of four and one more');
	t.is(thresholdVotes({ percent: 100, modifier: -1 }, 4), 3, 'all of four less one');
	t.is(thresholdVotes({ percent: 60, modifier: 0 }, 3), 2, 'rounded up, never down');
	t.is(thresholdVotes({ percent: 0, modifier: 0 }, 4), 0, 'a retired Pod needs nothing');
	t.is(thresholdVotes({ percent: 50, modifier: 0 }, 0), 1, 'an empty pool still needs one');
	t.is(thresholdVotes({ percent: 100, modifier: 5 }, 3), 3, 'never more than the pool');
});

test('a bar is only ever shown as the expression, never as a tally', function (t) {
	t.is(showThreshold({ percent: 50, modifier: 1 }), '50%+1', 'a share keeps its shape');
	t.is(showThreshold({ percent: 100, modifier: -1 }), '100%−1', 'a tenure bar reads the same way');
	t.is(showThreshold({ percent: 0, modifier: 2 }), '2', 'and a count is just the count');
});
