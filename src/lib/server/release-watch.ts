import { events } from './events';
import { openRepo, getTagRefs } from './repo';
import { log, logError } from './log';
import { tagWatcher } from './tag-watch.js';
import { stageTo } from './handover';
import type UserService from './users/service.js';
import type { Releases } from './release-service';
import type { GipDB } from './gip';

const QUIET = 2000;

type Tagged = { name: string }[];

async function tagsOn(db: GipDB, users: UserService, name: string) {
	const owner = await users.ownerOf(name).catch(() => null);
	if (owner) {
		const held = await users.repo(name, await users.holdingOf(owner, name)).catch(() => null);
		if (held?.remote) {
			return ((await getTagRefs(held.remote).catch(() => [])) as Tagged).map((tag) => tag.name);
		}
	}

	const library = await openRepo(db, name).catch(() => null);
	if (!library) return null;
	return ((await getTagRefs(library).catch(() => [])) as Tagged).map((tag) => tag.name);
}

export async function startReleaseWatch(db: GipDB, releases: Releases, users: UserService) {
	const stage = stageTo(db, users);

	const look = tagWatcher({
		tagsOf: (name: string) => tagsOn(db, users, name),
		arriving: async (name: string, tags: string[]) => {
			await stage(name, tags).catch((err) =>
				logError(`carrying ${tags.join(', ')} out of ${name}`, err)
			);
		},
		keysFor: async (name: string) =>
			(await releases.activeKeys())
				.filter((one) => one.repo?.name === name && one.role !== 'follower')
				.map((one) => one.key),
		open: (key: string, arrived: Set<string>) => releases.openForTags(key, arrived)
	});

	const timers = new Map<string, ReturnType<typeof setTimeout>>();

	const sweep = async (name: string) => {
		const made = await look(name);
		for (const one of made ?? []) {
			if (one.id) log(`release proposal opened for ${one.tag} in ${name}`);
			else log(`${one.tag} in ${name} opened no proposal: ${one.error}`);
		}
	};

	const later = (name: string) => {
		const held = timers.get(name);
		if (held) clearTimeout(held);
		const timer = setTimeout(() => {
			timers.delete(name);
			sweep(name).catch((err) => logError(`watching ${name} for release tags failed`, err));
		}, QUIET);
		if (typeof timer.unref === 'function') timer.unref();
		timers.set(name, timer);
	};

	const names = async () => {
		const library = (await db.getRepoNames()) as string[];
		const held = users.joined ? await users.repoNames().catch(() => []) : [];
		return [...new Set([...library, ...held])];
	};

	events.on('repo', (stats: { name?: string }) => {
		if (stats?.name) later(stats.name);
	});

	events.on('slate', () => {
		names()
			.then((all) => all.forEach(later))
			.catch(() => {});
	});

	events.on('release', () => {
		names()
			.then((all) => all.forEach(later))
			.catch(() => {});
	});

	for (const name of await names()) await sweep(name);

	log('watching for release tags');
}
