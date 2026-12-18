// @ts-nocheck
import test from 'brittle';
import b4a from 'b4a';
import { resolveRepo, baseIdFor, nameOf, ResolveError } from './resolve.js';

const EXTERNAL = b4a.alloc(32, 1);
const GATED = b4a.alloc(32, 2);

function rows(table) {
	return async (baseId) => (baseId in table ? table[baseId] : null);
}

test('the client builds the baseId from its own namespace', async function (t) {
	t.is(baseIdFor('gear'), 'gear/repo/gear', 'a listing carries no name field to read');
	t.is(nameOf('gear/repo/gear'), 'gear', 'and the name comes back out');
	t.is(nameOf('memo/thread/gear'), 'memo/thread/gear', 'a foreign namespace is left alone');
	t.exception(() => baseIdFor(''), 'a nameless lookup is refused');
});

test('a listing with a key resolves public, with no Dev involved', async function (t) {
	const out = await resolveRepo('gear', {
		listings: rows({ 'gear/repo/gear': { baseId: 'gear/repo/gear', key: EXTERNAL } })
	});
	t.is(out.state, 'public', 'a keyed row is a public repo');
	t.ok(b4a.equals(out.key, EXTERNAL), 'and hands back the external base key');
});

test('a private repo is never a row, so it is only ever reachable through the Dev', async function (t) {
	const out = await resolveRepo('gear', { listings: rows({}), gated: async () => GATED });
	t.is(out.state, 'private', 'the Dev holding a grant is the whole of the private answer');
	t.ok(b4a.equals(out.key, GATED), 'resolving to the gated base key');

	const without = await resolveRepo('gear', { listings: rows({}) });
	t.is(without.state, 'unknown', 'and with no Dev it is unknown, not known-private');
});

test('no listing at all is indistinguishable from a typo', async function (t) {
	const out = await resolveRepo('nope', { listings: rows({}) });
	t.is(out.state, 'unknown', 'an absent row says nothing about whether it exists');
	t.is(out.key, null, 'and offers no key');

	const typo = await resolveRepo('gaer', {
		listings: rows({ 'gear/repo/gear': { key: EXTERNAL } })
	});
	t.is(typo.state, 'unknown', 'a near miss is the same answer: no existence leak');
});

test('a tombstoned listing reads as delisted, not as absent', async function (t) {
	const out = await resolveRepo('gear', {
		listings: rows({ 'gear/repo/gear': { key: EXTERNAL, revoked: true } })
	});
	t.is(out.state, 'delisted', 'a revoked row is its own answer');
	t.is(out.key, null, 'and stops handing out the key');
	t.not(out.state, 'unknown', 'which a deleted row could never express');
});

test('the Dev is asked before the Arc is replicated', async function (t) {
	let probed = false;
	const out = await resolveRepo('gear', {
		gated: async () => GATED,
		listings: async () => {
			probed = true;
			return { key: EXTERNAL };
		}
	});
	t.is(out.state, 'private', 'a member gets the private repo');
	t.absent(probed, 'and the public probe never ran: no bootstrap walk on the member path');
});

test('a member who holds no grant for the repo still gets the public one', async function (t) {
	const out = await resolveRepo('gear', {
		gated: async () => null,
		listings: rows({ 'gear/repo/gear': { key: EXTERNAL } })
	});
	t.is(out.state, 'public', 'being in the Arc is not a reason to be denied the listing');
	t.ok(b4a.equals(out.key, EXTERNAL), 'the grant gates the gated base, not the public one');
});

test('an unreachable Arc is its own named error', async function (t) {
	const err = await resolveRepo('gear', {
		listings: async () => {
			throw new Error('no entity founded on that key is reachable');
		}
	}).then(
		() => null,
		(e) => e
	);
	t.is(err.code, 'ARC_UNREACHABLE', 'not reported as a missing repo');
	t.ok(/seeding/.test(err.message), 'and it names the cause: the bootstrap core');
});
