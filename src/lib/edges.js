// @ts-nocheck
export const KINDS = ['closes', 'partial', 'unlocks', 're'];

const PATTERN = /\b(closes|partial|unlocks|re):#(\d+)\b/gi;

const CR = /\bcr:#(\d+)\b/i;

const LANDED = new Set(['landed', 'released']);

export function edgeKind(kind) {
	const one = String(kind ?? '').toLowerCase();
	return KINDS.includes(one) ? one : null;
}

export function parseEdges(text) {
	const out = [];
	const seen = new Set();
	for (const found of String(text ?? '').matchAll(PATTERN)) {
		const kind = found[1].toLowerCase();
		const to = Number(found[2]);
		if (!to) continue;
		const at = kind + ':' + to;
		if (seen.has(at)) continue;
		seen.add(at);
		out.push({ kind, to });
	}
	return out;
}

export function parseCr(text) {
	const found = CR.exec(String(text ?? ''));
	if (!found) return 0;
	return Number(found[1]) || 0;
}

export function showEdge(edge) {
	return edge.kind + ':#' + edge.to;
}

export function withEdge(text, edge) {
	const body = String(text ?? '');
	const already = parseEdges(body).some((one) => one.kind === edge.kind && one.to === edge.to);
	if (already) return body;
	if (!body.trim()) return showEdge(edge);
	return body.replace(/\s*$/, '') + '\n' + showEdge(edge);
}

export function withoutEdge(text, edge) {
	const gone = new RegExp('\\b' + edge.kind + ':#' + edge.to + '\\b', 'gi');
	return String(text ?? '')
		.replace(gone, '')
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

export function landed(phase) {
	return LANDED.has(phase);
}

export function askState(number, edges, phaseOf) {
	const want = Number(number);
	const inbound = edges.filter((one) => Number(one.to) === want);
	const phase = (from) => phaseOf(Number(from)) ?? '';

	const closed = inbound.filter((one) => one.kind === 'closes' && landed(phase(one.from)));
	const partial = inbound.filter((one) => one.kind === 'partial' && landed(phase(one.from)));
	const blocked = inbound.filter((one) => one.kind === 'unlocks' && !landed(phase(one.from)));

	if (closed.length) {
		return {
			state: 'done',
			by: closed.map((one) => one.from),
			partials: partial.length,
			waiting: []
		};
	}
	if (partial.length) {
		return {
			state: 'partial',
			by: partial.map((one) => one.from),
			partials: partial.length,
			waiting: blocked.map((one) => one.from)
		};
	}
	if (blocked.length) {
		return { state: 'waiting', by: [], partials: 0, waiting: blocked.map((one) => one.from) };
	}
	return { state: 'open', by: [], partials: 0, waiting: [] };
}
