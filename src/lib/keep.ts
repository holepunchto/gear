import { applyAction } from '$app/forms';
import { goto } from '$app/navigation';
import { invalidateAll } from '$app/navigation';
import type { SubmitFunction } from '@sveltejs/kit';

export const keep: SubmitFunction = () => {
	return async ({ result }) => {
		if (result.type === 'redirect') {
			await goto(result.location, { noScroll: true, invalidateAll: true, keepFocus: true });
			return;
		}

		await applyAction(result);
		if (result.type === 'success') await invalidateAll();
	};
};
