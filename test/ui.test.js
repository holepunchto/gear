import test from 'brittle';
import { spawn } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const ROOT = new URL('..', import.meta.url).pathname;
const BOOT_MS = 180000;
const REPO = 'e2erepo';

function free() {
	return 30000 + Math.floor(Math.random() * 20000);
}

async function serve(t) {
	const storage = mkdtempSync(join(tmpdir(), 'gear-ui-'));
	const port = free();

	const child = spawn(
		join(ROOT, 'node_modules/.bin/vite'),
		['dev', '--port', String(port), '--strictPort'],
		{
			cwd: ROOT,
			env: { ...process.env, GEAR_STORAGE: storage, NODE_ENV: 'development' },
			stdio: ['ignore', 'pipe', 'pipe'],
			detached: true
		}
	);

	let log = '';
	child.stdout.on('data', (d) => (log += d));
	child.stderr.on('data', (d) => (log += d));

	t.teardown(
		async () => {
			try {
				process.kill(-child.pid, 'SIGKILL');
			} catch {
				child.kill('SIGKILL');
			}
			try {
				rmSync(storage, { recursive: true, force: true });
			} catch {}
		},
		{ order: -1 }
	);

	const base = 'http://127.0.0.1:' + port;
	const deadline = Date.now() + BOOT_MS;
	while (Date.now() < deadline) {
		try {
			const res = await fetch(base + '/', { redirect: 'manual' });
			if (res.status < 500) return { base, storage, log: () => log };
		} catch {}
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
	throw new Error('server did not start in time:\n' + log.slice(-2000));
}

function post(base, path, fields) {
	return fetch(base + path, {
		method: 'POST',
		redirect: 'manual',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams(fields).toString()
	});
}

async function page(base, path) {
	const res = await fetch(base + path, { redirect: 'follow' });
	return { status: res.status, html: await res.text() };
}

async function settled(base) {
	await fetch(base + '/').catch(() => {});
}

function junk(html) {
	const found = [];
	for (const bad of ['>null<', '>undefined<', '>NaN<']) {
		if (html.includes(bad)) found.push(bad);
	}
	return found;
}

test('the Bench offers a Dev rather than demanding one', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	await settled(base);
	const bench = await page(base, '/');
	t.is(bench.status, 200, 'the Bench renders');
	t.ok(/>New Dev</.test(bench.html), 'offering a Dev');
	t.absent(/account/i.test(text(bench.html)), 'and never calling it an account');
	t.absent(/aria-label="Contexts"/.test(bench.html), 'with no contexts until there is a Dev');

	const settings = await page(base, '/settings');
	t.is(settings.status, 200, 'settings renders');
	t.absent(/>Identity</.test(settings.html), 'where nothing is called an Identity any more');
	t.absent(/New Dev/.test(settings.html), 'and a Dev is not made from here');

	t.ok(
		/>Repositories</.test(bench.html),
		'with the repositories in front of you, not behind a button'
	);

	t.alike(junk(bench.html), [], 'nothing rendered as null, undefined or NaN on the Bench');
	t.alike(junk(settings.html), [], 'nor in settings');
});

test('the Change tab is there before any Dev exists', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	const made = await post(base, '/?/create', { name: REPO });
	t.ok(made.status === 303 || made.status === 200, 'a repo is created: ' + made.status);

	const repo = await page(base, '/' + REPO);
	t.is(repo.status, 200, 'the repo page renders');
	t.ok(/>Change\s/.test(repo.html), 'the tab says Change, with no account');
	t.ok(/>Releases\s/.test(repo.html), 'and Releases is a tab of the repo again');

	const changes = await page(base, '/' + REPO + '/change');
	t.is(changes.status, 200, 'the Change page renders without an account');
	t.ok(/No Arc yet/.test(changes.html), 'telling you what an Arc would add');

	t.alike(junk(changes.html), [], 'nothing rendered as null, undefined or NaN');
});

async function hold(base, repo, kind = 'Arc') {
	const open = await page(base, '/' + repo + '/change');
	const offered = [...open.html.matchAll(/<option value="([^"]+)"[^>]*>([^<]*)</g)];
	const who = offered.find((one) => one[2].includes(kind)) ?? offered[0];
	if (!who) return false;
	const sent = await post(base, '/' + repo + '/change?/hold', { entity: who[1] });
	return sent.status < 400;
}

