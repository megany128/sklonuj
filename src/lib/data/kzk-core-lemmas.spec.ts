import { describe, expect, it } from 'vitest';
import kzkChapters from './kzk_chapters.json';
import wordBank from './word_bank.json';

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

/** Every `coreLemmas` entry of one book, as "<chapter id>: <lemma>". */
function coreLemmasOf(book: unknown): { chapter: string; lemma: string }[] {
	if (!isRecord(book) || !Array.isArray(book.chapters)) return [];
	const out: { chapter: string; lemma: string }[] = [];
	for (const chapter of book.chapters) {
		if (!isRecord(chapter) || !Array.isArray(chapter.coreLemmas)) continue;
		const id = typeof chapter.id === 'string' ? chapter.id : '?';
		for (const lemma of chapter.coreLemmas) {
			if (typeof lemma === 'string') out.push({ chapter: id, lemma });
		}
	}
	return out;
}

const bankLemmas = new Set(wordBank.map((word) => word.lemma));

describe('kzk_chapters.json coreLemmas', () => {
	const books: Record<string, unknown> = kzkChapters;

	for (const bookId of ['kzk1', 'kzk2']) {
		it(`${bookId}: every core lemma is a noun in word_bank.json`, () => {
			const core = coreLemmasOf(books[bookId]);
			expect(core.length).toBeGreaterThan(0);
			const missing = core
				.filter(({ lemma }) => !bankLemmas.has(lemma))
				.map(({ chapter, lemma }) => `${chapter}: ${lemma}`);
			expect(missing).toEqual([]);
		});
	}
});

describe('word_bank.json animacy', () => {
	it('marks only masculine nouns animate', () => {
		// Czech marks animacy on masculines only. The engine reads `animate` as
		// "can be addressed" (canVocative), so a feminine or neuter noun carrying
		// it becomes eligible for vocative questions whatever it means.
		const wrong = wordBank
			.filter((word) => word.gender !== 'm' && word.animate)
			.map((word) => word.lemma);
		expect(wrong).toEqual([]);
	});
});
