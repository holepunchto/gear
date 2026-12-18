import test from 'brittle';
import Corestore from 'corestore';
import z32 from 'z32';
import Entity from 'hyperentity';
import UserService from '../src/lib/server/users/service.js';
import { served, post, said } from './helpers/driven.js';
import { seedArc } from './helpers/seed.js';

async function card(t) {
	const dir = await t.tmp();
	const seeded = await seedArc(t, dir);
	const { text, base } = await served(t, { storage: dir });
	return { seeded, text, base, at: '/entity/' + seeded.arc };
}

async function withMember(t) {
	const dir = await t.tmp();
	const store = new Corestore(dir);
	await store.ready();
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	await users.ready();
	await users.createDev();
	const arc = await users.createArc();
	const joiner = await users.createArc();
	await users.system.enrol(arc, joiner);

	const seeded = {
		dev: z32.encode(users.dev.id),
		arc: z32.encode(arc.id),
		member: z32.encode(joiner.id),
		key: z32.encode(Entity.founderPkOf(arc.genesisBytes))
	};
	await users.close().catch(() => {});
	await store.close().catch(() => {});

	const { text, base } = await served(t, { storage: dir });
	return { seeded, text, base, at: '/entity/' + seeded.arc };
}

test('the Arc card calls its owners Custody, never Pillars', async function (t) {
	t.timeout(180000);
	const { text, at } = await card(t);

	const { body } = await text(at);
	t.ok(body.includes('Custody'), 'the section is Custody');
	t.absent(body.includes('Pillars'), 'and Pillars is gone');
});

test('the Custody bar reads as a threshold, not as a count of a pool', async function (t) {
	t.timeout(180000);
	const { text, at } = await card(t);

	const { body } = await text(at);
	t.absent(/\d+\s+of\s+\d+/.test(body), 'nothing reads "n of m"');
});

test('a member row offers to invite into Custody', async function (t) {
	t.timeout(180000);
	const { seeded, text, at } = await withMember(t);

	const { body } = await text(at);
	t.ok(body.includes(seeded.member), 'the member is on the card');
	t.ok(body.includes('?/seat"'), 'the seat action is there');
	t.ok(body.includes('into Custody'), 'and it says what it does');
});

test('the bar and the weights sit behind Advanced, not on the face of it', async function (t) {
	t.timeout(180000);
	const { text, at } = await card(t);

	const { body } = await text(at);
	t.ok(body.includes('<details'), 'there is a disclosure');
	t.ok(body.includes('Advanced'), 'and it is the advanced one');
	const before = body.slice(0, body.indexOf('<details'));
	t.absent(before.includes('?/setWeight'), 'no weight control above it');
});

test('a successor is named by key on the Profile', async function (t) {
	t.timeout(180000);
	const { seeded, text, base, at } = await card(t);

	const { body } = await text(at);
	t.ok(body.includes('?/setSuccessor'), 'the Profile takes a successor');

	const sent = await said(await post(base, at + '?/setSuccessor', { successor: seeded.dev }));
	t.ok(sent.ok, 'the key was taken: ' + sent.why);

	const after = await text(at);
	t.ok(after.body.includes(seeded.dev), 'and it comes back on the card');
});

test('a successor that is not a key is refused', async function (t) {
	t.timeout(180000);
	const { base, at } = await card(t);

	const sent = await said(await post(base, at + '?/setSuccessor', { successor: 'nope' }));
	t.absent(sent.ok, 'it was refused');
	t.ok(/named by its key/.test(sent.body), 'and it says why');
});

test('an unseat this install cannot clear leaves the seat alone', async function (t) {
	t.timeout(180000);
	const { seeded, text, base, at } = await card(t);

	const sent = await said(await post(base, at + '?/unseat', { seat: 'z'.repeat(52) }));
	t.absent(sent.ok, 'it was refused');

	const { body } = await text(at);
	t.ok(body.includes(seeded.dev), 'and the Custodian is still seated');
});
