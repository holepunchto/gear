import test from 'brittle';
import { served, post } from './helpers/driven.js';
import { seedPushedRepo, seedLibraryRepo } from './helpers/seed.js';

async function screen(t) {
	const dir = await t.tmp();
	const seeded = await seedPushedRepo(t, dir);
	await seedLibraryRepo(t, dir, { repo: 'other' });
	const { text, base } = await served(t, { storage: dir });
	return { seeded, text, base };
}

async function sent(base, path, fields) {
	const res = await post(base, path, fields);
	return { status: res.status, said: await res.text() };
}

async function piled(text) {
	for (let tries = 0; tries < 90; tries++) {
		const got = await text('/?as=pile');
		if (got.body.includes('id="claim-other"')) return got;
		await new Promise((wake) => setTimeout(wake, 1000));
	}
	throw new Error('the Pile never listed the loose repo');
}

test('the Pile is there before any profile is', async function (t) {
	t.timeout(180000);
	const dir = await t.tmp();
	await seedLibraryRepo(t, dir, { repo: 'loose' });
	const { text } = await served(t, { storage: dir });

	const { status, body } = await text('/');
	t.is(status, 200, 'the Bench opens with no identity at all');
	t.ok(body.includes('The Pile'), 'the Pile is what the page is about');
	t.ok(body.includes('Single-Writer / Read-Only Repos'), 'said in one line, not bullets');
	t.ok(/>\s*1\s*<\/span>[\s\S]*?The Pile/.test(body), 'with the count as the prominent thing');
	t.ok(body.includes('href="/loose"'), 'the repo is listed');
	t.absent(
		body.includes('aria-label="Contexts"'),
		'with no nav, since there is one thing to be in'
	);
	t.absent(body.includes('id="claim-loose"'), 'and nothing to claim it into yet');

	t.ok(body.includes('Create Profile'), 'the way in is offered beside it');
	t.ok(body.includes('Recover Profile'), 'as is the way back');
	t.absent(body.includes('New Dev'), 'and not in the old words');
});

test('making a profile leaves what was already here in the Pile', async function (t) {
	t.timeout(180000);
	const dir = await t.tmp();
	await seedLibraryRepo(t, dir, { repo: 'loose' });
	const { text, base } = await served(t, { storage: dir });

	const made = await sent(base, '/?/createDev', {});
	t.ok(/"type":"success"/.test(made.said), 'the profile is made: ' + made.said.slice(0, 90));

	const pile = await text('/?as=pile');
	t.ok(pile.body.includes('href="/loose"'), 'the repo is still in the Pile');
	t.ok(pile.body.includes('1 loose'), 'still counted as loose');

	const dev = await text('/');
	t.ok(dev.body.includes('aria-label="Contexts"'), 'the Dev is now a context');
	t.absent(dev.body.includes('href="/loose"'), 'and holds nothing it was never given');
});

test('a repo nobody holds sits in the Pile until something claims it', async function (t) {
	t.timeout(180000);
	const { text, base } = await screen(t);

	const pile = await piled(text);
	t.is(pile.status, 200, 'the Pile opens');
	t.ok(pile.body.includes('?as=pile'), 'the Pile is a context of its own');
	t.ok(pile.body.includes('Single-Writer / Read-Only Repos'), 'saying what it is a list of');
	t.ok(pile.body.includes('1 loose'), 'counting only what nobody holds');
	t.absent(pile.body.includes('id="claim-gear"'), 'the repo an Arc holds is not in it');
	t.ok(pile.body.includes('Single-Writer'), 'the Pile is grouped by what you can write');
	t.ok(
		/Single-Writer[\s\S]*?id="claim-other"/.test(pile.body),
		'and the claim sits on the writable side'
	);

	t.ok(pile.body.includes('Your Dev'), 'a claim goes to your Dev, nowhere else');

	const done = await sent(base, '/?/claim', { name: 'other' });
	t.is(done.status, 200, 'the claim is answered');
	t.ok(/"type":"success"/.test(done.said), 'and accepted: ' + done.said.slice(0, 140));

	const after = await text('/?as=pile');
	t.absent(after.body.includes('id="claim-other"'), 'it has left the Pile');
	t.ok(after.body.includes('0 loose'), 'which is now empty');

	const held = await text('/');
	t.is(held.status, 200, 'the Dev that claimed it opens');
	t.ok(held.body.includes('href="/other"'), 'and the repo is listed under it');

	const opened = await text('/other');
	t.is(opened.status, 307, 'the claimed repo still knows the ref it opens at');

	const files = await text('/other/main');
	t.is(files.status, 200, 'and its files are still reachable');
	t.ok(files.body.includes('a.txt'), 'read off the store the push actually landed in');
});

test('a claim is refused when something already holds the repo', async function (t) {
	t.timeout(180000);
	const { text, base } = await screen(t);

	await piled(text);

	const said = await sent(base, '/?/claim', { name: 'gear' });
	t.ok(
		/already held/.test(said.said),
		'claiming a held repo is refused: ' + said.said.slice(0, 160)
	);

	const missing = await sent(base, '/?/claim', { name: 'nothing-here' });
	t.ok(
		/nothing here is called/.test(missing.said),
		'and a name that is not a repo at all is refused: ' + missing.said.slice(0, 120)
	);
});
