import type { Number_, WordEntry } from '$lib/types';
import { ALL_CASES } from '$lib/types';
import { loadWordBank } from '$lib/engine/drill';
import { filterParadigmNotes } from '$lib/utils/filter-paradigm-note';
import { declensionNoteForSlot } from '$lib/utils/declension-note-slot';
import { paradigmRuleApplies } from '$lib/utils/paradigm-endings';
import paradigmsData from '$lib/data/paradigms.json';

export interface ParadigmEntry {
	id: string;
	name: string;
	gender: string;
	animate: boolean;
	exampleLemma: string;
	whyNotes: Record<string, string>;
}

export const paradigms: ParadigmEntry[] = paradigmsData;

const ALL_NUMBERS: Number_[] = ['sg', 'pl'];
const ALL_CASE_SLOTS = ALL_CASES.flatMap((c) =>
	ALL_NUMBERS.map((n) => ({ key: `${c}_${n}`, c, n }))
);

/**
 * The Why-box notes for a noun, keyed `${case}_${number}`: the paradigm's
 * rules trimmed to this word, led by the word's own declension note, plus a
 * line for plural-only nouns. Null when there is nothing to say. Shared by
 * the practice page and the mobile app so both explain a form the same way.
 */
export function lookupParadigmNotes(
	paradigmId: string,
	word: WordEntry
): Record<string, string> | null {
	// Irregular words don't follow their nominal paradigm, so its whyNotes
	// would mislead — but a lemma-specific declensionNote is exactly what
	// such a word needs, so only the paradigm rules are suppressed.
	if (word.irregular && !word.declensionNote) return null;
	const entry = word.irregular ? undefined : paradigms.find((p) => p.id === paradigmId);
	// Trim the paradigm's gotcha lines to this word before anything else is
	// joined in, so the lemma note and plural-only note are never filtered.
	const notes: Record<string, string> = entry?.whyNotes
		? filterParadigmNotes(
				{ ...entry.whyNotes },
				word,
				loadWordBank().find((w) => w.lemma === entry.exampleLemma)
			)
		: {};

	// Lemma-specific remark (diminutive fleeting vowel, -um stems, …) leads
	// every case note so the learner sees the word's quirk before the rule.
	// Where the word's stored form doesn't carry the paradigm's ending
	// (lesa, hřišť, ředitelé …) the rule would contradict the note, so the
	// note stands alone for that case.
	// The note is trimmed to the clauses about this case and number, so a
	// genitive question doesn't also list the dative and locative.
	if (word.declensionNote) {
		for (const { key, c, n } of ALL_CASE_SLOTS) {
			const own = declensionNoteForSlot(word.declensionNote, { case: c, number: n }, word.forms);
			if (!own) continue;
			const rule = notes[key];
			notes[key] =
				rule && paradigmRuleApplies(word.paradigm, c, n, word) ? `${own}\n\n${rule}` : own;
		}
	}

	// Add a note for plural-only words (all sg forms are empty)
	const allSgEmpty = word.forms.sg.every((f) => f === '');
	if (allSgEmpty) {
		const pluralNote = `Always plural: ${word.lemma} has no singular`;
		for (const c of ALL_CASES) {
			const key = `${c}_pl`;
			notes[key] = notes[key] ? `${notes[key]}\n\n${pluralNote}` : pluralNote;
		}
	}

	if (Object.keys(notes).length === 0) return null;
	return notes;
}
