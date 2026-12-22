/**
 * Which words a KzK chapter session drills. Pure module: the page builds the
 * pools (the chapter's own nouns, each earlier chapter's, and the level's
 * general nouns) and this picks the one the next question comes from.
 */

export type ChapterTier = 'current' | 'previous' | 'general';

export interface ChapterPools<T> {
	/** The selected chapter's own words. */
	current: T[];
	/** One list per earlier chapter of the book. */
	previous: T[][];
	/** Words from no chapter up to this one; empty when the chapter takes none. */
	general: T[];
}

/**
 * Share of questions per tier. Earlier chapters count per chapter, not per
 * word, so a book's hundreds of earlier nouns can't swamp the new ones.
 */
export const CHAPTER_TIER_WEIGHTS: Record<ChapterTier, number> = {
	current: 0.7,
	previous: 0.25,
	general: 0.05
};

/** General words join from this chapter (0-based index 12 = lesson 13) on. */
export const GENERAL_WORDS_FROM_CHAPTER_INDEX = 12;

const TIERS: ChapterTier[] = ['current', 'previous', 'general'];

/**
 * Pick a tier by `CHAPTER_TIER_WEIGHTS`, renormalised over the tiers that
 * have words. Null when none has.
 */
export function pickChapterTier(
	has: (tier: ChapterTier) => boolean,
	random: () => number = Math.random
): ChapterTier | null {
	const available = TIERS.filter(has);
	const total = available.reduce((sum, tier) => sum + CHAPTER_TIER_WEIGHTS[tier], 0);
	let roll = random() * total;
	for (const tier of available) {
		roll -= CHAPTER_TIER_WEIGHTS[tier];
		if (roll < 0) return tier;
	}
	return available.at(-1) ?? null;
}

/**
 * The words the next question picks from: one tier's words, and for earlier
 * chapters a single chapter chosen uniformly among those with words. Empty
 * when no pool has any.
 */
export function pickChapterPool<T>(
	pools: ChapterPools<T>,
	random: () => number = Math.random
): T[] {
	const earlier = pools.previous.filter((words) => words.length > 0);
	const tier = pickChapterTier(
		(t) =>
			t === 'current'
				? pools.current.length > 0
				: t === 'previous'
					? earlier.length > 0
					: pools.general.length > 0,
		random
	);
	if (tier === 'current') return pools.current;
	if (tier === 'general') return pools.general;
	if (tier === 'previous') return earlier[Math.floor(random() * earlier.length)];
	return [];
}

/**
 * Split `words` into chapter pools by lemma (case-insensitive). A lemma in
 * the current chapter counts only there; one listed in several earlier
 * chapters counts in the first. `general` is the words in no chapter, kept
 * only when `withGeneral`.
 */
export function splitChapterPools<T extends { lemma: string }>(
	words: T[],
	currentLemmas: string[],
	previousChapters: string[][],
	withGeneral: boolean
): ChapterPools<T> {
	const chapterOf = new Map<string, number>();
	previousChapters.forEach((lemmas, i) => {
		for (const l of lemmas) if (!chapterOf.has(l.toLowerCase())) chapterOf.set(l.toLowerCase(), i);
	});
	const currentSet = new Set(currentLemmas.map((l) => l.toLowerCase()));
	const pools: ChapterPools<T> = {
		current: [],
		previous: previousChapters.map(() => []),
		general: []
	};
	for (const w of words) {
		const key = w.lemma.toLowerCase();
		const earlier = chapterOf.get(key);
		if (currentSet.has(key)) pools.current.push(w);
		else if (earlier !== undefined) pools.previous[earlier].push(w);
		else if (withGeneral) pools.general.push(w);
	}
	return pools;
}

// --- Memoised chapter lookups ---

/** Chapter word lists kept at once; a learner switches between few chapters. */
const MAX_CACHED_LEMMA_LISTS = 8;

export interface ChapterWordIndex<W, K extends object> {
	/**
	 * The bank words a chapter teaches: those whose lemma is in `lemmas`
	 * (case-insensitive), in bank order. `lemmas` is the selected chapter's
	 * coreLemmas together with every earlier chapter's. The same array comes
	 * back for the same lemmas: do not mutate it.
	 */
	chapterWordsFor(lemmas: readonly string[]): readonly W[];
	/**
	 * Of those words, the ones `template` takes (the `takes` the index was
	 * made with). The same array comes back for the same lemmas and template:
	 * do not mutate it. What changes from question to question (the paradigm
	 * choice, the words already in the pool) is filtered at the call site,
	 * over this short list instead of the whole bank.
	 */
	chapterWordsForTemplate(lemmas: readonly string[], template: K): readonly W[];
}

/**
 * Chapter mode asks "which bank words does this chapter teach, and which of
 * them fit this sentence" once per sentence template per question. Answered
 * from scratch that is a new lemma set and a pass over the whole bank every
 * time, though the answers only change when the learner picks another
 * chapter. This index remembers them.
 *
 * `bank` is a getter so that making the index loads nothing, and so that this
 * module stays free of the word bank (it must not reach the layout's import
 * graph, see CLAUDE.md): pass `loadWordBank`. `takes` must be pure and depend
 * on nothing but the template and the word, e.g. `templateTakesWord`.
 *
 * Lemma lists are matched by identity first, then by content, so a list
 * rebuilt for every call still costs one string join, not a bank pass.
 */
export function createChapterWordIndex<W extends { lemma: string }, K extends object>(
	bank: () => readonly W[],
	takes: (template: K, word: W) => boolean
): ChapterWordIndex<W, K> {
	const byList = new WeakMap<readonly string[], readonly W[]>();
	const byContent = new Map<string, readonly W[]>();
	const byTemplate = new WeakMap<readonly W[], WeakMap<K, readonly W[]>>();

	function chapterWordsFor(lemmas: readonly string[]): readonly W[] {
		const sameList = byList.get(lemmas);
		if (sameList) return sameList;
		const key = lemmas.join('\n').toLowerCase();
		let words = byContent.get(key);
		if (!words) {
			const wanted = new Set(key.split('\n'));
			words = lemmas.length === 0 ? [] : bank().filter((w) => wanted.has(w.lemma.toLowerCase()));
			if (byContent.size >= MAX_CACHED_LEMMA_LISTS) {
				const oldest = byContent.keys().next();
				if (!oldest.done) byContent.delete(oldest.value);
			}
			byContent.set(key, words);
		}
		byList.set(lemmas, words);
		return words;
	}

	function chapterWordsForTemplate(lemmas: readonly string[], template: K): readonly W[] {
		const words = chapterWordsFor(lemmas);
		let perTemplate = byTemplate.get(words);
		if (!perTemplate) {
			perTemplate = new WeakMap();
			byTemplate.set(words, perTemplate);
		}
		let taken = perTemplate.get(template);
		if (!taken) {
			taken = words.filter((w) => takes(template, w));
			perTemplate.set(template, taken);
		}
		return taken;
	}

	return { chapterWordsFor, chapterWordsForTemplate };
}
