import { describe, expect, it } from 'vitest';
import {
	DEFAULT_DAILY_LIMIT,
	applyDailyLimit,
	countSendsInWindow,
	dateDaysAgo,
	isRecentlyActive,
	isSummaryDue,
	latestOpenSlot,
	openSlotWeekdays,
	parseDailyLimit
} from './schedule';

// 2026-12-28 is a Monday (UTC weekday 1).
const utc = (iso: string): Date => new Date(`${iso}:00Z`);
const MONDAY_14 = { reminderDays: [1], reminderHourUtc: 14, createdAt: utc('2026-03-01T00:00') };
const EVERY_DAY_14 = {
	reminderDays: [0, 1, 2, 3, 4, 5, 6],
	reminderHourUtc: 14,
	createdAt: utc('2026-03-01T00:00')
};

describe('latestOpenSlot', () => {
	it('has no slot before the hour on the scheduled day', () => {
		expect(latestOpenSlot([1], 14, utc('2026-12-28T13:59'))).toBeNull();
	});

	it('opens the slot at the scheduled hour', () => {
		expect(latestOpenSlot([1], 14, utc('2026-12-28T14:00'))).toEqual(utc('2026-12-28T14:00'));
	});

	it('keeps the slot open for the two days after', () => {
		expect(latestOpenSlot([1], 14, utc('2026-12-30T23:30'))).toEqual(utc('2026-12-28T14:00'));
		expect(latestOpenSlot([1], 14, utc('2026-12-31T00:00'))).toBeNull();
	});

	it('picks the newest slot that has started when several days are chosen', () => {
		expect(latestOpenSlot([1, 2], 14, utc('2026-12-29T09:00'))).toEqual(utc('2026-12-28T14:00'));
		expect(latestOpenSlot([1, 2], 14, utc('2026-12-29T15:00'))).toEqual(utc('2026-12-29T14:00'));
	});

	it('looks back across a month and year boundary', () => {
		// 2026-12-31 is a Thursday (4); 2027-01-02 a Saturday.
		expect(latestOpenSlot([4], 22, utc('2027-01-02T03:00'))).toEqual(utc('2026-12-31T22:00'));
	});
});

describe('openSlotWeekdays', () => {
	it('lists today and the two days before, wrapping past Sunday', () => {
		expect(openSlotWeekdays(utc('2026-12-28T10:00'))).toEqual([1, 0, 6]);
	});
});

describe('isSummaryDue', () => {
	it('is due for a user who was never sent one, once the slot opens', () => {
		const schedule = { ...MONDAY_14, lastSentAt: null };
		expect(isSummaryDue(schedule, utc('2026-12-28T13:00'))).toBe(false);
		expect(isSummaryDue(schedule, utc('2026-12-28T20:31'))).toBe(true);
	});

	it('is due again a week after the last send', () => {
		const schedule = { ...MONDAY_14, lastSentAt: utc('2026-12-21T18:31') };
		expect(isSummaryDue(schedule, utc('2026-12-28T14:05'))).toBe(true);
	});

	it('does not send the same slot twice during the catch-up days', () => {
		const schedule = { ...MONDAY_14, lastSentAt: utc('2026-12-28T20:31') };
		expect(isSummaryDue(schedule, utc('2026-12-28T22:00'))).toBe(false);
		expect(isSummaryDue(schedule, utc('2026-12-29T18:00'))).toBe(false);
		expect(isSummaryDue(schedule, utc('2026-12-30T18:00'))).toBe(false);
	});

	it('catches up on a later day when the slot was missed or held', () => {
		const schedule = { ...MONDAY_14, lastSentAt: utc('2026-12-21T14:05') };
		expect(isSummaryDue(schedule, utc('2026-12-29T03:00'))).toBe(true);
		expect(isSummaryDue(schedule, utc('2026-12-31T03:00'))).toBe(false);
	});

	it('does not catch up on a slot from before the account existed', () => {
		const signedUpTuesday = { ...MONDAY_14, lastSentAt: null, createdAt: utc('2026-12-29T09:00') };
		expect(isSummaryDue(signedUpTuesday, utc('2026-12-29T12:00'))).toBe(false);
		expect(isSummaryDue(signedUpTuesday, utc('2027-01-04T14:05'))).toBe(true);
	});

	it('sends an every-day schedule on consecutive days', () => {
		const schedule = { ...EVERY_DAY_14, lastSentAt: utc('2026-12-27T14:05') };
		expect(isSummaryDue(schedule, utc('2026-12-28T14:05'))).toBe(true);
	});

	it('waits out the cooldown after a late send', () => {
		const schedule = { ...EVERY_DAY_14, lastSentAt: utc('2026-12-27T20:31') };
		expect(isSummaryDue(schedule, utc('2026-12-28T14:05'))).toBe(false);
		expect(isSummaryDue(schedule, utc('2026-12-28T17:00'))).toBe(true);
	});
});

