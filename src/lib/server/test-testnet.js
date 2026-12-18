// @ts-nocheck
import test from 'brittle';
import { bootstrapFlag, readNodes } from './testnet.js';

test('the bootstrap flag is read out of argv wherever it lands', function (t) {
	t.is(bootstrapFlag(['node', 'app', '--bootstrap', '127.0.0.1:49737']), '127.0.0.1:49737');
	t.is(bootstrapFlag(['--bootstrap=127.0.0.1:1']), '127.0.0.1:1');
	t.is(bootstrapFlag([]), null, 'and an ordinary run joins the real network');
	t.is(bootstrapFlag(['--bootstrap', '--width', '10']), null, 'a flag with no value is no flag');
});

test('a bootstrap reads as host and port, and junk is left out', function (t) {
	t.alike(readNodes('127.0.0.1:49737'), [{ host: '127.0.0.1', port: 49737 }]);
	t.alike(readNodes('a:1, b:2'), [
		{ host: 'a', port: 1 },
		{ host: 'b', port: 2 }
	]);
	t.alike(readNodes('nope'), [], 'no port is not a node');
	t.alike(readNodes('a:0'), [], 'and nor is port zero');
	t.alike(readNodes('a:70000'), [], 'or a port that does not exist');
});
