import test from 'brittle';
import { served, post, said } from './helpers/driven.js';
import { seedPushedRepo, seedLibraryRepo } from './helpers/seed.js';

async function screen(t) {
	const dir = await t.tmp();
	await seedPushedRepo(t, dir);
	await seedLibraryRepo(t, dir);
	const { text, base, ready } = await served(t, { storage: dir });
	await ready('/gear/change', '?/ask');
	return { text, base };
}

test('Change on a repo updates underneath the repo, it is not another screen', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);

	const { status, body } = await text('/gear/change');
	t.is(status, 200, 'the section is a page of the repo');
	t.ok(body.includes('aria-current'), 'the repo tabs are still there');
	t.ok(body.includes('aria-label="Changes"'), 'leading with the changes it has');
	t.ok(body.includes('?/ask'), 'and the box that opens one');
	t.ok(body.includes('/gear/branches'), 'and the rest of the repo still reachable');
});

test('the Change tab points at the section, not at the Change screen', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);
	const { body } = await text('/gear/branches');

	t.ok(body.includes('href="/gear/change"'), 'the tab stays inside the repo');
	t.absent(body.includes('href="/change/gear"'), 'rather than jumping out to the overview');
});

test('the section leads with the box that opens a change', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);
	const { body } = await text('/gear/change');

	const lead = body.slice(0, body.indexOf('Filter by status'));
	t.ok(lead.includes('?/ask'), 'the Ask is the first thing offered');
	t.ok(lead.includes('What needs to happen'), 'as one line, not a form to fill in');
	t.ok(body.includes('Filter by status'), 'with the statuses under it');
});

test('sketching from the section focuses into the Sketch', async function (t) {
	t.timeout(180000);
	const { base } = await screen(t);

	const made = await post(base, '/gear/change?/sketch', {
		ref: 'side',
		says: 'folds them',
		then: 'change'
	});
	const sent = await made.text();
	t.ok(/"type":"redirect"/.test(sent), 'it takes you somewhere: ' + sent.slice(0, 120));
	t.ok(/\/gear\/change\/\d+/.test(sent), 'which is the Sketch itself: ' + sent.slice(0, 120));
});

test('a branch in the branch list sketches without leaving the repo', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);
	const { body } = await text('/gear/branches');

	t.ok(body.includes('/gear/change?/sketch'), 'the button posts to the repo section');
	const branches = new Set([...body.matchAll(/name="ref" value="([^"]+)"/g)].map((on) => on[1]));
	t.ok(branches.size > 1, 'more than one branch is listed: ' + [...branches].join(', '));
	t.is((body.match(/\?\/sketch/g) ?? []).length, branches.size, 'one per branch');
	t.ok(body.includes('value="then"') || body.includes('name="then"'), 'and focuses into it');
});

test('the section is the only change screen the repo has', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);

	const section = await text('/gear/change');
	t.is(section.status, 200, 'the section opens');
	t.absent(section.body.includes('href="/change/gear"'), 'and there is no board to leave for');

	const releases = await text('/gear/releases');
	t.is(releases.status, 200, 'releases are their own screen again');
});

test('the repo header carries no Sketch button of its own', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);
	const { body } = await text('/gear/branches');

	const head = body.slice(0, body.indexOf('aria-current'));
	t.absent(head.includes('?/sketch'), 'nothing in the header');
});
