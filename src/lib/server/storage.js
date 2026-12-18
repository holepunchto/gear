// @ts-nocheck
const FLAG = '--storage';

export function storageFlag(argv) {
	const args = Array.isArray(argv) ? argv : [];
	for (let i = 0; i < args.length; i++) {
		const arg = String(args[i] ?? '');
		if (arg === FLAG) {
			const next = args[i + 1];
			if (typeof next === 'string' && next && !next.startsWith('-')) return next;
			continue;
		}
		if (arg.startsWith(FLAG + '=')) {
			const value = arg.slice(FLAG.length + 1);
			if (value) return value;
		}
	}
	return null;
}

function args() {
	if (typeof Bare !== 'undefined' && Array.isArray(Bare?.argv)) return Bare.argv;
	if (typeof process !== 'undefined' && Array.isArray(process?.argv)) return process.argv;
	return [];
}

export function storageDir(fallback = null) {
	const flag = storageFlag(args());
	if (flag) return flag;

	const env = typeof process !== 'undefined' ? process.env?.GEAR_STORAGE : null;
	if (env) return env;

	return typeof fallback === 'function' ? fallback() : fallback;
}
