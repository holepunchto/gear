// @ts-nocheck
const SHARE = /^\s*(\d{1,3})\s*%\s*(?:([+-])\s*(\d+))?\s*$/;
const VOTES = /^\s*(\d+)\s*$/;

export function readThreshold(text) {
	const value = String(text ?? '').trim();
	const share = SHARE.exec(value);
	if (share) {
		const percent = Number(share[1]);
		const step = share[2] ? Number(share[3]) : 0;
		return { percent, modifier: share[2] === '-' ? -step : step };
	}
	const votes = VOTES.exec(value);
	if (votes) return { percent: 0, modifier: Number(votes[1]) };
	return null;
}

export function showThreshold(bar) {
	if (!bar) return '';
	const percent = Number(bar.percent ?? 0);
	const modifier = Number(bar.modifier ?? 0);
	if (percent === 0) return modifier ? String(modifier) : '';
	if (!modifier) return percent + '%';
	return percent + '%' + (modifier > 0 ? '+' : '−') + Math.abs(modifier);
}

export function thresholdVotes(bar, pool) {
	const percent = Number(bar?.percent ?? 0);
	const modifier = Number(bar?.modifier ?? 0);
	if (percent === 0 && modifier === 0) return 0;
	if (pool < 1) return 1;
	const exact = (percent * pool) / 100;
	const votes =
		modifier > 0
			? Math.floor(exact) + modifier
			: modifier < 0
				? Math.ceil(exact) + modifier
				: Math.ceil(exact);
	return Math.min(Math.max(votes, 1), pool);
}
