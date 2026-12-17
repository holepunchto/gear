import test from 'brittle';
import { seedTwoSigners, twoCommits, sketchedOn } from './helpers/seed.js';

test('a bar of two is met, and the change waits for Land', async function (t) {
	t.timeout(180000);
	const { a, arc, repo, open, second } = await seedTwoSigners(t);

	const fixture = twoCommits();
	await open.remote.pushRef('refs/heads/main', fixture.head.oid, fixture.objects).catch(() => null);
	await open.remote.setHead('main').catch(() => {});

	const work = sketchedOn(fixture);
	await open.remote.pushRef('refs/heads/work', work.head.oid, work.objects).catch(() => null);

	const inbox = await a.inboxFor(arc);
	const held = (await inbox.all()).find((row) => row.repo === repo && row.phase === 'review');
	t.ok(held, 'the push is held for review');
	t.is(held.bar, 2, 'at a bar of two');

	const one = await a.approveChange(arc, repo, held.id);
	t.is(one.votes, 1, 'one signature is not enough');
	t.absent(one.ready, 'so it is not ready');
	t.absent(one.landed, 'and nothing landed');

	await second(held.id);

	const both = await a.advanceChange(arc, repo, held.id, { apply: false });
	t.is(both.votes, 2, 'the second signature meets the bar');
	t.ok(both.ready, 'which makes it ready');
	t.absent(both.landed, 'but approval alone still does not apply it');

	const landed = await a.landChange(arc, repo, held.id);
	t.ok(landed.landed, 'Land applies it');

	const after = await inbox.get(repo, held.id);
	t.is(after.phase, 'landed', 'and the change reads as landed');
});

test('autoland applies it on the signature that meets the bar', async function (t) {
	t.timeout(180000);
	const { a, arc, repo, open, second } = await seedTwoSigners(t, { repo: 'auto' });

	await a.setAutoland(arc, 'auto', true);
	t.ok(await a.autoland(arc, 'auto'), 'autoland is on');

	const fixture = twoCommits();
	await open.remote.pushRef('refs/heads/main', fixture.head.oid, fixture.objects).catch(() => null);
	await open.remote.setHead('main').catch(() => {});
	const work = sketchedOn(fixture);
	await open.remote.pushRef('refs/heads/work', work.head.oid, work.objects).catch(() => null);

	const inbox = await a.inboxFor(arc);
	const held = (await inbox.all()).find((row) => row.repo === repo && row.phase === 'review');
	t.ok(held, 'the push is held');

	await second(held.id);
	const out = await a.approveChange(arc, repo, held.id);
	t.ok(out.landed, 'the approval that meets the bar also applies it');
});

test('a squash lands one commit on the target, carrying the sketch tree', async function (t) {
	t.timeout(180000);
	const { a, arc, repo, open, second } = await seedTwoSigners(t, { repo: 'squash' });

	const fixture = twoCommits();
	await open.remote.pushRef('refs/heads/main', fixture.head.oid, fixture.objects).catch(() => null);
	await open.remote.setHead('main').catch(() => {});

	const work = sketchedOn(fixture);
	await open.remote.pushRef('refs/heads/work', work.head.oid, work.objects).catch(() => null);

	const inbox = await a.inboxFor(arc);
	const sketch = (await inbox.all()).find((row) => row.repo === repo && row.phase === 'review');
	t.ok(sketch, 'the sketch push is held');

	await a.approveChange(arc, repo, sketch.id);
	await second(sketch.id);
	await a.landChange(arc, repo, sketch.id);

	const before = await open.remote.getAllRefs();
	const mainWas = before.find((one) => one.ref === 'refs/heads/main')?.oid ?? null;

	const out = await a.squashTo(arc, repo, sketch.id, 'main');
	t.ok(out.commit, 'a squash commit is built: ' + out.commit?.slice(0, 8));
	t.is(out.target, 'main', 'onto the target branch');
	t.is(out.parent, mainWas, "with the target's tip as its parent");
	t.ok(out.held, 'and it goes through the gate as its own change');

	const opened = (await inbox.all()).filter((row) => row.repo === repo && row.phase === 'review');
	t.ok(opened.length >= 1, 'which is waiting for signatures of its own');

	t.ok(out.number, 'the squash says which change it opened: #' + out.number);
	t.is(out.from, sketch.number, 'and which sketch it came from');

	const edges = await a.changeEdges(arc, repo);
	t.ok(
		edges.some(
			(one) => one.kind === 'closes' && one.from === out.number && one.to === sketch.number
		),
		'with an edge saying the squash closes the sketch: ' +
			edges.map((one) => '#' + one.from + ' ' + one.kind + ' #' + one.to).join(', ')
	);
});
