#!/usr/bin/env node

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import process from 'node:process';

const ROOT = resolve(import.meta.dirname, '..');
const HOST = process.platform + '-' + process.arch;

const ARTIFACT = {
	darwin: 'Gear.app/Contents/MacOS/Gear',
	linux: 'Gear.AppImage'
};

const WATCHED = [
	'src',
	'static',
	'package.json',
	'package-lock.json',
	'svelte.config.js',
	'vite.config.ts',
	'scripts/make.js'
];

const SKIP = new Set(['node_modules', '.svelte-kit', 'out', '.git']);

function say(msg) {
	process.stdout.write(`\x1b[1;32m━━ ${msg}\x1b[0m\n`);
}

function note(msg) {
	process.stdout.write(`   ${msg}\n`);
}

function die(msg) {
	process.stderr.write(`\n\x1b[1;31m✗ ${msg}\x1b[0m\n`);
	process.exit(1);
}

function newest(path) {
	let at = 0;
	let what = path;
	const stack = [path];

	while (stack.length) {
		const one = stack.pop();
		let stat;
		try {
			stat = statSync(one);
		} catch {
			continue;
		}
		if (stat.isDirectory()) {
			for (const entry of readdirSync(one)) {
				if (SKIP.has(entry)) continue;
				stack.push(join(one, entry));
			}
			continue;
		}
		if (stat.mtimeMs > at) {
			at = stat.mtimeMs;
			what = one;
		}
	}

	return { at, what };
}

function run(cmd, args) {
	const out = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit' });
	if (out.error) die(`${cmd} ${args.join(' ')}: ${out.error.message}`);
	if (out.status !== 0) die(`${cmd} ${args.join(' ')} exited with ${out.status}`);
}

const inner = ARTIFACT[process.platform];
if (!inner) {
	die(
		`npm start has nothing to launch on ${process.platform} — build with npm run make:${HOST} and install what it produces`
	);
}

const exe = join(ROOT, 'out/make', HOST, inner);
const built = existsSync(exe) ? statSync(exe).mtimeMs : 0;

let source = { at: 0, what: '' };
for (const path of WATCHED) {
	const one = newest(join(ROOT, path));
	if (one.at > source.at) source = one;
}

if (!built) {
	say(`building Gear for ${HOST}`);
	note(`nothing at ${exe.slice(ROOT.length + 1)} yet`);
	run('npm', ['run', 'make', '--', '--host', HOST]);
} else if (source.at > built) {
	say(`rebuilding Gear for ${HOST}`);
	note(`${source.what.slice(ROOT.length + 1)} is newer than the build`);
	run('npm', ['run', 'make', '--', '--host', HOST]);
}

if (!existsSync(exe)) die(`the build produced no ${exe}`);

if (spawnSync('pgrep', ['-f', exe], { stdio: 'ignore' }).status === 0) {
	say('stopping the running Gear');
	note('the app and the gip CLI both want an exclusive lock on the store');
	spawnSync('pkill', ['-f', exe], { stdio: 'ignore' });
	await new Promise((sleep) => setTimeout(sleep, 1000));
}

const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

say(`launching Gear ${version}`);

const app = spawn(exe, process.argv.slice(2), { cwd: ROOT, stdio: 'inherit' });

let asked = false;

for (const signal of ['SIGINT', 'SIGTERM']) {
	process.on(signal, () => {
		asked = true;
		try {
			app.kill(signal);
		} catch {
			process.exit(0);
		}
	});
}

app.on('exit', (code, signal) => {
	if (!signal) process.exit(code ?? 0);
	if (asked) process.exit(0);
	die(`Gear was killed by ${signal}`);
});
app.on('error', (err) => die(`could not launch ${exe}: ${err.message}`));
