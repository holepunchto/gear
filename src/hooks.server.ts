import type { Handle } from '@sveltejs/kit';
import z32 from 'z32';
import { getDB, setResolver, type GipDB } from '$lib/server/gip';
import UserService from '$lib/server/users/service.js';
import { events } from '$lib/server/events';
import { getReleases } from '$lib/server/release-service';
import { startReleaseWatch } from '$lib/server/release-watch';
import { handoverTo, heldBy } from '$lib/server/handover';
import { startUpdater } from '$lib/server/pear';
import { log, logError } from '$lib/server/log';
import { driving } from '$lib/server/drive.js';
import process from 'process';

const BOOT = `<script>
window.__early = []
window.addEventListener('error', (e) => {
  window.__early.push('EARLY error ' + e.message + ' @ ' + (e.filename || '?') + ':' + e.lineno)
})
window.addEventListener('unhandledrejection', (e) => {
  window.__early.push('EARLY rejection ' + ((e.reason && e.reason.message) || e.reason))
})
for (const level of ['error', 'warn']) {
  const was = console[level].bind(console)
  console[level] = (...args) => {
    try {
      window.__early.push('EARLY console.' + level + ' ' + args.map((a) => (a && a.message) || String(a)).join(' ').slice(0, 300))
    } catch {}
    was(...args)
  }
}
;(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  if (document.readyState === 'loading') {
    await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }))
  }
  for (let i = 0; i < 600; i++) {
    const flow = await fetch('/api/drive').then((r) => r.text()).catch(() => '')
    if (flow.trim()) {
      try { new Function(flow)() } catch (err) {
        const said = String((err && err.message) || err)
        fetch('/api/drive', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            lines: [
              'FAIL the flow itself ran: ' + ((err && err.name) || 'Error') + ' — ' +
                (said.length > 260 ? said.slice(0, 130) + ' … ' + said.slice(-130) : said)
            ]
          })
        })
      }
      return
    }
    await sleep(100)
  }
})()
</script>`;

// Announce every repo in the library so other devices can find the copies we
// hold. Detached and sequential — each join is a DHT round-trip and no request
// should wait on them. Nothing else does this: without it a repo joins no
// topic until someone opens its page, so a peer adding one of our repos finds
// no seeder and falls back to the blind peers.
async function seedLibrary(db: GipDB) {
	const names = await db.getRepoNames();
	for (const name of names) await db.getCore(name);
	log(`announcing ${names.length} repos`);
}

function localKeys(db: GipDB) {
	const held = new Set<string>();

	return async function known(key: Uint8Array) {
		const id = z32.encode(key);
		if (held.has(id)) return true;

		for (const name of await db.getRepoNames()) {
			const core = await db.getCore(name).catch(() => null);
			if (core && core.key) held.add(z32.encode(core.key));
		}
		return held.has(id);
	};
}

async function startUsers(db: GipDB) {
	const store = (db as unknown as { _store: unknown })._store;
	const users = new UserService(store, {
		known: localKeys(db),
		swarm: db.swarm,
		keyPair: db.swarm?.keyPair,
		onchange: () => events.emit('slate')
	});
	await users.ready();

	await users.arcPods().catch((err) => logError('backfilling Arc Pods failed', err));

	setResolver(users.resolver());

	let mark = await users.slateMark().catch(() => '');
	const watch = setInterval(() => {
		users
			.slateMark()
			.then((now: string) => {
				if (now === mark) return;
				mark = now;
				events.emit('slate');
			})
			.catch(() => {});
	}, 4000);
	if (typeof watch.unref === 'function') watch.unref();

	getReleases(db)
		.then(async (releases) => {
			releases.useCarriedKeys((name: string, request: Uint8Array, password: string) =>
				users.signRelease(name, request, password)
			);
			users.useReleases({
				rows: () => releases.slateRows(),
				drop: (key: string, id: string) => releases.withdraw(key, id)
			});
			releases.useHandover(handoverTo(db, users));
			releases.useHeld(heldBy(users));
			releases.useOwners((repo: string) => users.ownerKey(repo));
			await startReleaseWatch(db, releases, users);
		})
		.catch((err) => logError('wiring the release flow failed', err));
	log(`user system ready (identity: ${users.joined ? 'yes' : 'none'}, arcs: ${users.arcs.size})`);
	return users;
}

// Warm the db at startup, not on first request. Once it's ready, attach the
// event hub once — every SSE handler subscribes to the hub instead of
// running its own setInterval, so we get O(events) work instead of
// O(clients × topics × tickRate).
let usersPromise: Promise<UserService | null> | null = null;

const OPENING = 60000;

function said(err: unknown) {
	if (err instanceof Error) return (err.stack || err.name + ': ' + err.message).split('\n');
	if (err && typeof err === 'object') {
		const held = err as Record<string, unknown>;
		return [String(held.name ?? 'Error') + ': ' + String(held.message ?? held)];
	}
	return [String(err)];
}

process.on('uncaughtException', (err: unknown) => {
	for (const line of said(err)) process.stderr.write('[gear] uncaught ' + line + '\n');
	process.exit(1);
});

process.on('unhandledRejection', (err: unknown) => {
	for (const line of said(err)) process.stderr.write('[gear] unhandled ' + line + '\n');
});

const t0 = Date.now();
const dbPromise = getDB().then(
	async (db) => {
		events.attach(db);
		log(`stack ready in ${Date.now() - t0}ms`);
		seedLibrary(db).catch((err) => logError('seeding library failed', err));
		getReleases(db).catch((err) => logError('opening releases failed', err));
		// Shares the stack's swarm and corestore; joins the upgrade drive
		// client-only. No-op unless this is a packaged build with an upgrade link.
		startUpdater(db);
		const opening = startUsers(db).then(
			(ready) => {
				users = ready;
				return ready;
			},
			(err) => {
				logError('user system failed to start', err);
				return null;
			}
		);
		usersPromise = Promise.race([
			opening,
			new Promise<null>((resolve) =>
				setTimeout(() => {
					logError(
						'user system is still opening',
						new Error('no answer in ' + OPENING + 'ms — carrying on without it')
					);
					resolve(null);
				}, OPENING)
			)
		]);
		return db;
	},
	(err) => {
		logError('stack failed to boot', err);
		throw err;
	}
);

let users: UserService | null = null;

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.db = await dbPromise;
	event.locals.usersReady = () => usersPromise ?? Promise.resolve(null);

	event.locals.users =
		event.request.method === 'GET' ? users : (users ?? (await event.locals.usersReady()) ?? null);

	if (!driving) return resolve(event);

	return resolve(event, {
		transformPageChunk: ({ html }) => html.replace('<head>', '<head>' + BOOT)
	});
};
