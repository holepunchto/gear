import test from 'brittle';
import { served, post } from './helpers/driven.js';
import { seedArc } from './helpers/seed.js';

async function settings(t) {
	const dir = await t.tmp();
	const seeded = await seedArc(t, dir);
	const { text, base } = await served(t, { storage: dir });
	return { seeded, text, base };
}

test('a release key can be made from the screen that holds the keys', async function (t) {
	t.timeout(180000);
	const { text } = await settings(t);
	const { status, body } = await text('/settings');

	t.is(status, 200, 'Settings opens');
	t.ok(body.includes('?/createSigningKey'), 'the key is made here');
	t.ok(body.includes('Make release key'), 'and the control says so');
	t.ok(body.includes('type="password"'), 'with a password, asked for in place');
});

test('a Dev governs its own releases by a rule, not by a Pod', async function (t) {
	t.timeout(180000);
	const { text, base } = await settings(t);

	const { body } = await text('/settings');
	t.ok(body.includes('A release of mine needs'), 'the rule is on the screen');
	t.ok(body.includes('?/setOwnRule'), 'and it saves');
	t.absent(/\bPod\b/.test(body), 'with no Pod anywhere on it');

	const sent = await post(base, '/settings?/setOwnRule', { threshold: '100%' });
	t.ok(sent.status < 400, 'a share is accepted: ' + sent.status);

	const after = await text('/settings');
	t.ok(after.body.includes('100%'), 'and reads back as it was written');

	const bad = await post(base, '/settings?/setOwnRule', { threshold: 'whenever' });
	const said = await bad.text();
	t.ok(/error/.test(said), 'nonsense is refused: ' + said.slice(0, 120));
});

test('a key with no name is refused, and says why', async function (t) {
	t.timeout(180000);
	const { base } = await settings(t);

	const sent = await post(base, '/settings?/createSigningKey', { name: '', password: 'hunter2' });
	const body = await sent.text();
	t.ok(/error/.test(body), 'the refusal comes back: ' + body.slice(0, 160));
});
