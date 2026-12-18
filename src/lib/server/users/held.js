// @ts-nocheck
import b4a from 'b4a';
import { isBare } from 'which-runtime';
import gip from 'gip-remote';

const { ops, parseCommit, walkTree } = gip;

const zlib = isBare ? await import('bare-zlib') : await import('node:zlib');

function inflate(record) {
	const data = b4a.from(record?.data ?? []);
	const size = Number(record?.size ?? 0);
	if (!data.byteLength || !size || data.byteLength >= size) return data;
	try {
		return b4a.from(zlib.inflateRawSync(data));
	} catch {
		return data;
	}
}

function splitMessage(raw) {
	const text = String(raw ?? '').replace(/\r\n/g, '\n');
	const at = text.indexOf('\n');
	if (at === -1) return { subject: text.trim(), body: '' };
	return { subject: text.slice(0, at).trim(), body: text.slice(at + 1).trim() };
}

export function describeHeld(value) {
	let op = null;
	try {
		op = ops.decode(b4a.isBuffer(value) ? value : b4a.from(value));
	} catch {
		return { kind: 'unreadable', refs: [], commits: [], files: [] };
	}

	const kind = op.type ?? 'unreadable';

	if (kind === 'ref') {
		return {
			kind,
			refs: [{ name: op.body?.ref ?? '', oid: op.body?.oid ?? '' }],
			commits: [],
			files: []
		};
	}

	if (kind === 'ref-delete') {
		return { kind, refs: [{ name: op.body?.ref ?? '', oid: '' }], commits: [], files: [] };
	}

	if (kind !== 'objects') return { kind, refs: [], commits: [], files: [] };

	const objects = new Map();
	for (const entry of op.body?.objects ?? []) {
		objects.set(entry.oid, { ...entry, data: inflate(entry) });
	}

	const commits = [];
	for (const entry of objects.values()) {
		if (entry.type !== 'commit') continue;
		let parsed = null;
		try {
			parsed = parseCommit(entry.data);
		} catch {
			parsed = null;
		}
		const raw = parsed?.message ?? '';
		commits.push({
			oid: entry.oid,
			tree: parsed?.tree ?? '',
			parents: parsed?.parents ?? [],
			author: parsed?.author ?? '',
			when: parsed?.timestamp ?? 0,
			message: splitMessage(raw)
		});
	}
	commits.sort((a, b) => b.when - a.when);

	const files = [];
	const missing = [];
	if (commits[0]?.tree) {
		try {
			walkTree(objects, commits[0].tree, '', missing, files);
		} catch {}
	}

	return {
		kind,
		refs: [],
		commits,
		files: files.map((file) => ({
			path: String(file.path ?? '').replace(/^\/+/, ''),
			oid: file.oid,
			size: objects.get(file.oid)?.size ?? 0,
			mode: file.mode ?? ''
		})),
		partial: missing.length > 0,
		objects: objects.size
	};
}

function treeEntries(data) {
	const entries = [];
	let cursor = 0;
	while (data && cursor < data.byteLength) {
		const space = data.indexOf(32, cursor);
		const nul = space === -1 ? -1 : data.indexOf(0, space);
		if (nul === -1) break;

		const bits = parseInt(b4a.toString(data, 'latin1', cursor, space), 8);
		const kind = bits & 0o170000;
		let mode = '160000';
		let type = 'commit';
		if (kind === 0o040000) {
			mode = '040000';
			type = 'tree';
		} else if (kind === 0o100000) {
			mode = bits & 0o100 ? '100755' : '100644';
			type = 'blob';
		} else if (kind === 0o120000) {
			mode = '120000';
			type = 'blob';
		}

		entries.push({
			mode,
			path: b4a.toString(data, 'utf8', space + 1, nul),
			oid: b4a.toString(data, 'hex', nul + 1, nul + 21),
			type
		});
		cursor = nul + 21;
	}
	return entries;
}

function unsafe(name) {
	return (
		name === '' ||
		name === '.' ||
		name === '..' ||
		name.toLowerCase() === '.git' ||
		name.includes('/') ||
		name.includes('\\')
	);
}

export function decode(value) {
	try {
		return ops.decode(b4a.isBuffer(value) ? value : b4a.from(value));
	} catch {
		return null;
	}
}

export function carried(op) {
	const objects = new Map();
	for (const entry of op?.body?.objects ?? []) {
		objects.set(entry.oid, { ...entry, data: inflate(entry) });
	}
	return objects;
}

export function headOf(objects) {
	const commits = [];
	for (const entry of objects.values()) {
		if (entry.type !== 'commit') continue;
		let parsed = null;
		try {
			parsed = parseCommit(entry.data);
		} catch {
			parsed = null;
		}
		commits.push({
			oid: entry.oid,
			tree: parsed?.tree ?? '',
			parents: parsed?.parents ?? [],
			when: parsed?.timestamp ?? 0
		});
	}
	commits.sort((a, b) => b.when - a.when);
	return commits[0] ?? null;
}

export function refOp(ref, oid) {
	return ops.encode('ref', { ref, oid });
}

