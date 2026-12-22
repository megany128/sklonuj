import { get } from 'svelte/store';
import type {
	Case,
	Difficulty,
	DrillQuestion,
	DrillResult,
	Number_,
	Progress,
	SentenceTemplate,
	WordEntry
} from '$lib/types';
import { LEVEL_ORDER, isCase, isNumber, isParadigm } from '$lib/types';
import {
	generateCaseIdentification,
	generateFormProduction,
	generateSentenceDrill,
	getCandidates,
	hasValidForm,
	loadTemplates,
	loadWordBank,
	pickWeightedTemplate,
	templateTakesWord,
	weightedRandom,
	type CurriculumLevel
} from '$lib/engine/drill';
import { nounCellsByCase } from '$lib/engine/cell-pools';
import { pickWeightedCase, progress } from '$lib/engine/progress';
import { enqueueRetry, takeDueRetry, type RetryItem } from '$lib/engine/retry-queue';
import curriculumData from '$lib/data/curriculum.json';
import kzkChaptersData from '$lib/data/kzk_chapters.json';
import type { ChapterSelection } from '$lib/engine/chapter-selection';
import { dueCells } from './due';
import type { MistakeKey } from './mistakes';
import { activeChapter, settings } from './settings';

const curriculum: Record<string, CurriculumLevel> = curriculumData;

/** Questions in one review, not counting re-asks of the ones missed. */
export const SESSION_LENGTH = 10;
/** Roughly how long one question takes, for the "about N min" estimate. */
const SECONDS_PER_QUESTION = 18;
/** At most this share of a review is due patterns; the rest is new ground. */
const DUE_SHARE = 0.7;
const RECENT_LEMMAS = 8;
const RECENT_TEMPLATES = 6;
/**
 * Re-asks in one review. A miss comes back once; a review that goes badly
 * must still end near its promised length, and the spacing schedule brings
 * the rest back tomorrow.
 */
export const MAX_REASKS = 4;
/** Share of plural questions once a case has both numbers open. */
const PLURAL_SHARE = 0.35;

export function sessionMinutes(length: number = SESSION_LENGTH): number {
	return Math.max(1, Math.round((length * SECONDS_PER_QUESTION) / 60));
}

/** What a CEFR level lets the app ask, read from the shared curriculum. */
export interface LevelRules {
	level: Difficulty;
	cases: Case[];
	difficulties: Difficulty[];
	/** `after_singular`: a case's plural opens once its singular is at 60%. */
	plural: 'none' | 'after_singular' | 'all';
	/**
	 * A textbook chapter's vocabulary (its own words and every earlier
	 * chapter's). When set, questions use these words whatever their level;
	 * null is free practice, where the level's difficulties pick the words.
	 */
	chapterWords: WordEntry[] | null;
	/** What to call these rules on screen: "A1", or "Lekce 5". */
	label: string;
}

function isDifficulty(value: string): value is Difficulty {
	return LEVEL_ORDER.some((level) => level === value);
}

export function levelRules(level: Difficulty): LevelRules {
	const entry = curriculum[level];
	return {
		level,
		label: level,
		chapterWords: null,
		cases: entry.unlocked_cases.filter(isCase),
		difficulties: entry.unlocked_difficulty.filter(isDifficulty),
		plural:
			entry.plural_unlocked === true
				? 'all'
				: entry.plural_unlocked === 'sg_first'
					? 'after_singular'
					: 'none'
	};
}

/** The fields of a chapter the app reads; the JSON's cases are plain strings. */
interface ChapterData {
	id: string;
	label: string;
	subtitle: string;
	unlockedCases: string[];
	pluralUnlocked: boolean;
	coreLemmas: string[];
}
const BOOKS: Record<ChapterSelection['book'], { label: string; chapters: ChapterData[] }> =
	kzkChaptersData;

export interface ChapterChoice {
	selection: ChapterSelection;
	label: string;
	subtitle: string;
	cases: Case[];
}

/** Every chapter of a book, for the picker. */
export function chapterChoices(book: ChapterSelection['book']): ChapterChoice[] {
	return BOOKS[book].chapters.map((ch) => ({
		selection: { book, chapter: ch.id },
		label: ch.label,
		subtitle: ch.subtitle,
		cases: ch.unlockedCases.filter(isCase)
	}));
}

export const BOOK_LABELS: Record<ChapterSelection['book'], string> = {
	kzk1: BOOKS.kzk1.label,
	kzk2: BOOKS.kzk2.label
};

