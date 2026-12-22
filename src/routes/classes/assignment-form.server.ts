/**
 * Reading, validating and saving the assignment form. The same form is posted
 * by three pages (new assignment, the edit page, and the edit modal on the
 * assignment page); they share this so a rule is changed once.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { DUE_DATE_FIELD, DUE_DATE_ISO_FIELD, parseDueDateFields } from './due-date';

export const VALID_CASES: ReadonlySet<string> = new Set([
	'nom',
	'gen',
	'dat',
	'acc',
	'voc',
	'loc',
	'ins'
]);
export const VALID_DRILL_TYPES: ReadonlySet<string> = new Set([
	'form_production',
	'case_identification',
	'sentence_fill_in',
	'multi_step'
]);
const VALID_NUMBER_MODES: ReadonlySet<string> = new Set(['sg', 'pl', 'both']);
const VALID_CONTENT_MODES: ReadonlySet<string> = new Set(['nouns', 'pronouns', 'both']);
const VALID_CEFR_LEVELS: ReadonlySet<string> = new Set(['A1', 'A2', 'B1']);
const CONTENT_LEVEL_KZK_PATTERN = /^kzk[12]_\d{2}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** The form exactly as submitted, for re-populating it after a failed save. */
export interface RawAssignmentForm {
	title: string;
	description: string;
	selectedCases: string[];
	selectedDrillTypes: string[];
	numberMode: string;
	contentMode: string;
	includeAdjectives: boolean;
	contentLevel: string;
	targetQuestions: string;
	/** The wall-clock `datetime-local` value. */
	dueDate: string;
	/** The instant the browser computed from `dueDate`; empty without JavaScript. */
	dueDateIso: string;
}

/** A validated form, ready to write to `assignments`. */
export interface AssignmentValues {
	title: string;
	description: string;
	selectedCases: string[];
	selectedDrillTypes: string[];
	numberMode: string;
	contentMode: string;
	includeAdjectives: boolean;
	contentLevel: string | null;
	targetQuestions: number;
	/** ISO instant, or null for no due date. */
	dueDate: string | null;
}

export function readAssignmentForm(formData: FormData): RawAssignmentForm {
	return {
		title: (formData.get('title') ?? '').toString().trim(),
		description: (formData.get('description') ?? '').toString().trim(),
		selectedCases: formData.getAll('selected_cases').map((v) => v.toString()),
		selectedDrillTypes: formData.getAll('selected_drill_types').map((v) => v.toString()),
		numberMode: (formData.get('number_mode') ?? 'both').toString(),
		contentMode: (formData.get('content_mode') ?? 'both').toString(),
		includeAdjectives: formData.get('include_adjectives') === 'true',
		contentLevel: (formData.get('content_level') ?? '').toString().trim(),
		targetQuestions: (formData.get('target_questions') ?? '20').toString(),
		dueDate: (formData.get(DUE_DATE_FIELD) ?? '').toString(),
		dueDateIso: (formData.get(DUE_DATE_ISO_FIELD) ?? '').toString()
	};
}

export type AssignmentValidation =
	| { ok: true; values: AssignmentValues }
	| { ok: false; message: string };

/**
 * @param invalidContentLevel what to do with a content level that is neither
 *   a CEFR level nor a textbook chapter: the new-assignment form rejects it,
 *   the edit forms have always saved the assignment without one.
 */
export function validateAssignmentForm(
	raw: RawAssignmentForm,
	invalidContentLevel: 'reject' | 'drop'
): AssignmentValidation {
	if (raw.title.length === 0 || raw.title.length > 200) {
		return { ok: false, message: 'Title must be between 1 and 200 characters.' };
	}

	if (raw.description.length > 1000) {
		return { ok: false, message: 'Description must be 1000 characters or fewer.' };
	}

	if (raw.selectedCases.length === 0) {
		return { ok: false, message: 'Please select at least one case.' };
	}

	for (const c of raw.selectedCases) {
		if (!VALID_CASES.has(c)) {
			return { ok: false, message: `Invalid case: ${c}` };
		}
	}

	if (raw.selectedDrillTypes.length === 0) {
		return { ok: false, message: 'Please select at least one drill type.' };
	}

	for (const dt of raw.selectedDrillTypes) {
		if (!VALID_DRILL_TYPES.has(dt)) {
			return { ok: false, message: `Invalid drill type: ${dt}` };
		}
	}

	// Form Production cannot drill nominative -> nominative (the answer would
	// be the lemma itself). If the only drill type is form_production and the
	// only selected case is nominative, no questions can be generated.
	if (
		raw.selectedDrillTypes.length === 1 &&
		raw.selectedDrillTypes[0] === 'form_production' &&
		raw.selectedCases.length === 1 &&
		raw.selectedCases[0] === 'nom'
	) {
		return {
			ok: false,
			message:
				"Form Production drills can't be created with only Nominative selected — Form Production needs at least one other case (e.g. Accusative, Genitive)."
		};
	}

	if (!VALID_NUMBER_MODES.has(raw.numberMode)) {
		return { ok: false, message: 'Invalid number mode.' };
	}

	if (!VALID_CONTENT_MODES.has(raw.contentMode)) {
		return { ok: false, message: 'Invalid content mode.' };
	}

	let contentLevel: string | null = null;
	if (raw.contentLevel !== '') {
		if (
			VALID_CEFR_LEVELS.has(raw.contentLevel) ||
			CONTENT_LEVEL_KZK_PATTERN.test(raw.contentLevel)
		) {
			contentLevel = raw.contentLevel;
		} else if (invalidContentLevel === 'reject') {
			return { ok: false, message: 'Invalid content level.' };
		}
	}

	const targetQuestions = parseInt(raw.targetQuestions, 10);
	if (isNaN(targetQuestions) || targetQuestions < 1 || targetQuestions > 200) {
		return { ok: false, message: 'Target questions must be between 1 and 200.' };
	}

	const due = parseDueDateFields(raw.dueDateIso, raw.dueDate);
	if (!due.ok) {
		return { ok: false, message: 'Invalid due date.' };
	}

	return {
		ok: true,
		values: {
			title: raw.title,
			description: raw.description,
			selectedCases: raw.selectedCases,
			selectedDrillTypes: raw.selectedDrillTypes,
			numberMode: raw.numberMode,
			contentMode: raw.contentMode,
			includeAdjectives: raw.includeAdjectives,
			contentLevel,
			targetQuestions,
			dueDate: due.dueDate
		}
	};
}

