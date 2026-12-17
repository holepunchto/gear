import { json } from '@sveltejs/kit';
import { benchUsers } from '$lib/server/bench';
import type { RequestHandler } from './$types';

const WAIT = 8000;

export const GET: RequestHandler = async ({ locals, url }) => {
	const ready = (locals as unknown as { usersReady?: () => Promise<unknown> }).usersReady;
	const opened = ready
		? ((await Promise.race([
				ready().catch(() => null),
				new Promise((resolve) => setTimeout(() => resolve(null), WAIT))
			])) as typeof locals.users)
		: null;
	const users = locals.users ?? opened ?? null;
	const names = ((await locals.db.getRepoNames().catch(() => [])) as string[]).filter(Boolean);
	const bench = await benchUsers(users as never, {
		looking: url.searchParams.get('as') ?? '',
		names
	});
	return json(bench, { headers: { 'cache-control': 'no-store' } });
};