/** Lessons 1-12 of the first book are A1, the rest of it A2, the second book B1. */
function chapterLevel(book: ChapterSelection['book'], index: number): Difficulty {
	if (book === 'kzk2') return 'B1';
	return index < 12 ? 'A1' : 'A2';
}

/**
 * What a textbook chapter lets the app ask: the chapter's cases, plural only
 * once the book has introduced it, and the words of this chapter and every
 * earlier one. Sentences stay at the level the chapter sits at.
 */
export function chapterRules(selection: ChapterSelection): LevelRules | null {
	const chapters = BOOKS[selection.book].chapters;
	const index = chapters.findIndex((ch) => ch.id === selection.chapter);
	if (index < 0) return null;
	const chapter = chapters[index];
	const level = chapterLevel(selection.book, index);
	const lemmas = new Set(
		chapters.slice(0, index + 1).flatMap((ch) => ch.coreLemmas.map((l) => l.toLowerCase()))
	);
	return {
		level,
		label: chapter.label,
		cases: chapter.unlockedCases.filter(isCase),
		difficulties: levelRules(level).difficulties,
		plural: chapter.pluralUnlocked ? 'all' : 'none',
		chapterWords: loadWordBank().filter((w) => lemmas.has(w.lemma.toLowerCase()))
	};
}

/** The rules in force: the chosen chapter's, or else the level's. */
export function activeRules(prog: Progress): LevelRules {
	const chapter = activeChapter(get(settings));
	return (chapter === null ? null : chapterRules(chapter)) ?? levelRules(prog.level);
}

/** The numbers a case can be asked in right now (mirrors `getCandidates`). */
export function numbersFor(rules: LevelRules, case_: Case, prog: Progress): Number_[] {
	if (rules.plural === 'none') return ['sg'];
	if (rules.plural === 'all') return ['sg', 'pl'];
	const sg = prog.caseScores[`${case_}_sg`];
	const accuracy = sg && sg.attempts > 0 ? sg.correct / sg.attempts : 0;
	return accuracy >= 0.6 ? ['sg', 'pl'] : ['sg'];
}

interface ParsedCell {
	kind: 'production' | 'recognition';
	paradigm: string | null;
	case_: Case;
	number_: Number_;
}

/** Noun production (`n:`) and case recognition (`c:`) cells; null otherwise. */
export function parseCell(key: string): ParsedCell | null {
	const parts = key.split(':');
	if (parts[0] === 'n' && parts.length === 4) {
		const [, paradigm, case_, number_] = parts;
		if (!isParadigm(paradigm) || !isCase(case_) || !isNumber(number_)) return null;
		return { kind: 'production', paradigm, case_, number_ };
	}
	if (parts[0] === 'c' && parts.length === 3) {
		const [, case_, number_] = parts;
		if (!isCase(case_) || !isNumber(number_)) return null;
		return { kind: 'recognition', paradigm: null, case_, number_ };
	}
	return null;
}

/** Whether a scheduled cell is one this level can still be asked about. */
export function cellAccepted(rules: LevelRules, prog: Progress): (key: string) => boolean {
	return (key) => {
		const cell = parseCell(key);
		if (cell === null) return false;
		if (!rules.cases.includes(cell.case_)) return false;
		return numbersFor(rules, cell.case_, prog).includes(cell.number_);
	};
}

/** How many practised patterns are up for review at `at`, for this level. */
export function dueCount(prog: Progress, at: number): number {
	return dueCells(prog.cellSchedule ?? {}, at, cellAccepted(activeRules(prog), prog)).length;
}

export type Slot = { kind: 'due'; cellKey: string } | { kind: 'fresh' };

/**
 * Lay out one review: due patterns first in line for at most `DUE_SHARE` of
 * the questions, new ground for the rest, shuffled so the two are mixed.
 */
export function planSlots(
	dueKeys: readonly string[],
	length: number,
	random: () => number = Math.random
): Slot[] {
	const dueSlots = Math.min(dueKeys.length, Math.ceil(length * DUE_SHARE));
	const slots: Slot[] = [];
	for (let i = 0; i < dueSlots; i++) slots.push({ kind: 'due', cellKey: dueKeys[i] });
	while (slots.length < length) slots.push({ kind: 'fresh' });
	for (let i = slots.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[slots[i], slots[j]] = [slots[j], slots[i]];
	}
	return slots;
}

interface Recent {
	lemmas: string[];
	templates: string[];
}

function remember(buffer: string[], value: string, limit: number): void {
	buffer.push(value);
	if (buffer.length > limit) buffer.shift();
}

