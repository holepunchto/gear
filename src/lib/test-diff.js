// @ts-nocheck
import test from 'brittle';
import { split, binary, rowsOf, hunksOf, diff } from './diff.js';

test('split', (t) => {
	t.alike(split(''), []);
	t.alike(split('a'), ['a']);
	t.alike(split('a\nb\n'), ['a', 'b']);
	t.alike(split('a\r\nb'), ['a', 'b']);
	t.alike(split('a\n\nb'), ['a', '', 'b']);
});

test('binary', (t) => {
	t.is(binary('plain'), false);
	t.is(binary('two\u0000parts'), true);
	t.is(binary(''), false);
});

test('a file that gained a line', (t) => {
	const rows = rowsOf('a\nb', 'a\nx\nb');
	t.is(rows.length, 3);
	t.alike(
		rows.map((r) => r.sign),
		[' ', '+', ' ']
	);
	t.is(rows[1].text, 'x');
	t.is(rows[1].now, 2);
	t.is(rows[1].old, 0);
	t.is(rows[2].old, 2);
	t.is(rows[2].now, 3);
});

test('a file that lost a line', (t) => {
	const rows = rowsOf('a\nx\nb', 'a\nb');
	t.alike(
		rows.map((r) => r.sign),
		[' ', '-', ' ']
	);
	t.is(rows[1].text, 'x');
	t.is(rows[1].old, 2);
	t.is(rows[1].now, 0);
});

test('a line replaced reads as one out and one in', (t) => {
	const rows = rowsOf('a\nb\nc', 'a\nB\nc');
	const signs = rows.map((r) => r.sign).join('');
	t.ok(signs === ' -+ ' || signs === ' +- ');
	t.is(rows.filter((r) => r.sign === '-')[0].text, 'b');
	t.is(rows.filter((r) => r.sign === '+')[0].text, 'B');
});

test('a new file is all additions', (t) => {
	const rows = rowsOf('', 'a\nb');
	t.alike(
		rows.map((r) => r.sign),
		['+', '+']
	);
	t.alike(
		rows.map((r) => r.now),
		[1, 2]
	);
});

test('a removed file is all removals', (t) => {
	const rows = rowsOf('a\nb', '');
	t.alike(
		rows.map((r) => r.sign),
		['-', '-']
	);
	t.alike(
		rows.map((r) => r.old),
		[1, 2]
	);
});

test('an unchanged file has no rows that count', (t) => {
	const out = diff('a\nb\nc', 'a\nb\nc');
	t.is(out.added, 0);
	t.is(out.removed, 0);
	t.is(out.hunks.length, 0);
});

test('hunks carry only what is near a change', (t) => {
	const before = Array.from({ length: 40 }, (_, i) => 'line ' + i).join('\n');
	const after = before.replace('line 20', 'line twenty');
	const out = diff(before, after, 3);
	t.is(out.hunks.length, 1);
	t.is(out.added, 1);
	t.is(out.removed, 1);
	t.is(out.hunks[0].rows.length, 8);
	t.is(out.hunks[0].oldStart, 18);
	t.is(out.hunks[0].skipped, 17);
});

test('two changes far apart are two hunks', (t) => {
	const before = Array.from({ length: 60 }, (_, i) => 'l' + i).join('\n');
	const after = before.replace('l5', 'five').replace('l50', 'fifty');
	const out = diff(before, after, 3);
	t.is(out.hunks.length, 2);
	t.ok(out.hunks[1].skipped > 0);
});

test('two changes close together are one hunk', (t) => {
	const before = Array.from({ length: 20 }, (_, i) => 'l' + i).join('\n');
	const after = before.replace('l5', 'five').replace('l7', 'seven');
	const out = diff(before, after, 3);
	t.is(out.hunks.length, 1);
});

test('hunk line numbers run unbroken', (t) => {
	const before = 'a\nb\nc\nd\ne';
	const after = 'a\nb\nX\nd\ne';
	const [hunk] = diff(before, after, 1).hunks;
	const olds = hunk.rows.filter((r) => r.sign !== '+').map((r) => r.old);
	const nows = hunk.rows.filter((r) => r.sign !== '-').map((r) => r.now);
	t.alike(olds, [2, 3, 4]);
	t.alike(nows, [2, 3, 4]);
});

test('a binary side is reported, not diffed', (t) => {
	const out = diff('ok', 'with\u0000nul');
	t.is(out.binary, true);
	t.is(out.hunks.length, 0);
});

test('a file too big to diff is reported', (t) => {
	const huge = Array.from({ length: 30000 }, (_, i) => 'l' + i).join('\n');
	const out = diff(huge, huge + '\nmore');
	t.is(out.big, true);
	t.is(out.hunks.length, 0);
});

test('hunksOf with no rows', (t) => {
	t.alike(hunksOf([]), []);
});
