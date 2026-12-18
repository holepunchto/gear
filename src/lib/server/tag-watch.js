// @ts-nocheck
export function tagWatcher({ tagsOf, keysFor, open, arriving = async (_name, _tags) => {} }) {
	const seen = new Map();

	return async function look(name) {
		const tags = await tagsOf(name);
		if (!tags) return null;

		const was = seen.get(name);
		seen.set(name, new Set(tags));
		if (!was) return null;

		const fresh = tags.filter((tag) => !was.has(tag));
		if (!fresh.length) return null;

		await arriving(name, fresh);

		const arrived = new Set(fresh);
		const out = [];
		for (const key of await keysFor(name)) {
			const made = await open(key, arrived);
			if (made) out.push({ key, ...made });
		}
		return out.length ? out : null;
	};
}