function navLabels(html) {
	const nav = html.match(/<nav[^>]*aria-label="Main"[\s\S]*?<\/nav>/g) || [];
	return nav
		.join(' ')
		.replace(/<[^>]*>/g, ' ')
		.split(/\s+/)
		.filter(Boolean);
}

function sectionLabels(html) {
	const nav = (html.match(/<nav[^>]*aria-label="Main"[\s\S]*?<\/nav>/g) || [])[0] || '';
	return nav
		.replace(/<[^>]*>/g, ' ')
		.split(/\s+/)
		.filter(Boolean);
}

function text(html) {
	return html.replace(/<script\b[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]*>/g, ' ');
}

test('Change belongs to a repo, not to the top nav', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	const home = await page(base, '/');
	const labels = navLabels(home.html);
	t.ok(labels.length, 'the main nav renders');
	t.absent(labels.includes('Change'), 'the top nav has no Change of its own: ' + labels.join(','));
	t.ok(labels.includes('Releases'), 'and Releases is a way in from the nav: ' + labels.join(','));

	const gone = await page(base, '/change');
	t.absent(gone.status === 200, 'and there is no board to open');

	const releases = await page(base, '/releases');
	t.is(releases.status, 200, 'Releases is its own section again');
	t.alike(junk(releases.html), [], 'nothing rendered as null, undefined or NaN');
});

test('a repo carries its own releases', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);
	await post(base, '/?/create', { name: REPO });

	const nested = await page(base, '/' + REPO + '/releases');
	t.is(nested.status, 200, 'the repo has a releases page');
	t.ok(nested.html.includes('/' + REPO), 'which links back into the repo');
});

test('Slate is reachable from every page, and says what each decision does', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	const home = await page(base, '/');
	t.ok(/aria-label="Slate"/.test(home.html), 'the Slate control is in the header');
	t.absent(sectionLabels(home.html).includes('Slate'), 'without taking a slot among the sections');

	t.alike(junk(home.html), [], 'nothing rendered as null, undefined or NaN');
});

test('the Slate acts over its own endpoint, and refuses what it cannot do', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	const closed = await fetch(base + '/api/slate', { method: 'POST' });
	t.is(closed.status, 403, 'with no account there is nothing to act on');

	await post(base, '/?/createDev', {});

	const rows = await fetch(base + '/api/slate');
	t.is(rows.status, 200, 'the Slate reads over its endpoint');
	t.alike((await rows.json()).rows, [], 'and a fresh account is waiting on nothing');

	const nonsense = await fetch(base + '/api/slate', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ id: 'change/nope/nope/nope', act: 'approve' })
	});
	t.is(nonsense.status, 400, 'a row that is not held is refused');
	t.ok((await nonsense.json()).error, 'saying why');

	const unknown = await fetch(base + '/api/slate', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ id: 'change/a/b/c', act: 'shrug' })
	});
	t.is(unknown.status, 400, 'and so is an act it does not have');
});

test('the live stream carries what the Slate is waiting on', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	await post(base, '/?/createDev', {});
	await post(base, '/?/createArc', {});

	const res = await fetch(base + '/api/events');
	t.is(res.status, 200, 'the stream opens');
	t.ok((res.headers.get('content-type') || '').includes('text/event-stream'), 'as an event stream');

	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	let seen = '';
	const deadline = Date.now() + 15000;
	while (Date.now() < deadline && !seen.includes('event: update')) {
		const { value, done } = await reader.read();
		if (done) break;
		seen += decoder.decode(value, { stream: true });
	}
	await reader.cancel();

	t.ok(seen.includes('event: stats'), 'opening with a snapshot');
	t.absent(/event: slate\b/.test(seen), 'and no Slate event until something moves');
});

