import { describe, expect, it } from 'vitest';
import type { Case, DrillQuestion, DrillResult } from '$lib/types';
import { ALL_CASES } from '$lib/types';
import { checkAnswer } from '$lib/engine/drill';
import { progress } from '$lib/engine/progress';
import { createSession } from './session';
import {
	acceptedForms,
	caseChoices,
	sentenceParts,
	targetForm,
	verdictFor,
	whyLines
} from './question-view';

/** A deterministic stand-in for Math.random. */
function seeded(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 1664525 + 1013904223) % 4294967296;
		return s / 4294967296;
	};
}

/** Real questions of every kind the app asks, from a few planned reviews. */
function sampleQuestions(): DrillQuestion[] {
	progress.update((p) => ({ ...p, level: 'B1' }));
	const questions: DrillQuestion[] = [];
	for (let seed = 1; seed <= 6; seed++) {
		const session = createSession(10, Date.now(), seeded(seed));
		for (let next = session.next(); next !== null; next = session.next()) {
			questions.push(next.question);
			session.record({
				question: next.question,
				userAnswer: next.question.correctAnswer,
				correct: true,
				nearMiss: false
			});
		}
	}
	return questions;
}

const questions = sampleQuestions();
const typedQuestions = questions.filter((q) => q.drillType !== 'case_identification');
const choiceQuestions = questions.filter((q) => q.drillType === 'case_identification');

function graded(q: DrillQuestion, answer: string): DrillResult {
	const result = checkAnswer(q, answer, 'B1');
	if (result === null) throw new Error(`no answer stored for ${q.word.lemma}`);
	return result;
}

describe('the sample', () => {
	it('covers typed and choice questions', () => {
		expect(typedQuestions.length).toBeGreaterThan(10);
		expect(choiceQuestions.length).toBeGreaterThan(2);
	});
});

describe('sentenceParts', () => {
	it('splits every sentence around exactly one blank', () => {
		for (const q of questions.filter((q) => q.drillType !== 'form_production')) {
			const { before, after } = sentenceParts(q);
			expect(`${before}${after}`).not.toContain('___');
			expect(before.length + after.length).toBeGreaterThan(0);
		}
	});
});

describe('acceptedForms', () => {
	it('accepts the form shown as the answer', () => {
		for (const q of typedQuestions) {
			expect(acceptedForms(q)).toContain(targetForm(q).toLowerCase());
		}
	});
});

describe('caseChoices', () => {
	it('offers the right case among at most three, in case order, the same every time', () => {
		for (const q of choiceQuestions) {
			const choices = caseChoices(q, ALL_CASES);
			expect(choices).toContain(q.case);
			expect(choices).toHaveLength(3);
			expect(new Set(choices).size).toBe(3);
			expect(choices).toEqual(
				[...choices].sort((a, b) => ALL_CASES.indexOf(a) - ALL_CASES.indexOf(b))
			);
			expect(caseChoices(q, ALL_CASES)).toEqual(choices);
		}
	});

	it('still offers the right case when the level does not list it', () => {
		const q = choiceQuestions[0];
		const others: Case[] = ALL_CASES.filter((c) => c !== q.case).slice(0, 1);
		expect(caseChoices(q, others)).toContain(q.case);
	});
});

describe('verdictFor', () => {
	it('calls a right answer correct, with nothing more to say', () => {
		const q = typedQuestions[0];
		expect(verdictFor(graded(q, q.correctAnswer.split('/')[0]))).toEqual({
			tone: 'correct',
			title: 'Correct',
			detail: null
		});
	});

	it('names a hint and a second try in the title', () => {
		const q = typedQuestions[0];
		const right = graded(q, q.correctAnswer.split('/')[0]);
		expect(verdictFor({ ...right, hinted: true }).title).toBe('Correct, with a hint');
		expect(verdictFor({ ...right, retry: true }).title).toBe('Got it this time');
	});

	it('treats a skip as a request for the answer, not a mistake', () => {
		const q = typedQuestions[0];
		const verdict = verdictFor({
			question: q,
			userAnswer: '',
			correct: false,
			nearMiss: false,
			skipped: true
		});
		expect(verdict.tone).toBe('skipped');
	});

	it('marks nonsense as wrong', () => {
		const verdict = verdictFor(graded(typedQuestions[0], 'xxqq'));
		expect(verdict.tone).toBe('wrong');
	});

	it('flags a missing accent as almost, whichever way it was graded', () => {
		const q = typedQuestions.find((candidate) => /[áčďéěíňóřšťúůýž]/.test(targetForm(candidate)));
		expect(q).toBeDefined();
		if (!q) return;
		const plain = targetForm(q)
			.normalize('NFD')
			.replace(/[\u0300-\u036f]/g, '');
		const result = graded(q, plain);
		expect(result.nearMiss).toBe(true);
		expect(verdictFor(result).tone).toBe('almost');
	});

	it('says which case was chosen and which it is', () => {
		const q = choiceQuestions[0];
		const wrong = ALL_CASES.find((c) => c !== q.case);
		expect(wrong).toBeDefined();
		if (!wrong) return;
		const verdict = verdictFor(graded(q, wrong));
		expect(verdict.tone).toBe('wrong');
		expect(verdict.detail).toMatch(/^You chose .+\. This is .+\.$/);
	});
});

describe('whyLines', () => {
	it('gives the sentence rule for sentences and none for a bare form', () => {
		for (const q of questions) {
			const { rule } = whyLines(q, null);
			if (q.drillType === 'form_production') expect(rule).toEqual([]);
			else expect(rule.length).toBeGreaterThan(0);
		}
	});

	it('splits a label and bold markers out of a note', () => {
		const q = questions[0];
		const { note } = whyLines(q, {
			[`${q.case}_${q.number}`]: 'Pattern: hrad. Ends in **-u**: hrad → hradu.'
		});
		expect(note).toEqual([
			{ label: 'Pattern', pieces: ['hrad. Ends in ', '-u', ': hrad → hradu.'] }
		]);
	});
});
