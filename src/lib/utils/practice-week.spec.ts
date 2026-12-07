import { describe, expect, it } from 'vitest';
import { practiceDate, practiceWeek } from './practice-week';

const at = (iso: string): Date => new Date(iso);

describe('practiceDate', () => {
	it('keeps the small hours of UTC on the previous day', () => {
		expect(practiceDate(at('2026-12-07T00:53:00Z'))).toBe('2026-12-06');
		expect(practiceDate(at('2026-12-07T04:59:59Z'))).toBe('2026-12-06');
	});

	it('starts the day at 05:00 UTC', () => {
		expect(practiceDate(at('2026-12-07T05:00:00Z'))).toBe('2026-12-07');
		expect(practiceDate(at('2026-12-07T23:59:59Z'))).toBe('2026-12-07');
	});

	it('crosses a month and a year', () => {
		expect(practiceDate(at('2027-01-01T03:00:00Z'))).toBe('2026-12-31');
	});
});

describe('practiceWeek', () => {
	it('runs Monday to Sunday', () => {
		expect(practiceWeek(at('2026-12-09T12:00:00Z'))).toEqual({
			monday: '2026-12-07',
			sunday: '2026-12-13'
		});
	});

	it('does not turn over at Monday 00:00 UTC, while answers are still filed under Sunday', () => {
		// Sunday evening in the Americas: the practice day is still Sunday.
		expect(practiceWeek(at('2026-12-07T00:53:00Z'))).toEqual({
			monday: '2026-11-30',
			sunday: '2026-12-06'
		});
		expect(practiceWeek(at('2026-12-07T04:59:59Z')).monday).toBe('2026-11-30');
	});

	it('turns over at Monday 05:00 UTC, with the practice day', () => {
		expect(practiceWeek(at('2026-12-07T05:00:00Z'))).toEqual({
			monday: '2026-12-07',
			sunday: '2026-12-13'
		});
	});

	it('always contains the practice day it was asked about', () => {
		for (let h = 0; h < 24 * 21; h++) {
			const now = new Date(Date.UTC(2026, 11, 1, h));
			const { monday, sunday } = practiceWeek(now);
			const day = practiceDate(now);
			expect(monday <= day && day <= sunday).toBe(true);
			expect(new Date(`${monday}T00:00:00Z`).getUTCDay()).toBe(1);
		}
	});

	it('spans a year boundary', () => {
		expect(practiceWeek(at('2027-01-01T12:00:00Z'))).toEqual({
			monday: '2026-12-28',
			sunday: '2027-01-03'
		});
	});
});
