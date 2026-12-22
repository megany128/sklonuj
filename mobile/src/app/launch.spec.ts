import { describe, expect, it } from 'vitest';
import { AWAY_LONG_ENOUGH_MS, claimLaunch, opensOnCard } from './launch';

describe('launch', () => {
	it('is claimed once', () => {
		expect(claimLaunch()).toBe(true);
		expect(claimLaunch()).toBe(false);
	});

	it('opens on a card after a real absence, from Today, with the review still to do', () => {
		const away = { onToday: true, reviewedToday: false, awayMs: AWAY_LONG_ENOUGH_MS };
		expect(opensOnCard(away)).toBe(true);
		expect(opensOnCard({ ...away, awayMs: 20_000 })).toBe(false);
		expect(opensOnCard({ ...away, reviewedToday: true })).toBe(false);
		expect(opensOnCard({ ...away, onToday: false })).toBe(false);
	});
});
