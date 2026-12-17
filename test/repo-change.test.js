import test from 'brittle';
import { served, post } from './helpers/driven.js';
import { seedPushedRepo, seedHeldChange, seedLibraryRepo } from './helpers/seed.js';

async function screen(t) {
	const dir = await t.tmp();
	const seeded = await seedPushedRepo(t, dir);
	await seedLibraryRepo(t, dir, { repo: 'other' });
	const { text, base } = await served(t, { storage: dir });
	return { seeded, text, base };
}

test('a repo has a pipeline of its own', async function (t) {
	t.timeout(180000);
	const { seeded, text, base } = await screen(t);

	await post(base, '/gear/change?/ask', { says: 'one for gear' });
	await post(base, '/other/change?/ask', { says: 'one for other' });

	const { status, body } = await text('/gear/change');
	t.is(status, 200, 'the repo pipeline opens');
	t.ok(body.includes('one for gear'), "it has that repo's change");
	t.absent(body.includes('one for other'), "and not another repo's");

	t.ok(body.includes('Filter by status'), 'with its own statuses to filter by');
	t.ok(body.includes('Ask'), 'the status it is at among them');
});

test('a change is addressed by its number', async function (t) {
	t.timeout(180000);
	const { seeded, text, base } = await screen(t);

	await post(base, '/gear/change?/ask', { says: 'the first' });
	await post(base, '/gear/change?/ask', { says: 'the second' });

	const list = await text('/gear/change');
	const numbers = [...list.body.matchAll(/\/gear\/change\/(\d+)/g)].map((one) => Number(one[1]));
	t.ok(numbers.length >= 2, 'both are listed by number');

	const low = Math.min(...numbers);
	const first = await text('/gear/change/' + low);
	t.is(first.status, 200, 'the lower number opens');
	t.ok(first.body.includes('the first'), 'and is the first one');

	const second = await text('/gear/change/' + Math.max(...numbers));
	t.is(second.status, 200, 'the higher number opens');
	t.ok(second.body.includes('the second'), 'and is the second one');

	const missing = await text('/gear/change/99');
	t.is(missing.status, 404, 'a number nothing has is not a page');
});

test('a repo pipeline links each change to its number', async function (t) {
	t.timeout(180000);
	const { seeded, text, base } = await screen(t);

	await post(base, '/gear/change?/ask', { says: 'linked' });

	const { body } = await text('/gear/change');
	const found = /\/gear\/change\/(\d+)/.exec(body);
	t.ok(found, 'the row points at the number');

	const page = await text('/gear/change/' + found[1]);
	t.ok(page.body.includes('/gear/change'), 'and the change points back at the repo');
	t.ok(page.body.includes('/gear"'), 'and at the code');
});

test('a second repo numbers its changes on its own', async function (t) {
	t.timeout(180000);
	const { text, base } = await screen(t);

	await post(base, '/gear/change?/ask', { says: 'one for gear' });

	const holding = await text('/other/change');
	const who = /name="entity"[\s\S]*?value="([^"]+)"/.exec(holding.body);
	t.ok(who, 'the unheld repo offers somewhere to hold it');
	await post(base, '/other/change?/hold', { entity: who[1] });
	await post(base, '/other/change?/ask', { says: 'one for other' });

	const other = await text('/other/change');
	t.is(other.status, 200, 'the other repo has its own section');
	const found = /\/other\/change\/(\d+)/.exec(other.body);
	t.ok(found, 'with its own number: ' + (found ? found[1] : 'none'));

	const page = await text('/other/change/' + found[1]);
	t.ok(page.body.includes('one for other'), 'which reads back what was asked there');
});

async function sketched(t, base, text, says) {
	await post(base, '/gear/change?/ask', { says });
	const list = await text('/gear/change');
	const numbers = [...list.body.matchAll(/\/gear\/change\/(\d+)/g)].map((one) => Number(one[1]));
	const at = '/gear/change/' + Math.max(...numbers);
	await post(base, at + '?/task', { task: 'what has to happen' });
	return at;
}

