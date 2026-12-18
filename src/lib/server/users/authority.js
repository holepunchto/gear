// @ts-nocheck
import b4a from 'b4a';

export const TSC = 'tsc';
export const SEAT_NS = 'gear/release-seat/';

export class AuthorityError extends Error {
	constructor(code, message) {
		super(message);
		this.name = 'AuthorityError';
		this.code = code;
	}
}

export function seatIdFor(devId) {
	if (!devId) throw new Error('a Dev id is required');
	return SEAT_NS + b4a.toString(devId, 'hex');
}

export async function releaseSeats(arc, name) {
	if (!name) {
		throw new AuthorityError(
			'NO_RELEASE_COMMISSION',
			'no release commission is set for this repo and the Arc default is cleared'
		);
	}

	const commission = arc.commissionFor(name);
	if (!commission) {
		throw new AuthorityError(
			'UNKNOWN_COMMISSION',
			'the release commission ' + name + ' is not seated in this Arc'
		);
	}

	const weighted = commission.members.filter((member) => (member.weight ?? 1) !== 1);
	if (weighted.length) {
		throw new AuthorityError(
			'WEIGHTED_COMMISSION',
			'a multisig manifest counts signatures, so ' + name + ' cannot carry member weights'
		);
	}

	const seats = [];
	const missing = [];
	for (const member of commission.members) {
		const row = await arc.listingFor(seatIdFor(member.id));
		if (row && row.key) seats.push({ id: member.id, publicKey: row.key });
		else missing.push(b4a.toString(member.id, 'hex'));
	}

	if (missing.length) {
		throw new AuthorityError(
			'UNREGISTERED_SEAT',
			'these members of ' + name + ' have no registered release key: ' + missing.join(', ')
		);
	}

	return { name, seats, quorum: commission.bar };
}
