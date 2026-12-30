/**
 * How one screen gives way to the next. Settings, Achievements and Sync are
 * pushed over Today from the right and leave the same way, as on any phone;
 * the review is a different mode, so it cross-fades in instead.
 */

export type ScreenMove = 'forward' | 'back' | 'fade';

/** How deep a screen sits under Today; null is the review, off to one side. */
function depth(path: string): number | null {
	if (path.startsWith('/session')) return null;
	if (path.startsWith('/account')) return 2;
	if (path.startsWith('/settings') || path.startsWith('/achievements')) return 1;
	return 0;
}

export function screenMove(from: string, to: string): ScreenMove {
	const a = depth(from);
	const b = depth(to);
	if (a === null || b === null || a === b) return 'fade';
	return b > a ? 'forward' : 'back';
}