describe('isRecentlyActive', () => {
	const now = utc('2026-12-28T20:00');

	it('keeps a user who practised inside the last 28 days', () => {
		expect(isRecentlyActive('2026-12-27', null, now)).toBe(true);
		expect(isRecentlyActive(dateDaysAgo(now, 28), null, now)).toBe(true);
	});

	it('drops a user whose last practice is older, or who never practised', () => {
		expect(isRecentlyActive(dateDaysAgo(now, 29), utc('2026-03-01T00:00'), now)).toBe(false);
		expect(isRecentlyActive(null, utc('2026-03-01T00:00'), now)).toBe(false);
		expect(isRecentlyActive(null, null, now)).toBe(false);
	});

	it('keeps a new account that has not practised yet', () => {
		expect(isRecentlyActive(null, utc('2026-12-20T09:00'), now)).toBe(true);
	});
});

describe('applyDailyLimit', () => {
	const candidates = [
		{ id: 'new', lastPracticeDate: null },
		{ id: 'b', lastPracticeDate: '2026-12-20' },
		{ id: 'a', lastPracticeDate: '2026-12-27' },
		{ id: 'c', lastPracticeDate: '2026-12-20' }
	];

	it('sends to everyone when there is room', () => {
		const { send, held } = applyDailyLimit(candidates, 60, 0);
		expect(send.map((c) => c.id)).toEqual(['a', 'b', 'c', 'new']);
		expect(held).toEqual([]);
	});

	it('holds the least recently active once the limit is reached', () => {
		const { send, held } = applyDailyLimit(candidates, 60, 58);
		expect(send.map((c) => c.id)).toEqual(['a', 'b']);
		expect(held.map((c) => c.id)).toEqual(['c', 'new']);
	});

	it('sends nothing when the last 24 hours already used the limit', () => {
		expect(applyDailyLimit(candidates, 60, 225).send).toEqual([]);
		expect(applyDailyLimit(candidates, 0, 0).held).toHaveLength(4);
	});
});

describe('countSendsInWindow', () => {
	const now = utc('2026-12-29T15:00');

	it('counts one send per stamp for single-day schedules', () => {
		const recent = [
			{ sentAt: utc('2026-12-28T20:31'), reminderDayCount: 1 },
			{ sentAt: utc('2026-12-29T14:05'), reminderDayCount: 1 }
		];
		expect(countSendsInWindow(recent, now)).toBe(2);
	});

	it('counts a fresh stamp of a multi-day user twice: it may have replaced one still in the window', () => {
		// Sent Monday 18:00 and again Tuesday 14:05; only the second stamp is left.
		expect(
			countSendsInWindow([{ sentAt: utc('2026-12-29T14:05'), reminderDayCount: 7 }], now)
		).toBe(2);
	});

	it('counts an older stamp of a multi-day user once: an earlier send has left the window', () => {
		expect(
			countSendsInWindow([{ sentAt: utc('2026-12-29T10:00'), reminderDayCount: 7 }], now)
		).toBe(1);
	});
});

describe('parseDailyLimit', () => {
	it('falls back to the default when unset or not a whole number', () => {
		expect(parseDailyLimit(undefined)).toBe(DEFAULT_DAILY_LIMIT);
		expect(parseDailyLimit('')).toBe(DEFAULT_DAILY_LIMIT);
		expect(parseDailyLimit('-5')).toBe(DEFAULT_DAILY_LIMIT);
		expect(parseDailyLimit('lots')).toBe(DEFAULT_DAILY_LIMIT);
	});

	it('reads a configured limit, including 0', () => {
		expect(parseDailyLimit('500')).toBe(500);
		expect(parseDailyLimit(' 0 ')).toBe(0);
	});
});