/** The `assignments` columns the form controls. */
export function assignmentColumns(values: AssignmentValues): {
	title: string;
	description: string | null;
	selected_cases: string[];
	selected_drill_types: string[];
	number_mode: string;
	content_mode: string;
	include_adjectives: boolean;
	content_level: string | null;
	target_questions: number;
	due_date: string | null;
} {
	return {
		title: values.title,
		description: values.description || null,
		selected_cases: values.selectedCases,
		selected_drill_types: values.selectedDrillTypes,
		number_mode: values.numberMode,
		content_mode: values.contentMode,
		include_adjectives: values.includeAdjectives,
		content_level: values.contentLevel,
		target_questions: values.targetQuestions,
		due_date: values.dueDate
	};
}

/**
 * True when an edit pushes the deadline back to a moment that has not passed
 * yet. The 3-day and 1-day reminders and the teacher's wrap-up are each sent
 * once per assignment, tracked by flags; without clearing them an extended
 * assignment would never remind anyone about its new deadline. A date that is
 * later but already past gets no new emails.
 */
export function dueDateWasExtended(
	oldDueDate: string | null,
	newDueDate: string | null,
	now: Date = new Date()
): boolean {
	if (oldDueDate === null || newDueDate === null) return false;
	const oldTime = new Date(oldDueDate).getTime();
	const newTime = new Date(newDueDate).getTime();
	if (Number.isNaN(oldTime) || Number.isNaN(newTime)) return false;
	return newTime > oldTime && newTime > now.getTime();
}

export type SaveAssignmentResult =
	| { ok: true; dueDateChanged: boolean }
	| { ok: false; status: 403 | 404 | 500; message: string };

/**
 * Saves an edited assignment as its class's teacher (through the teacher's own
 * client, so RLS applies as well as the explicit ownership check).
 *
 * Completion after a changed target is handled in Postgres by the
 * `sync_assignment_completion` trigger (migration 043): students who have
 * already answered the new target become completed and nobody is un-completed.
 */
export async function saveAssignmentEdit(
	supabase: SupabaseClient,
	userId: string,
	classId: string,
	assignmentId: string,
	values: AssignmentValues
): Promise<SaveAssignmentResult> {
	const [classResult, oldResult] = await Promise.all([
		supabase.from('classes').select('teacher_id').eq('id', classId).maybeSingle(),
		supabase
			.from('assignments')
			.select('due_date')
			.eq('id', assignmentId)
			.eq('class_id', classId)
			.maybeSingle()
	]);

	if (classResult.error || oldResult.error) {
		console.error('Failed to load assignment for editing', classResult.error ?? oldResult.error);
		return { ok: false, status: 500, message: 'Failed to update assignment. Please try again.' };
	}

	const classOwner: unknown = classResult.data;
	if (!isRecord(classOwner) || classOwner.teacher_id !== userId) {
		return { ok: false, status: 403, message: 'Only the teacher can edit assignments.' };
	}

	const oldAssignment: unknown = oldResult.data;
	if (!isRecord(oldAssignment)) {
		return { ok: false, status: 404, message: 'Assignment not found.' };
	}
	const oldDueDate = typeof oldAssignment.due_date === 'string' ? oldAssignment.due_date : null;

	const reminderResets = dueDateWasExtended(oldDueDate, values.dueDate)
		? { reminder_sent: false, reminder_3day_sent: false, wrapup_sent: false }
		: {};

	const { error: updateError } = await supabase
		.from('assignments')
		.update({
			...assignmentColumns(values),
			...reminderResets,
			updated_at: new Date().toISOString()
		})
		.eq('id', assignmentId)
		.eq('class_id', classId);

	if (updateError) {
		console.error('Failed to update assignment', updateError);
		return { ok: false, status: 500, message: 'Failed to update assignment. Please try again.' };
	}

	const oldTime = oldDueDate === null ? null : new Date(oldDueDate).getTime();
	const newTime = values.dueDate === null ? null : new Date(values.dueDate).getTime();
	return { ok: true, dueDateChanged: oldTime !== newTime };
}
