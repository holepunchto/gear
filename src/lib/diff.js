// @ts-nocheck
const BIG = 40000;

export function split(text) {
	const str = String(text ?? '');
	if (str === '') return [];
	return str.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
}

export function binary(text) {
	const str = String(text ?? '');
	const end = Math.min(str.length, 8000);
	for (let i = 0; i < end; i++) if (str.charCodeAt(i) === 0) return true;
	return false;
}

function trace(a, b) {
	const n = a.length;
	const m = b.length;
	const max = n + m;
	const offset = max;
	const v = new Int32Array(2 * max + 1);
	const steps = [];
	for (let d = 0; d <= max; d++) {
		steps.push(Int32Array.prototype.slice.call(v));
		for (let k = -d; k <= d; k += 2) {
			let x;
			if (k === -d || (k !== d && v[k - 1 + offset] < v[k + 1 + offset])) x = v[k + 1 + offset];
			else x = v[k - 1 + offset] + 1;
			let y = x - k;
			while (x < n && y < m && a[x] === b[y]) {
				x++;
				y++;
			}
			v[k + offset] = x;
			if (x >= n && y >= m) return steps;
		}
	}
	return steps;
}

function walk(a, b, steps) {
	const offset = a.length + b.length;
	const rows = [];
	let x = a.length;
	let y = b.length;
	for (let d = steps.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
		const v = steps[d];
		const k = x - y;
		let prev;
		if (k === -d || (k !== d && v[k - 1 + offset] < v[k + 1 + offset])) prev = k + 1;
		else prev = k - 1;
		const px = d === 0 ? 0 : v[prev + offset];
		const py = px - prev;
		while (x > px && y > py) {
			rows.push({ sign: ' ', text: a[x - 1], old: x, now: y });
			x--;
			y--;
		}
		if (d === 0) break;
		if (x > px) {
			rows.push({ sign: '-', text: a[x - 1], old: x, now: 0 });
			x--;
		} else if (y > py) {
			rows.push({ sign: '+', text: b[y - 1], old: 0, now: y });
			y--;
		}
	}
	rows.reverse();
	return rows;
}

export function rowsOf(before, after) {
	const a = split(before);
	const b = split(after);
	if (a.length === 0 && b.length === 0) return [];
	if (a.length === 0) return b.map((text, i) => ({ sign: '+', text, old: 0, now: i + 1 }));
	if (b.length === 0) return a.map((text, i) => ({ sign: '-', text, old: i + 1, now: 0 }));
	return walk(a, b, trace(a, b));
}

export function hunksOf(rows, context = 3) {
	const near = new Array(rows.length).fill(false);
	for (let i = 0; i < rows.length; i++) {
		if (rows[i].sign === ' ') continue;
		for (let j = Math.max(0, i - context); j <= Math.min(rows.length - 1, i + context); j++) {
			near[j] = true;
		}
	}

	const hunks = [];
	let run = null;
	for (let i = 0; i < rows.length; i++) {
		if (!near[i]) {
			run = null;
			continue;
		}
		if (!run) {
			run = { rows: [], oldStart: 0, oldLines: 0, nowStart: 0, nowLines: 0, skipped: 0 };
			hunks.push(run);
		}
		const row = rows[i];
		run.rows.push(row);
		if (row.sign !== '+') {
			if (!run.oldStart) run.oldStart = row.old;
			run.oldLines++;
		}
		if (row.sign !== '-') {
			if (!run.nowStart) run.nowStart = row.now;
			run.nowLines++;
		}
	}

	let seen = 0;
	for (const hunk of hunks) {
		hunk.skipped = Math.max(0, (hunk.oldStart || 1) - 1 - seen);
		seen = (hunk.oldStart || 1) - 1 + hunk.oldLines;
	}

	return hunks;
}

export function diff(before, after, context = 3) {
	if (binary(before) || binary(after)) {
		return { binary: true, big: false, hunks: [], added: 0, removed: 0 };
	}
	if (split(before).length + split(after).length > BIG) {
		return { binary: false, big: true, hunks: [], added: 0, removed: 0 };
	}
	const rows = rowsOf(before, after);
	let added = 0;
	let removed = 0;
	for (const row of rows) {
		if (row.sign === '+') added++;
		else if (row.sign === '-') removed++;
	}
	return { binary: false, big: false, hunks: hunksOf(rows, context), added, removed };
}
