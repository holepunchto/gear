import { spawn } from 'child_process';
import { mkdtempSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import screenwatch from './screenwatch.js';
import drive from './drive.js';

const ROOT = new URL('../..', import.meta.url).pathname;
const APP = join(ROOT, 'out/darwin-arm64/Gear.app/Contents/MacOS/Gear');
const BOOT_MS = 180000;
const RUN_MS = 120000;

function free() {
	return 30000 + Math.floor(Math.random() * 20000);
}

function group(child, hard = false) {
	const signal = hard ? 'SIGKILL' : 'SIGTERM';
	try {
		process.kill(-child.pid, signal);
	} catch {}
	try {
		child.kill(signal);
	} catch {}
}

async function shut(child) {
	group(child);
	for (let i = 0; i < 20; i++) {
		if (child.exitCode !== null || child.signalCode !== null) return;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	group(child, true);
}

export function built() {
	return existsSync(APP);
}

export async function served(t, { storage = null, bootstrap = null, drive = false } = {}) {
	const dir = storage ?? mkdtempSync(join(tmpdir(), 'gear-served-'));
	const port = free();
	const base = 'http://127.0.0.1:' + port;

	const nodes = bootstrap ?? (await testnet(t, { nodes: 0 }));

	const env = { ...process.env, GEAR_STORAGE: dir, NODE_ENV: 'development' };
	if (drive) env.GEAR_DRIVE = '1';
	if (nodes) env.GEAR_BOOTSTRAP = nodes;

	const server = spawn(
		join(ROOT, 'node_modules/.bin/vite'),
		['dev', '--port', String(port), '--strictPort', '--bypass-lock'],
		{ cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true }
	);

	let log = '';
	server.stdout.on('data', (d) => (log += d));
	server.stderr.on('data', (d) => (log += d));

	t.teardown(async () => shut(server), { order: -1 });

	const deadline = Date.now() + BOOT_MS;
	let up = false;
	while (Date.now() < deadline) {
		try {
			const res = await fetch(base + '/', { redirect: 'manual' });
			if (res.status < 500) {
				up = true;
				break;
			}
		} catch {}
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	if (!up) throw new Error('server did not start in time:\n' + log.slice(-2000));

	const text = async (path) => {
		const res = await fetch(base + path, { redirect: 'manual' });
		return { status: res.status, body: await res.text() };
	};

	const ready = async (path = '/change', mark = 'aria-label="Add Ask"', within = 60000) => {
		const until = Date.now() + within;
		let last = '';
		while (Date.now() < until) {
			last = (await text(path)).body;
			if (last.includes(mark)) return last;
			await new Promise((resolve) => setTimeout(resolve, 500));
		}
		return last;
	};

	return { base, storage: dir, port, env, server, text, ready, log: () => log };
}

export async function driven(t, { bootstrap = null } = {}) {
	if (!built()) {
		throw new Error(
			'the app has to be built to drive its UI: npm run build && npm run make:darwin-arm64'
		);
	}

	const storage = mkdtempSync(join(tmpdir(), 'gear-drive-'));
	const port = free();
	const base = 'http://127.0.0.1:' + port;

	const env = { ...process.env, GEAR_STORAGE: storage, GEAR_DRIVE: '1', NODE_ENV: 'development' };
	if (bootstrap) env.GEAR_BOOTSTRAP = bootstrap;

	const server = spawn(
		join(ROOT, 'node_modules/.bin/vite'),
		['dev', '--port', String(port), '--strictPort', '--bypass-lock'],
		{ cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true }
	);

	let log = '';
	server.stdout.on('data', (d) => (log += d));
	server.stderr.on('data', (d) => (log += d));

	let view = null;

	t.teardown(
		async () => {
			if (view) await shut(view);
			await shut(server);
		},
		{ order: -1 }
	);

	const deadline = Date.now() + BOOT_MS;
	let up = false;
	while (Date.now() < deadline) {
		try {
			const res = await fetch(base + '/', { redirect: 'manual' });
			if (res.status < 500) {
				up = true;
				break;
			}
		} catch {}
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	if (!up) throw new Error('server did not start in time:\n' + log.slice(-2000));

	const open = (path = '/') => {
		if (view) group(view);
		view = spawn(APP, ['--url', base + path], {
			cwd: ROOT,
			env,
			stdio: ['ignore', 'pipe', 'pipe'],
			detached: true
		});
		view.stdout.on('data', (d) => (log += d));
		view.stderr.on('data', (d) => (log += d));
	};

	const run = async (steps) => {
		const flow =
			screenwatch +
			'\n' +
			drive +
			'\n;(async () => {\n' +
			'try {\n' +
			'const { click, fill, sees, check, say, drain, waitFor, go, ready, report } = window.__drive\n' +
			steps +
			'\n} catch (err) { window.__drive.say("FAIL the steps ran: " + (err && err.message)) }\n' +
			'await window.__drive.report()\n' +
			'})().catch((err) => fetch("/api/drive", {\n' +
			'  method: "POST",\n' +
			'  headers: { "content-type": "application/json" },\n' +
			'  body: JSON.stringify({ lines: ["FAIL the flow reported: " + (err && err.message)] })\n' +
			'}))';

		const sent = await fetch(base + '/api/drive', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ flow })
		});
		if (!sent.ok) throw new Error('the flow was not accepted: ' + sent.status);

		const until = Date.now() + RUN_MS;
		while (Date.now() < until) {
			const said = await fetch(base + '/api/drive?read')
				.then((r) => r.json())
				.catch(() => null);
			if (said?.done) return said.lines;
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
		throw new Error('the page never reported:\n' + log.slice(-3000));
	};

	const expect = (lines) => {
		for (const line of lines) {
			if (line.startsWith('PASS ')) t.pass(line.slice(5));
			else if (line.startsWith('FAIL ')) t.fail(line.slice(5));
			else if (line.startsWith('SCREEN-JUNK')) t.fail(line);
			else t.comment(line);
		}
		return lines;
	};

	return { base, storage, port, open, run, expect, log: () => log };
}

async function freeUdp() {
	const dgram = await import('node:dgram');
	return new Promise((resolve, reject) => {
		const probe = dgram.createSocket('udp4');
		probe.once('error', reject);
		probe.bind(0, '127.0.0.1', () => {
			const { port } = probe.address();
			probe.close(() => resolve(port));
		});
	});
}

export async function testnet(t, { nodes = 2 } = {}) {
	const DHT = (await import('hyperdht')).default;

	const first = DHT.bootstrapper(await freeUdp(), '127.0.0.1');
	await first.ready();
	const bootstrap = [{ host: '127.0.0.1', port: first.address().port }];

	const rest = [];
	for (let i = 0; i < nodes; i++) {
		const node = new DHT({ bootstrap, ephemeral: false });
		await node.ready();
		rest.push(node);
	}

	t.teardown(
		async () => {
			for (const node of rest) await node.destroy().catch(() => {});
			await first.destroy().catch(() => {});
		},
		{ order: 1 }
	);

	return bootstrap.map((n) => n.host + ':' + n.port).join(',');
}

export async function said(res) {
	const body = await res.text();
	const failed = /"type":"failure"/.test(body);
	let why = '';
	if (failed) {
		const payload = /"data":"(.*?)"}/s.exec(body);
		why = payload ? payload[1].replace(/\\"/g, '"') : body.slice(0, 200);
	}
	return { ok: !failed && res.status < 400, why, body, data: unflatten(body) };
}

function unflatten(body) {
	const payload = /"data":"((?:[^"\\]|\\.)*)"/s.exec(body);
	if (!payload) return null;
	let flat;
	try {
		flat = JSON.parse(JSON.parse('"' + payload[1] + '"'));
	} catch {
		return null;
	}
	if (!Array.isArray(flat)) return null;

	const seen = new Map();
	const at = (i) => {
		if (typeof i !== 'number' || i < 0 || i >= flat.length) return undefined;
		if (seen.has(i)) return seen.get(i);
		const held = flat[i];
		if (held === null || typeof held !== 'object') {
			seen.set(i, held);
			return held;
		}
		const out = Array.isArray(held) ? [] : {};
		seen.set(i, out);
		if (Array.isArray(held)) for (const one of held) out.push(at(one));
		else for (const [key, one] of Object.entries(held)) out[key] = at(one);
		return out;
	};
	return at(0);
}

export function post(base, path, fields) {
	return fetch(base + path, {
		method: 'POST',
		redirect: 'manual',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams(fields).toString()
	});
}
