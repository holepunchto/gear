import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getAllSourceRepos } from '$lib/server/source';

export const GET: RequestHandler = async ({ locals }) => {
	try {
		const data = await getAllSourceRepos(locals.db);
		return json({ repos: data.repos });
	} catch {
		return json({ repos: [] });
	}
};
