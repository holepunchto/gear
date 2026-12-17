import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { attempt, failure, getReleases } from '$lib/server/release-service';
import { proposalPage } from '$lib/server/release-pages';

export const load: PageServerLoad = async ({ locals, params, depends, url }) => {
	depends('releases');
	const releases = await getReleases(locals.db);

	const tag = await releases
		.getProposal(params.repo, params.id)
		.then((p) => p.release?.tag ?? null)
		.catch(() => null);
	const path = tag && (await releases.releasePath(params.repo, tag));
	if (path) {
		const to = new URL(path, url);
		const signError = url.searchParams.get('error');
		if (signError) to.searchParams.set('error', signError);
		throw redirect(303, to.pathname + to.search);
	}

	return proposalPage(releases, params, url);
};

export const actions: Actions = {
	sign: async ({ request, locals, params }) => {
		const form = await request.formData();
		const releases = await getReleases(locals.db);
		const password = form.get('password');
		return attempt('sign', async () => ({
			response: await releases.sign(params.repo, params.id, password ? String(password) : undefined)
		}));
	},

	respond: async ({ request, locals, params }) => {
		const form = await request.formData();
		const releases = await getReleases(locals.db);
		return attempt('respond', async () => {
			await releases.addResponse(params.repo, params.id, String(form.get('response') ?? ''));
			return { signer: String(form.get('signer') ?? '') };
		});
	},

	publish: async ({ locals, params }) => {
		const releases = await getReleases(locals.db);
		return attempt('publish', () => releases.commit(params.repo, params.id));
	},

	autoPublish: async ({ request, locals, params }) => {
		const form = await request.formData();
		const releases = await getReleases(locals.db);
		return attempt('autoPublish', async () => {
			await releases.setAutoPublish(params.repo, params.id, form.get('on') === 'true');
			return { ok: true };
		});
	},

	withdraw: async ({ locals, params }) => {
		const releases = await getReleases(locals.db);
		const key = await releases.getKey(params.repo);
		try {
			await releases.withdraw(params.repo, params.id);
		} catch (err) {
			return failure('withdraw', err);
		}
		throw redirect(303, key.repo ? `/${key.repo.name}/releases` : `/releases/${params.repo}`);
	}
};
