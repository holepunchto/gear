// @ts-nocheck
import test from 'brittle';
import Corestore from 'corestore';
import Entity from 'hyperentity';
import b4a from 'b4a';
import UserSystem, { deviceFor } from './index.js';
import gatedRepo from './repo.js';
import { repo } from './git-fixtures.js';

const POD = 'platform';

async function arcWith(t, { threshold = 1, devs = 1 } = {}) {
	const store = new Corestore(await t.tmp());
	await store.ready();
	const system = new UserSystem(store);
	await system.ready();
	t.teardown(() => system.close(), { order: -1 });
	t.teardown(() => store.close(), { order: -2 });

	const { dev } = await system.createDev();
	t.teardown(() => dev.close(), { order: 0 });
	const arc = await system.createArc(dev);
	t.teardown(() => arc.close(), { order: 0 });

	const members = [{ id: dev.id, weight: 1 }];
	for (let i = 1; i < devs; i++) {
		const own = new Corestore(await t.tmp());
		await own.ready();
		t.teardown(() => own.close(), { order: -2 });
		const side = new UserSystem(own);
		await side.ready();
		t.teardown(() => side.close(), { order: -1 });
		const { dev: joiner } = await side.createDev();
		t.teardown(() => joiner.close(), { order: 0 });
		const result = await system.enrol(arc, joiner);
		t.ok(result.admitted, 'a second Dev is seated');
		members.push({ id: joiner.id, weight: 1 });
	}

	await system.pod(arc, POD, members, threshold);
	return { store, system, arc, dev };
}

async function gearRepo(t, arc, store, name = 'gear', key = null) {
	const built = await gatedRepo(store.namespace('repo/' + name), arc, { pod: POD, name, key });
	t.teardown(() => built.remote.close(), { order: -3 });
	t.teardown(() => built.base.close(), { order: -4 });
	return built;
}

function replicate(...bases) {
	const streams = [];
	for (let i = 0; i < bases.length; i++) {
		for (let j = i + 1; j < bases.length; j++) {
			const a = bases[i].replicate(true);
			const b = bases[j].replicate(false);
			a.pipe(b).pipe(a);
			a.on('error', () => {});
			b.on('error', () => {});
			streams.push(a, b);
		}
	}
	return () => {
		for (const stream of streams) stream.destroy();
	};
}

async function sync(...bases) {
	for (let round = 0; round < 80; round++) {
		let level = true;
		for (const a of bases) {
			await a.updated();
			for (const b of bases) {
				if (a === b) continue;
				await b.updated();
				const info = await b.system.get(a.local.key);
				if ((info ? info.length : 0) < a.local.length) level = false;
			}
		}
		if (level) {
			for (const base of bases) await base.flush();
			return;
		}
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
	throw new Error('sync timed out');
}

test('a release is a tag the Pod cleared, in the repo itself', async function (t) {
	const { store, arc } = await arcWith(t);
	const { remote } = await gearRepo(t, arc, store);
	const one = repo('one');

	await remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	await remote.pushRef('refs/tags/v1.0.0', one.commit.oid, one.objects);

	const refs = await remote.getAllRefs();
	const tag = refs.find((ref) => ref.ref === 'refs/tags/v1.0.0');
	t.ok(tag, 'the tag is a ref in the same repo, not a second key');
	t.is(tag.oid, one.commit.oid, 'at the commit it was cut from');
	t.is(remote.core.fork + '.' + remote.core.length > '0.0', true, 'and the log has a length');
});

test('a release short of the Pod bar does not exist', async function (t) {
	const { store, arc } = await arcWith(t, { threshold: 2, devs: 2 });
	const { remote } = await gearRepo(t, arc, store);
	const one = repo('one');

	await remote.pushRef('refs/tags/v1.0.0', one.commit.oid, one.objects);
	t.alike(await remote.getAllRefs(), [], 'one of two votes cuts no release');
});

test('a gated repo cannot be read without an epoch key from the Arc', async function (t) {
	const { store, arc } = await arcWith(t);
	const { remote } = await gearRepo(t, arc, store);
	const one = repo('one');

	await remote.pushRef('refs/heads/main', one.commit.oid, one.objects);
	await remote.pushRef('refs/tags/v1.0.0', one.commit.oid, one.objects);
	t.ok(await remote.getBranchRef('main'), 'the owner reads its own repo');

	const away = new Corestore(await t.tmp());
	await away.ready();
	t.teardown(() => away.close(), { order: -2 });

	const replica = new Entity({
		store: away.namespace('arc'),
		genesis: arc.genesisBytes,
		device: await deviceFor(away),
		timeout: 1500
	});
	const outcome = await Promise.race([
		replica.ready().then(
			() => 'opened',
			(err) => 'refused: ' + err.message
		),
		new Promise((resolve) => setTimeout(() => resolve('never opened'), 3000))
	]);

	t.not(outcome, 'opened', 'a stranger with the genesis bytes does not get the Arc: ' + outcome);
	t.absent(replica.opened, 'so there is no Entity to interpret the gate with');
});
