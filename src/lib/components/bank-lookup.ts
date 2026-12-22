import { loadWordBank } from '$lib/engine/drill';
import { loadDeclinableBank } from '$lib/engine/determiners';
import { stripDiacritics } from '$lib/utils/diacritics';
import type { WordEntry } from '$lib/types';

/**
 * Lemma lookups over the banks for the feedback and reference components,
 * built once on first use instead of scanning the bank for every question.
 * This module imports the drill engine, so it must stay out of the layout's
 * import graph (only page-level components may import it).
 */

let nounsByLemma: Map<string, WordEntry> | null = null;
let nounsByStrippedLemma: Map<string, WordEntry> | null = null;
let adjectiveLemmas: Set<string> | null = null;

function nounIndexes(): { exact: Map<string, WordEntry>; stripped: Map<string, WordEntry> } {
	if (nounsByLemma === null || nounsByStrippedLemma === null) {
		const exact = new Map<string, WordEntry>();
		const stripped = new Map<string, WordEntry>();
		// First entry wins, as a linear `.find` over the bank would.
		for (const word of loadWordBank()) {
			const lower = word.lemma.toLowerCase();
			if (!exact.has(lower)) exact.set(lower, word);
			const bare = stripDiacritics(lower);
			if (!stripped.has(bare)) stripped.set(bare, word);
		}
		nounsByLemma = exact;
		nounsByStrippedLemma = stripped;
	}
	return { exact: nounsByLemma, stripped: nounsByStrippedLemma };
}

/** The word-bank noun with this lemma, ignoring letter case. */
export function findBankNoun(lemma: string): WordEntry | null {
	return nounIndexes().exact.get(lemma.toLowerCase()) ?? null;
}

/** The first word-bank noun whose lemma matches once diacritics are dropped. */
export function findBankNounStripped(lemma: string): WordEntry | null {
	return nounIndexes().stripped.get(stripDiacritics(lemma.toLowerCase())) ?? null;
}

/** Whether the lemma (exact or without diacritics) is in the adjective / determiner bank. */
export function isDeclinableAdjectiveLemma(lemma: string): boolean {
	if (adjectiveLemmas === null) {
		const lemmas = new Set<string>();
		for (const entry of loadDeclinableBank()) {
			const lower = entry.lemma.toLowerCase();
			lemmas.add(lower);
			lemmas.add(stripDiacritics(lower));
		}
		adjectiveLemmas = lemmas;
	}
	const lower = lemma.toLowerCase();
	return adjectiveLemmas.has(lower) || adjectiveLemmas.has(stripDiacritics(lower));
}
