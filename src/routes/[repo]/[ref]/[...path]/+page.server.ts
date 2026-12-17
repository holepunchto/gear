import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import {
	openRepo,
	openDrive,
	listTree,
	findReadme,
	getFileMeta,
	getFileMetaAt,
	getFileHistory,
	attachCommitsToTree,
	openFor
} from '$lib/server/repo';
import { parseCommitMessage } from '$lib/server/commit-parse';

/** Max bytes we'll render inline. Above this, show a "too large" placeholder. */
const FILE_PREVIEW_MAX = 1_000_000; // 1 MB
/** Max README we'll render under a tree. Smaller than a file view on purpose. */
const README_PREVIEW_MAX = 500_000;
/** Heuristic: if we see a null byte in the first N bytes, treat as binary. */
const BINARY_SNIFF_BYTES = 8000;

function isProbablyBinary(buf: Uint8Array) {
	const len = Math.min(buf.length, BINARY_SNIFF_BYTES);
	for (let i = 0; i < len; i++) {
		if (buf[i] === 0) return true;
	}
	return false;
}

export const load: PageServerLoad = async ({ params, locals, parent }) => {
	const remote = await openFor(locals, params.repo);
	if (!remote) throw error(404, 'Repository not found');

	const drive = await openDrive(remote, params.ref);
	if (!drive) throw error(404, `Ref '${params.ref}' not found`);

	const rawPath = params.path ?? '';
	const cleanPath = rawPath.replace(/^\/+|\/+$/g, '');
	const folder = cleanPath === '' ? '/' : '/' + cleanPath;

	// Resolve: is this path a file entry?
	const fullPath = folder;
	const entry = folder === '/' ? null : await drive.entry(fullPath);

	if (entry) {
		const size = entry.value.blob.byteLength;
		const parentFolder = folder.includes('/')
			? folder.slice(0, folder.lastIndexOf('/')) || '/'
			: '/';
		const name = folder.slice(folder.lastIndexOf('/') + 1);

		// Last commit that touched this file — for the strip above the content.
		let commit = null;
		const meta = await getFileMetaAt(remote, params.ref, fullPath);
		if (meta) {
			commit = {
				oid: meta.commitOid,
				author: meta.author,
				message: parseCommitMessage(meta.message),
				timestamp: meta.timestamp
			};
		}
		// No row (tag refs are never file-indexed) or a row from before
		// attribution existed — resolve it with a bounded walk from the ref
		// tip, the same one the History view does.
		if (!commit?.oid) {
			const { repo } = await parent();
			const tip = repo.refCommit?.oid;
			if (tip) {
				const { commits } = await getFileHistory(remote, tip, cleanPath, 1);
				const c = commits[0];
				if (c) {
					commit = {
						oid: c.oid,
						author: c.author,
						message: parseCommitMessage(c.message),
						timestamp: c.timestamp
					};
				}
			}
		}

		if (size > FILE_PREVIEW_MAX) {
			return {
				kind: 'file-large' as const,
				ref: params.ref,
				path: cleanPath,
				parentFolder,
				name,
				size,
				commit
			};
		}

		const buf = await drive.get(fullPath);
		if (!buf) throw error(404, 'File content unavailable');

		if (isProbablyBinary(buf)) {
			return {
				kind: 'file-binary' as const,
				ref: params.ref,
				path: cleanPath,
				parentFolder,
				name,
				size,
				commit
			};
		}

		return {
			kind: 'file' as const,
			ref: params.ref,
			path: cleanPath,
			parentFolder,
			name,
			size,
			commit,
			content: buf.toString('utf8')
		};
	}

	// Otherwise: render as tree (folder or repo root)
	const items = await listTree(drive, folder);
	const readme = folder === '/' ? await findReadme(drive, items, folder, README_PREVIEW_MAX) : null;

	// Attach last-commit metadata to each tree row. The branch key in
	// @gip/files is the ref the commit was pushed under — for branches we
	// pass the ref name through; tags use a 'tags/<name>' prefix in the
	// store, and we can support that later when the UI shows trees for tags.
	// File rows are indexed per branch only, so at a commit there is no cheap,
	// correct attribution: show none.
	const { repo } = await parent();
	const fileMeta = repo.ref?.kind === 'commit' ? new Map() : await getFileMeta(remote, params.ref);
	const itemsWithCommits = attachCommitsToTree(items, fileMeta, folder);

	return {
		kind: 'tree' as const,
		ref: params.ref,
		path: cleanPath,
		folder,
		items: itemsWithCommits,
		readme
	};
};
