// @ts-nocheck
import Autobee from 'autobee';
import b4a from 'b4a';
import c from 'compact-encoding';
import crypto from 'hypercore-crypto';
import Entity from 'hyperentity';
import { KINDS } from '../../edges.js';

export const INBOX = 'gear/changes';
const LINKED = 'linked';

const PREFIX = 'c/';
const PREFIX_END = 'c0';

const DENY = 'd/';
const DENY_END = 'd0';

const NAME = 'n/';
const NAME_END = 'n0';
const FIELD = 'f/';
const FIELD_END = 'f0';
const FACE = 'v/';

const TOMB = 't/';
const TOMB_END = 't0';
const ALARM = 'a/';
const ALARM_END = 'a0';
const EDGE = 'g/';
const EDGE_END = 'g0';
const REVIEWS = 'k/';
const REVIEWS_END = 'k0';
const NOTE = 'm/';

const Record = c.json;

export class ChangeHeld extends Error {
	constructor(id, bar, { number = 0, link = '' } = {}) {
		const said = number
			? 'held for review as change #' + number + ', needing ' + bar + ' approvals'
			: 'held for review as change ' + id + ', needing ' + bar + ' approvals';
		super(link ? said + '\n  ' + link : said);
		this.name = 'ChangeHeld';
		this.code = 'CHANGE_HELD';
		this.id = id;
		this.bar = bar;
		this.number = number;
		this.link = link;
	}
}

export function changeIdFor(sealed) {
	return b4a.toString(Entity.bodyHash(sealed), 'hex').slice(0, 24);
}

function rowKey(repo, id) {
	return b4a.from(PREFIX + repo + '/' + id);
}

function repoRange(repo) {
	const from = b4a.from(PREFIX + repo + '/');
	return { gte: from, lt: b4a.concat([from, b4a.from([0xff])]) };
}

async function highestIn(bee, repo) {
	let top = 0;
	for await (const node of bee.createReadStream(repoRange(repo))) {
		const held = Number(c.decode(Record, node.value).number || 0);
		if (held > top) top = held;
	}
	return top;
}

function denyKey(repo, id, by) {
	return b4a.from(DENY + repo + '/' + id + '/' + by);
}

function nameKey(subject) {
	return b4a.from(NAME + subject);
}

function fieldKey(field, subject) {
	return b4a.from(FIELD + field + ':' + subject);
}

function faceKey(subject) {
	return b4a.from(FACE + subject);
}

function wide(number) {
	return String(Number(number) || 0).padStart(8, '0');
}

function edgeKey(repo, from, kind, to) {
	return b4a.from(EDGE + repo + '/' + wide(from) + '/' + kind + '/' + wide(to));
}

function edgeRange(repo) {
	const from = b4a.from(EDGE + repo + '/');
	return { gte: from, lt: b4a.concat([from, b4a.from([0xff])]) };
}

function reviewKey(pod, repo) {
	return b4a.from(REVIEWS + pod + '/' + repo);
}

function wideAt(at) {
	return String(Number(at) || 0).padStart(14, '0');
}

function noteKey(repo, number, at, id) {
	return b4a.from(NOTE + repo + '/' + wide(number) + '/' + wideAt(at) + '/' + id);
}

function noteRange(repo, number) {
	const from = b4a.from(NOTE + repo + '/' + wide(number) + '/');
	return { gte: from, lt: b4a.concat([from, b4a.from([0xff])]) };
}

function noteIdFor(row) {
	const seed = String(row.author) + '/' + String(row.at) + '/' + String(row.text);
	return b4a.toString(crypto.hash(b4a.from(seed)), 'hex').slice(0, 16);
}

function keyFor(row) {
	if (row.tag === 'tomb') return b4a.from(TOMB + row.repo);
	if (row.tag === 'alarm') return b4a.from(ALARM + row.key);
	if (row.tag === 'name') return nameKey(row.subject);
	if (row.tag === 'field') return fieldKey(row.field, row.subject);
	if (row.tag === 'face') return faceKey(row.subject);
	if (row.tag === 'edge') return edgeKey(row.repo, row.from, row.kind, row.to);
	if (row.tag === 'review') return reviewKey(row.pod, row.repo);
	if (row.tag === 'deny') return denyKey(row.repo, row.id, row.by);
	if (row.tag === 'note') return noteKey(row.repo, row.number, row.at, row.note);
	return rowKey(row.repo, row.id);
}