function pickWord(
	pool: WordEntry[],
	prog: Progress,
	case_: Case,
	number_: Number_,
	recent: Recent
): WordEntry {
	const unseen = pool.filter((w) => !recent.lemmas.includes(w.lemma));
	const picked = weightedRandom(unseen.length > 0 ? unseen : pool, prog, case_, number_);
	remember(recent.lemmas, picked.lemma, RECENT_LEMMAS);
	return picked;
}

function sentenceQuestion(
	rules: LevelRules,
	prog: Progress,
	case_: Case,
	number_: Number_,
	kind: 'sentence_fill_in' | 'case_identification',
	recent: Recent,
	wordFilter: (word: WordEntry) => boolean = () => true
): DrillQuestion | null {
	const pools = new Map<string, WordEntry[]>();
	const poolOf = (t: SentenceTemplate): WordEntry[] => {
		let pool = pools.get(t.id);
		if (pool === undefined) {
			// A chapter's words are asked whatever their level; the sentence must
			// still take the word on every other count.
			const candidates =
				rules.chapterWords === null
					? getCandidates(t, prog)
					: rules.chapterWords.filter((w) => templateTakesWord(t, w));
			pool = candidates.filter(wordFilter);
			pools.set(t.id, pool);
		}
		return pool;
	};
	const templates = loadTemplates().filter(
		(t) =>
			t.requiredCase === case_ &&
			t.number === number_ &&
			rules.difficulties.includes(t.difficulty) &&
			poolOf(t).length > 0
	);
	const template = pickWeightedTemplate(templates, (t) => poolOf(t).length, recent.templates);
	if (template === null) return null;
	const word = pickWord(poolOf(template), prog, case_, number_, recent);
	remember(recent.templates, template.id, RECENT_TEMPLATES);
	return kind === 'case_identification'
		? generateCaseIdentification(template, word)
		: generateSentenceDrill(template, word);
}

function formQuestion(
	words: WordEntry[],
	prog: Progress,
	case_: Case,
	number_: Number_,
	recent: Recent,
	wordFilter: (word: WordEntry) => boolean = () => true
): DrillQuestion | null {
	// Nominative singular is the dictionary form: nothing to decline.
	if (case_ === 'nom') return null;
	const pool = words.filter((w) => wordFilter(w) && hasValidForm(w, case_, number_));
	if (pool.length === 0) return null;
	return generateFormProduction(pickWord(pool, prog, case_, number_, recent), case_, number_);
}

function freshQuestion(
	rules: LevelRules,
	words: WordEntry[],
	prog: Progress,
	recent: Recent,
	random: () => number
): DrillQuestion | null {
	const roll = random();
	// "Which case?" needs at least two cases to choose between.
	const kind =
		roll < 0.6 || (roll < 0.8 && rules.cases.length < 2)
			? 'sentence_fill_in'
			: roll < 0.8
				? 'case_identification'
				: 'form_production';
	const numbers: Number_[] = rules.plural === 'none' ? ['sg'] : ['sg', 'pl'];
	const cells = nounCellsByCase(
		words,
		rules.cases,
		numbers,
		kind === 'case_identification' ? 'recognition' : 'production'
	);
	const cases = rules.cases.filter(
		(c) => (cells.get(c)?.length ?? 0) > 0 && (kind !== 'form_production' || c !== 'nom')
	);
	if (cases.length === 0) return null;
	const case_ = pickWeightedCase(cases, (c) => cells.get(c) ?? []);
	const open = numbersFor(rules, case_, prog);
	const number_: Number_ = open.includes('pl') && random() < PLURAL_SHARE ? 'pl' : 'sg';
	if (kind === 'form_production') return formQuestion(words, prog, case_, number_, recent);
	return (
		sentenceQuestion(rules, prog, case_, number_, kind, recent) ??
		formQuestion(words, prog, case_, number_, recent)
	);
}

function dueQuestion(
	cellKey: string,
	rules: LevelRules,
	words: WordEntry[],
	prog: Progress,
	recent: Recent,
	random: () => number
): DrillQuestion | null {
	const cell = parseCell(cellKey);
	if (cell === null) return null;
	const { case_, number_ } = cell;
	if (cell.kind === 'recognition') {
		return sentenceQuestion(rules, prog, case_, number_, 'case_identification', recent);
	}
	const sameParadigm = (w: WordEntry): boolean => w.paradigm === cell.paradigm && !w.irregular;
	const sentence = (): DrillQuestion | null =>
		sentenceQuestion(rules, prog, case_, number_, 'sentence_fill_in', recent, sameParadigm);
	const form = (): DrillQuestion | null =>
		formQuestion(words, prog, case_, number_, recent, sameParadigm);
	return random() < 0.7 ? (sentence() ?? form()) : (form() ?? sentence());
}

