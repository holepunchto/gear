// @ts-nocheck
import Autobee from 'autobee';
import b4a from 'b4a';
import HyperDB from 'hyperdb';
import gip from 'gip-remote';
import def from 'gip-remote/schema/hyperdb';
import { baseIdFor } from './resolve.js';
import { ChangeHeld } from './changes.js';

const { Remote } = gip;

export const LINKED = 'linked';

export default async function gatedRepo(
	store,
	entity,
	{
		pod = null,
		writers = null,
		name,
		key = null,
		hold = null,
		voter = null,
		moved = null,
		attach = null,
		reading = null,
		link = null
	}
) {
	const policy = writers || (pod ? [pod] : null);
	if (!policy) throw new Error('a repo needs a writer policy: a Pod, or linked');

	const linked = policy === LINKED;
	const bar = linked ? null : policy[0];
	const baseId = baseIdFor(name);

	let remote = null;

	const gate = entity.gate({
		id: baseId,
		writers: policy,
		open: (bee) => HyperDB.bee2(bee, def, { autoUpdate: true }),
		apply: async (op, view) => {
			if (bar && !(await op.meets(bar))) return;
			await remote.applyOps([{ value: op.value }], view.view ?? view);
		}
	});

	const base = new Autobee(store, key, gate);

	const write = async (value, opts = {}) => {
		if (moved) {
			const gone = await moved();
			if (gone) {
				const err = new Error('this repo moved to ' + gone.destination + ' — push there instead');
				err.code = 'REPO_MOVED';
				err.destination = gone.destination;
				throw err;
			}
		}

		if (!bar || !hold) return gate.append(value, { scope: bar || baseId, id: name });

		const commission = entity.commissionFor(bar);
		const needed = commission ? commission.bar : 1;
		const onto = attach ? await attach(value) : { number: 0, ref: '' };

		if (needed <= 1) {
			const done = await gate.append(value, { scope: bar, id: name });
			const sealed = entity.seal(value);
			await hold({ sealed, value, pod: bar, bar: needed, phase: 'landed', onto }).catch(() => null);
			return done;
		}

		const sealed = entity.seal(value);
		await (voter ?? entity).publishVote(sealed, { groupId: entity.id });
		const id = await hold({ sealed, value, pod: bar, bar: needed, onto });
		const row = reading ? await reading(id) : null;
		throw new ChangeHeld(id, needed, {
			number: row?.number ?? onto.number ?? 0,
			link: link ? link(row?.number ?? onto.number ?? 0) : ''
		});
	};

	remote = new Remote(store, name, {
		base: {
			ready: () => base.ready(),
			update: () => base.update(),
			append: write,
			get bee() {
				return base.bee;
			},
			get key() {
				return base.key;
			},
			get discoveryKey() {
				return base.discoveryKey;
			}
		}
	});
	await remote.ready();

	const member = voter ?? entity;
	if (member) {
		const granted = await entity.grants(base.key).catch(() => []);
		const already = granted.some((one) => b4a.equals(one.writerCoreKey, base.local.key));
		if (!already) {
			await entity
				.grant(base.key, base.local.key, { baseId, memberPk: member.id })
				.catch(() => null);
		}
	}

	const land = async ({ sealed, value, cosigs }) =>
		gate.append(value, { sealed, cosigs, scope: bar || baseId, id: name });

	return { remote, base, gate, land, pod: bar };
}
