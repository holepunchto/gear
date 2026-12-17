import { error } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { locate, changeData, changeActions } from '$lib/server/change-page';
import { openRepo } from '$lib/server/repo';

export const load: PageServerLoad = async ({ params, url, locals }) => {
	const ready = (locals as unknown as { usersReady?: () => Promise<unknown> }).usersReady;
	const users = locals.users ?? ((await ready?.()) as typeof locals.users) ?? null;
	if (!users || !users.joined) throw error(404, 'No Dev on this install');

	const found = await locate(users, { repo: params.repo, n: params.n });
	if (!found) throw error(404, 'No change under that number');

	const library = await openRepo(locals.db, params.repo).catch(() => null);
	return changeData(users, found, url, library as never);
};

export const actions = changeActions as Actions;
