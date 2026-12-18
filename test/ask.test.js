import test from 'brittle';
import { served, post } from './helpers/driven.js';
import { seedPushedRepo } from './helpers/seed.js';

async function screen(t) {
	const dir = await t.tmp();
	const seeded = await seedPushedRepo(t, dir);
	const { text, base } = await served(t, { storage: dir });
	return { seeded, text, base };
}

test('the change screen has somewhere to type an Ask', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);
	const { status, body } = await text('/gear/change');

	t.is(status, 200, 'the change screen renders');
	t.ok(body.includes('?/ask'), 'with a form that makes one');
	t.ok(body.includes('New CR'), 'and a control to open one');
	t.ok(body.includes('What needs to happen'), 'asking for a line, not a form to fill in');
});

test('the change screen filters by the statuses it has', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);
	const { body } = await text('/gear/change');

	t.ok(body.includes('Filter by status'), 'the filters are there');
	t.ok(body.includes('All'), 'with All to see everything');
	t.absent(body.includes('Dropped'), 'and a status nothing is at is not drawn at all');
});

test('an Ask lands at ask and says what it says', async function (t) {
	t.timeout(180000);
	const { seeded, text, base } = await screen(t);

	const sent = await post(base, '/gear/change?/ask', {
		where: seeded.key,
		repo: 'gear',
		says: 'the diff view should fold long files'
	});
	t.ok(sent.status < 400, 'the Ask was accepted: ' + sent.status);

	const { body } = await text('/gear/change');
	t.ok(body.includes('the diff view should fold long files'), 'the Ask is on the screen');

	const list = await text('/gear/change');
	const found = /\/gear\/change\/(\d+)/.exec(list.body);
	t.ok(found, 'and it links to a change of its own, by number');

	const page = await text('/gear/change/' + found[1]);
	t.is(page.status, 200, 'which opens');
	t.ok(page.body.includes('the diff view should fold long files'), 'and reads back what was asked');
	t.absent(page.body.includes('aria-label="Sign-off"'), 'with nothing to sign: nothing was pushed');
	t.absent(page.body.includes('aria-label="Diff"'), 'and nothing to diff');
});

test('an Ask belongs to the repo it was made in', async function (t) {
	t.timeout(180000);
	const { seeded, text, base } = await screen(t);

	const sent = await post(base, '/gear/change?/ask', { says: 'an ask about gear' });
	t.ok(sent.status < 400, 'the repo takes an Ask: ' + sent.status);

	const gear = await text('/gear/change');
	t.ok(gear.body.includes('an ask about gear'), 'and it is on that repo screen');
	t.ok(gear.body.includes('href="/gear/change'), 'linking into the repo, not a board');
});

test('an Ask with nothing in it is refused, in place', async function (t) {
	t.timeout(180000);
	const { seeded, base } = await screen(t);

	const sent = await post(base, '/gear/change?/ask', {
		where: seeded.key,
		repo: 'gear',
		says: '   '
	});
	const body = await sent.text();
	t.ok(body.includes('needs a line'), 'and says why: ' + body.slice(0, 160));
});

test('an Ask longer than a line or two is refused', async function (t) {
	t.timeout(180000);
	const { seeded, base } = await screen(t);

	const sent = await post(base, '/gear/change?/ask', {
		where: seeded.key,
		repo: 'gear',
		says: 'x'.repeat(400)
	});
	const body = await sent.text();
	t.ok(body.includes('not an essay'), 'said plainly');
});
