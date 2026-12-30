import { describe, it, expect } from 'vitest';
import type { Progress } from '../types';
import { pickPronounDeckQuestion, pronounContext } from './pronoun-deck';
import { loadPronounTemplates } from './pronoun-drill';
import { templatesForFocus } from './focus';

const progress: Progress = {
	level: 'B1',
	caseScores: {},
	paradigmScores: {},
	lemmaScores: {},
	cellSchedule: {},
	lastSession: '',
	longestStreak: 0
};

const pick = (over: Partial<Parameters<typeof pickPronounDeckQuestion>[0]> = {}) =>
	pickPronounDeckQuestion({
		cases: ['acc', 'dat', 'gen', 'loc', 'ins'],
		numbers: ['sg', 'pl'],
		difficulties: ['A1', 'A2', 'B1'],
		progress,
		recentTemplateIds: [],
		...over
	});

describe('pronouns deck', () => {
	it('owns every pronoun sentence, each with or without a preposition', () => {
		const templates = loadPronounTemplates();
		expect(templatesForFocus(templates, 'pronouns')).toHaveLength(templates.length);
		for (const t of templates) expect(pronounContext(t), t.id).not.toBeNull();
	});

	it('asks a sentence with the blank on the pronoun', () => {
		for (let i = 0; i < 40; i++) {
			const q = pick();
			expect(q?.drillType).toBe('sentence_fill_in');
			expect(q?.wordCategory).toBe('pronoun');
			expect(q?.template.template).toContain('___');
			expect(q?.template.topics).toEqual(['pronouns']);
		}
	});

	it('keeps to the cases, numbers and level it is given', () => {
		for (let i = 0; i < 40; i++) {
			const q = pick({ cases: ['acc'], numbers: ['sg'], difficulties: ['A1'] });
			expect(q?.case).toBe('acc');
			expect(q?.number).toBe('sg');
			expect(q?.template.difficulty).toBe('A1');
		}
		// The locative sentences are B1.
		expect(pick({ cases: ['loc'], difficulties: ['A1', 'A2'] })).toBeNull();
	});

	it('wants the short form alone and the n- form after a preposition', () => {
		const on = (context: 'prep' | 'bare') =>
			pick({
				cases: ['acc'],
				templateFilter: (t) => pronounContext(t) === context && t.requiredPronoun === 'on'
			});
		for (let i = 0; i < 10; i++) {
			const bare = on('bare');
			expect(bare?.correctAnswer).toBe('ho');
			expect(bare?.acceptedAnswers).not.toContain('něj');
			const prep = on('prep');
			expect(prep?.correctAnswer).toBe('něj');
			expect(prep?.acceptedAnswers).not.toContain('ho');
		}
	});

	it('asks a sentence seen lately last', () => {
		const only = loadPronounTemplates().filter(
			(t) => t.requiredCase === 'ins' && t.number === 'pl'
		);
		expect(only.length).toBeGreaterThan(2);
		const recent = only.slice(1).map((t) => t.id);
		for (let i = 0; i < 10; i++) {
			const q = pick({ cases: ['ins'], numbers: ['pl'], recentTemplateIds: recent });
			expect(q?.template.id).toBe(only[0].id);
		}
	});
});
