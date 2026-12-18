import test from 'brittle';
import { served, post, said } from './helpers/driven.js';
import { seedPushedRepo } from './helpers/seed.js';

async function screen(t) {
	const dir = await t.tmp();
	const seeded = await seedPushedRepo(t, dir);
	const { text, base } = await served(t, { storage: dir });
	return { seeded, text, base };
}

test('the branch list offers a CR on each branch', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);

	const { body } = await text('/gear/branches');
	t.ok(body.includes('main'), 'naming each one');
	t.ok(body.includes('side'), 'including the ones that are not head');
	t.ok(body.includes('?/sketch'), 'each with a way to open a CR on it');
});

test('every branch has its own CR button', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);
	const { body } = await text('/gear/branches');

	t.ok(body.includes('value="main"'), 'main is offered by name');
	t.ok(body.includes('value="side"'), 'and so is side');

	const branches = new Set([...body.matchAll(/name="ref" value="([^"]+)"/g)].map((on) => on[1]));
	t.ok(branches.size > 1, 'more than one branch is offered: ' + [...branches].join(', '));
	t.is(
		(body.match(/\?\/sketch/g) ?? []).length,
		branches.size,
		'one button per branch, not one for the lot'
	);
});

test('the Sketch button opens work on that branch', async function (t) {
	t.timeout(180000);
	const { text, base } = await screen(t);

	const made = await said(
		await post(base, '/gear/change?/sketch', { ref: 'side', says: 'second change' })
	);
	t.ok(made.ok, 'the Sketch is opened: ' + made.why);

	const { body } = await text('/gear/change');
	t.ok(body.includes('second change'), 'and is in the pipeline');
	t.ok(body.includes('side'), 'on the branch it was opened from');
});

test('the Sketch a branch opens carries the tip commit as what it says', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);
	const { body } = await text('/gear/change');

	t.ok(body.includes('second change'), 'the branch rows carry the tip subject');
	t.ok(body.includes('name="says"'), 'which is what the Sketch would say');
});
