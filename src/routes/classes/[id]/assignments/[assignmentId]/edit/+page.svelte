<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { enhance } from '$app/forms';
	import NavBar from '$lib/components/ui/NavBar.svelte';
	import TeacherFeedback from '$lib/components/ui/TeacherFeedback.svelte';
	import { ALL_CASES, CASE_LABELS, ALL_DRILL_TYPES, DRILL_TYPE_LABELS } from '$lib/types';
	import kzkChaptersJson from '$lib/data/kzk_chapters.json';
	import {
		DUE_DATE_ISO_FIELD,
		isoToInputValue,
		localInputToIso,
		stampDueDateIso
	} from '../../../../due-date';

	function isRecord(v: unknown): v is Record<string, unknown> {
		return typeof v === 'object' && v !== null && !Array.isArray(v);
	}

	const kzkChapters = kzkChaptersJson;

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

	function isAssignmentData(v: unknown): v is AssignmentData {
		if (!isRecord(v)) return false;
		return typeof v.id === 'string' && typeof v.title === 'string';
	}

	let classData = $derived.by(() => {
		const val: unknown = page.data.classData;
		if (isRecord(val) && typeof val.id === 'string') {
			return { id: val.id, name: typeof val.name === 'string' ? val.name : '' };
		}
		return null;
	});

	let assignment = $derived.by(() => {
		const val: unknown = page.data.assignment;
		return isAssignmentData(val) ? val : null;
	});

	let fromAssignment = $derived.by(() => {
		const val: unknown = page.data.fromAssignment;
		if (isRecord(val) && typeof val.id === 'string' && typeof val.title === 'string') {
			return { id: val.id, title: val.title };
		}
		return null;
	});

	let hasProgress = $derived.by(() => {
		const val: unknown = page.data.hasProgress;
		return val === true;
	});

	let formResult = $derived(page.form);
	let errorMessage = $derived.by(() => {
		if (isRecord(formResult) && typeof formResult.message === 'string') {
			return formResult.message;
		}
		return null;
	});

	let submitting = $state(false);
	// The stored due date is an instant. The field shows it on the teacher's own
	// clock, which only the browser knows; the server-rendered form (and a
	// browser without JavaScript) shows it in UTC, which is also how the server
	// reads a submission that carries no instant. Typing in the field overrides
	// the derived value until the assignment itself changes.
	let inBrowser = $state(false);
	onMount(() => {
		inBrowser = true;
	});
	let editDueDateValue = $derived(
		assignment?.dueDate ? isoToInputValue(assignment.dueDate, inBrowser ? 'local' : 'utc') : ''
	);
	let editDueDateIso = $derived(localInputToIso(editDueDateValue) ?? '');

	// Multi-select content toggles
	let editNounsSelected = $state(true);
	let editPronounsSelected = $state(true);
	let editAdjectivesSelected = $state(false);

	$effect(() => {
		if (assignment) {
			editNounsSelected = assignment.contentMode === 'both' || assignment.contentMode === 'nouns';
			editPronounsSelected =
				assignment.contentMode === 'both' || assignment.contentMode === 'pronouns';
			editAdjectivesSelected = assignment.includeAdjectives;
		}
	});

	let editDerivedContentMode = $derived(
		editNounsSelected && editPronounsSelected ? 'both' : editNounsSelected ? 'nouns' : 'pronouns'
	);
	let editDerivedIncludeAdjectives = $derived(editAdjectivesSelected);

	function toggleEditContent(type: 'nouns' | 'pronouns' | 'adjectives') {
		const total =
			(editNounsSelected ? 1 : 0) +
			(editPronounsSelected ? 1 : 0) +
			(editAdjectivesSelected ? 1 : 0);
		if (type === 'nouns') {
			if (editNounsSelected && total <= 1) return;
			// Prevent leaving only adjectives selected (no nouns or pronouns)
			if (editNounsSelected && !editPronounsSelected) return;
			editNounsSelected = !editNounsSelected;
		} else if (type === 'pronouns') {
			if (editPronounsSelected && total <= 1) return;
			// Prevent leaving only adjectives selected (no nouns or pronouns)
			if (editPronounsSelected && !editNounsSelected) return;
			editPronounsSelected = !editPronounsSelected;
		} else {
			if (editAdjectivesSelected && total <= 1) return;
			editAdjectivesSelected = !editAdjectivesSelected;
		}
	}

	function toggleAllCheckboxes(e: MouseEvent, name: string): void {
		const target = e.currentTarget;
		if (!(target instanceof HTMLElement)) return;
		const form = target.closest('form');
		if (!form) return;
		const boxes = form.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`);
		const allChecked = Array.from(boxes).every((b) => b.checked);
		boxes.forEach((b) => (b.checked = !allChecked));
	}

	function allCasesSelected(): boolean {
		if (!assignment) return false;
		return ALL_CASES.every((c) => assignment.selectedCases.includes(c));
	}

	function allDrillTypesSelected(): boolean {
		if (!assignment) return false;
		return ALL_DRILL_TYPES.every((dt) => assignment.selectedDrillTypes.includes(dt));
	}

	type LevelMode = 'student' | 'cefr' | 'kzk';
	const initialCl = (() => assignment?.contentLevel ?? '')();
	const initialLevelMode: LevelMode = /^(A1|A2|B1)$/.test(initialCl)
		? 'cefr'
		: /^kzk[12]_\d{2}$/.test(initialCl)
			? 'kzk'
			: 'student';
	let levelMode = $state<LevelMode>(initialLevelMode);
	let cefrLevel = $state(initialLevelMode === 'cefr' ? initialCl : 'A1');
	let kzkChapter = $state(initialLevelMode === 'kzk' ? initialCl : 'kzk1_01');
	let contentLevelValue = $derived.by(() => {
		if (levelMode === 'cefr') return cefrLevel;
		if (levelMode === 'kzk') return kzkChapter;
		return '';
	});
</script>

<svelte:head>
	<title>Edit Assignment - Skloňuj</title>
</svelte:head>

<NavBar user={page.data.user} onSignIn={() => goto(resolve('/auth'))} />

{#if classData && assignment}
	<div class="mx-auto max-w-lg px-4 py-8">
		<a
			href={resolve(`/classes/${classData.id}/assignments/${fromAssignment?.id ?? assignment.id}`)}
			class="mb-4 inline-flex items-center gap-1 text-sm text-darker-subtitle transition-colors hover:text-text-default"
		>
			&larr; Back to {fromAssignment?.title ?? assignment.title}
		</a>

		<div class="rounded-2xl border border-card-stroke bg-card-bg p-6">
			<h1 class="mb-6 text-xl font-semibold text-text-default">Edit Assignment</h1>

			{#if hasProgress}
				<div
					class="mb-4 rounded-xl border border-warning-text/30 bg-warning-background px-4 py-3 text-sm text-warning-text"
				>
					Students have already started this assignment. Changes may affect their progress.
				</div>
			{/if}

			{#if errorMessage}
				<div
					class="mb-4 rounded-xl border border-negative-stroke/30 bg-negative-background px-4 py-3 text-sm text-negative-stroke"
				>
					{errorMessage}
				</div>
			{/if}

			<form
				method="POST"
				onsubmit={(e: SubmitEvent) => {
					if (hasProgress) {
						if (
							!confirm(
								'Students have already started this assignment. Are you sure you want to save changes?'
							)
						) {
							e.preventDefault();
							return;
						}
					}
				}}
				use:enhance={({ formData }) => {
					stampDueDateIso(formData);
					submitting = true;
					return async ({ update }) => {
						submitting = false;
						await update();
					};
				}}
			>
				<!-- Title -->
				<div class="mb-4">
					<label for="title" class="mb-1 block text-sm font-medium text-text-default">
						Title
					</label>
					<input
						type="text"
						id="title"
						name="title"
						required
						maxlength={200}
						value={assignment.title}
						class="w-full rounded-xl border border-card-stroke bg-card-bg px-3 py-2 text-sm text-text-default placeholder:text-text-subtitle focus:border-emphasis focus:outline-none"
					/>
				</div>

				<!-- Description -->
				<div class="mb-4">
					<label for="description" class="mb-1 block text-sm font-medium text-text-default">
						Description <span class="text-text-subtitle">(optional)</span>
					</label>
					<textarea
						id="description"
						name="description"
						maxlength={1000}
						rows={3}
						class="w-full rounded-xl border border-card-stroke bg-card-bg px-3 py-2 text-sm text-text-default placeholder:text-text-subtitle focus:border-emphasis focus:outline-none"
						>{assignment.description ?? ''}</textarea
					>
				</div>

				<!-- Cases -->
				<div class="mb-4">
					<div class="mb-2 flex items-center justify-between">
						<p class="text-sm font-medium text-text-default">Cases</p>
						<button
							type="button"
							onclick={(e: MouseEvent) => toggleAllCheckboxes(e, 'selected_cases')}
							class="text-xs font-medium text-emphasis hover:underline"
						>
							{#if allCasesSelected()}
								Deselect All
							{:else}
								Select All
							{/if}
						</button>
					</div>
					<div class="flex flex-wrap gap-2">
						{#each ALL_CASES as c (c)}
							<label
								class="flex cursor-pointer items-center gap-1.5 rounded-full border border-card-stroke px-3 py-1.5 text-xs has-[:checked]:border-emphasis has-[:checked]:bg-emphasis has-[:checked]:text-text-inverted"
							>
								<input
									type="checkbox"
									name="selected_cases"
									value={c}
									checked={assignment.selectedCases.includes(c)}
									class="sr-only"
								/>
								{CASE_LABELS[c]}
							</label>
						{/each}
					</div>
				</div>

				<!-- Drill Types -->
				<div class="mb-4">
					<div class="mb-2 flex items-center justify-between">
						<p class="text-sm font-medium text-text-default">Drill Types</p>
						<button
							type="button"
							onclick={(e: MouseEvent) => toggleAllCheckboxes(e, 'selected_drill_types')}
							class="text-xs font-medium text-emphasis hover:underline"
						>
							{#if allDrillTypesSelected()}
								Deselect All
							{:else}
								Select All
							{/if}
						</button>
					</div>
					<div class="flex flex-wrap gap-2">
						{#each ALL_DRILL_TYPES as dt (dt)}
							<label
								class="flex cursor-pointer items-center gap-1.5 rounded-full border border-card-stroke px-3 py-1.5 text-xs has-[:checked]:border-emphasis has-[:checked]:bg-emphasis has-[:checked]:text-text-inverted"
							>
								<input
									type="checkbox"
									name="selected_drill_types"
									value={dt}
									checked={assignment.selectedDrillTypes.includes(dt)}
									class="sr-only"
								/>
								{DRILL_TYPE_LABELS[dt]}
							</label>
						{/each}
					</div>
				</div>

				<!-- Number Mode -->
				<div class="mb-4">
					<p class="mb-2 text-sm font-medium text-text-default">Number</p>
					<div class="flex gap-2">
						{#each [['both', 'Both'], ['sg', 'Singular Only'], ['pl', 'Plural Only']] as [value, label] (value)}
							<label
								class="flex cursor-pointer items-center gap-1.5 rounded-full border border-card-stroke px-3 py-1.5 text-xs has-[:checked]:border-emphasis has-[:checked]:bg-emphasis has-[:checked]:text-text-inverted"
							>
								<input
									type="radio"
									name="number_mode"
									{value}
									checked={assignment.numberMode === value}
									class="sr-only"
								/>
								{label}
							</label>
						{/each}
					</div>
				</div>

				<!-- Content -->
				<div class="mb-4">
					<p class="mb-2 text-sm font-medium text-text-default">Content</p>
					<div class="flex gap-2">
						<button
							type="button"
							class="rounded-full border px-3 py-1.5 text-xs {editNounsSelected
								? 'border-emphasis bg-emphasis text-text-inverted'
								: 'border-card-stroke text-text-default'}"
							onclick={() => toggleEditContent('nouns')}
						>
							Nouns
						</button>
						<button
							type="button"
							class="rounded-full border px-3 py-1.5 text-xs {editPronounsSelected
								? 'border-emphasis bg-emphasis text-text-inverted'
								: 'border-card-stroke text-text-default'}"
							onclick={() => toggleEditContent('pronouns')}
						>
							Pronouns
						</button>
						<button
							type="button"
							class="rounded-full border px-3 py-1.5 text-xs {editAdjectivesSelected
								? 'border-emphasis bg-emphasis text-text-inverted'
								: 'border-card-stroke text-text-default'}"
							onclick={() => toggleEditContent('adjectives')}
						>
							Adjectives
						</button>
					</div>
					<input type="hidden" name="content_mode" value={editDerivedContentMode} />
					<input
						type="hidden"
						name="include_adjectives"
						value={editDerivedIncludeAdjectives ? 'true' : 'false'}
					/>
				</div>

				<!-- Level -->
				<div class="mb-4">
					<p class="mb-2 text-sm font-medium text-text-default">Level</p>
					<div class="flex flex-wrap gap-2">
						<label
							class="flex cursor-pointer items-center gap-1.5 rounded-full border border-card-stroke px-3 py-1.5 text-xs has-[:checked]:border-emphasis has-[:checked]:bg-emphasis has-[:checked]:text-text-inverted"
						>
							<input
								type="radio"
								name="level_mode"
								value="student"
								checked={levelMode === 'student'}
								onchange={() => (levelMode = 'student')}
								class="sr-only"
							/>
							Student's own level
						</label>
						<label
							class="flex cursor-pointer items-center gap-1.5 rounded-full border border-card-stroke px-3 py-1.5 text-xs has-[:checked]:border-emphasis has-[:checked]:bg-emphasis has-[:checked]:text-text-inverted"
						>
							<input
								type="radio"
								name="level_mode"
								value="cefr"
								checked={levelMode === 'cefr'}
								onchange={() => (levelMode = 'cefr')}
								class="sr-only"
							/>
							CEFR Level
						</label>
						<label
							class="flex cursor-pointer items-center gap-1.5 rounded-full border border-card-stroke px-3 py-1.5 text-xs has-[:checked]:border-emphasis has-[:checked]:bg-emphasis has-[:checked]:text-text-inverted"
						>
							<input
								type="radio"
								name="level_mode"
								value="kzk"
								checked={levelMode === 'kzk'}
								onchange={() => (levelMode = 'kzk')}
								class="sr-only"
							/>
							KZK Chapter
						</label>
					</div>
					{#if levelMode === 'cefr'}
						<select
							bind:value={cefrLevel}
							class="mt-2 w-full rounded-xl border border-card-stroke bg-card-bg px-3 py-2 text-sm text-text-default focus:border-emphasis focus:outline-none"
						>
							<option value="A1">A1</option>
							<option value="A2">A2</option>
							<option value="B1">B1</option>
						</select>
					{:else if levelMode === 'kzk'}
						<select
							bind:value={kzkChapter}
							class="mt-2 w-full rounded-xl border border-card-stroke bg-card-bg px-3 py-2 text-sm text-text-default focus:border-emphasis focus:outline-none"
						>
							<optgroup label={kzkChapters.kzk1.label}>
								{#each kzkChapters.kzk1.chapters as ch (ch.id)}
									<option value={ch.id}>{ch.label} — {ch.subtitle}</option>
								{/each}
							</optgroup>
							<optgroup label={kzkChapters.kzk2.label}>
								{#each kzkChapters.kzk2.chapters as ch (ch.id)}
									<option value={ch.id}>{ch.label} — {ch.subtitle}</option>
								{/each}
							</optgroup>
						</select>
					{/if}
					<input type="hidden" name="content_level" value={contentLevelValue} />
				</div>

				<!-- Target Questions -->
				<div class="mb-4">
					<label for="target_questions" class="mb-1 block text-sm font-medium text-text-default">
						Target Questions
					</label>
					<input
						type="number"
						id="target_questions"
						name="target_questions"
						value={assignment.targetQuestions}
						min={1}
						max={200}
						class="w-full rounded-xl border border-card-stroke bg-card-bg px-3 py-2 text-sm text-text-default focus:border-emphasis focus:outline-none"
					/>
				</div>

				<!-- Due Date -->
				<div class="mb-6">
					<label for="due_date" class="mb-1 block text-sm font-medium text-text-default">
						Due Date <span class="text-text-subtitle">(optional)</span>
					</label>
					<input
						type="datetime-local"
						id="due_date"
						name="due_date"
						bind:value={editDueDateValue}
						class="w-full rounded-xl border border-card-stroke bg-card-bg px-3 py-2 text-sm text-text-default focus:border-emphasis focus:outline-none"
					/>
					<input type="hidden" name={DUE_DATE_ISO_FIELD} value={editDueDateIso} />
					{#if editDueDateValue && new Date(editDueDateValue) < new Date()}
						<p class="mt-1 text-xs text-warning-text">
							This due date is in the past. Students may see it as overdue.
						</p>
					{/if}
				</div>

				<!-- Notify Students -->
				<div class="mb-6">
					<label class="flex cursor-pointer items-center gap-2 text-sm text-text-default">
						<input
							type="checkbox"
							name="notify_students"
							checked
							class="h-4 w-4 rounded border-card-stroke accent-emphasis"
						/>
						Notify students of this change
					</label>
				</div>

				<button
					type="submit"
					disabled={submitting}
					class="w-full rounded-xl bg-emphasis px-4 py-2 text-sm font-medium text-text-inverted transition-opacity hover:opacity-90 disabled:opacity-50"
				>
					{submitting ? 'Saving...' : 'Save Changes'}
				</button>
			</form>
		</div>
		<TeacherFeedback context="Edit Assignment" />
	</div>
{:else if classData}
	<div class="mx-auto max-w-lg px-4 py-8">
		<div class="rounded-2xl border border-card-stroke bg-card-bg p-6 text-center">
			<p class="text-sm text-text-subtitle">Assignment not found or you do not have access.</p>
		</div>
	</div>
{/if}