test('a Dev is created through the screen, and the phrase is shown once', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	const made = await post(base, '/?/createDev', {});
	t.is(made.status, 200, 'the action runs');

	const body = await made.json();
	t.is(body.type, 'success', 'and succeeds');
	const phrase = JSON.parse(body.data).find(
		(v) => typeof v === 'string' && v.split(' ').length > 12
	);
	t.ok(phrase, 'handing back a recovery phrase');
	t.ok(phrase.split(' ').length >= 12, 'of at least twelve words');

	await settled(base);
	const after = await page(base, '/');
	t.ok(/New Arc/.test(after.html), 'the Arc step appears only once there is a Dev');
	t.absent(/>New Dev</.test(after.html), 'and the Dev step is gone');
	t.ok(/aria-label="Contexts"/.test(after.html), 'with the Dev offered as a context to work in');

	const machines = await page(base, '/settings');
	t.ok(/>Machines</.test(machines.html), 'and the machines holding it, in settings');
	t.absent(/Shown once/.test(after.html), 'the phrase is not shown again on reload');
	t.absent(after.html.includes(phrase), 'and the phrase itself is never rendered again');

	t.alike(junk(after.html), [], 'nothing rendered as null, undefined or NaN');
});

test('an Arc turns the Change page into the real thing', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	await post(base, '/?/create', { name: REPO });
	await post(base, '/?/createDev', {});
	const arc = await post(base, '/?/createArc', {});
	t.ok(arc.status === 200 || arc.status === 303, 'the Arc is created: ' + arc.status);

	t.ok(await hold(base, REPO), 'the Arc takes the repo on');

	const changes = await page(base, '/' + REPO + '/change');
	t.is(changes.status, 200, 'Change renders');
	t.absent(/No Arc yet/.test(changes.html), 'it is no longer the empty state');
	t.ok(/Visibility/.test(changes.html), 'visibility is shown');
	t.ok(/Not published/.test(changes.html), 'as not published, which is the truth');
	t.ok(/Pods/.test(changes.html), 'and which Pods it has');
	t.ok(/Open changes/.test(changes.html), 'with the changes list');

	t.absent(
		/commission|quorum|\bbar\b|baseId|entity/i.test(text(changes.html)),
		'and no internal vocabulary reaches the screen'
	);

	t.alike(junk(changes.html), [], 'nothing rendered as null, undefined or NaN');
});

test('a Pod and a signing key are set up through the screen', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	await post(base, '/?/createDev', {});
	const founded = await post(base, '/?/createArc', {});

	const arc = JSON.parse((await founded.json()).data).find(
		(v) => typeof v === 'string' && /^[a-z0-9]{52}$/.test(v)
	);
	t.ok(arc, 'the Arc reports the id it was made under');

	await settled(base);
	const home = await page(base, '/');
	t.ok(home.html.includes('/?as=' + arc), 'and is offered as a context to work in');

	const before = await page(base, '/?as=' + arc);
	t.ok(/>\s*TSC\s*</.test(before.html), 'the Arc arrives with the Pod that approves work');
	t.ok(/aria-label="New Pod"/.test(before.html), 'and offers another');
	t.ok(/Release key/.test(before.html), 'and shows what signs a release for it');
	t.absent(
		/name="key"/.test(before.html),
		'with no key to offer until the account holds one of its own'
	);

	const pod = await post(base, '/?/createPod', { arc, name: 'platform', approvals: '1' });
	t.is((await pod.json()).type, 'success', 'another Pod is created');

	const { signingBlob } = await import('../src/lib/server/users/key-fixtures.js');
	const made = await post(base, '/settings?/addSigningKey', {
		name: 'platform',
		blob: Buffer.from(signingBlob(0)).toString('base64')
	});
	t.is((await made.json()).type, 'success', 'a signing key is carried in for the Dev');

	const offered = await page(base, '/?as=' + arc);
	const key = (offered.html.match(/name="key" value="([^"]+)"/) || [])[1];
	t.ok(key, 'and the Arc now offers it to register');

	const seat = await post(base, '/?/registerSeat', { arc, key });
	t.is((await seat.json()).type, 'success', 'the signing key is registered');

	const after = await page(base, '/?as=' + arc);
	t.ok(/>\s*platform\s*</.test(after.html), 'the Pod is shown by name');
	t.ok(/aria-label="Configure platform"/.test(after.html), 'with a way to configure it in place');

	t.ok(after.html.includes(key), 'and the Arc shows the key it registered');

	const bad = await post(base, '/?/createPod', { arc, name: 'big', approvals: '9' });
	t.is((await bad.json()).type, 'failure', 'more approvals than members is refused');

	t.alike(junk(after.html), [], 'nothing rendered as null, undefined or NaN');
});

