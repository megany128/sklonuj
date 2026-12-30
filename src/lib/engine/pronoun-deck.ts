import type { Case, DrillQuestion, Number_, Progress, SentenceTemplate } from '../types';
import { pickWeightedTemplate } from './drill';
import {
	generatePronounSentenceDrill,
	getPronounCandidates,
	loadPronounTemplates
} from './pronoun-drill';
import { cellWeight, pronounCellKey } from './spacing';

/**
 * The Pronouns deck: personal pronouns in sentences, with the blank on the
 * pronoun. Each sentence fixes whether a preposition comes before the blank
 * (`formContext`), which decides the form: ho alone, něj after a preposition.
 * The deck asks only sentences, never a bare "accusative of on": without a
 * sentence there is nothing to say which of the two forms is wanted.
 */

/** With or without a preposition before the blank; null when a sentence takes either. */
export function pronounContext(
	template: Pick<SentenceTemplate, 'formContext'>
): 'prep' | 'bare' | null {
	return template.formContext === 'prep' || template.formContext === 'bare'
		? template.formContext
		: null;
}

export interface PronounDeckPick {
	cases: readonly Case[];
	numbers: readonly Number_[];
	difficulties: readonly string[];
	/** Only these sentences (the deck's intro keeps to the steps met so far). */
	templateFilter?: (template: SentenceTemplate) => boolean;
	progress: Progress;
	recentTemplateIds: readonly string[];
	now?: number;
	random?: () => number;
}

/**
 * The next question: a sentence the filters allow (recently seen ones last),
 * weighed by how due its pronoun's cell is, as the pronoun drill weighs them.
 * Null when the filters leave no sentence.
 */
export function pickPronounDeckQuestion(pick: PronounDeckPick): DrillQuestion | null {
	const random = pick.random ?? Math.random;
	const now = pick.now ?? Date.now();
	const schedule = pick.progress.cellSchedule ?? {};
	// A sentence with the pronoun it is asked with; most name theirs.
	const askable = loadPronounTemplates().flatMap((template) => {
		if (
			!pick.cases.includes(template.requiredCase) ||
			!pick.numbers.includes(template.number) ||
			!pick.difficulties.includes(template.difficulty) ||
			(pick.templateFilter !== undefined && !pick.templateFilter(template))
		) {
			return [];
		}
		return getPronounCandidates(template, pick.progress)
			.filter((p) => pick.difficulties.includes(p.difficulty))
			.flatMap((pronoun) => {
				const question = generatePronounSentenceDrill(template, pronoun);
				return question ? [{ id: template.id, question, pronoun }] : [];
			});
	});
	const chosen = pickWeightedTemplate(
		askable,
		// Squared: the picker takes the root, and the weight is already the one wanted.
		(a) =>
			cellWeight(
				schedule[pronounCellKey(a.pronoun.lemma, a.question.case, a.question.number)],
				now
			) ** 2,
		pick.recentTemplateIds,
		random
	);
	return chosen?.question ?? null;
}
