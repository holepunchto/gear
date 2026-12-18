// @ts-nocheck
import { storageFlag } from './storage.js';

const FLAG = '--drive';

function args() {
	if (typeof Bare !== 'undefined' && Array.isArray(Bare?.argv)) return Bare.argv;
	if (typeof process !== 'undefined' && Array.isArray(process?.argv)) return process.argv;
	return [];
}

export const driving = (() => {
	const argv = args();
	if (argv.some((arg) => String(arg) === FLAG || String(arg).startsWith(FLAG + '='))) return true;
	return typeof process !== 'undefined' && process.env?.GEAR_DRIVE === '1';
})();

export const storage = storageFlag(args());

const g = globalThis;
g.__drive = g.__drive ?? { waiting: null, lines: [], done: false, seen: 0 };

export function offer(flow) {
	g.__drive.waiting = String(flow ?? '');
	g.__drive.lines = [];
	g.__drive.done = false;
}

export function pending() {
	g.__drive.seen++;
	if (!g.__drive.waiting || g.__drive.done) return null;
	return g.__drive.waiting;
}

export function record(said) {
	for (const line of said ?? []) g.__drive.lines.push(String(line));
	g.__drive.done = true;
}

export function said() {
	return { done: g.__drive.done, seen: g.__drive.seen, lines: g.__drive.lines.slice() };
}
