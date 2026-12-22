import { get } from 'svelte/store';
import type { Case, DrillResult, Number_ } from '$lib/types';
import { addMistake, mistakeRecords, type MistakeRecord } from '$lib/engine/mistakes';

/**
 * The app's use of the website's mistake list (`engine/mistakes.ts`, the same
 * storage key): every miss in a review is kept, a round of "Review mistakes"
 * asks the most recent ones again, and a right answer there takes the word
 * off the list.
 */

export interface MistakeKey {
	lemma: string;
	targetCase: Case;
	targetNumber: Number_;
}

/** Distinct noun misses, newest first. The app drills nouns only. */
export function nounMistakeKeys(records: readonly MistakeRecord[]): MistakeKey[] {
	const seen = new Set<string>();
	const keys: MistakeKey[] = [];
	for (const m of records) {
		if (m.wordCategory !== undefined && m.wordCategory !== 'noun') continue;
		const id = `${m.lemma}_${m.targetCase}_${m.targetNumber}`;
		if (seen.has(id)) continue;
		seen.add(id);
		keys.push({ lemma: m.lemma, targetCase: m.targetCase, targetNumber: m.targetNumber });
	}
	return keys;
}

export function currentMistakeKeys(): MistakeKey[] {
	return nounMistakeKeys(get(mistakeRecords));
}

/** Keep a wrong or shown answer for a later round. */
export function recordMiss(result: DrillResult): void {
	const q = result.question;
	addMistake({
		lemma: q.word.lemma,
		translation: q.word.translation,
		targetCase: q.case,
		targetNumber: q.number,
		userAnswer: result.userAnswer,
		correctAnswer: q.correctAnswer,
		drillType: q.drillType,
		sentence: q.drillType !== 'form_production' ? q.template?.template : undefined,
		wordCategory: 'noun'
	});
}

/** Answered right in a mistakes round: the word has earned its way off the list. */
export function resolveMiss(key: MistakeKey): void {
	mistakeRecords.update((list) =>
		list.filter(
			(m) =>
				m.lemma !== key.lemma ||
				m.targetCase !== key.targetCase ||
				m.targetNumber !== key.targetNumber
		)
	);
}

// "Review mistakes" on Today asks for the next review to be a mistakes round;
// the review screen takes the request when it opens.
let roundRequested = false;

export function requestMistakesRound(): void {
	roundRequested = true;
}

export function takeMistakesRoundRequest(): boolean {
	const requested = roundRequested;
	roundRequested = false;
	return requested;
}
