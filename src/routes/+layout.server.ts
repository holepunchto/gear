import Id from 'hypercore-id-encoding';
import type { LayoutServerLoad } from './$types';
import { getUpdateState, canRestart } from '$lib/server/pear';

async function repoNames(locals: App.Locals) {
	const library = (await locals.db.getRepoNames()) as string[];
	const users = locals.users;
	if (!users || !users.joined) return library;

	const held = (await users.repoNames().catch(() => [])) as string[];
	return [...new Set([...library, ...held])];
}

export const load: LayoutServerLoad = async ({ locals }) => {
	const publicKey = await locals.db.getPublicKey();
	const identity = Id.encode(publicKey);

	return {
		identity,
		identityShort: identity.slice(0, 6) + '…' + identity.slice(-4),
		update: getUpdateState(),
		canRestart: canRestart(),
		repoNames: await repoNames(locals)
	};
};
