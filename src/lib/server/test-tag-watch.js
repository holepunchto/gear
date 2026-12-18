// @ts-nocheck
import test from 'brittle';
import { tagWatcher } from './tag-watch.js';

function watcher(tags, { keys = ['K'], made = { tag: 'v1.0.0', id: 'p1' } } = {}) {
	const asked = [];
	const look = tagWatcher({
		tagsOf: async (name) => tags[name] ?? null,
		keysFor: async () => keys,
		open: async (key, arrived) => {
			asked.push({ key, arrived: [...arrived] });
			return made;
		}
	});
	return { look, asked };
}

test('the first look establishes what is there and proposes nothing', async function (t) {
	const tags = { gear: ['v1.0.0', 'v1.1.0'] };
	const { look, asked } = watcher(tags);

	t.is(await look('gear'), null, 'tags that were already there are not a declaration');
	t.alike(asked, [], 'so nothing was opened');
});

test('a tag that arrives after that opens a proposal for it', async function (t) {
	const tags = { gear: ['v1.0.0'] };
	const { look, asked } = watcher(tags);
	await look('gear');

	tags.gear = ['v1.0.0', 'v1.1.0'];
	const out = await look('gear');

	t.is(out.length, 1, 'the key is asked');
	t.alike(asked[0].arrived, ['v1.1.0'], 'for the tag that just appeared, not the ones before it');
	t.is(out[0].key, 'K', 'and the result says which key it was opened on');
});

test('a proposal withdrawn is not opened again by the next look', async function (t) {
	const tags = { gear: ['v1.0.0'] };
	const { look, asked } = watcher(tags);
	await look('gear');

	tags.gear = ['v1.0.0', 'v1.1.0'];
	await look('gear');
	t.is(asked.length, 1, 'opened once');

	t.is(await look('gear'), null, 'and the tag is no longer new');
	t.is(asked.length, 1, 'so withdrawing it does not get it re-opened');
});

test('every key on the repo is asked, and keys that decline are left out', async function (t) {
	const tags = { gear: ['v1.0.0'] };
	const seen = [];
	const look = tagWatcher({
		tagsOf: async (name) => tags[name] ?? null,
		keysFor: async () => ['one', 'two'],
		open: async (key) => {
			seen.push(key);
			return key === 'one' ? { tag: 'v1.1.0', id: 'p1' } : null;
		}
	});

	await look('gear');
	tags.gear = ['v1.0.0', 'v1.1.0'];
	const out = await look('gear');

	t.alike(seen, ['one', 'two'], 'both were asked');
	t.is(out.length, 1, 'and only the one that opened something is reported');
});

test('a repo that is not readable is not a repo with no tags', async function (t) {
	const { look, asked } = watcher({});

	t.is(await look('gone'), null, 'nothing to say');
	t.is(await look('gone'), null, 'and no baseline was taken from a failed read');
	t.alike(asked, [], 'so a repo that comes back later is not read as all-new');
});

test('tags are tracked per repo', async function (t) {
	const tags = { gear: ['v1.0.0'], bare: ['v2.0.0'] };
	const { look, asked } = watcher(tags);
	await look('gear');
	await look('bare');

	tags.bare = ['v2.0.0', 'v2.1.0'];
	t.is(await look('gear'), null, 'the other repo did not move');
	t.ok(await look('bare'), 'this one did');
	t.alike(asked[0].arrived, ['v2.1.0'], 'with its own tag');
});

test('a fresh tag is carried out before any proposal is opened for it', async function (t) {
	const tags = { gear: ['v1.0.0'] };
	const order = [];
	const look = tagWatcher({
		tagsOf: async (name) => tags[name] ?? null,
		arriving: async (name, fresh) => order.push('carried ' + name + ' ' + fresh.join(',')),
		keysFor: async () => ['K'],
		open: async (key, arrived) => {
			order.push('proposed ' + [...arrived].join(','));
			return { tag: 'v1.1.0', id: 'p1' };
		}
	});

	await look('gear');
	t.alike(order, [], 'the first look carries nothing: the tag was already there');

	tags.gear = ['v1.0.0', 'v1.1.0'];
	await look('gear');
	t.alike(
		order,
		['carried gear v1.1.0', 'proposed v1.1.0'],
		'a release key can only sign a core it can read, so the carry comes first'
	);

	await look('gear');
	t.is(order.length, 2, 'and neither runs again for a tag already seen');
});
