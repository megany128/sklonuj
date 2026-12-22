import { describe, expect, it } from 'vitest';
import { iconBadgeCount } from './icon-badge';

describe('iconBadgeCount', () => {
	it('shows what is due to someone with reminders on who has not reviewed', () => {
		expect(iconBadgeCount({ remindersOn: true, practisedToday: false, due: 12 })).toBe(12);
	});

	it('clears once today is done', () => {
		expect(iconBadgeCount({ remindersOn: true, practisedToday: true, due: 12 })).toBe(0);
	});

	it('stays off for someone who did not ask for reminders', () => {
		expect(iconBadgeCount({ remindersOn: false, practisedToday: false, due: 12 })).toBe(0);
	});
});
