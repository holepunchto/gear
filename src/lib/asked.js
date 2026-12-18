export function askedFor(link = '') {
	const at = link.indexOf('?');
	if (at === -1) return { url: link, at: '' };

	const url = link.slice(0, at);
	const query = link.slice(at + 1);

	const change = /^\/change\/(\d+)$/.exec(query);
	if (change) return { url, at: '/change/' + change[1] };

	const cr = /^\/cr\/(.+)$/.exec(query);
	if (cr) {
		const ref = cr[1]
			.split('/')
			.map((part) => decodeURIComponent(part))
			.join('/');
		return { url, at: '/change?cr=' + encodeURIComponent(ref) };
	}

	return { url: link, at: '' };
}
