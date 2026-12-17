import test from 'brittle';
import { served, post, said, testnet } from './helpers/driven.js';
import { seedTwoSignerDirs, twoCommits, sketchedOn } from './helpers/seed.js';

async function until(text, path, mark, tries = 120) {
	let last = { status: 0, body: '' };
	for (let n = 0; n < tries; n++) {
		last = await text(path);
		if (last.body.includes(mark)) return last;
		await new Promise((wake) => setTimeout(wake, 1000));
	}
	throw new Error(
		'never saw ' + mark + ' at ' + path + ' — ' + last.status + ': ' + last.body.slice(0, 600)
	);
}

test('a member on another machine approves, and the change reads it here', async function (t) {
	t.timeout(400000);
	const bootstrap = await testnet(t);

	const fixture = twoCommits();
	const work = sketchedOn(fixture);
	const seeded = await seedTwoSignerDirs(t, { fixture, work });

	const one = await served(t, { storage: seeded.dirA, bootstrap });
	const two = await served(t, { storage: seeded.dirB, bootstrap });

	const bench = await until(one.text, '/', 'aria-label="Contexts"');
	t.is(bench.status, 200, 'the Bench opens with the seeded identity');

	const theirBench = await until(two.text, '/', 'aria-label="Contexts"');
	t.is(theirBench.status, 200, 'and so does the other machine, with an identity of its own');

	const page = await until(one.text, '/' + seeded.repo + '/change/1', 'Review');
	t.is(page.status, 200, 'the push a bar of two held opens as a change');

	const mine = await said(await post(one.base, '/' + seeded.repo + '/change/1?/approve', {}));
	t.ok(mine.ok, 'the machine that holds it signs first: ' + mine.why);

	const alone = await until(one.text, '/' + seeded.repo + '/change/1', '1/2');
	t.ok(alone.body.includes('1/2'), 'one signature of the two the bar wants');
	t.absent(alone.body.includes('2/2'), 'so the bar is not met yet');

	const theirs0 = await until(two.text, '/', seeded.arc);
	t.ok(theirs0.body.includes(seeded.arc), 'the Arc it joined reaches its Bench');

	const seenThere = await until(two.text, '/' + seeded.repo + '/change/1', 'Review');
	t.is(seenThere.status, 200, 'the member opens the same change on their own machine');

	const theirs = await said(await post(two.base, '/' + seeded.repo + '/change/1?/approve', {}));
	t.ok(theirs.ok, 'the member on the other machine signs too: ' + theirs.why);

	const both = await until(one.text, '/' + seeded.repo + '/change/1', '2/2');
	t.is(both.status, 200, 'and the first machine reads the second signature over the swarm');
});
