// @ts-nocheck
import test from 'brittle';
import b4a from 'b4a';
import z32 from 'z32';
import { repoResolver, movedRefFor, movedTo, MAX_HOPS } from './resolver.js';
import { ResolveError } from './resolve.js';

const ARC = b4a.alloc(32, 1);
const RELEASE = b4a.alloc(32, 2);
const OLD = b4a.alloc(32, 3);
const NEWER = b4a.alloc(32, 4);

function arc(rows) {
	return { listingFor: async (baseId) => rows[baseId] || null };
}

function readers(table) {
	return async (key) => table[z32.encode(key)] || null;
}

function moved(table) {
	return async (key) => table[z32.encode(key)] || [];
}

test('a moved-to marker is a tag name, so it is signed with the repo', async function (t) {
	const ref = movedRefFor(ARC);
	t.ok(ref.startsWith('refs/tags/'), 'it rides an ordinary tag ref: ' + ref);
	t.ok(b4a.equals(movedTo([{ ref }]), ARC), 'and the destination key is the name itself');
	t.is(movedTo([{ ref: 'refs/heads/main' }]), null, 'an ordinary ref is not a redirect');
	t.is(movedTo([]), null, 'nor is an empty repo');
	t.is(movedTo([{ ref: 'refs/tags/gear/moved-to/not-z32!' }]), null, 'a corrupt one is ignored');
});

test('an Arc key resolves the repo name to its listed release key', async function (t) {
	const resolve = repoResolver({
		readerFor: readers({ [z32.encode(ARC)]: arc({ 'gear/repo/gear': { key: RELEASE } }) })
	});

	const out = await resolve({ key: ARC, name: 'gear' });
	t.ok(b4a.equals(out.key, RELEASE), 'the link is redirected to the release key');
});

test('an unlisted name is left alone rather than failed', async function (t) {
	const resolve = repoResolver({ readerFor: readers({ [z32.encode(ARC)]: arc({}) }) });
	t.is(await resolve({ key: ARC, name: 'gear' }), null, 'no listing is not an error');

	const nothing = repoResolver({ readerFor: readers({}) });
	t.is(await nothing({ key: ARC, name: 'gear' }), null, 'and neither is a key that is no Arc');
});

test('a delisted repo stops resolving instead of serving the old key', async function (t) {
	const resolve = repoResolver({
		readerFor: readers({
			[z32.encode(ARC)]: arc({ 'gear/repo/gear': { key: RELEASE, revoked: true } })
		})
	});
	t.is(await resolve({ key: ARC, name: 'gear' }), null, 'a tombstone hands out no key');
});

test('a tombstoned key redirects through the Arc to the newer key', async function (t) {
	const resolve = repoResolver({
		readerFor: readers({ [z32.encode(ARC)]: arc({ 'gear/repo/gear': { key: NEWER } }) }),
		refsFor: moved({ [z32.encode(OLD)]: [{ ref: movedRefFor(ARC) }] })
	});

	const out = await resolve({ key: OLD, name: 'gear' });
	t.ok(b4a.equals(out.key, NEWER), 'pk1 to arc to pk2, in one hook call');
});

test('a cycle fails by name rather than spinning', async function (t) {
	const resolve = repoResolver({
		readerFor: readers({}),
		refsFor: moved({
			[z32.encode(OLD)]: [{ ref: movedRefFor(NEWER) }],
			[z32.encode(NEWER)]: [{ ref: movedRefFor(OLD) }]
		})
	});

	const err = await resolve({ key: OLD, name: 'gear' }).then(
		() => null,
		(e) => e
	);
	t.ok(err instanceof ResolveError, 'it is a named failure');
	t.is(err.code, 'REDIRECT_CYCLE');
	t.ok(/loops at/.test(err.message), 'saying where it loops: ' + err.message);
});

test('a chain longer than the cap is refused, not followed forever', async function (t) {
	const chain = {};
	let previous = OLD;
	for (let i = 0; i < MAX_HOPS + 2; i++) {
		const next = b4a.alloc(32, 10 + i);
		chain[z32.encode(previous)] = [{ ref: movedRefFor(next) }];
		previous = next;
	}

	const resolve = repoResolver({ readerFor: readers({}), refsFor: moved(chain) });
	const err = await resolve({ key: OLD, name: 'gear' }).then(
		() => null,
		(e) => e
	);
	t.is(err.code, 'REDIRECT_TOO_DEEP', 'the walk is bounded');
	t.ok(err.message.includes(String(MAX_HOPS)), 'and says what the bound was');
});

test('a link with no name is not the hook business', async function (t) {
	const resolve = repoResolver({ readerFor: readers({}) });
	t.is(await resolve({ key: ARC }), null, 'a keyed link with no repo name passes through');
	t.is(await resolve(null), null, 'and so does nothing at all');
});

test('a listing that names another publisher is followed, not returned', async function (t) {
	const resolve = repoResolver({
		readerFor: readers({
			[z32.encode(OLD)]: arc({ 'gear/repo/gear': { key: ARC, publisher: true } }),
			[z32.encode(ARC)]: arc({ 'gear/repo/gear': { key: RELEASE } })
		})
	});

	t.alike(
		await resolve({ key: OLD, name: 'gear' }),
		{ key: RELEASE },
		'the forwarding address resolves to the repo the new holder lists'
	);
});
