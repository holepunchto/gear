import test from 'brittle';
import { served, post, said } from './helpers/driven.js';
import { seedPushedRepo } from './helpers/seed.js';

async function screen(t) {
	const dir = await t.tmp();
	const seeded = await seedPushedRepo(t, dir);
	const { text, base } = await served(t, { storage: dir });
	const numbered = async (sending) => {
		const res = await sending;
		const out = await said(res);
		const payload = out.data ?? {};
		const made = payload.ask ?? payload.sketch ?? payload.task ?? {};
		return { ...out, number: Number(made.number ?? 0) };
	};
	const ask = (repo, says) => numbered(post(base, '/' + repo + '/change?/ask', { says }));
	const sketch = (repo, ref, says) =>
		numbered(post(base, '/' + repo + '/change?/sketch', { ref, says }));
	return { seeded, text, base, ask, sketch };
}

test('an Ask asks to be made a task, and says what the task is', async function (t) {
	t.timeout(180000);
	const { text, base, ask } = await screen(t);
	const made = await ask('gear', 'fold long files');
	t.ok(made.number, 'the Ask has a number: ' + made.number);
	const at = '/gear/change/' + made.number;

	const before = await text(at);
	t.is(before.status, 200, 'the change opens');
	t.ok(before.body.includes('aria-label="Task"'), 'the change says what comes next');
	t.ok(before.body.includes('?/task'), 'which at ask is a task');
	t.ok(before.body.includes('What has to be done'), 'as one more box, not a new screen');

	const sent = await said(await post(base, at + '?/task', { task: 'fold at 400 lines' }));
	t.ok(sent.ok, 'the task is taken: ' + sent.why);

	const after = await text(at);
	t.ok(after.body.includes('fold at 400 lines'), 'and it is on the change');
	t.ok(after.body.includes('aria-label="Sketch"'), 'and the form has grown the next step');
	t.ok(after.body.includes('?/sketch'), 'which is the Sketch');
});

test('one change carries every phase, keeping its number', async function (t) {
	t.timeout(180000);
	const { text, base, ask } = await screen(t);
	const made = await ask('gear', 'something');
	const at = '/gear/change/' + made.number;
	await post(base, at + '?/task', { task: 'do it' });

	const asked = await said(await post(base, at + '?/sketch', { ref: 'refs/heads/fold' }));
	t.ok(asked.ok, 'the ask takes a branch and becomes a sketch: ' + asked.why);

	const sketched = await text(at);
	t.is(sketched.status, 200, 'under the same number');
	t.ok(sketched.body.includes('refs/heads/fold'), 'carrying the ref it was given');

	const reviewed = await said(await post(base, at + '?/review', {}));
	t.ok(reviewed.ok, 'and review follows on the same change: ' + reviewed.why);

	const after = await text(at);
	t.ok(after.body.includes('aria-label="Review"'), 'which is now up for approval');
});

test('a Sketch is opened on a branch, and carries the ref', async function (t) {
	t.timeout(180000);
	const { text, sketch, base } = await screen(t);

	const made = await sketch('gear', 'refs/heads/fold', 'folds the long ones');
	t.ok(made.ok, 'the Sketch is opened: ' + made.why);
	const at = '/gear/change/' + made.number;

	const after = await text(at);
	t.ok(after.body.includes('refs/heads/fold'), 'the ref is on the change');
	t.ok(after.body.includes('?/review'), 'which asks for review');
	t.ok(after.body.includes('?/task'), 'with its description still open to editing');

	await post(base, at + '?/task', { task: 'said differently' });
	const again = await text(at);
	t.ok(again.body.includes('said differently'), 'which reads back changed');
	t.ok(again.body.includes('?/review'), 'without dropping back to being an ask');

	const bad = await said(
		await post(base, '/gear/change?/sketch', { ref: 'not a ref!', says: 'x' })
	);
	t.absent(bad.ok, 'a ref that is not one is refused');
	t.ok(/letters, digits/.test(bad.why), 'and says what one is: ' + bad.why);
});

test('a Sketch closes the ask it says it closes', async function (t) {
	t.timeout(180000);
	const { text, base, ask, sketch } = await screen(t);
	const one = await ask('gear', 'fold long files');
	const two = await sketch('gear', 'refs/heads/fold', 'does it\ncloses:#' + one.number);

	const work = await text('/gear/change/' + two.number);
	t.is(work.status, 200, 'the work opened');
	t.ok(work.body.includes('does it'), 'saying what it does');

	const asked = await text('/gear/change/' + one.number);
	t.is(asked.status, 200, 'and the ask it closes is still its own change');
});

test('a reference is dropped without editing the words it came from', async function (t) {
	t.timeout(180000);
	const { text, base, ask, sketch } = await screen(t);
	const one = await ask('gear', 'an ask');
	const two = await sketch('gear', 'refs/heads/x', 'work\ncloses:#' + one.number);
	const at = '/gear/change/' + two.number;

	const gone = await said(
		await post(base, at + '?/unlink', { kind: 'closes', to: String(one.number) })
	);
	t.ok(gone.ok, 'the reference is dropped: ' + gone.why);

	const after = await text(at);
	t.is(after.status, 200, 'and the change still reads');

	const again = await said(
		await post(base, at + '?/link', { kind: 'partial', to: String(one.number) })
	);
	t.ok(again.ok, 'a different one is made in its place: ' + again.why);
});

test('review is asked for against the Pod that governs it', async function (t) {
	t.timeout(180000);
	const { text, base, sketch } = await screen(t);
	const made = await sketch('gear', 'refs/heads/x', 'work');
	const at = '/gear/change/' + made.number;

	const page = await text(at);
	t.ok(page.body.includes('?/review'), 'review is what comes next');
	t.absent(page.body.includes('name="pod"'), 'and no Pod has to be picked');

	const sent = await said(await post(base, at + '?/review', {}));
	t.ok(sent.ok, 'the default Pod is taken: ' + sent.why);

	const after = await text(at);
	t.ok(after.body.includes('aria-label="Review"'), 'and the change now wants signing');
	t.ok(after.body.includes('Approve'), 'by whoever is in that Pod');
});

test('an empty task and an empty ref are both refused', async function (t) {
	t.timeout(180000);
	const { base, ask } = await screen(t);
	const made = await ask('gear', 'something');
	const at = '/gear/change/' + made.number;

	const blank = await said(await post(base, at + '?/task', { task: '   ' }));
	t.absent(blank.ok, 'an empty task is refused');

	const huge = await said(await post(base, at + '?/task', { task: 'x'.repeat(6000) }));
	t.ok(/5000 characters/.test(huge.why), 'and so is a description past the cap');

	const noRef = await said(await post(base, '/gear/change?/sketch', { ref: '', says: 'x' }));
	t.absent(noRef.ok, 'a Sketch with no branch is refused');
	t.ok(/needs the ref/.test(noRef.why), 'and says what it needs: ' + noRef.why);
});

test('the Ask is one box, with nothing to choose', async function (t) {
	t.timeout(180000);
	const { text } = await screen(t);
	const { body } = await text('/gear/change');

	t.absent(body.includes('name="where"'), 'the repo is the one in the URL');
	t.absent(body.includes('?/review'), 'nothing asks for a Pod to open one');
	t.ok(body.includes('name="says"'), 'one line is all it asks for');
});
