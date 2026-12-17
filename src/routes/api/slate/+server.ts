import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const users = locals.users;
	if (!users || !users.joined) return json({ error: 'No account' }, { status: 403 });

	let body: { id?: string; ids?: string[]; act?: string };
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Bad request' }, { status: 400 });
	}

	const id = String(body.id ?? '');
	const ids = Array.isArray(body.ids) ? body.ids.map(String).filter(Boolean) : [];
	const act = String(body.act ?? '');
	if (!id && !ids.length) return json({ error: 'Nothing named' }, { status: 400 });

	try {
		if (act === 'approve' && ids.length) {
			return json({ ok: true, result: await users.approveMany(ids) });
		}
		if (act === 'approve') return json({ ok: true, result: await users.approve(id) });
		if (act === 'deny') return json({ ok: true, result: await users.deny(id) });
		return json({ error: 'Unknown act' }, { status: 400 });
	} catch (err) {
		return json({ error: (err as Error).message }, { status: 400 });
	}
};

export const GET: RequestHandler = async ({ locals }) => {
	const users = locals.users;
	if (!users || !users.joined) return json({ rows: [] });
	return json({ rows: await users.slate() });
};
