import test from 'brittle';
import { served } from './helpers/driven.js';
import { seedManyArcs, seedLibraryRepo } from './helpers/seed.js';

test('the You panel says it is opening, and is asked for once', async function (t) {
	t.timeout(300000);
	const dir = await t.tmp();
	await seedManyArcs(t, dir, 9);
	await seedLibraryRepo(t, dir, { repo: 'gear' });
	await seedLibraryRepo(t, dir, { repo: 'other' });

	const { text, base } = await served(t, { storage: dir });

	const first = Date.now();
	const cold = await text('/');
	const coldMs = Date.now() - first;
	t.is(cold.status, 200, 'the Bench paints without waiting on the user system: ' + coldMs + 'ms');
	t.ok(coldMs < 5000, 'and it is not what anyone waits for');
	t.ok(
		cold.body.includes('Opening your Dev and Arcs'),
		'the panel says what it is waiting for rather than sitting empty'
	);

	const asked = Date.now();
	const res = await fetch(base + '/api/bench');
	const got = await res.json();
	const askedMs = Date.now() - asked;
	t.is(res.status, 200, 'the panel data is one request that waits: ' + askedMs + 'ms');
	t.ok(got.open, 'answering once the user system is open');
	t.is(got.contexts.length, 10, 'with every context on it');
	t.ok(got.contexts[0].pods, 'carrying the Pods the panel draws');

	const warm = Date.now();
	await fetch(base + '/api/bench');
	t.ok(Date.now() - warm < 1000, 'and a second ask is cheap: ' + (Date.now() - warm) + 'ms');

	const again = await text('/');
	t.ok(
		again.body.includes('aria-label="Contexts"'),
		'a load after it is open renders the panel on the server'
	);
	t.absent(
		again.body.includes('Opening your Dev and Arcs'),
		'and says nothing about waiting any more'
	);
});
