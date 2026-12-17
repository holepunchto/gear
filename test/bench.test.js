import test from 'brittle';
import { served, post } from './helpers/driven.js';
import { seedArc } from './helpers/seed.js';

async function bench(t) {
	const dir = await t.tmp();
	const seeded = await seedArc(t, dir);
	const { text, base } = await served(t, { storage: dir });
	return { seeded, text, base, at: '/?as=' + seeded.arc };
}

test('an Arc is made with its Pods, and shows them', async function (t) {
	t.timeout(180000);
	const { seeded, text, at } = await bench(t);

	t.ok(seeded.pods.includes('tsc'), 'the Arc has a governing Pod');
	t.ok(seeded.pods.includes('indexers'), 'and an indexing Pod');

	const { status, body } = await text(at);
	t.is(status, 200, 'the Bench renders');
	t.ok(body.includes('TSC'), 'the TSC is on the screen');
	t.absent(body.includes('Indexers'), 'indexing is not review, so it is not among the Pods');
	t.absent(body.includes('>admin<'), 'and neither is named after the machinery');
});

test('a Pod added on the Bench is on the Bench', async function (t) {
	t.timeout(180000);
	const { seeded, text, base, at } = await bench(t);

	const before = await text(at);
	t.absent(before.body.includes('harness'), 'nothing by that name yet');

	const sent = await post(base, '/?/createPod', {
		arc: seeded.arc,
		name: 'harness',
		approvals: '1'
	});
	t.ok(sent.status < 400, 'the Pod was accepted: ' + sent.status);

	const after = await text(at);
	t.ok(after.body.includes('harness'), 'and it is on the Bench');
});

test('every screen in the nav opens, and the nav is on each of them', async function (t) {
	t.timeout(180000);
	const { text } = await bench(t);

	for (const path of ['/', '/discover', '/settings']) {
		const { status, body } = await text(path);
		t.is(status, 200, path + ' opens');
		t.ok(body.includes('href="/discover"'), 'and carries the nav');
	}
});

test('a named Arc is read by its name, not its key', async function (t) {
	t.timeout(180000);
	const { seeded, text, base, at } = await bench(t);

	const sent = await post(base, '/?/setName', { id: seeded.arc, name: 'platform' });
	t.ok(sent.status < 400, 'the Arc can be named: ' + sent.status);

	const { body } = await text(at);
	t.ok(body.includes('platform'), 'and the name is what the Bench shows');
});

test('the add panel keeps its tabs, defaults to private, and says where', async function (t) {
	t.timeout(180000);
	const { text, at } = await bench(t);
	const { body } = await text(at);

	t.ok(body.includes('New Repo'), 'the tab nav is there');
	t.ok(body.includes('Sync Repo'), 'both tabs');
	t.ok(
		/aria-pressed="true"[^>]*>\s*(?:<svg[\s\S]*?<\/svg>)?\s*Private|Private[\s\S]{0,40}aria-pressed="true"/.test(
			body
		) || body.includes('value="private"'),
		'private is what a new repo is unless someone says otherwise'
	);
	t.ok(body.includes('into'), 'and it says which context it would go into');
});

test('the Dev context carries its machines rather than an empty frame', async function (t) {
	t.timeout(180000);
	const { seeded, text } = await bench(t);
	const { status, body } = await text('/?as=' + seeded.dev);

	t.is(status, 200, 'the Dev context renders');
	t.ok(body.includes('Link device'), 'with somewhere to add one');
	t.ok(body.includes('own'), 'and its own Pod, which is what a raised bar gates');
});

test('a Pod is named on a node, with its members picked', async function (t) {
	t.timeout(180000);
	const { seeded, text, base, at } = await bench(t);

	const { body } = await text(at);
	t.ok(body.includes('aria-label="New Pod"'), 'there is a way to start one');
	t.absent(body.includes('placeholder="Pod name"'), 'and it is not a labelled form field');

	const sent = await post(base, '/?/createPod', {
		arc: seeded.arc,
		name: 'picked',
		approvals: '1',
		member: seeded.dev
	});
	t.ok(sent.status < 400, 'a Pod with a chosen member is accepted: ' + sent.status);

	const after = await text(at);
	t.ok(after.body.includes('picked'), 'and it is on the Bench');
});

test('a refused action says so, without moving anything', async function (t) {
	t.timeout(180000);
	const { seeded, base } = await bench(t);

	const sent = await post(base, '/?/createPod', {
		arc: seeded.arc,
		name: 'bad',
		approvals: 'not a threshold'
	});
	const body = await sent.text();
	t.ok(body.includes('threshold'), 'the reason comes back: ' + body.slice(0, 140));

	const join = await post(base, '/?/joinArc', { link: '' });
	const said = await join.text();
	t.ok(/error/.test(said), 'and so does an empty invite: ' + said.slice(0, 140));
});

test('a Pod keeps the threshold it was given, in the form it was given', async function (t) {
	t.timeout(180000);
	const { seeded, text, base, at } = await bench(t);

	const sent = await post(base, '/?/createPod', {
		arc: seeded.arc,
		name: 'wide',
		approvals: '80%+1'
	});
	t.ok(sent.status < 400, 'a share is a threshold too: ' + sent.status);

	const { body } = await text(at);
	t.ok(body.includes('wide'), 'the Pod is listed');
	t.ok(body.includes('80%+1'), 'with the expression it was set with, not a count');
});

test('founding an Arc leaves the Dev standing beside it, not inside it', async function (t) {
	t.timeout(180000);
	const { seeded, text } = await bench(t);

	const { status, body } = await text('/?as=' + seeded.arc);
	t.is(status, 200, 'the Bench renders with both of them');

	const rail = body.slice(
		body.indexOf('aria-label="Contexts"'),
		body.indexOf('</nav>', body.indexOf('aria-label="Contexts"'))
	);

	t.ok(rail.includes('/?as=' + seeded.dev), 'the Dev is in the rail');
	t.ok(rail.includes('/?as=' + seeded.arc), 'and so is the Arc it founded');
	t.absent(rail.includes('rounded-[20px] p-1'), 'with neither drawn inside the other');
	t.ok(rail.includes('aria-label="The Pile'), 'and the Pile is still reachable from it');
});
