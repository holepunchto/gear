import test from 'brittle';
import { served, post, said } from './helpers/driven.js';
import { seedPushedRepo } from './helpers/seed.js';

async function screen(t) {
	const dir = await t.tmp();
	const seeded = await seedPushedRepo(t, dir);
	const { text, base } = await served(t, { storage: dir });
	return { seeded, text, base };
}

async function landing(base, path) {
	const res = await fetch(base + path, { redirect: 'manual' });
	return { status: res.status, to: res.headers.get('location') ?? '' };
}

test('a ref the push offered opens a change against it', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);

	const { status, body } = await text('/gear/change?cr=work');
	t.is(status, 200, 'the page opens');
	t.ok(body.includes('Open CR'), 'the offer is there');
	t.ok(body.includes('?/sketch'), 'and it posts a sketch');
});

test('a ref that is not here refuses, and says so', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);

	const { body } = await text('/gear/change?cr=nowhere');
	t.absent(body.includes('Open CR'), 'nothing is offered');
	t.ok(body.includes('no ref named nowhere is here'), 'and the refusal is on the screen');
});

test('the trunk refuses, and says so', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);

	const { body } = await text('/gear/change?cr=main');
	t.absent(body.includes('Open CR'), 'the trunk takes no change against itself');
	t.ok(body.includes('main is the trunk'), 'and it says which');
});

test('a ref that already has a change goes to the change', async function (t) {
	t.timeout(180000);
	const { text, base } = await screen(t);

	const sent = await said(await post(base, '/gear/change?/sketch', { ref: 'work' }));
	t.ok(sent.ok, 'the change opened: ' + sent.why);

	const list = await text('/gear/change');
	const numbers = [...list.body.matchAll(/\/gear\/change\/(\d+)/g)].map((one) => Number(one[1]));
	t.ok(numbers.length >= 1, 'it is on the pipeline');

	const went = await landing(base, '/gear/change?cr=work');
	t.is(went.status, 303, 'the link does not offer a second one');
	t.is(went.to, '/gear/change/' + Math.max(...numbers), 'it goes to the one that is open');
});
