export type SlateKind = 'invite' | 'guest' | 'change' | 'release';

export type SlateRow = {
	id: string;
	kind: SlateKind;
	says: string;
	href: string;
	where: string;
	from: string;
	pod: string | null;
	needs: number;
	approvals: number;
	external: boolean;
	irreversible: boolean;
	at: number;
};

export function since(at: number) {
	if (!at) return '';
	const mins = Math.floor((Date.now() - at) / 60000);
	if (mins < 1) return 'now';
	if (mins < 60) return mins + 'm';
	const hours = Math.floor(mins / 60);
	if (hours < 24) return hours + 'h';
	return Math.floor(hours / 24) + 'd';
}

export function last(row: SlateRow) {
	return row.needs - row.approvals <= 1;
}

export function finishes(row: SlateRow) {
	return row.needs > 1 && row.needs - row.approvals === 1;
}

export type SlateCategory = 'safety' | 'external' | 'internal' | 'invite' | 'access';

export const CATEGORIES: SlateCategory[] = ['safety', 'external', 'internal', 'invite', 'access'];

const TONE: Record<SlateCategory, { on: string; off: string; label: string }> = {
	safety: { on: 'bg-red-400', off: 'ring-1 ring-red-400/60', label: 'Safety' },
	external: { on: 'bg-apricot-400', off: 'ring-1 ring-apricot-400/60', label: 'External' },
	internal: { on: 'bg-accent-400', off: 'ring-1 ring-accent-400/60', label: 'Internal' },
	invite: { on: 'bg-sky-400', off: 'ring-1 ring-sky-400/60', label: 'Invite' },
	access: { on: 'bg-violet-400', off: 'ring-1 ring-violet-400/60', label: 'Access' }
};

export function category(row: SlateRow): SlateCategory {
	if (row.irreversible) return 'safety';
	if (row.kind === 'invite') return 'invite';
	if (row.kind === 'guest') return 'access';
	return row.external ? 'external' : 'internal';
}

export function categoryOf(name: string) {
	return CATEGORIES.find((key) => TONE[key].label === name) ?? null;
}

export function label(key: SlateCategory) {
	return TONE[key].label;
}

export function swatch(key: SlateCategory) {
	return TONE[key].on;
}

export function dot(row: SlateRow) {
	const tone = TONE[category(row)];
	return last(row) ? tone.on : tone.off;
}

export type SlateField = {
	key: string;
	name: string;
	of: (row: SlateRow) => string;
	filterable: boolean;
};

export const FIELDS: SlateField[] = [
	{ key: 'category', name: 'Category', of: (row) => label(category(row)), filterable: true },
	{ key: 'where', name: 'Where', of: (row) => row.where, filterable: true },
	{ key: 'pod', name: 'Pod', of: (row) => row.pod ?? '', filterable: true },
	{ key: 'from', name: 'From', of: (row) => row.from, filterable: true },
	{
		key: 'approvals',
		name: 'Approvals',
		of: (row) => (row.needs > 1 ? row.approvals + ' of ' + row.needs : ''),
		filterable: true
	},
	{
		key: 'signature',
		name: 'Signature',
		of: (row) => (external(row) ? 'External' : 'Internal'),
		filterable: false
	},
	{ key: 'undo', name: 'Undo', of: (row) => (row.irreversible ? 'None' : ''), filterable: true },
	{ key: 'waiting', name: 'Waiting', of: (row) => since(row.at), filterable: false }
];

export function fieldFor(key: string) {
	return FIELDS.find((field) => field.key === key) ?? null;
}

export type SlateToken = { key: string; value: string };

export function tally(rows: SlateRow[], key: string) {
	const field = fieldFor(key);
	if (!field) return [];
	const counts = new Map<string, number>();
	for (const row of rows) {
		const value = field.of(row);
		if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
	}
	return [...counts.entries()]
		.map(([value, count]) => ({ value, count }))
		.sort((a, b) => a.value.localeCompare(b.value));
}

export function sift(rows: SlateRow[], tokens: SlateToken[]) {
	const wanted = new Map<string, string[]>();
	for (const token of tokens) {
		wanted.set(token.key, [...(wanted.get(token.key) ?? []), token.value]);
	}
	return rows.filter((row) =>
		[...wanted.entries()].every(([key, values]) => {
			const field = fieldFor(key);
			return !field || values.includes(field.of(row));
		})
	);
}

export type Suggestion =
	| { kind: 'field'; key: string; name: string }
	| { kind: 'value'; key: string; name: string; value: string; count: number };

export function suggest(
	rows: SlateRow[],
	tokens: SlateToken[],
	into: string | null,
	text: string
): Suggestion[] {
	const query = text.trim().toLowerCase();
	const held = (key: string, value: string) =>
		tokens.some((token) => token.key === key && token.value === value);

	if (into) {
		const field = fieldFor(into);
		if (!field) return [];
		return tally(rows, into)
			.filter((row) => !held(field.key, row.value))
			.filter((row) => !query || row.value.toLowerCase().includes(query))
			.map((row) => ({
				kind: 'value' as const,
				key: field.key,
				name: field.name,
				value: row.value,
				count: row.count
			}));
	}

	const out: Suggestion[] = [];
	for (const field of FIELDS) {
		if (!field.filterable) continue;
		if (!query || field.name.toLowerCase().includes(query)) {
			out.push({ kind: 'field', key: field.key, name: field.name });
		}
	}
	if (query) {
		for (const field of FIELDS) {
			if (!field.filterable) continue;
			for (const row of tally(rows, field.key)) {
				if (held(field.key, row.value)) continue;
				if (!row.value.toLowerCase().includes(query)) continue;
				out.push({
					kind: 'value',
					key: field.key,
					name: field.name,
					value: row.value,
					count: row.count
				});
			}
		}
	}
	return out.slice(0, 40);
}

export function external(row: SlateRow) {
	return row.external === true;
}

export function passworded(row: SlateRow) {
	return row.kind === 'release';
}

export function blocking(row: SlateRow) {
	if (row.kind === 'invite' || row.kind === 'guest') return 1;
	return Math.max(0, row.needs - row.approvals);
}

export function rank(row: SlateRow) {
	if (row.irreversible) return 0;
	if (finishes(row)) return 1;
	if (row.kind === 'invite' || row.kind === 'guest') return 2;
	return 3;
}

export function order(rows: SlateRow[]) {
	return [...rows].sort((a, b) => {
		if (rank(a) !== rank(b)) return rank(a) - rank(b);
		const left = a.needs - a.approvals;
		const right = b.needs - b.approvals;
		if (left !== right) return left - right;
		if (blocking(a) !== blocking(b)) return blocking(b) - blocking(a);
		return a.at - b.at;
	});
}
