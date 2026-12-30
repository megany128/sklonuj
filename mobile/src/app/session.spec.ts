import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import type { Difficulty, DrillQuestion, Progress } from '$lib/types';
import { progress } from '$lib/engine/progress';
import {
	MAX_REASKS,
	SESSION_LENGTH,
	cellAccepted,
	createSession,
	levelRules,
	numbersFor,
	parseCell,
	planSlots
} from './session';

const empty: Progress = {
	level: 'A1',
	caseScores: {},
	paradigmScores: {},
	lemmaScores: {},
	cellSchedule: {},
	lastSession: '',
	longestStreak: 0
};

/** A deterministic stand-in for Math.random. */
function seeded(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 1664525 + 1013904223) % 4294967296;
		return s / 4294967296;
	};
}

describe('levelRules', () => {
	it('reads cases and plural gating from the shared curriculum', () => {
		expect(levelRules('A1')).toMatchObject({
			cases: ['nom', 'acc', 'gen', 'loc'],
			difficulties: ['A1'],
			plural: 'none'
		});
		expect(levelRules('A2').plural).toBe('after_singular');
		expect(levelRules('B1').plural).toBe('all');
		expect(levelRules('B2').cases).toHaveLength(7);
	});
});

describe('numbersFor', () => {
	it('opens a plural at A2 only once the singular is at 60%', () => {
		const rules = levelRules('A2');
		expect(numbersFor(rules, 'acc', empty)).toEqual(['sg']);
		const weak = { ...empty, caseScores: { acc_sg: { attempts: 10, correct: 5 } } };
		expect(numbersFor(rules, 'acc', weak)).toEqual(['sg']);
		const ready = { ...empty, caseScores: { acc_sg: { attempts: 10, correct: 6 } } };
		expect(numbersFor(rules, 'acc', ready)).toEqual(['sg', 'pl']);
	});

	it('never opens plurals at A1 and always does at B1', () => {
		expect(numbersFor(levelRules('A1'), 'acc', empty)).toEqual(['sg']);
		expect(numbersFor(levelRules('B1'), 'acc', empty)).toEqual(['sg', 'pl']);
	});
});

describe('parseCell and cellAccepted', () => {
	it('reads noun and recognition cells and refuses the rest', () => {
		expect(parseCell('n:žena:acc:sg')).toEqual({
			kind: 'production',
			paradigm: 'žena',
			case_: 'acc',
			number_: 'sg'
		});
		expect(parseCell('c:gen:pl')).toMatchObject({ kind: 'recognition', case_: 'gen' });
		expect(parseCell('a:hard:f:acc:sg')).toBeNull();
		expect(parseCell('p:já:dat:sg')).toBeNull();
		expect(parseCell('n:nonsense:acc:sg')).toBeNull();
		expect(parseCell('n')).toBeNull();
	});

	it('accepts only cells the level can ask', () => {
		const accepts = cellAccepted(levelRules('A1'), empty);
		expect(accepts('n:žena:acc:sg')).toBe(true);
		expect(accepts('n:žena:dat:sg')).toBe(false);
		expect(accepts('n:žena:acc:pl')).toBe(false);
		expect(accepts('a:hard:f:acc:sg')).toBe(false);
	});
});

describe('planSlots', () => {
	it('gives due endings at most 70% of a review, the most overdue first', () => {
		const due = Array.from({ length: 20 }, (_, i) => `n:žena:acc:sg#${i}`);
		const slots = planSlots(due, 10, seeded(1));
		expect(slots).toHaveLength(10);
		const dueKeys = slots.flatMap((s) => (s.kind === 'due' ? [s.cellKey] : []));
		expect(dueKeys.sort()).toEqual(due.slice(0, 7).sort());
	});

	it('fills a review with new ground when little is due', () => {
		const slots = planSlots(['n:žena:acc:sg'], 10, seeded(2));
		expect(slots.filter((s) => s.kind === 'due')).toHaveLength(1);
		expect(slots.filter((s) => s.kind === 'fresh')).toHaveLength(9);
	});
});

describe('createSession', () => {
	function run(answer: (q: DrillQuestion) => boolean, seed: number): DrillQuestion[] {
		const session = createSession(SESSION_LENGTH, Date.now(), seeded(seed));
		const asked: DrillQuestion[] = [];
		for (let guard = 0; guard < 100; guard++) {
			const next = session.next();
			if (next === null) break;
			asked.push(next.question);
			session.record({
				question: next.question,
				userAnswer: '',
				correct: answer(next.question),
				nearMiss: false,
				retry: next.retry
			});
		}
		expect(session.done).toBe(SESSION_LENGTH);
		return asked;
	}

	it('asks exactly the promised number of questions when all are right', () => {
		const levels: Difficulty[] = ['A1', 'A2', 'B1', 'B2'];
		for (const level of levels) {
			progress.set({ ...empty, level });
			const asked = run(() => true, 7);
			expect(asked).toHaveLength(SESSION_LENGTH);
			const rules = levelRules(level);
			for (const q of asked) {
				expect(rules.cases).toContain(q.case);
				expect(rules.difficulties).toContain(q.word.difficulty);
				expect(q.correctAnswer).not.toBe('');
				if (rules.plural === 'none') expect(q.number).toBe('sg');
			}
		}
		progress.set({ ...empty });
	});

	it('re-asks a bounded number of misses, each once, then ends', () => {
		progress.set({ ...empty, level: 'A2' });
		const asked = run(() => false, 11);
		expect(asked).toHaveLength(SESSION_LENGTH + MAX_REASKS);
		progress.set({ ...empty });
	});

	it('leads with endings that are due', () => {
		const long = Date.now() - 40 * 24 * 60 * 60 * 1000;
		progress.set({
			...empty,
			level: 'A1',
			cellSchedule: {
				'n:žena:acc:sg': { last: long, box: 1, streak: 1 },
				'n:hrad:gen:sg': { last: long, box: 1, streak: 1 },
				'n:město:loc:sg': { last: long, box: 1, streak: 1 }
			}
		});
		const asked = run(() => true, 3);
		const hit = (paradigm: string, case_: string): boolean =>
			asked.some(
				(q) =>
					q.word.paradigm === paradigm && q.case === case_ && q.drillType !== 'case_identification'
			);
		expect(hit('žena', 'acc')).toBe(true);
		expect(hit('hrad', 'gen')).toBe(true);
		expect(hit('město', 'loc')).toBe(true);
		expect(get(progress).level).toBe('A1');
		progress.set({ ...empty });
	});
});