async function treeDiff(read, nowTree, oldTree) {
	const unresolved = [];
	const treeOf = async (oid) => {
		if (!oid) return new Map();
		const obj = await read(oid);
		if (!obj || obj.type !== 'tree') {
			unresolved.push(oid);
			return null;
		}
		const map = new Map();
		for (const entry of treeEntries(obj.data)) {
			if (!unsafe(entry.path)) map.set(entry.path, entry);
		}
		return map;
	};

	const files = [];
	const compare = async (prefix, nowOid, oldOid) => {
		if (nowOid && nowOid === oldOid) return;
		const now = await treeOf(nowOid);
		const old = await treeOf(oldOid);
		if (now === null && old === null) return;
		const left = old ?? new Map();
		const right = now ?? new Map();
		for (const name of [...new Set([...left.keys(), ...right.keys()])].sort()) {
			const was = left.get(name) ?? null;
			const is = right.get(name) ?? null;
			const path = prefix ? prefix + '/' + name : name;
			if (was?.type === 'tree' || is?.type === 'tree') {
				await compare(path, is?.type === 'tree' ? is.oid : '', was?.type === 'tree' ? was.oid : '');
				continue;
			}
			if (was && is) {
				if (was.oid !== is.oid) {
					files.push({ path, status: 'changed', was: was.oid, is: is.oid, mode: is.mode });
				}
				continue;
			}
			if (is) files.push({ path, status: 'added', was: '', is: is.oid, mode: is.mode });
			else files.push({ path, status: 'removed', was: was.oid, is: '', mode: was.mode });
		}
	};

	await compare('', nowTree, oldTree);
	return { files, unresolved };
}

async function firstParents(read, oid, cap) {
	const out = [];
	const seen = new Set();
	let at = String(oid ?? '');
	while (at && out.length < cap && !seen.has(at)) {
		seen.add(at);
		const obj = await read(at);
		if (!obj || obj.type !== 'commit') break;
		let parsed = null;
		try {
			parsed = parseCommit(obj.data);
		} catch {
			parsed = null;
		}
		out.push({ oid: at, tree: parsed?.tree ?? '' });
		at = String(parsed?.parents?.[0] ?? '');
	}
	return out;
}

export async function refDiff(getObject, tipOid, baseOid, { cap = 500 } = {}) {
	const read = async (oid) => {
		if (!oid || !getObject) return null;
		try {
			return (await getObject(oid)) ?? null;
		} catch {
			return null;
		}
	};

	const tip = await firstParents(read, tipOid, cap);
	if (!tip[0]?.tree) return { kind: 'ref', base: 'none', files: [], unresolved: [] };

	const trunk = await firstParents(read, baseOid, cap);
	const known = new Set(trunk.map((one) => one.oid));
	const fork = tip.find((one) => known.has(one.oid)) ?? null;

	const { files, unresolved } = await treeDiff(read, tip[0].tree, fork?.tree ?? '');
	return { kind: 'ref', base: fork ? 'commit' : 'root', files, unresolved };
}

export async function heldDiff(value, getObject) {
	const op = decode(value);
	if (!op) return { kind: 'unreadable', base: 'none', files: [], unresolved: [] };
	if (op.type !== 'objects') {
		return { kind: op.type ?? 'unreadable', base: 'none', files: [], unresolved: [] };
	}

	const objects = carried(op);
	const head = headOf(objects);
	if (!head?.tree) return { kind: 'objects', base: 'none', files: [], unresolved: [] };

	const read = async (oid) => {
		const local = objects.get(oid);
		if (local) return { type: local.type, data: local.data, size: local.size };
		if (!getObject) return null;
		try {
			return (await getObject(oid)) ?? null;
		} catch {
			return null;
		}
	};

	const parentOid = head.parents[0] ?? '';
	let baseTree = '';
	let base = 'root';
	if (parentOid) {
		const commit = await read(parentOid);
		if (commit?.type === 'commit') {
			try {
				baseTree = parseCommit(commit.data).tree ?? '';
				base = 'commit';
			} catch {
				base = 'missing';
			}
		} else {
			base = 'missing';
		}
	}

	if (base === 'missing') {
		const walked = [];
		const missing = [];
		try {
			walkTree(objects, head.tree, '', missing, walked);
		} catch {}
		return {
			kind: 'objects',
			base,
			files: walked.map((file) => ({
				path: String(file.path ?? '').replace(/^\/+/, ''),
				status: 'carried',
				was: '',
				is: file.oid,
				mode: file.mode ?? ''
			})),
			unresolved: missing
		};
	}

	const { files, unresolved } = await treeDiff(read, head.tree, baseTree);
	return { kind: 'objects', base, files, unresolved };
}

export async function heldText(value, oid, getObject) {
	const local = heldFile(value, oid);
	if (local) return local;
	if (!oid || !getObject) return null;
	let obj = null;
	try {
		obj = await getObject(oid);
	} catch {
		return null;
	}
	if (!obj) return null;
	const bytes = b4a.from(obj.data ?? []);
	return { oid, size: obj.size ?? bytes.byteLength, text: b4a.toString(bytes, 'utf8') };
}

export function heldFile(value, oid) {
	let op = null;
	try {
		op = ops.decode(b4a.isBuffer(value) ? value : b4a.from(value));
	} catch {
		return null;
	}
	for (const entry of op.body?.objects ?? []) {
		if (entry.oid !== oid) continue;
		const bytes = inflate(entry);
		return { oid, size: entry.size ?? bytes.byteLength, text: b4a.toString(bytes, 'utf8') };
	}
	return null;
}

export function commitOf(data) {
	let parsed = null;
	try {
		parsed = parseCommit(b4a.from(data ?? []));
	} catch {
		parsed = null;
	}
	if (!parsed) return { when: 0, subject: '', author: '' };
	const stamp = Number(parsed.timestamp ?? 0);
	return {
		when: stamp > 1e12 ? stamp : stamp * 1000,
		subject: String(parsed.message ?? '')
			.split('\n')[0]
			.trim(),
		author: String(parsed.author ?? '')
	};
}
