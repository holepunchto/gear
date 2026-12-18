// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			db: import('$lib/server/gip').GipDB;
			users: import('$lib/server/users/service.js').default | null;
			usersReady?: () => Promise<import('$lib/server/users/service.js').default | null>;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
