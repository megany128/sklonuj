import { describe, expect, it } from 'vitest';
import {
	milestoneTitle,
	milestoneToCelebrate,
	milestonesReached,
	nextMilestone
} from './milestones';

describe('streak milestones', () => {
	it('names the next milestone above the streak', () => {
		expect(nextMilestone(0)).toBe(3);
		expect(nextMilestone(3)).toBe(7);
		expect(nextMilestone(29)).toBe(30);
		expect(nextMilestone(365)).toBeNull();
	});

	it('lists every milestone a streak has passed', () => {
		expect(milestonesReached(2)).toEqual([]);
		expect(milestonesReached(14)).toEqual([3, 7, 14]);
	});

	it('celebrates a milestone once', () => {
		expect(milestoneToCelebrate(7, [3])).toBe(7);
		expect(milestoneToCelebrate(8, [3, 7])).toBeNull();
		expect(milestoneToCelebrate(2, [])).toBeNull();
	});

	it('celebrates only the highest when a synced streak jumps past several', () => {
		expect(milestoneToCelebrate(40, [])).toBe(30);
	});

	it('has a title for every milestone and a fallback', () => {
		expect(milestoneTitle(7)).toBe('A full week');
		expect(milestoneTitle(8)).toBe('8 days');
	});
});
