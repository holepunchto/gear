// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import UserService from './service.js';

async function held(t) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	t.teardown(() => store.close(), { order: -1 });
	const users = new UserService(store, { keyPair: await store.createKeyPair('gip') });
	t.teardown(() => users.close(), { order: -2 });
	await users.ready();
	await users.createDev();
	const arc = await users.createArc();
	await users.arcPods();
	const inbox = await users.inboxFor(arc);
	await inbox.base.update();
	t.teardown(() => inbox.close().catch(() => {}), { order: 0 });
	return { users, arc, inbox };
}

test('the Pod a repo answers to, when nothing holds it', async function (t) {
	const { users, arc } = await held(t);

	t.is(users.defaultPod(arc), 'tsc', 'an Arc answers to its TSC');
	t.is(users.defaultPod(users.dev), 'tsc', 'and a Dev answers to the same Pod');

	const held1 = await users.podFor(arc, 'gear');
	t.is(held1.pod, 'tsc', 'so an unheld repo goes to the TSC');
	t.is(held1.why, 'own', 'and says it fell back rather than being told');

	const mine = await users.podFor(users.dev, 'gear');
	t.is(mine.pod, 'tsc', 'a Dev repo goes to the Dev own Pod');
});

test('a review Pod is a Pod over a repo, read back both ways', async function (t) {
	const { users, arc } = await held(t);
	await users.setPod(arc, 'platform', '1');

	await users.setReviewPod(arc, 'platform', 'gear');
	t.alike(
		await users.reviewPodsOf(arc),
		[{ pod: 'platform', repo: 'gear' }],
		'the review Pod is one row'
	);

	const over = await users.podFor(arc, 'gear');
	t.is(over.pod, 'platform', 'and the repo answers to it');
	t.is(over.why, 'set', 'because a review Pod holds it');
});

test('review Pods overlap, and one Pod still answers for the repo', async function (t) {
	const { users, arc } = await held(t);

	const aside = new Corestore(await t.tmp());
	await aside.ready();
	t.teardown(() => aside.close(), { order: -2 });
	const side = new UserService(aside, { keyPair: await aside.createKeyPair('gip') });
	t.teardown(() => side.close(), { order: -1 });
	await side.ready();
	await side.createDev();
	await users.system.enrol(arc, side.dev);

	const both = [
		{ id: users.dev.id, weight: 1 },
		{ id: side.dev.id, weight: 1 }
	];
	await users.system.pod(arc, 'loose', both, 1);
	await users.system.pod(arc, 'strict', both, 2);

	await users.setReviewPod(arc, 'loose', 'gear');
	await users.setReviewPod(arc, 'strict', 'gear');

	const over = await users.podFor(arc, 'gear');
	t.is(over.pod, 'strict', 'the stricter bar answers for it');
	t.alike(over.also, ['loose'], 'and the other is named rather than lost');
});

test('two review Pods with the same bar resolve the same way every time', async function (t) {
	const { users, arc } = await held(t);
	await users.setPod(arc, 'zebra', '1');
	await users.setPod(arc, 'apple', '1');
	await users.setReviewPod(arc, 'zebra', 'gear');
	await users.setReviewPod(arc, 'apple', 'gear');

	const once = await users.podFor(arc, 'gear');
	const twice = await users.podFor(arc, 'gear');
	t.is(once.pod, 'apple', 'the first by name answers for it');
	t.is(twice.pod, once.pod, 'and it does not wander between reads');
});

test('a repo leaves a review Pod without leaving the others', async function (t) {
	const { users, arc } = await held(t);
	await users.setPod(arc, 'platform', '1');
	await users.setPod(arc, 'docs', '1');
	await users.setReviewPod(arc, 'platform', 'gear');
	await users.setReviewPod(arc, 'docs', 'gear');
	await users.setReviewPod(arc, 'platform', 'other');

	await users.clearReviewPod(arc, 'platform', 'gear');
	t.alike(
		(await users.reviewPodsOf(arc)).sort((a, b) => (a.pod + a.repo < b.pod + b.repo ? -1 : 1)),
		[
			{ pod: 'docs', repo: 'gear' },
			{ pod: 'platform', repo: 'other' }
		],
		'only that one row goes'
	);
	t.is((await users.podFor(arc, 'gear')).pod, 'docs', 'and the repo answers to what is left');
	t.is((await users.podFor(arc, 'other')).pod, 'platform', 'the other review Pod is untouched');
});

test('a review Pod over a Pod that is not here is refused', async function (t) {
	const { users, arc } = await held(t);

	await t.exception(() => users.setReviewPod(arc, 'nowhere', 'gear'), 'no such Pod');
	await t.exception(() => users.setReviewPod(arc, 'tsc', '   '), 'a review Pod needs a repo');
});

test('a review with no Pod named takes the one that governs', async function (t) {
	const { users, arc } = await held(t);
	await users.setPod(arc, 'platform', '1');
	const sketch = await users.sketchChange(arc, 'gear', { says: 'work', ref: 'b' });

	const toTsc = await users.askReview(arc, 'gear', sketch.id, '');
	t.is(toTsc.pod, 'tsc', 'the TSC while nothing holds the repo');

	await users.setReviewPod(arc, 'platform', 'gear');
	const toPod = await users.askReview(arc, 'gear', sketch.id, '');
	t.is(toPod.pod, 'platform', 'and the review Pod once one does');
});

test('a release Pod set by hand is kept, and the fallback knows what it is on', async function (t) {
	const { users, arc } = await held(t);
	await users.setPod(arc, 'platform', '1');

	t.is(await users.releasePod(arc, 'gear'), 'tsc', 'an Arc falls back to its TSC');
	t.is(await users.releasePod(users.dev, 'gear'), 'tsc', 'a Dev falls back to its own Pod');

	await users.setReviewPod(arc, 'platform', 'gear');
	t.is(await users.releasePod(arc, 'gear'), 'platform', 'a review Pod carries the release too');

	await users.setReleasePod(arc, 'gear', 'docs');
	t.is(
		await users.releasePod(arc, 'gear'),
		'docs',
		'and a Pod set by hand wins over the review Pod'
	);
});
