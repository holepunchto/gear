// @ts-nocheck
import test from 'brittle';
import { storageFlag } from './storage.js';

test('the storage flag is read out of argv wherever it lands', function (t) {
	t.is(storageFlag(['gear', '--storage', '/tmp/one']), '/tmp/one', 'as two arguments');
	t.is(storageFlag(['gear', '--storage=/tmp/two']), '/tmp/two', 'or joined by an equals');
	t.is(
		storageFlag(['gear', '-psn_0_12345', '--storage', '/tmp/three']),
		'/tmp/three',
		'past whatever macOS puts in front of it'
	);
});

test('a flag with nothing usable after it is no flag at all', function (t) {
	t.is(storageFlag(['gear', '--storage']), null, 'with nothing following');
	t.is(storageFlag(['gear', '--storage', '--other']), null, 'or another flag following');
	t.is(storageFlag(['gear', '--storage=']), null, 'or an empty value');
	t.is(storageFlag(['gear']), null, 'and none given is none found');
	t.is(storageFlag([]), null, 'nor does an empty argv throw');
	t.is(storageFlag(null), null, 'nor does no argv at all');
});

test('the first usable one wins, so a later stray cannot move the store', function (t) {
	t.is(storageFlag(['--storage', '/tmp/first', '--storage', '/tmp/second']), '/tmp/first');
});
