// @ts-nocheck
import test from 'brittle';
import { askedFor } from './asked.js';

test('a bare repo link asks for nothing', async function (t) {
	const out = askedFor('git+pear://abc/gear');
	t.is(out.url, 'git+pear://abc/gear', 'the link is the link');
	t.is(out.at, '', 'and there is nowhere else to go');
});

test('a held change link asks for that change', async function (t) {
	const out = askedFor('git+pear://abc/gear?/change/7');
	t.is(out.url, 'git+pear://abc/gear', 'the query comes off before the link is followed');
	t.is(out.at, '/change/7', 'and it lands on the change');
});

test('a push offer asks to open a change against the ref', async function (t) {
	const out = askedFor('git+pear://abc/gear?/cr/work');
	t.is(out.url, 'git+pear://abc/gear', 'the repo is what gets added');
	t.is(out.at, '/change?cr=work', 'and the ref comes with it');
});

test('a ref with slashes keeps every segment', async function (t) {
	const out = askedFor('git+pear://abc/gear?/cr/fix/the/thing');
	t.is(out.at, '/change?cr=fix%2Fthe%2Fthing', 'the whole ref survives the round trip');
});

test('a ref that was escaped on the way out comes back as it was', async function (t) {
	const out = askedFor('git+pear://abc/gear?/cr/fix%20it');
	t.is(out.at, '/change?cr=fix%20it', 'a space stays a space, escaped once');
});

test('a query that is not a known ask is left alone', async function (t) {
	const out = askedFor('git+pear://abc/gear?storage=/tmp/x');
	t.is(out.url, 'git+pear://abc/gear?storage=/tmp/x', 'the link keeps its query');
	t.is(out.at, '', 'and asks for nothing');
});
