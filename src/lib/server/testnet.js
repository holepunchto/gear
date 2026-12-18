// @ts-nocheck
const FLAG = '--bootstrap';

export function bootstrapFlag(argv) {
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

export function readNodes(spec) {
	const nodes = [];
	for (const part of String(spec ?? '').split(',')) {
		const text = part.trim();
		if (!text) continue;
		const at = text.lastIndexOf(':');
		if (at < 1) continue;
		const host = text.slice(0, at);
		const port = Number(text.slice(at + 1));
		if (!host || !Number.isInteger(port) || port <= 0 || port > 65535) continue;
		nodes.push({ host, port });
	}
	return nodes;
}

function args() {
	if (typeof Bare !== 'undefined' && Array.isArray(Bare?.argv)) return Bare.argv;
	if (typeof process !== 'undefined' && Array.isArray(process?.argv)) return process.argv;
	return [];
}

export function bootstrapNodes() {
	const spec =
		bootstrapFlag(args()) ??
		(typeof process !== 'undefined' ? process.env?.GEAR_BOOTSTRAP : null) ??
		null;
	if (!spec) return null;

	const nodes = readNodes(spec);
	return nodes.length ? nodes : null;
}