/**
 * The question for one past miss: the same word in the same case and number,
 * in a sentence when one takes it, as a bare form otherwise.
 */
function mistakeQuestion(key: MistakeKey, random: () => number): DrillQuestion | null {
	const word = loadWordBank().find((w) => w.lemma === key.lemma);
	if (word === undefined || !hasValidForm(word, key.targetCase, key.targetNumber)) return null;
	const sentences = loadTemplates().filter(
		(t) =>
			t.requiredCase === key.targetCase &&
			t.number === key.targetNumber &&
			templateTakesWord(t, word)
	);
	// Nominative singular is the dictionary form: only a sentence can ask it.
	const bare = key.targetCase !== 'nom';
	if (sentences.length > 0 && (!bare || random() < 0.7)) {
		return generateSentenceDrill(sentences[Math.floor(random() * sentences.length)], word);
	}
	return bare ? generateFormProduction(word, key.targetCase, key.targetNumber) : null;
}

export interface NextQuestion {
	question: DrillQuestion;
	/** A re-ask of a question missed earlier in this review. */
	retry: boolean;
}

export interface Session {
	/** The next question, or null when the review is finished. */
	next(): NextQuestion | null;
	/** Report the graded answer to the question `next()` last returned. */
	record(result: DrillResult): void;
	/** First-time questions answered so far. */
	readonly done: number;
	readonly total: number;
	readonly rules: LevelRules;
}

/**
 * One finite review: `length` questions led by the patterns that are due,
 * with the first few misses asked once more a few questions later (or at the
 * end, if the review runs out first).
 */
export function createSession(
	length: number = SESSION_LENGTH,
	now: number = Date.now(),
	random: () => number = Math.random,
	mistakes: readonly MistakeKey[] | null = null
): Session {
	const start = get(progress);
	const rules = activeRules(start);
	const words =
		rules.chapterWords ?? loadWordBank().filter((w) => rules.difficulties.includes(w.difficulty));
	// A round of past misses asks exactly those; nothing else is planned.
	const prepared =
		mistakes === null
			? null
			: mistakes
					.slice(0, length)
					.map((key) => mistakeQuestion(key, random))
					.filter((q): q is DrillQuestion => q !== null);
	const slots =
		prepared !== null
			? []
			: planSlots(
					dueCells(start.cellSchedule ?? {}, now, cellAccepted(rules, start)),
					length,
					random
				);
	const recent: Recent = { lemmas: [], templates: [] };
	let queue: RetryItem[] = [];
	let answered = 0;
	let done = 0;
	let reasksQueued = 0;
	let current: { retryAttempts: number | null } | null = null;

	function build(slot: Slot): DrillQuestion | null {
		const prog = get(progress);
		if (slot.kind === 'due') {
			const q = dueQuestion(slot.cellKey, rules, words, prog, recent, random);
			if (q !== null) return q;
		}
		for (let attempt = 0; attempt < 6; attempt++) {
			const q = freshQuestion(rules, words, prog, recent, random);
			if (q !== null) return q;
		}
		return null;
	}

	return {
		rules,
		total: prepared === null ? length : prepared.length,
		get done() {
			return done;
		},
		next() {
			const due = takeDueRetry(queue, answered, () => true);
			if (due !== null) {
				queue = due.rest;
				current = { retryAttempts: due.item.attempts };
				return { question: due.item.question, retry: true };
			}
			const ready = prepared?.shift();
			if (ready !== undefined) {
				current = { retryAttempts: null };
				return { question: ready, retry: false };
			}
			while (slots.length > 0) {
				const slot = slots.shift();
				const question = slot ? build(slot) : null;
				if (question !== null) {
					current = { retryAttempts: null };
					return { question, retry: false };
				}
			}
			// Out of new questions: finish with the misses still waiting their turn.
			const [waiting, ...rest] = queue;
			if (waiting === undefined) return null;
			queue = rest;
			current = { retryAttempts: waiting.attempts };
			return { question: waiting.question, retry: true };
		},
		record(result) {
			if (current === null) return;
			answered++;
			if (current.retryAttempts === null) done++;
			if (!result.correct && current.retryAttempts === null && reasksQueued < MAX_REASKS) {
				queue = enqueueRetry(queue, result.question, answered, 'app');
				reasksQueued++;
			}
			current = null;
		}
	};
}
