import { fail } from '@sveltejs/kit';
import Id from 'hypercore-id-encoding';
import { events } from '$lib/server/events';
import { cliStatus, installCli, INSTALL_COMMAND } from '$lib/server/cli';
import { getReleases } from '$lib/server/release-service';
import {
	getUpdateState,
	getBuildLog,
	applyUpdate,
	checkUpdate,
	canRestart,
	restart
} from '$lib/server/pear';
import pkg from '../../../package.json' with { type: 'json' };
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	const publicKey = await locals.db.getPublicKey();
	const blindPeers = await locals.db.getBlindPeers();
	const seedReadOnly = await locals.db.getSeedReadOnly();

	// Use the EventHub for stats so the SSR snapshot matches what live SSE
	// updates will produce. `peers` here is swarm connections + connected
	// blind peers — the latter never fire 'connection' on the swarm because
	// blind-peering connects via dht.connect() directly.
	const s = events.getStats();
	const releases = await getReleases(locals.db);

	const users = locals.users;

	return {
		joined: Boolean(users && users.joined),
		devices: users && users.joined ? await users.devices().catch(() => []) : [],
		identity: Id.encode(publicKey),
		accountKeys: users && users.joined ? await users.signingKeys().catch(() => []) : [],
		ownRule: users && users.joined ? users.ownRule() : null,
		signingKey: releases.seatKey,
		pearKeys: await releases.pearKeys(),
		blindPeers,
		seedReadOnly,
		cli: cliStatus(),
		installCommand: INSTALL_COMMAND,
		version: pkg.version,
		update: getUpdateState(),
		buildLog: getBuildLog(),
		canRestart: canRestart(),
		stats: {
			connections: s.peers,
			swarmPeers: s.swarmPeers,
			blindPeers: s.blindPeers,
			dhtNodes: s.dhtNodes
		}
	};
};

export const actions: Actions = {
	deviceRequest: async ({ locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { deviceRequest: { error: 'No Dev yet' } });
		try {
			return { deviceRequest: { ok: true, request: await users.deviceRequest() } };
		} catch (err) {
			return fail(400, { deviceRequest: { error: (err as Error).message } });
		}
	},

	pairDevice: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { pairDevice: { error: 'No Dev yet' } });
		const form = await request.formData();
		try {
			const out = await users.pairDevice(String(form.get('request') ?? ''));
			if (!out.paired) return fail(409, { pairDevice: { error: 'That device was not taken in' } });
			return { pairDevice: { ok: true } };
		} catch (err) {
			return fail(400, { pairDevice: { error: (err as Error).message } });
		}
	},

	nameDevice: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { nameDevice: { error: 'No Dev yet' } });
		const form = await request.formData();
		try {
			await users.nameDevice(String(form.get('member') ?? ''), String(form.get('name') ?? ''));
			return { nameDevice: { ok: true } };
		} catch (err) {
			return fail(400, { nameDevice: { error: (err as Error).message } });
		}
	},

	unpairDevice: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { unpairDevice: { error: 'No Dev yet' } });
		const form = await request.formData();
		try {
			await users.unpairDevice(String(form.get('id') ?? ''));
			return { unpairDevice: { ok: true } };
		} catch (err) {
			return fail(400, { unpairDevice: { error: (err as Error).message } });
		}
	},

	addSigningKey: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { addSigningKey: { error: 'No Dev yet' } });
		const form = await request.formData();
		try {
			const made = await users.addSigningKey(
				String(form.get('name') ?? '').trim(),
				Buffer.from(String(form.get('blob') ?? ''), 'base64')
			);
			return { addSigningKey: { ok: true, publicKey: made.publicKey } };
		} catch (err) {
			return fail(400, { addSigningKey: { error: (err as Error).message } });
		}
	},

	setOwnRule: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { setOwnRule: { error: 'No account' } });
		const form = await request.formData();
		try {
			await users.setOwnRule(String(form.get('threshold') ?? ''));
			return { setOwnRule: { ok: true } };
		} catch (err) {
			return fail(400, { setOwnRule: { error: (err as Error).message } });
		}
	},

	createSigningKey: async ({ request, locals }) => {
		const users = locals.users;
		if (!users || !users.joined) return fail(403, { createSigningKey: { error: 'No account' } });
		const form = await request.formData();
		try {
			const made = await users.createSigningKey(
				String(form.get('name') ?? '').trim(),
				String(form.get('password') ?? '')
			);
			return { createSigningKey: { ok: true, publicKey: made.publicKey } };
		} catch (err) {
			return fail(400, { createSigningKey: { error: (err as Error).message } });
		}
	},

	addPeer: async ({ request, locals }) => {
		const form = await request.formData();
		const peerKey = (form.get('peerKey') ?? '').toString().trim();

		if (!peerKey) {
			return fail(400, { addPeer: { error: 'Peer key is required', value: peerKey } });
		}

		try {
			Id.decode(peerKey);
		} catch {
			return fail(400, { addPeer: { error: 'Not a valid public key', value: peerKey } });
		}

		try {
			await locals.db.addBlindPeer(peerKey);
		} catch (err) {
			return fail(500, {
				addPeer: { error: (err as Error).message || 'Failed to add peer', value: peerKey }
			});
		}

		return { addPeer: { ok: true } };
	},

	removePeer: async ({ request, locals }) => {
		const form = await request.formData();
		const peerKey = (form.get('peerKey') ?? '').toString();
		if (!peerKey) return fail(400, { removePeer: { error: 'Missing peer key' } });

		const removed = await locals.db.removeBlindPeer(peerKey);
		if (!removed) return fail(404, { removePeer: { error: 'Peer not found' } });

		return { removePeer: { ok: true } };
	},

	// Nothing is built until this is called. The rebuild takes minutes and the
	// request stays open for all of it — progress arrives over SSE, so the page
	// is not waiting on the response to show what is happening.
	applyUpdate: async () => {
		const result = await applyUpdate();
		if (!result.ok) return fail(500, { applyUpdate: { error: result.error } });
		return { applyUpdate: { ok: true } };
	},

	check: async () => {
		const result = await checkUpdate();
		if (!result.ok) {
			return fail(500, { check: { found: null, none: null, error: result.error } });
		}
		return { check: { found: result.found ?? null, none: result.none ?? null, error: null } };
	},

	// Answers, then exits — so the page should not count on this response
	// arriving. It only reports a failure that happened before the process went
	// away, such as a platform with nothing to relaunch.
	restart: async () => {
		const result = restart();
		if (!result.ok) return fail(500, { restart: { error: result.error } });
		return { restart: { ok: true } };
	},

	installCli: async () => {
		const result = await installCli();
		if (!result.ok) return fail(500, { installCli: { error: result.error } });
		return { installCli: { ok: true } };
	},

	// Toggle whether we act as a swarm server for repos we've cloned but
	// don't own. Default ON — turning it off makes us a leech-only client,
	// useful for low-bandwidth/metered connections.
	setSeedReadOnly: async ({ request, locals }) => {
		const form = await request.formData();
		const enabled = form.get('enabled') === 'on';
		await locals.db.setSeedReadOnly(enabled);
		return { setSeedReadOnly: { ok: true, enabled } };
	}
};
