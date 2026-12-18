import test from 'brittle';
import { driven, post, testnet } from './helpers/driven.js';

test('a Pod added on the Bench appears on the Bench', async function (t) {
	t.timeout(400000);
	const app = await driven(t);

	await post(app.base, '/?/createDev', {});
	const founded = await post(app.base, '/?/createArc', {});
	const arc = JSON.parse((await founded.json()).data).find(
		(v) => typeof v === 'string' && /^[a-z0-9]{52}$/.test(v)
	);
	t.ok(arc, 'there is an Arc to add a Pod to');
	await fetch(app.base + '/').catch(() => {});

	app.open('/?as=' + arc);

	const lines = await app.run(`
		await sees('New Pod', 60000)
		check('the Arc context is being looked at', !!document.querySelector('[aria-label="Contexts"]'), true)
		check('it arrives with the Pod that approves work', document.body.innerText.includes('TSC'), true)

		await click('Sync Repo')
		const live = await waitFor(
			'the panel to follow the tab',
			() =>
				[...document.querySelectorAll('form')].some((f) =>
					/add/.test(f.getAttribute('action') || '')
				)
					? 'yes'
					: 'no',
			'yes',
			8000
		)
		check('the screen answers a click at all', live.met, true)
		await click('New Repo')

		await click('New Pod')
		await fill('form[action*="createPod"] input[name="name"]', 'harness')
		await click('Add Pod')

		const shown = await sees('harness', 30000)
		check('the Pod that was just added is on the screen', shown.met, true)
	`);

	app.expect(lines);
});

test('the Bench answers a click at all', async function (t) {
	t.timeout(400000);
	const app = await driven(t);

	await post(app.base, '/?/createDev', {});
	const founded = await post(app.base, '/?/createArc', {});
	const arc = JSON.parse((await founded.json()).data).find(
		(v) => typeof v === 'string' && /^[a-z0-9]{52}$/.test(v)
	);
	await fetch(app.base + '/').catch(() => {});

	app.open('/?as=' + arc);

	const lines = await app.run(`
		await sees('New Pod', 60000)

		const pod = document.querySelector('[aria-label="New Pod"]')
		check('the component claimed the Pod control', Object.getOwnPropertySymbols(pod).length > 0, true)

		const before = [...document.querySelectorAll('form')].map((f) => f.getAttribute('action')).join()
		pod.click()
		await waitFor('the Pod form', () => document.querySelectorAll('form').length, undefined, 3000)
		const after = [...document.querySelectorAll('form')].map((f) => f.getAttribute('action')).join()
		say('forms before: ' + before)
		say('forms after:  ' + after)
		check('pressing New Pod puts the Pod form on the screen', /createPod/.test(after), true)
	`);

	app.expect(lines);
});

test('the screen carries no null, undefined or NaN while a Dev is made', async function (t) {
	t.timeout(400000);
	const app = await driven(t);

	app.open('/');

	const lines = await app.run(`
		await sees('New Dev', 60000)
		await click('New Dev')
		const made = await sees('New Arc', 60000)
		check('once there is a Dev, an Arc is offered', made.met, true)
		drain('making a Dev')
	`);

	app.expect(lines);
});

test('an invite handed to a second install puts a decision on the first Slate', async function (t) {
	t.timeout(600000);

	const bootstrap = await testnet(t);

	const host = await driven(t, { bootstrap });
	await post(host.base, '/?/createDev', {});
	const founded = await post(host.base, '/?/createArc', {});
	const arc = JSON.parse((await founded.json()).data).find(
		(v) => typeof v === 'string' && /^[a-z0-9]{52}$/.test(v)
	);
	t.ok(arc, 'the first install has an Arc');

	await fetch(host.base + '/').catch(() => {});
	const bench = await fetch(host.base + '/?as=' + arc).then((r) => r.text());
	const invite = (bench.match(/<code[^>]*>\s*([a-z0-9]{60,})\s*<\/code>/) || [])[1];
	t.ok(invite, 'and hands out an invite link');

	const joiner = await driven(t, { bootstrap });
	await post(joiner.base, '/?/createDev', {});
	await fetch(joiner.base + '/').catch(() => {});

	joiner.open('/');
	const knocked = await joiner.run(`
		await sees('Enter', 60000)
		await fill('input[name="link"]', ${JSON.stringify(String(invite ?? ''))})
		await click('Enter')

		const refused = await waitFor(
			'an error about the link',
			() => (/invite link|not an invite|Still starting up/i.test(document.body.innerText) ? 'yes' : 'no'),
			'yes',
			15000
		)
		check('the link the first install handed out is taken', refused.met, false)
	`);
	joiner.expect(knocked);

	host.open('/slate');
	const saw = await host.run(`
		const came = await sees('Access', 120000)
		check('and the first install is asked to let them in', came.met, true)
	`);
	host.expect(saw);
});
