import type { Case } from '$lib/types';
// The app's own copy: the website no longer ships these descriptions.
import caseDescriptions from './case_descriptions.json';

/** The Czech question a case answers: "Koho? Co?" from "Koho? Co? (Whom? What?)". */
export function caseQuestionWords(case_: Case): string {
	const question = caseDescriptions[case_].question.split('(')[0].trim();
	// The vocative answers no question; its entry holds a dash.
	return /\p{L}/u.test(question) ? question : 'Calling someone';
}

/** What the case is for, in a sentence or two. */
export function caseFunction(case_: Case): string {
	return caseDescriptions[case_].function;
}

/** The first few prepositions that take the case, with a meaning and an example. */
export function casePrepositions(
	case_: Case,
	limit = 5
): Array<{ prep: string; meaning: string; example: string }> {
	return caseDescriptions[case_].prepositions.slice(0, limit);
}
