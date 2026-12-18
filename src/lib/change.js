// @ts-nocheck
export const FLOW = ['ask', 'task', 'sketch', 'review', 'landed', 'released'];

export const SEAM = 'released';
export const OFF = ['dropped'];
export const PHASES = [...FLOW, ...OFF];

export const STALE_MS = 30 * 24 * 60 * 60 * 1000;

export function isStale(row, now = Date.now()) {
	if (row.phase === 'dropped' || row.phase === 'landed' || row.phase === 'released') return false;
	return Number(now) - Number(row.at || 0) > STALE_MS;
}

export const ASK = ['ask', 'task'];
export const CODE = ['sketch', 'review', 'landed', 'released'];

export function askLane(phase) {
	return ASK.includes(phase);
}

export function isAsk(row) {
	const born = row.entry || row.phase;
	return born === 'ask' || born === 'task';
}

export function hasCode(row) {
	return !isAsk(row);
}

const NAMES = {
	ask: 'Ask',
	task: 'Task',
	sketch: 'Sketch',
	review: 'Review',
	landed: 'Landed',
	released: 'Released',
	dropped: 'Dropped',
	stale: 'Stale'
};

export function phaseName(phase) {
	return NAMES[phase] ?? NAMES.ask;
}

export function offFlow(phase) {
	return OFF.includes(phase);
}

export function external(phase) {
	return phase === SEAM;
}

export function rank(phase) {
	const at = FLOW.indexOf(phase);
	return at === -1 ? 0 : at;
}

export function entryOf(row) {
	return PHASES.includes(row.entry) ? row.entry : row.phase;
}

export function reached(row, phase) {
	if (offFlow(row.phase)) return false;
	return rank(row.phase) >= rank(phase);
}

export function inferred(row, phase) {
	return reached(row, phase) && rank(phase) < rank(entryOf(row));
}

export function observed(row, phase) {
	return reached(row, phase) && !inferred(row, phase);
}

export function cutsByCommit(rows, tags, history) {
	const ms = (when) => (Number(when) > 1e12 ? Number(when) : Number(when || 0) * 1000);
	const at = new Map();
	history.forEach((oid, index) => {
		if (oid && !at.has(oid)) at.set(oid, index);
	});

	const sealed = [...tags]
		.filter((one) => at.has(one.commit))
		.map((one) => ({
			tag: one.tag,
			version: one.version ?? one.name,
			at: ms(one.timestamp ?? one.at),
			index: at.get(one.commit),
			numbers: []
		}))
		.sort((a, b) => b.index - a.index);

	if (!sealed.length) return null;

	const loose = [];
	for (const row of rows) {
		if (row.phase !== 'released') continue;
		const where = at.get(row.oid);
		const found = where === undefined ? null : sealed.find((one) => one.index <= where);
		if (found) found.numbers.push(row.number);
		else loose.push(row.number);
	}

	return [
		...(loose.length ? [{ tag: null, version: null, at: 0, numbers: loose }] : []),
		...sealed.filter((one) => one.numbers.length).map(({ index, ...one }) => one)
	].reverse();
}

export function releaseCuts(rows, tags) {
	const ms = (when) => (Number(when) > 1e12 ? Number(when) : Number(when || 0) * 1000);
	const sealed = [...tags]
		.map((one) => ({ tag: one.tag, version: one.name, at: ms(one.timestamp), numbers: [] }))
		.sort((a, b) => a.at - b.at);

	const loose = [];
	for (const row of rows) {
		if (row.phase !== 'released') continue;
		const when = Number(row.landedAt || row.at || 0);
		const found = sealed.find((one) => one.at >= when);
		if (found) found.numbers.push(row.number);
		else loose.push(row.number);
	}

	return [
		...(loose.length ? [{ tag: null, version: null, at: 0, numbers: loose }] : []),
		...sealed.filter((one) => one.numbers.length)
	].reverse();
}

export function byStage(rows) {
	const all = [...rows];
	const landedIn = (row) => (PHASES.includes(row.phase) ? row.phase : 'review');
	return Object.fromEntries(
		PHASES.map((phase) => [
			phase,
			all.filter((row) => landedIn(row) === phase).sort((a, b) => b.at - a.at)
		])
	);
}
