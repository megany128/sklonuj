import { describe, expect, it } from 'vitest';
import {
	calendarDayDiff,
	formatDueDateTime,
	formatDueTimeSuffix,
	isMidnightInZone,
	isoToInputValue,
	localInputToIso,
	parseDueDateFields,
	stampDueDateIso
} from './due-date';

describe('parseDueDateFields', () => {
	it('reads no wall-clock value as no due date, whatever the hidden field says', () => {
		expect(parseDueDateFields('', '')).toEqual({ ok: true, dueDate: null });
		expect(parseDueDateFields('2026-03-06T04:59:00.000Z', '  ')).toEqual({
			ok: true,
			dueDate: null
		});
	});

	it('uses the instant the browser computed', () => {
		// 23:59 typed in New York (UTC-5) is 04:59 the next day in UTC.
		expect(parseDueDateFields('2026-03-06T04:59:00.000Z', '2026-03-05T23:59')).toEqual({
			ok: true,
			dueDate: '2026-03-06T04:59:00.000Z'
		});
		// 08:00 typed in Kiritimati (UTC+14) is 18:00 the previous day in UTC.
		expect(parseDueDateFields('2026-03-04T18:00:00.000Z', '2026-03-05T08:00')).toEqual({
			ok: true,
			dueDate: '2026-03-04T18:00:00.000Z'
		});
	});

	it('falls back to reading the wall clock as UTC when the browser sent no instant', () => {
		expect(parseDueDateFields('', '2026-03-05T23:59')).toEqual({
			ok: true,
			dueDate: '2026-03-05T23:59:00.000Z'
		});
	});

	it('rejects an instant that cannot be that wall clock in any time zone', () => {
		expect(parseDueDateFields('2026-04-01T00:00:00.000Z', '2026-03-05T23:59')).toEqual({
			ok: false
		});
	});

	it('rejects malformed fields', () => {
		expect(parseDueDateFields('', 'tomorrow')).toEqual({ ok: false });
		expect(parseDueDateFields('', '2026-13-45T99:99')).toEqual({ ok: false });
		expect(parseDueDateFields('2026-03-06 04:59', '2026-03-05T23:59')).toEqual({ ok: false });
		expect(parseDueDateFields('2026-03-06T04:59:00-05:00', '2026-03-05T23:59')).toEqual({
			ok: false
		});
	});
});

describe('browser-side conversion', () => {
	it('round-trips a wall-clock value through an instant in the local zone', () => {
		const iso = localInputToIso('2026-03-05T23:59');
		expect(iso).not.toBeNull();
		expect(isoToInputValue(iso ?? '', 'local')).toBe('2026-03-05T23:59');
	});

	it('returns null for empty or malformed input', () => {
		expect(localInputToIso('')).toBeNull();
		expect(localInputToIso('2026-03-05')).toBeNull();
		expect(localInputToIso('not a date')).toBeNull();
	});

	it('formats a stored instant as a UTC wall clock for server rendering', () => {
		expect(isoToInputValue('2026-03-06T04:59:00.000Z', 'utc')).toBe('2026-03-06T04:59');
		expect(isoToInputValue('garbage', 'utc')).toBe('');
	});

	it('stamps the hidden field from the visible one at submit time', () => {
		const filled = new FormData();
		filled.set('due_date', '2026-03-05T23:59');
		filled.set('due_date_iso', 'stale');
		stampDueDateIso(filled);
		expect(filled.get('due_date_iso')).toBe(localInputToIso('2026-03-05T23:59'));

		const empty = new FormData();
		empty.set('due_date', '');
		empty.set('due_date_iso', '2026-03-06T04:59:00.000Z');
		stampDueDateIso(empty);
		expect(empty.get('due_date_iso')).toBe('');
	});
});

describe('display in a time zone', () => {
	const due = new Date('2026-03-06T04:59:00.000Z');
	// Newer ICU data puts a narrow no-break space before AM/PM.
	const plain = (text: string) => text.replace(/\u202f/g, ' ');

	it('shows the same instant on the viewer’s own calendar', () => {
		expect(plain(formatDueDateTime(due, 'America/New_York'))).toBe('Mar 5, 2026, 11:59 PM');
		expect(plain(formatDueDateTime(due, 'UTC'))).toBe('Mar 6, 2026, 4:59 AM');
		expect(plain(formatDueDateTime(due, 'Europe/Prague'))).toBe('Mar 6, 2026, 5:59 AM');
	});

	it('counts calendar days in the viewer’s zone', () => {
		const now = new Date('2026-03-05T20:00:00.000Z');
		// 3 PM on the 5th in New York, due 11:59 PM the same day.
		expect(calendarDayDiff(due, now, 'America/New_York')).toBe(0);
		// 8 PM on the 5th in UTC, due 4:59 AM on the 6th.
		expect(calendarDayDiff(due, now, 'UTC')).toBe(1);
		expect(calendarDayDiff(new Date('2026-03-01T12:00:00.000Z'), now, 'UTC')).toBe(-4);
	});

	it('leaves the time off a date-only (midnight) due date in that zone only', () => {
		const midnightUtc = new Date('2026-03-06T00:00:00.000Z');
		expect(isMidnightInZone(midnightUtc, 'UTC')).toBe(true);
		expect(plain(formatDueTimeSuffix(midnightUtc, 'UTC'))).toBe('');
		expect(plain(formatDueDateTime(midnightUtc, 'UTC'))).toBe('Mar 6, 2026');
		expect(isMidnightInZone(midnightUtc, 'America/New_York')).toBe(false);
		expect(plain(formatDueTimeSuffix(midnightUtc, 'America/New_York'))).toBe(' at 7:00 PM');
	});

	it('falls back to UTC for an unknown zone name', () => {
		expect(plain(formatDueDateTime(due, 'Not/AZone'))).toBe('Mar 6, 2026, 4:59 AM');
		expect(calendarDayDiff(due, new Date('2026-03-06T01:00:00.000Z'), 'Not/AZone')).toBe(0);
	});
});
