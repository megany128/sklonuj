import { describe, expect, it } from 'vitest';
import { REMINDER_DAY_OFFSETS, planReminders } from './reminders';
import { localDate } from './days';

const base = {
	time: '19:00',
	practisedToday: false,
	dueCountAt: () => 0,
	streakDays: 0
};

describe('planReminders', () => {
	it('starts today when the time is still ahead and today is unpractised', () => {
		const plan = planReminders({ ...base, now: new Date(2026, 11, 22, 9, 0) });
		expect(plan).toHaveLength(REMINDER_DAY_OFFSETS.length);
		expect(localDate(plan[0].at)).toBe('2026-12-22');
		expect(plan[0].at.getHours()).toBe(19);
		expect(plan[0].at.getMinutes()).toBe(0);
	});

	it('starts tomorrow once today has been practised', () => {
		const plan = planReminders({
			...base,
			now: new Date(2026, 11, 22, 9, 0),
			practisedToday: true
		});
		expect(localDate(plan[0].at)).toBe('2026-12-23');
	});

	it('starts tomorrow when the time has passed or is moments away', () => {
		expect(localDate(planReminders({ ...base, now: new Date(2026, 11, 22, 21, 0) })[0].at)).toBe(
			'2026-12-23'
		);
		expect(localDate(planReminders({ ...base, now: new Date(2026, 11, 22, 18, 59) })[0].at)).toBe(
			'2026-12-23'
		);
	});

	it('thins out and then stops: daily, then day 4 and day 7 after the first', () => {
		const plan = planReminders({ ...base, now: new Date(2026, 11, 22, 9, 0) });
		expect(plan.map((r) => localDate(r.at))).toEqual([
			'2026-12-22',
			'2026-12-23',
			'2026-12-24',
			'2026-12-26',
			'2026-12-29'
		]);
		expect(new Set(plan.map((r) => r.id)).size).toBe(plan.length);
	});

	it('names how many endings are due at the moment each reminder fires', () => {
		const firstAt = new Date(2026, 11, 22, 19, 0).getTime();
		const plan = planReminders({
			...base,
			now: new Date(2026, 11, 22, 9, 0),
			dueCountAt: (at) => (at === firstAt ? 1 : at > firstAt + 3 * 86_400_000 ? 0 : 12)
		});
		expect(plan[0].title).toBe('1 ending is ready to review');
		expect(plan[1].title).toBe('12 endings are ready to review');
		expect(plan[4].title).toBe('A few minutes of Czech?');
	});

	it('mentions the streak only on the reminder that can still save it', () => {
		const keeping = planReminders({
			...base,
			now: new Date(2026, 11, 22, 9, 0),
			streakDays: 6
		});
		expect(keeping[0].body).toContain('6-day streak');
		expect(keeping[1].body).not.toContain('streak');

		// Unpractised today and too late for today's reminder: by tomorrow
		// evening the streak is already gone, so it is not promised.
		const tooLate = planReminders({
			...base,
			now: new Date(2026, 11, 22, 21, 0),
			streakDays: 6
		});
		expect(tooLate[0].body).not.toContain('streak');
	});
});
