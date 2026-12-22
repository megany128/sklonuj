import type { ClientInit } from '@sveltejs/kit';
import { restoreStorage } from '$mobile/persist';

/**
 * Runs once before any screen loads, so progress that iOS dropped from
 * localStorage is back before the engine's stores read it.
 */
export const init: ClientInit = async () => {
	await restoreStorage();
};
