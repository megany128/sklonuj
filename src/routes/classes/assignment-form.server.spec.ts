import { describe, expect, it } from 'vitest';
import {
	dueDateWasExtended,
	readAssignmentForm,
	validateAssignmentForm
} from './assignment-form.server';

function form(overrides: Record<string, string | string[]> = {}): FormData {
	const fields: Record<string, string | string[]> = {
		title: '  Week 3  ',
		description: '',
		selected_cases: ['gen', 'dat'],
		selected_drill_types: ['form_production'],
		number_mode: 'both',
		content_mode: 'nouns',
		include_adjectives: 'true',
		content_level: 'A2',
		target_questions: '25',
		due_date: '',
		due_date_iso: '',
		...overrides
	};
	const data = new FormData();
	for (const [key, value] of Object.entries(fields)) {
		for (const v of Array.isArray(value) ? value : [value]) data.append(key, v);
	}
	return data;
}

describe('validateAssignmentForm', () => {
	it('accepts a complete form and trims the title', () => {
		const result = validateAssignmentForm(readAssignmentForm(form()), 'reject');
		expect(result).toEqual({
			ok: true,
			values: {
				title: 'Week 3',
				description: '',
				selectedCases: ['gen', 'dat'],
				selectedDrillTypes: ['form_production'],
				numberMode: 'both',
				contentMode: 'nouns',
				includeAdjectives: true,
				contentLevel: 'A2',
				targetQuestions: 25,
				dueDate: null
			}
		});
	});

	it('stores the instant the browser computed for the due date', () => {
		const result = validateAssignmentForm(
			readAssignmentForm(
				form({ due_date: '2026-03-05T23:59', due_date_iso: '2026-03-06T04:59:00.000Z' })
			),
			'reject'
		);
		expect(result.ok && result.values.dueDate).toBe('2026-03-06T04:59:00.000Z');
	});

	it('reads the wall clock as UTC when no instant was submitted', () => {
		const result = validateAssignmentForm(
			readAssignmentForm(form({ due_date: '2026-03-05T23:59' })),
			'reject'
		);
		expect(result.ok && result.values.dueDate).toBe('2026-03-05T23:59:00.000Z');
	});

	it('rejects a due date whose instant does not match the wall clock', () => {
		const result = validateAssignmentForm(
			readAssignmentForm(
				form({ due_date: '2026-03-05T23:59', due_date_iso: '2027-01-01T00:00:00.000Z' })
			),
			'reject'
		);
		expect(result).toEqual({ ok: false, message: 'Invalid due date.' });
	});

	it('rejects or drops an unknown content level as asked', () => {
		const raw = readAssignmentForm(form({ content_level: 'C2' }));
		expect(validateAssignmentForm(raw, 'reject')).toEqual({
			ok: false,
			message: 'Invalid content level.'
		});
		const dropped = validateAssignmentForm(raw, 'drop');
		expect(dropped.ok && dropped.values.contentLevel).toBeNull();
		const chapter = validateAssignmentForm(
			readAssignmentForm(form({ content_level: 'kzk1_07' })),
			'reject'
		);
		expect(chapter.ok && chapter.values.contentLevel).toBe('kzk1_07');
	});

	it('rejects form production with only the nominative', () => {
		const result = validateAssignmentForm(
			readAssignmentForm(form({ selected_cases: ['nom'] })),
			'reject'
		);
		expect(result.ok).toBe(false);
	});

	it('rejects unknown cases, drill types and out-of-range targets', () => {
		const check = (overrides: Record<string, string | string[]>) =>
			validateAssignmentForm(readAssignmentForm(form(overrides)), 'reject').ok;
		expect(check({ selected_cases: ['abl'] })).toBe(false);
		expect(check({ selected_drill_types: ['essay'] })).toBe(false);
		expect(check({ target_questions: '0' })).toBe(false);
		expect(check({ target_questions: '201' })).toBe(false);
		expect(check({ title: '   ' })).toBe(false);
	});
});

describe('dueDateWasExtended', () => {
	const now = new Date('2026-03-10T12:00:00.000Z');

	it('is true when the deadline moves later and is still ahead', () => {
		expect(dueDateWasExtended('2026-03-09T00:00:00.000Z', '2026-03-12T00:00:00.000Z', now)).toBe(
			true
		);
		expect(dueDateWasExtended('2026-03-11T00:00:00.000Z', '2026-03-12T00:00:00.000Z', now)).toBe(
			true
		);
	});

	it('is false when the deadline is unchanged, earlier, already past, added or removed', () => {
		const d = '2026-03-12T00:00:00.000Z';
		expect(dueDateWasExtended(d, d, now)).toBe(false);
		expect(dueDateWasExtended(d, '2026-03-11T00:00:00.000Z', now)).toBe(false);
		expect(dueDateWasExtended('2026-03-01T00:00:00.000Z', '2026-03-02T00:00:00.000Z', now)).toBe(
			false
		);
		expect(dueDateWasExtended(null, d, now)).toBe(false);
		expect(dueDateWasExtended(d, null, now)).toBe(false);
	});
});
