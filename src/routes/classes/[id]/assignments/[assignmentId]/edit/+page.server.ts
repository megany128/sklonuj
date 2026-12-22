import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import {
	VALID_DRILL_TYPES,
	readAssignmentForm,
	saveAssignmentEdit,
	validateAssignmentForm
} from '../../../../assignment-form.server';
import { notifyStudentsOfAssignment, runInBackground } from '../../../../class-notify.server';
import type { Actions, PageServerLoad } from './$types';

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function toStringArray(v: unknown): string[] {
	if (!Array.isArray(v)) return [];
	return v.filter((item): item is string => typeof item === 'string');
}

interface AssignmentData {
	id: string;
	title: string;
	description: string | null;
	selectedCases: string[];
	selectedDrillTypes: string[];
	numberMode: string;
	contentMode: string;
	includeAdjectives: boolean;
	contentLevel: string | null;
	targetQuestions: number;
	dueDate: string | null;
}

export const load: PageServerLoad = async ({ locals, params, parent, url }) => {
	const { classData, role } = await parent();

	if (role !== 'teacher') {
		return { assignment: null, hasProgress: false, fromAssignment: null };
	}

	const supabase = locals.supabase;
	const assignmentId = params.assignmentId;

	const { data: assignmentData, error: assignmentError } = await supabase
		.from('assignments')
		.select(
			'id, title, description, selected_cases, selected_drill_types, number_mode, content_mode, include_adjectives, content_level, target_questions, due_date'
		)
		.eq('id', assignmentId)
		.eq('class_id', classData.id)
		.maybeSingle();

	if (assignmentError || !isRecord(assignmentData) || typeof assignmentData.id !== 'string') {
		return { assignment: null, hasProgress: false, fromAssignment: null };
	}

	// If the teacher arrived here via the duplicate flow, the original
	// assignment id is passed as ?from=<id>. Fetch its title so the back link
	// can point back to the source assignment rather than the fresh copy.
	let fromAssignment: { id: string; title: string } | null = null;
	const fromId = url.searchParams.get('from');
	if (fromId && fromId !== assignmentId) {
		const { data: fromData } = await supabase
			.from('assignments')
			.select('id, title')
			.eq('id', fromId)
			.eq('class_id', classData.id)
			.maybeSingle();
		if (
			isRecord(fromData) &&
			typeof fromData.id === 'string' &&
			typeof fromData.title === 'string'
		) {
			fromAssignment = { id: fromData.id, title: fromData.title };
		}
	}

	const assignment: AssignmentData = {
		id: assignmentData.id,
		title: typeof assignmentData.title === 'string' ? assignmentData.title : '',
		description: typeof assignmentData.description === 'string' ? assignmentData.description : null,
		selectedCases: toStringArray(assignmentData.selected_cases),
		selectedDrillTypes: toStringArray(assignmentData.selected_drill_types).filter((dt) =>
			VALID_DRILL_TYPES.has(dt)
		),
		numberMode:
			typeof assignmentData.number_mode === 'string' ? assignmentData.number_mode : 'both',
		contentMode: (() => {
			const raw =
				typeof assignmentData.content_mode === 'string' ? assignmentData.content_mode : 'both';
			if (raw === 'adjectives' || raw === 'all') return 'both';
			return raw;
		})(),
		includeAdjectives:
			assignmentData.include_adjectives === true ||
			assignmentData.content_mode === 'adjectives' ||
			assignmentData.content_mode === 'all',
		contentLevel:
			typeof assignmentData.content_level === 'string' ? assignmentData.content_level : null,
		targetQuestions:
			typeof assignmentData.target_questions === 'number' ? assignmentData.target_questions : 20,
		dueDate: typeof assignmentData.due_date === 'string' ? assignmentData.due_date : null
	};

	// Check if any students have started this assignment
	const { data: progressData } = await supabase
		.from('assignment_progress')
		.select('student_id')
		.eq('assignment_id', assignmentId)
		.gt('questions_attempted', 0)
		.limit(1);

	const hasProgress = Array.isArray(progressData) && progressData.length > 0;

	return { assignment, hasProgress, fromAssignment };
};

export const actions: Actions = {
	default: async ({ request, locals, params, url, platform }) => {
		const user = locals.user;
		if (!user) return fail(401, { message: 'Not authenticated' });

		const formData = await request.formData();
		const parsed = validateAssignmentForm(readAssignmentForm(formData), 'drop');
		if (!parsed.ok) {
			return fail(400, { message: parsed.message });
		}
		const values = parsed.values;

		const classId = params.id;
		const assignmentId = params.assignmentId;

		const saved = await saveAssignmentEdit(locals.supabase, user.id, classId, assignmentId, values);
		if (!saved.ok) {
			return fail(saved.status, { message: saved.message });
		}

		if (formData.get('notify_students') === 'on') {
			runInBackground(platform, 'assignment-updated notification', () =>
				notifyStudentsOfAssignment({
					kind: 'updated',
					origin: url.origin,
					title: values.title,
					description: values.description,
					dueDate: values.dueDate,
					dueDateChanged: saved.dueDateChanged,
					targets: [{ classId, assignmentId }]
				})
			);
		}

		redirect(303, resolve(`/classes/${classId}/assignments/${assignmentId}`));
	}
};
