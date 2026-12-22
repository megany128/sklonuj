import { Preferences } from '@capacitor/preferences';
import { isNative } from './native';

/**
 * iOS may clear a web view's localStorage when the phone runs low on space,
 * and the engine keeps all progress there. Every `sklonuj*` key is therefore
 * mirrored into the app's native preferences and put back at launch if
 * localStorage has lost it. With no account, this copy is the only backup.
 */
const KEY_PREFIX = 'sklonuj';
const BACKUP_DELAY_MS = 1500;

function appKeys(): string[] {
	const keys: string[] = [];
	for (let i = 0; i < localStorage.length; i++) {
		const key = localStorage.key(i);
		if (key !== null && key.startsWith(KEY_PREFIX)) keys.push(key);
	}
	return keys;
}

/** Runs before the engine's stores load: refill any key localStorage lost. */
export async function restoreStorage(): Promise<void> {
	if (!isNative) return;
	try {
		const { keys } = await Preferences.keys();
		for (const key of keys) {
			if (!key.startsWith(KEY_PREFIX) || localStorage.getItem(key) !== null) continue;
			const { value } = await Preferences.get({ key });
			if (value !== null) localStorage.setItem(key, value);
		}
	} catch (e: unknown) {
		console.error('storage restore failed', e);
	}
}

export async function backupStorage(): Promise<void> {
	if (!isNative) return;
	try {
		const live = new Set(appKeys());
		for (const key of live) {
			const value = localStorage.getItem(key);
			if (value !== null) await Preferences.set({ key, value });
		}
		// A key the app removed on purpose (reset progress) must not come back.
		const { keys } = await Preferences.keys();
		for (const key of keys) {
			if (key.startsWith(KEY_PREFIX) && !live.has(key)) await Preferences.remove({ key });
		}
	} catch (e: unknown) {
		console.error('storage backup failed', e);
	}
}

let timer: ReturnType<typeof setTimeout> | null = null;

/** Back up shortly after a burst of answers rather than on every one. */
export function scheduleBackup(): void {
	if (!isNative) return;
	if (timer !== null) clearTimeout(timer);
	timer = setTimeout(() => {
		timer = null;
		void backupStorage();
	}, BACKUP_DELAY_MS);
}
