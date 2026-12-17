import { json, text } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { driving, offer, pending, record, said } from '$lib/server/drive.js';

const off = () => json({ error: 'Not driving' }, { status: 404 });

export const GET: RequestHandler = async ({ url }) => {
	if (!driving) return off();
	if (url.searchParams.has('read')) return json(said());

	const flow = pending();
	if (!flow) return text('', { headers: { 'content-type': 'text/javascript' } });
	return text(flow, { headers: { 'content-type': 'text/javascript' } });
};

export const PUT: RequestHandler = async ({ request }) => {
	if (!driving) return off();
	const body = (await request.json().catch(() => null)) as { flow?: string } | null;
	const flow = String(body?.flow ?? '');
	if (!flow) return json({ error: 'A flow is required' }, { status: 400 });
	offer(flow);
	return json({ ok: true });
};

export const POST: RequestHandler = async ({ request }) => {
	if (!driving) return off();
	const body = (await request.json().catch(() => null)) as { lines?: string[] } | null;
	record(Array.isArray(body?.lines) ? body!.lines : []);
	return json({ ok: true });
};
