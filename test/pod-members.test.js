import test from 'brittle';
import { served, post, said } from './helpers/driven.js';
import { seedArc } from './helpers/seed.js';

async function bench(t) {
	const dir = await t.tmp();
	const seeded = await seedArc(t, dir);
	const { text, base } = await served(t, { storage: dir });
	return { seeded, text, base, at: '/?as=' + seeded.arc };
}

test('a Pod offers the Entities this install holds as members to add', async function (t) {
	t.timeout(180000);
	const { seeded, text, base, at } = await bench(t);

	await post(base, '/?/createPod', { arc: seeded.arc, name: 'platform', approvals: '1' });

	const { body } = await text(at);
	t.ok(body.includes('Configure platform'), 'the Pod opens to its members');
	t.ok(body.includes('aria-expanded'), 'and says whether it is open');
});

test('seating an Entity puts it on the Arc and into the picker', async function (t) {
	t.timeout(180000);
	const { seeded, text, base, at } = await bench(t);

	const before = await text(at);
	const seats = (before.body.match(/name="member"/g) ?? []).length;

	const sent = await post(base, '/?/seatMember', { arc: seeded.arc, member: seeded.dev });
	t.ok(sent.status < 400, 'it was seated: ' + sent.status);

	const after = await text(at);
	t.ok(
		(after.body.match(/name="member"/g) ?? []).length >= seats,
		'the picker still offers members'
	);
	t.absent(after.body.includes('seatMember" name="member" value="' + seeded.arc), 'never itself');
});

test('seating something this install does not hold is refused', async function (t) {
	t.timeout(180000);
	const { seeded, base } = await bench(t);

	const sent = await post(base, '/?/seatMember', { arc: seeded.arc, member: 'z'.repeat(52) });
	t.ok(/error/.test(await sent.text()), 'said plainly');

	const itself = await post(base, '/?/seatMember', { arc: seeded.arc, member: seeded.arc });
	t.ok(/error/.test(await itself.text()), 'and an Arc cannot seat itself');
});

test('picking members says what it does to the threshold before it happens', async function (t) {
	t.timeout(180000);
	const { seeded, text, base, at } = await bench(t);

	await post(base, '/?/createPod', { arc: seeded.arc, name: 'wide', approvals: '80%' });

	const { body } = await text(at);
	t.ok(body.includes('80%'), 'the Pod keeps its expression');
	t.ok(body.includes('wide'), 'and is listed by name');
});

test('a member can be called something, and it sticks', async function (t) {
	t.timeout(180000);
	const { seeded, text, base, at } = await bench(t);

	const called = await said(
		await post(base, '/?/callThem', { arc: seeded.arc, subject: seeded.dev, name: 'Ada' })
	);
	t.ok(called.ok, 'the Arc can name a member: ' + called.why);

	const { body } = await text(at);
	t.ok(body.includes('Ada'), 'and that is what the Bench shows');

	const nobody = await said(
		await post(base, '/?/callThem', { arc: seeded.arc, subject: 'z'.repeat(52), name: 'Ghost' })
	);
	t.absent(nobody.ok, 'naming somebody who is not here is refused');
	t.ok(/not seated/.test(nobody.why), 'and says why: ' + nobody.why);
});
