import { describe, expect, it } from 'vitest';
import { lastSevenDays, liveStreak, localDate, parseDayLogs, pruneDayLogs } from './days';

describe('liveStreak', () => {
	const stored = { currentStreak: 5, lastPracticeDate: '2026-12-21' };

	it('keeps the streak on the day of practice and the day after', () => {
		expect(liveStreak(stored, '2026-12-21')).toBe(5);
		expect(liveStreak(stored, '2026-12-22')).toBe(5);
	});

	it('reads a streak as broken once a whole day was missed', () => {
		expect(liveStreak(stored, '2026-12-23')).toBe(0);
	});

	it('crosses a month boundary', () => {
		expect(liveStreak({ currentStreak: 2, lastPracticeDate: '2026-11-30' }, '2026-12-01')).toBe(2);
	});
});

describe('lastSevenDays', () => {
	it('ends on today and marks the days practised', () => {
		const now = new Date(2026, 11, 22, 9);
		const week = lastSevenDays(
			{
				'2026-12-22': { answered: 4, correct: 3, sessions: 0 },
				'2026-12-20': { answered: 10, correct: 9, sessions: 1 },
				'2026-12-19': { answered: 0, correct: 0, sessions: 0 }
			},
			now
		);
		expect(week.map((d) => d.date)).toEqual([
			'2026-12-16',
			'2026-12-17',
			'2026-12-18',
			'2026-12-19',
			'2026-12-20',
			'2026-12-21',
			'2026-12-22'
		]);
		expect(week.filter((d) => d.practised).map((d) => d.date)).toEqual([
			'2026-12-20',
			'2026-12-22'
		]);
		expect(week.filter((d) => d.today).map((d) => d.date)).toEqual(['2026-12-22']);
	});
});

describe('day log storage', () => {
	it('keeps well-formed days and drops the rest', () => {
		expect(
			parseDayLogs({
				'2026-12-22': { answered: 4, correct: 3, sessions: 1 },
				'not-a-date': { answered: 1, correct: 1, sessions: 0 },
				'2026-12-21': { answered: 'many' }
			})
		).toEqual({ '2026-12-22': { answered: 4, correct: 3, sessions: 1 } });
		expect(parseDayLogs('nonsense')).toEqual({});
	});

	it('prunes days older than the window', () => {
		const log = { answered: 1, correct: 1, sessions: 0 };
		const kept = pruneDayLogs(
			{ '2026-12-22': log, '2026-12-01': log, '2026-09-01': log },
			'2026-12-22',
			30
		);
		expect(Object.keys(kept).sort()).toEqual(['2026-12-01', '2026-12-22']);
	});

	it('writes a local calendar date', () => {
		expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
	});
});