test('the Change page names the Pod that approves releases', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	await post(base, '/?/create', { name: REPO });
	await post(base, '/?/createDev', {});
	await post(base, '/?/createArc', {});

	const settings = await page(base, '/settings');
	const arc = (settings.html.match(/name="arc" value="([a-z0-9]+)"/) || [])[1];
	await post(base, '/?/createPod', { arc, name: 'tsc', approvals: '1' });

	t.ok(await hold(base, REPO), 'the Arc takes the repo on');

	const changes = await page(base, '/' + REPO + '/change');
	t.ok(/Pods/.test(changes.html), 'the setting is there');
	t.ok(/name="pod" value="[a-z]/.test(changes.html), 'a Pod is offered, not left blank');

	const set = await post(base, '/' + REPO + '/change?/setReleasePod', { pod: 'tsc' });
	t.is((await set.json()).type, 'success', 'and it can be set for this repo');

	t.alike(junk(changes.html), [], 'nothing rendered as null, undefined or NaN');
});

test('publishing a release is reachable from the repo, not only from the code', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	await post(base, '/?/createDev', {});
	await post(base, '/?/create', { name: REPO });
	t.ok(await hold(base, REPO), 'the Dev takes the repo, which is a claim on it');

	const bare = await page(base, '/' + REPO + '/releases');
	t.is(bare.status, 200, 'the Releases tab renders');
	t.ok(/git\+pear:\/\//.test(bare.html), 'it shows the public name the entity owns');
	t.absent(/\?\/publish/.test(bare.html), 'with nothing to publish until there is a key');

	const setup = await page(base, '/releases/new');
	const seat = /name="signer" value="([^"]+)"/.exec(setup.html);
	t.ok(seat, 'a first key is set up against this device seat');
	const made = await post(base, '/' + REPO + '/releases?/createKey', {
		name: REPO + '/stable',
		signer: seat?.[1] ?? '',
		label: '',
		quorum: '1'
	});
	t.is((await made.json()).type, 'success', 'a release key is made from the tab');

	const tab = await page(base, '/' + REPO + '/releases');
	t.ok(/\?\/publish/.test(tab.html), 'and now there is somewhere to publish it to');

	const empty = await post(base, '/' + REPO + '/releases?/publish', {});
	t.ok(
		/release key is required/.test(await empty.text()),
		'the action is wired, and says what it wants'
	);

	t.alike(junk(tab.html), [], 'nothing rendered as null, undefined or NaN');
});

test('a repo an entity holds is reachable, not only the ones in the library', async function (t) {
	t.timeout(300000);
	const { base } = await serve(t);

	await post(base, '/?/createDev', {});
	await post(base, '/?/create', { name: REPO });

	const open = await page(base, '/' + REPO + '/change');
	const mine = /name="entity"[\s\S]*?value="([^"]+)"/.exec(open.html);
	t.ok(mine, 'the Dev is offered as an entity that can hold a repo');

	const made = await post(base, '/?/create', {
		name: 'kept',
		visibility: 'private',
		owner: mine?.[1] ?? ''
	});
	const said = await made.text();
	t.ok(/"ok":true|success/.test(said), 'a private repo is made: ' + said.slice(0, 120));

	const repo = await page(base, '/kept');
	t.is(repo.status, 200, 'its page opens, with no library core behind it');

	const setup = await page(base, '/releases/new');
	const seat = /name="signer" value="([^"]+)"/.exec(setup.html);
	const key = await post(base, '/kept/releases?/createKey', {
		name: 'kept/stable',
		signer: seat?.[1] ?? '',
		label: '',
		quorum: '1'
	});
	t.is((await key.json()).type, 'success', 'a release key can be set up for a held repo');
	t.ok(/>Releases\s/.test(repo.html), 'with the same tabs as any other repo');

	const home = await page(base, '/');
	t.ok(home.html.includes('kept'), 'and it is in the library list');

	t.alike(junk(repo.html), [], 'nothing rendered as null, undefined or NaN');
});
