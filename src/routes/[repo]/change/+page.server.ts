import type { Actions, PageServerLoad } from './$types';
import { repoChange, repoChangeActions } from '$lib/server/repo-change';

export const load: PageServerLoad = (event) => repoChange(event);

export const actions: Actions = repoChangeActions;
