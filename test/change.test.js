import test from 'brittle';
import { served } from './helpers/driven.js';
import { seedHeldChange } from './helpers/seed.js';

async function screen(t) {
	const dir = await t.tmp();
	const seeded = await seedHeldChange(t, dir);
	t.ok(seeded.number, 'the push was held, so there is a change to look at');
	const { text } = await served(t, { storage: dir });
	return { seeded, text };
}

test('a change lists the files that moved and says how each moved', async function (t) {
	t.timeout(180000);
	const { seeded, text } = await screen(t);
	const { status, body } = await text(seeded.at);

	t.is(status, 200, 'the change has a page');
	t.ok(body.includes('a.txt'), 'the changed file is listed');
	t.ok(body.includes('b.txt'), 'the removed file is listed');
	t.ok(body.includes('c.txt'), 'the added file is listed');
	t.absent(body.includes('No base'), 'the parent rode along, so there is a base to compare to');
	t.ok(body.includes('second change'), 'the commit subject is on the page');
	t.ok(body.includes('Gear Test'), 'and who wrote it');
});

test('picking a changed file shows the lines that moved', async function (t) {
	t.timeout(180000);
	const { seeded, text } = await screen(t);
	const { status, body } = await text(seeded.at + '?file=a.txt');

	t.is(status, 200, 'the file has a view');
	t.ok(body.includes('aria-label="Diff"'), 'which is a diff');
	t.ok(body.includes('TWO'), 'the line that arrived is shown');
	t.ok(body.includes('three'), 'with the context around it');
	t.ok(body.includes('+1'), 'one line in');
	t.ok(body.includes('−1'), 'one line out');
});

test('an added file is all additions and a removed one is all removals', async function (t) {
	t.timeout(180000);
	const { seeded, text } = await screen(t);

	const added = await text(seeded.at + '?file=c.txt');
	t.ok(added.body.includes('fresh'), 'the new file shows its contents');
	t.ok(added.body.includes('+1'), 'as a line in');

	const gone = await text(seeded.at + '?file=b.txt');
	t.ok(gone.body.includes('going'), 'the removed file shows what went');
	t.ok(gone.body.includes('−1'), 'as a line out');
});

test('a change says who has to sign it and who has', async function (t) {
	t.timeout(180000);
	const { seeded, text } = await screen(t);
	const { body } = await text(seeded.at);

	t.ok(body.includes('aria-label="Review"'), 'the sign-off is on the change, not only the Slate');
	t.ok(body.includes('Review'), 'named');
	t.ok(body.includes('/2'), 'the Pod wants two signatures');
	t.ok(body.includes('Approve'), 'there is a way to say yes');
	t.ok(body.includes('Deny'), 'and a way to deny it');
	t.absent(body.includes('Publish'), 'nothing is published from review');
});

test('a file nobody asked for leaves the diff closed', async function (t) {
	t.timeout(180000);
	const { seeded, text } = await screen(t);
	const { body } = await text(seeded.at + '?file=nope.txt');
	t.absent(body.includes('aria-label="Diff"'), 'no diff is drawn for a path that did not move');
});
