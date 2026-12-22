import { fail, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import {
	assignmentColumns,
	readAssignmentForm,
	validateAssignmentForm,
	type RawAssignmentForm
} from '../../../assignment-form.server';
import { notifyStudentsOfAssignment, runInBackground } from '../../../class-notify.server';
import type { Actions, PageServerLoad } from './$types';

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

interface OtherClass {
	id: string;
	name: string;
	studentCount: number;
}

export const load: PageServerLoad = async ({ parent, locals, params }) => {
	const { role } = await parent();

	if (role !== 'teacher') {
		return { error: 'Only teachers can create assignments.', otherClasses: [] };
	}

	const user = locals.user;
	if (!user) return { otherClasses: [] };

	const supabase = locals.supabase;
	const currentClassId = params.id;

	// Fetch teacher's other active (non-archived) classes
	const { data: teacherClasses } = await supabase
		.from('classes')
		.select('id, name')
		.eq('teacher_id', user.id)
		.eq('archived', false)
		.neq('id', currentClassId)
		.order('name');

	const otherClasses: OtherClass[] = [];
	if (Array.isArray(teacherClasses)) {
		const classIds: string[] = [];
		for (const row of teacherClasses) {
			if (isRecord(row) && typeof row.id === 'string' && typeof row.name === 'string') {
				classIds.push(row.id);
			}
		}

		// Fetch student counts for these classes
		const studentCountMap = new Map<string, number>();
		if (classIds.length > 0) {
			const { data: membershipData } = await supabase
				.from('class_memberships')
				.select('class_id')
				.in('class_id', classIds);

			if (Array.isArray(membershipData)) {
				for (const m of membershipData) {
					if (isRecord(m) && typeof m.class_id === 'string') {
						studentCountMap.set(m.class_id, (studentCountMap.get(m.class_id) ?? 0) + 1);
					}
				}
			}
		}

		for (const row of teacherClasses) {
			if (isRecord(row) && typeof row.id === 'string' && typeof row.name === 'string') {
				otherClasses.push({
					id: row.id,
					name: row.name,
					studentCount: studentCountMap.get(row.id) ?? 0
				});
			}
		}
	}

	return { otherClasses };
};

function failWithFormData(status: 400 | 403 | 500, message: string, values: RawAssignmentForm) {
	return fail(status, {
		message,
		title: values.title,
		description: values.description,
		selectedCases: values.selectedCases,
		selectedDrillTypes: values.selectedDrillTypes,
		numberMode: values.numberMode,
		contentMode: values.contentMode,
		includeAdjectives: values.includeAdjectives,
		contentLevel: values.contentLevel,
		targetQuestions: values.targetQuestions,
		dueDate: values.dueDate
	});
}

export const actions: Actions = {
	default: async ({ request, locals, params, url, platform }) => {
		const user = locals.user;
		if (!user) return fail(401, { message: 'Not authenticated' });

		const formData = await request.formData();
		const formValues = readAssignmentForm(formData);
		const parsed = validateAssignmentForm(formValues, 'reject');
		if (!parsed.ok) {
			return failWithFormData(400, parsed.message, formValues);
		}
		const values = parsed.values;

		const supabase = locals.supabase;
		const classId = params.id;

		// Verify teacher ownership
		const { data: classOwner, error: classOwnerError } = await supabase
			.from('classes')
			.select('teacher_id')
			.eq('id', classId)
			.maybeSingle();

		if (classOwnerError) {
			console.error('Failed to load class for new assignment', classOwnerError);
			return failWithFormData(500, 'Failed to create assignment. Please try again.', formValues);
		}

		if (
			!isRecord(classOwner) ||
			typeof classOwner.teacher_id !== 'string' ||
			classOwner.teacher_id !== user.id
		) {
			return failWithFormData(403, 'Only the teacher can create assignments.', formValues);
		}

		// Additional classes (multi-class creation): keep only those this teacher
		// owns and has not archived.
		const additionalClassesRaw = (formData.get('additional_classes') ?? '').toString().trim();
		const requestedAdditionalIds = additionalClassesRaw
			? Array.from(
					new Set(
						additionalClassesRaw
							.split(',')
							.map((id) => id.trim())
							.filter((id) => id.length > 0 && id !== classId)
					)
				)
			: [];

		let additionalClassIds: string[] = [];
		if (requestedAdditionalIds.length > 0) {
			const { data: verifiedClasses, error: verifyError } = await supabase
				.from('classes')
				.select('id')
				.eq('teacher_id', user.id)
				.eq('archived', false)
				.in('id', requestedAdditionalIds);

			if (verifyError) {
				console.error('Failed to verify additional classes for new assignment', verifyError);
				return failWithFormData(500, 'Failed to create assignment. Please try again.', formValues);
			}

			const verifiedIds = new Set<string>();
			if (Array.isArray(verifiedClasses)) {
				for (const row of verifiedClasses) {
					if (isRecord(row) && typeof row.id === 'string') {
						verifiedIds.add(row.id);
					}
				}
			}
			additionalClassIds = requestedAdditionalIds.filter((id) => verifiedIds.has(id));
		}

		// One insert for the primary class and every copy, so the teacher never
		// ends up with the assignment in some of the chosen classes but not others.
		const columns = assignmentColumns(values);
		const { data: insertedRows, error: insertError } = await supabase
			.from('assignments')
			.insert([classId, ...additionalClassIds].map((id) => ({ class_id: id, ...columns })))
			.select('id, class_id');

		if (insertError) {
			console.error('Failed to create assignment', insertError);
			return failWithFormData(500, 'Failed to create assignment. Please try again.', formValues);
		}

		const targets: Array<{ classId: string; assignmentId: string }> = [];
		if (Array.isArray(insertedRows)) {
			for (const row of insertedRows) {
				if (isRecord(row) && typeof row.id === 'string' && typeof row.class_id === 'string') {
					targets.push({ classId: row.class_id, assignmentId: row.id });
				}
			}
		}

		const primary = targets.find((t) => t.classId === classId);
		if (!primary || targets.length !== additionalClassIds.length + 1) {
			console.error(
				`New assignment insert returned ${targets.length} rows for ${additionalClassIds.length + 1} classes`
			);
			return failWithFormData(500, 'Failed to create assignment. Please try again.', formValues);
		}

		// Email the students of every class after the response has gone out
		runInBackground(platform, 'new-assignment notification', () =>
			notifyStudentsOfAssignment({
				kind: 'new',
				origin: url.origin,
				title: values.title,
				description: values.description,
				dueDate: values.dueDate,
				dueDateChanged: false,
				targets
			})
		);

		redirect(303, resolve(`/classes/${classId}/assignments/${primary.assignmentId}`));
	}
};
