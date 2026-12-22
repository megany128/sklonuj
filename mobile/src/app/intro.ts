/**
 * Whether the Sync screen was opened from the welcome card. Someone who signs
 * in from there goes straight back to the cards instead of staying on Sync.
 * The review screen clears it whenever it opens.
 */
let fromIntro = false;

export function signInFromIntro(value: boolean): void {
	fromIntro = value;
}

export function cameFromIntro(): boolean {
	return fromIntro;
}
