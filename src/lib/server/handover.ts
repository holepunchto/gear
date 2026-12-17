import z32 from 'z32';
import { openRepo, getCommitHistory } from './repo';
import { log } from './log';
import type UserService from './users/service.js';
import type { Handover } from './release-service';
import type { GipDB } from './gip';

const DEPTH = 1000;

export async function signable(db: GipDB, name: string) {
	const held = await openRepo(db, name);
	if (held) return held;
	return (await db.createRemote(name)) as unknown as Parameters<typeof getCommitHistory>[0];
}

export function heldBy(users: UserService) {
	return async function held(name: string) {
		const owner = await (users as unknown as { ownerOf: (n: string) => Promise<unknown> })
			.ownerOf(name)
			.catch(() => null);
		if (!owner) return null;
		const open = await (
			users as unknown as {
				holdingOf: (e: unknown, n: string) => Promise<object>;
				repo: (n: string, o: object) => Promise<{ remote?: unknown }>;
			}
		)
			.repo(
				name,
				await (
					users as unknown as { holdingOf: (e: unknown, n: string) => Promise<object> }
				).holdingOf(owner, name)
			)
			.catch(() => null);
		return open?.remote ?? null;
	};
}

export function stageTo(db: GipDB, users: UserService) {
	return async function stage(name: string, tags: string[]) {
		const owner = await users.ownerOf(name).catch(() => null);
		if (!owner) return null;

		const to = await signable(db, name);
		const out = [];
		for (const tag of tags) {
			const made = await users.carryRelease(owner, name, { tag, to });
			out.push(...made.refs);
			log(`${name}: ${tag} carried to the core a release key can sign`);
		}
		return { refs: out };
	};
}

export function handoverTo(db: GipDB, users: UserService): Handover {
	return async function published({ repo, tag, commit, remote, key }) {
		const owner = await users.ownerOf(repo).catch(() => null);
		if (!owner) return null;

		const listed = await users.publish(owner, repo, z32.decode(key));
		const walked = await getCommitHistory(remote, commit, DEPTH).catch(() => []);
		const released = await users.markReleased(
			owner,
			repo,
			new Set(walked.map((one: { oid: string }) => one.oid))
		);

		log(
			`${tag} published for ${repo}: ${listed.listed ? 'listed' : 'awaiting ' + listed.bar}` +
				(released.length ? `, releasing ${released.join(', ')}` : '')
		);
		return { listed, released };
	};
}