test('a sketch on a branch shows the code it changes', async function (t) {
	t.timeout(180000);
	const { text, base } = await screen(t);
	const at = await sketched(t, base, text, 'show me the diff');

	const picking = await text(at);
	t.ok(picking.body.includes('Find a branch'), 'the branch is picked, not typed');
	t.ok(picking.body.includes('work'), 'and the pushed branches are the choices');

	await post(base, at + '?/sketch', { ref: 'work' });
	const page = await text(at);
	t.is(page.status, 200, 'the sketch opens');
	t.ok(page.body.includes('id="target-ref"'), 'the branch it lands on is a control, not a caption');
	t.ok(
		/id="target-ref"[\s\S]*?<option value="main"[^>]*selected/.test(page.body),
		'set to the trunk until someone says otherwise'
	);
	t.ok(page.body.includes('a.txt'), 'the file the branch changed is listed');
	t.ok(page.body.includes('@@ -'), 'with the hunk it changed');
	t.ok(page.body.includes('four'), 'and the line it added');
});

test('a branch with nothing of its own says so instead of showing nothing', async function (t) {
	t.timeout(180000);
	const { text, base } = await screen(t);
	const at = await sketched(t, base, text, 'same as main');

	await post(base, at + '?/sketch', { ref: 'side' });
	const page = await text(at);
	t.ok(page.body.includes('no code changes on it'), 'it says the branch matches the trunk');
});

test('an ask, its task and its branch can all be changed after the fact', async function (t) {
	t.timeout(180000);
	const { text, base } = await screen(t);
	const at = await sketched(t, base, text, 'first wording');

	await post(base, at + '?/sketch', { ref: 'work' });

	await post(base, at + '?/says', { says: 'second wording' });
	const said = await text(at);
	t.ok(said.body.includes('second wording'), 'the ask reads back changed');
	t.absent(said.body.includes('first wording'), 'and not as it was');

	await post(base, at + '?/task', { task: 'what has to happen instead' });
	const tasked = await text(at);
	t.ok(tasked.body.includes('what has to happen instead'), 'the task reads back changed');
	t.ok(tasked.body.includes('Open review'), 'and the change is still at the phase it reached');

	await post(base, at + '?/sketch', { ref: 'side' });
	const moved = await text(at);
	t.ok(moved.body.includes('/gear/side'), 'the sketch is on the branch it was moved to');
});

test('a repo is handed to another entity without losing its address', async function (t) {
	t.timeout(180000);
	const { text, base } = await screen(t);

	const before = await text('/gear/change');
	t.ok(before.body.includes('Hand it over'), 'whoever holds it can hand it on');
	const to = /aria-label="Hand this repo to"[\s\S]*?value="([^"]+)"/.exec(before.body);
	t.ok(to, 'with somewhere to hand it to');

	const done = await post(base, '/gear/change?/handover', { entity: to ? to[1] : '' });
	t.is(done.status, 200, 'the handover is accepted');

	const after = await text('/gear/change');
	t.is(after.status, 200, 'the pipeline still opens');
	const strip = /aria-label="Ownership"([\s\S]*?)<form/.exec(after.body);
	const named = strip ? strip[1] : '';
	t.ok(strip, 'the Ownership strip is still there');
	t.ok(/Dev /.test(named), 'naming the entity it went to, not the one it came from');

	const code = await text('/gear/branches');
	t.is(code.status, 200, 'and the code it held came with it');
	t.ok(code.body.includes('work'), 'down to the branches that were only on the base it left');
});

test('the link a push prints opens a CR on that branch, and only offers it', async function (t) {
	t.timeout(180000);
	const { text, base } = await screen(t);

	const plain = await text('/gear/change');
	t.absent(plain.body.includes('Open CR'), 'nothing is offered without being asked');

	const asked = await text('/gear/change?cr=work');
	t.is(asked.status, 200, 'the branch the push named opens the pipeline');
	t.ok(asked.body.includes('Open CR'), 'with a CR offered on it');
	t.ok(/name="ref"[^>]*value="work"/.test(asked.body), 'prefilled with the branch');
	t.ok(/name="says"[^>]*value="sketch work"/.test(asked.body), 'and what the branch says it does');

	await post(base, '/gear/change?/sketch', { ref: 'work', says: 'from the link', then: 'change' });
	const after = await text('/gear/change?cr=work');
	t.absent(after.body.includes('Open CR'), 'once a change is on that branch it stops offering');

	const trunk = await text('/gear/change?cr=main');
	t.absent(trunk.body.includes('Open CR'), 'and the trunk is never offered');

	const nothing = await text('/gear/change?cr=no-such-branch');
	t.absent(nothing.body.includes('Open CR'), 'nor a branch that is not there');
});
