import type { Actions, PageServerLoad } from './$types';
import { entityCard, cardActions } from '$lib/server/entity-card';

export const load: PageServerLoad = async ({ params, locals }) => ({
	card: await entityCard(locals.users, params.key)
});

export const actions = cardActions() as Actions;