export default async function changeInbox(store, entity, { key = null } = {}) {
	const gate = entity.gate({
		id: INBOX,
		writers: LINKED,
		open: (bee) => bee,
		apply: async (op, view) => {
			const bee = view.view ?? view;
			const row = c.decode(Record, op.value);
			let value = op.value;
			if (!row.tag && !row.number) {
				row.number = (await highestIn(bee, row.repo)) + 1;
				value = c.encode(Record, row);
			}
			const w = bee.write();
			w.tryPut(keyFor(row), value);
			await w.flush();
		}
	});

	const base = new Autobee(store, key, gate);
	await base.ready();

	const put = async (row) => {
		const id =
			row.tag === 'tomb'
				? 'tomb/' + row.repo
				: row.tag === 'alarm'
					? 'alarm/' + row.key
					: row.tag === 'name'
						? 'name/' + row.subject
						: row.tag === 'edge'
							? 'edge/' + row.repo + '/' + row.from + '/' + row.kind + '/' + row.to
							: row.tag === 'review'
								? 'review/' + row.pod + '/' + row.repo
								: (row.tag === 'deny' ? 'deny/' : '') + row.repo + '/' + row.id;
		await gate.append(c.encode(Record, row), { scope: INBOX, id });
		await base.update();
		return row;
	};

	const described = (row) => ({
		id: row.id,
		number: Number(row.number || 0),
		repo: row.repo,
		pod: row.pod,
		bar: row.bar,
		phase: row.phase || 'review',
		entry: row.entry || row.phase || 'review',
		at: row.at,
		landedAt: row.landedAt || 0,
		says: row.says || '',
		task: row.task || '',
		ref: row.ref || '',
		target: row.target || ''
	});

	const byNumberOf = async (repo, number) => {
		await base.update();
		const want = Number(number);
		if (!want) return null;
		for await (const node of base.view.createReadStream(repoRange(repo))) {
			const row = c.decode(Record, node.value);
			if (Number(row.number) === want) return row;
		}
		return null;
	};

	const read = async (repo, id) => {
		await base.update();
		const node = await base.view.get(rowKey(repo, id));
		return node ? c.decode(Record, node.value) : null;
	};

	return {
		base,
		gate,

		get key() {
			return base.key;
		},

		async attach(repo, number, { sealed, value, pod, bar, phase = 'review', ref = '' }) {
			const held = await byNumberOf(repo, number);
			if (!held) return null;
			await put({
				...held,
				pod,
				bar,
				phase,
				ref: ref || held.ref || '',
				at: held.at,
				sealed: b4a.toString(sealed, 'base64'),
				value: b4a.toString(value, 'base64')
			});
			return held.id;
		},

		async hold(repo, { sealed, value, pod, bar, phase = 'review' }) {
			const id = changeIdFor(sealed);
			await put({
				id,
				repo,
				pod,
				bar,
				phase,
				entry: phase,
				at: Date.now(),
				sealed: b4a.toString(sealed, 'base64'),
				value: b4a.toString(value, 'base64')
			});
			return id;
		},

		async ask(repo, { says }) {
			const id = b4a.toString(crypto.randomBytes(12), 'hex');
			await put({
				id,
				repo,
				pod: null,
				bar: 0,
				phase: 'ask',
				entry: 'ask',
				at: Date.now(),
				says: String(says ?? '')
			});
			return described(await read(repo, id));
		},

		async open(repo, { phase = 'ask', says = '', task = '', ref = '' } = {}) {
			const id = b4a.toString(crypto.randomBytes(12), 'hex');
			await put({
				id,
				repo,
				pod: null,
				bar: 0,
				phase,
				entry: phase,
				at: Date.now(),
				says: String(says ?? ''),
				task: String(task ?? ''),
				ref: String(ref ?? '')
			});
			return described(await read(repo, id));
		},

		async link(repo, from, kind, to) {
			const one = Number(from);
			const other = Number(to);
			const how = String(kind ?? '').toLowerCase();
			if (!one || !other) throw new Error('a reference needs two change numbers');
			if (one === other) throw new Error('a change cannot reference itself');
			if (!KINDS.includes(how)) throw new Error('there is no reference called ' + kind);
			await put({
				tag: 'edge',
				repo,
				from: one,
				kind: how,
				to: other,
				dead: false,
				at: Date.now()
			});
			return { repo, from: one, kind: how, to: other };
		},

		async unlink(repo, from, kind, to) {
			const one = Number(from);
			const other = Number(to);
			const how = String(kind ?? '').toLowerCase();
			if (!KINDS.includes(how)) throw new Error('there is no reference called ' + kind);
			await put({ tag: 'edge', repo, from: one, kind: how, to: other, dead: true, at: Date.now() });
			return { repo, from: one, kind: how, to: other };
		},

		async edges(repo) {
			await base.update();
			const out = [];
			for await (const node of base.view.createReadStream(edgeRange(repo))) {
				const row = c.decode(Record, node.value);
				if (row.dead) continue;
				out.push({ repo: row.repo, from: Number(row.from), kind: row.kind, to: Number(row.to) });
			}
			return out;
		},

		async edgesAll() {
			await base.update();
			const out = [];
			const range = { gte: b4a.from(EDGE), lt: b4a.from(EDGE_END) };
			for await (const node of base.view.createReadStream(range)) {
				const row = c.decode(Record, node.value);
				if (row.dead) continue;
				out.push({ repo: row.repo, from: Number(row.from), kind: row.kind, to: Number(row.to) });
			}
			return out;
		},

		async setReviewPod(pod, repo) {
			const name = String(pod ?? '').trim();
			const where = String(repo ?? '').trim();
			if (!name) throw new Error('a review Pod is named');
			if (!where) throw new Error('a review Pod is set on a repo');
			await put({ tag: 'review', pod: name, repo: where, dead: false, at: Date.now() });
			return { pod: name, repo: where };
		},

		async clearReviewPod(pod, repo) {
			const name = String(pod ?? '').trim();
			const where = String(repo ?? '').trim();
			await put({ tag: 'review', pod: name, repo: where, dead: true, at: Date.now() });
			return { pod: name, repo: where };
		},

		async reviewPods() {
			await base.update();
			const out = [];
			const range = { gte: b4a.from(REVIEWS), lt: b4a.from(REVIEWS_END) };
			for await (const node of base.view.createReadStream(range)) {
				const row = c.decode(Record, node.value);
				if (row.dead) continue;
				out.push({ pod: row.pod, repo: row.repo });
			}
			return out;
		},

		async detail(repo, id, fields) {
			const row = await read(repo, id);
			if (!row) return null;
			const next = { ...row, ...fields };
			if (fields.phase === 'landed' && !row.landedAt) next.landedAt = Date.now();
			return described(await put(next));
		},

		async mark(repo, id, phase) {
			const row = await read(repo, id);
			if (!row) return null;
			return described(
				await put({
					...row,
					phase,
					landedAt: phase === 'landed' ? Date.now() : row.landedAt || 0
				})
			);
		},

		async tombstone(repo, destination, by) {
			if (!destination) throw new Error('a tombstone needs somewhere to point');
			await put({ tag: 'tomb', repo, destination, by, at: Date.now() });
			return { repo, destination };
		},

		async tombstoneOf(repo) {
			await base.update();
			const node = await base.view.get(b4a.from(TOMB + repo));
			return node ? c.decode(Record, node.value) : null;
		},

		async tombstones() {
			await base.update();
			const out = [];
			const range = { gte: b4a.from(TOMB), lt: b4a.from(TOMB_END) };
			for await (const node of base.view.createReadStream(range)) {
				out.push(c.decode(Record, node.value));
			}
			return out;
		},

		async raise(key, why, repos, by) {
			await put({ tag: 'alarm', key, why: String(why ?? ''), repos, by, at: Date.now() });
			return { key, repos };
		},

		async alarms() {
			await base.update();
			const out = [];
			const range = { gte: b4a.from(ALARM), lt: b4a.from(ALARM_END) };
			for await (const node of base.view.createReadStream(range)) {
				out.push(c.decode(Record, node.value));
			}
			return out;
		},

		async setName(subject, name) {
			const value = String(name ?? '').trim();
			if (!value) throw new Error('a name cannot be empty');
			if (value.length > 64) throw new Error('a name is 64 characters or fewer');
			await put({ tag: 'name', subject, name: value, at: Date.now() });
			return { subject, name: value };
		},

		async nameOf(subject) {
			await base.update();
			const node = await base.view.get(nameKey(subject));
			return node ? (c.decode(Record, node.value).name ?? '') : '';
		},

		async setField(subject, field, value) {
			const name = String(field ?? '').trim();
			if (!/^[a-z][a-z0-9-]{0,31}$/.test(name))
				throw new Error('a field is a short lowercase name');
			const text = String(value ?? '').trim();
			if (!text) throw new Error('a ' + name + ' cannot be empty');
			if (text.length > 256) throw new Error('a ' + name + ' is 256 characters or fewer');
			await put({ tag: 'field', field: name, subject, value: text, at: Date.now() });
			return { subject, field: name, value: text };
		},

		async setFace(subject, value) {
			const text = String(value ?? '').trim();
			if (!text) throw new Error('an avatar cannot be empty');
			if (!/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(text)) {
				throw new Error('an avatar is a png, jpeg, webp or gif data url');
			}
			if (text.length > 96000) throw new Error('an avatar is 64KB or smaller');
			await put({ tag: 'face', subject, value: text, at: Date.now() });
			return { subject, value: text };
		},

		async clearField(subject, field) {
			const name = String(field ?? '').trim();
			if (!/^[a-z][a-z0-9-]{0,31}$/.test(name))
				throw new Error('a field is a short lowercase name');
			await put({ tag: 'field', field: name, subject, value: '', at: Date.now() });
			return { subject, field: name, value: '' };
		},

		async clearFace(subject) {
			await put({ tag: 'face', subject, value: '', at: Date.now() });
			return { subject, value: '' };
		},

		async faceOf(subject) {
			await base.update();
			const node = await base.view.get(faceKey(subject));
			if (!node) return '';
			return c.decode(Record, node.value).value ?? '';
		},

		async fields(subject) {
			await base.update();
			const out = {};
			const range = { gte: b4a.from(FIELD), lt: b4a.from(FIELD_END) };
			for await (const node of base.view.createReadStream(range)) {
				const row = c.decode(Record, node.value);
				if (row.subject !== subject) continue;
				out[row.field] = row.value;
			}
			return out;
		},

		async field(subject, name) {
			await base.update();
			const node = await base.view.get(fieldKey(name, subject));
			if (!node) return '';
			return c.decode(Record, node.value).value ?? '';
		},

		async fieldAll(name) {
			await base.update();
			const out = {};
			const range = { gte: b4a.from(FIELD + name + ':'), lt: b4a.from(FIELD + name + ';') };
			for await (const node of base.view.createReadStream(range)) {
				const row = c.decode(Record, node.value);
				out[row.subject] = row.value;
			}
			return out;
		},

		async names() {
			await base.update();
			const out = {};
			const range = { gte: b4a.from(NAME), lt: b4a.from(NAME_END) };
			for await (const node of base.view.createReadStream(range)) {
				const row = c.decode(Record, node.value);
				out[row.subject] = row.name;
			}
			return out;
		},

		async deny(repo, id, by) {
			await put({ tag: 'deny', repo, id, by, at: Date.now() });
			return { repo, id, by };
		},

		async denied() {
			await base.update();
			const out = [];
			const range = { gte: b4a.from(DENY), lt: b4a.from(DENY_END) };
			for await (const node of base.view.createReadStream(range)) {
				const row = c.decode(Record, node.value);
				out.push({ repo: row.repo, id: row.id, by: row.by, at: row.at });
			}
			return out;
		},

		async note(repo, number, { author, text, path = '', line = 0, col = 0, at = Date.now() }) {
			const body = String(text ?? '').trim();
			if (!body) throw new Error('a note cannot be empty');
			if (body.length > 2000) throw new Error('a note is 2000 characters or fewer');
			const row = {
				tag: 'note',
				repo: String(repo),
				number: Number(number) || 0,
				author: String(author ?? ''),
				at: Number(at) || Date.now(),
				text: body,
				path: String(path ?? ''),
				line: Number(line) || 0,
				col: Number(col) || 0
			};
			if (!row.number) throw new Error('a note belongs to a change');
			row.note = noteIdFor(row);
			await put(row);
			return { ...row };
		},

		async notes(repo, number) {
			await base.update();
			const out = [];
			for await (const node of base.view.createReadStream(noteRange(repo, number))) {
				const row = c.decode(Record, node.value);
				out.push({
					note: row.note,
					number: row.number,
					author: row.author,
					at: row.at,
					text: row.text,
					path: row.path || '',
					line: row.line || 0,
					col: row.col || 0
				});
			}
			return out;
		},

		async list(repo) {
			await base.update();
			const out = [];
			for await (const node of base.view.createReadStream(repoRange(repo))) {
				out.push(described(c.decode(Record, node.value)));
			}
			return out.sort((a, b) => a.at - b.at);
		},

		async byNumber(repo, number) {
			await base.update();
			const want = Number(number);
			if (!want) return null;
			for await (const node of base.view.createReadStream(repoRange(repo))) {
				const row = c.decode(Record, node.value);
				if (Number(row.number) === want) return described(row);
			}
			return null;
		},

		async all() {
			await base.update();
			const out = [];
			const range = { gte: b4a.from(PREFIX), lt: b4a.from(PREFIX_END) };
			for await (const node of base.view.createReadStream(range)) {
				out.push(described(c.decode(Record, node.value)));
			}
			return out.sort((a, b) => b.at - a.at);
		},

		async get(repo, id) {
			const row = await read(repo, id);
			if (!row) return null;
			return {
				...described(row),
				sealed: row.sealed ? b4a.from(row.sealed, 'base64') : null,
				value: row.value ? b4a.from(row.value, 'base64') : null
			};
		},

		close() {
			return base.close();
		}
	};
}
