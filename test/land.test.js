import test from 'brittle';
import { served, post } from './helpers/driven.js';
import { seedHeldChange } from './helpers/seed.js';

async function screen(t) {
	const dir = await t.tmp();
	const seeded = await seedHeldChange(t, dir);
	const { text, base } = await served(t, { storage: dir });
	return { seeded, text, base };
}

async function sent(base, path, fields) {
	const res = await post(base, path, fields);
	return { status: res.status, said: await res.text() };
}

async function opened(text, at) {
	for (let tries = 0; tries < 90; tries++) {
		const got = await text(at);
		if (got.body.includes('?/land')) return got;
		await new Promise((wake) => setTimeout(wake, 1000));
	}
	throw new Error('the change never offered a way to land');
}

test('approval alone does not land it — the bar gates the button', async function (t) {
	t.timeout(180000);
	const { seeded, text, base } = await screen(t);

	const page = await opened(text, seeded.at);
	t.is(page.status, 200, 'the change opens');
	t.ok(/Land · 0\/2|Land · 1\/2/.test(page.body), 'Land shows the tally before the bar is met');
	t.ok(/\?\/land[\s\S]*?disabled/.test(page.body), 'and is disabled until it is');

	const said = await sent(base, seeded.at + '?/land', {});
	t.ok(/signed for it so far/.test(said.said), 'landing early is refused with the count');

	const after = await text(seeded.at);
	t.absent(after.body.includes('Landed'), 'and nothing has landed');
});

test('autoland is off until it is switched on, and says which it is', async function (t) {
	t.timeout(180000);
	const { seeded, text, base } = await screen(t);

	const page = await opened(text, seeded.at);
	t.ok(page.body.includes('Land automatically when the bar is met'), 'autoland starts off');

	const on = await sent(base, seeded.at + '?/autoland', { on: 'on' });
	t.ok(/"type":"success"/.test(on.said), 'it can be switched on: ' + on.said.slice(0, 90));

	const now = await text(seeded.at);
	t.ok(now.body.includes('Landing automatically'), 'and the page says so');
	t.absent(
		now.body.includes('Land automatically when the bar is met'),
		'without still offering to switch it on'
	);

	const off = await sent(base, seeded.at + '?/autoland', { on: 'off' });
	t.ok(/"type":"success"/.test(off.said), 'and back off again');

	const back = await text(seeded.at);
	t.ok(back.body.includes('Land automatically when the bar is met'), 'reading as off once more');
});

test('approving says who signed, and refuses a signer this machine does not hold', async function (t) {
	t.timeout(180000);
	const { seeded, text, base } = await screen(t);

	await opened(text, seeded.at);

	const nobody = await sent(base, seeded.at + '?/approve', { as: 'not-a-key-at-all' });
	t.ok(/nothing held here signs as/.test(nobody.said), 'a signer nobody holds is refused by name');

	const page = await text(seeded.at);
	t.ok(/Land · 0\/2|Land · 1\/2/.test(page.body), 'and nothing was signed on the way through');

	const mine = await sent(base, seeded.at + '?/approve', {});
	t.ok(/"type":"success"/.test(mine.said), 'approving with no signer named uses this Dev');

	const after = await text(seeded.at);
	t.ok(/Land · 1\/2/.test(after.body), 'which is one of the two the Pod wants');
});
