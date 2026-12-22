/**
 * Day-streak milestones. Close together at the start, when a habit is most
 * likely to break, and far apart once it has formed.
 */
export const STREAK_MILESTONES: readonly number[] = [3, 7, 14, 30, 50, 100, 365];

const TITLES: Record<number, string> = {
	3: 'Three in a row',
	7: 'A full week',
	14: 'Two weeks',
	30: 'A whole month',
	50: 'Fifty days',
	100: 'A hundred days',
	365: 'A year of Czech'
};

export function milestoneTitle(days: number): string {
	return TITLES[days] ?? `${days} days`;
}

/** The next milestone above `days`, or null past the last one. */
export function nextMilestone(days: number): number | null {
	return STREAK_MILESTONES.find((m) => m > days) ?? null;
}

/** Every milestone a streak of `longest` days has passed. */
export function milestonesReached(longest: number): number[] {
	return STREAK_MILESTONES.filter((m) => m <= longest);
}

/**
 * The milestone to celebrate now: the highest one the streak has reached that
 * has not been celebrated yet. A streak restored from an account can jump
 * past several at once; only the top one gets the moment.
 */
export function milestoneToCelebrate(days: number, seen: readonly number[]): number | null {
	const reached = milestonesReached(days).filter((m) => !seen.includes(m));
	return reached.length === 0 ? null : reached[reached.length - 1];
}
