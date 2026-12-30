import type {
	Case,
	CaseForms,
	Difficulty,
	DrillQuestion,
	Gender,
	Number_,
	PronounCaseForm,
	PronounCaseForms,
	PronounEntry,
	PronounFormContext,
	Progress,
	SentenceTemplate,
	WordEntry
} from '../types';
import { isCase, isNumber } from '../types';
import pronounBankData from '../data/pronoun_bank.json';
import pronounTemplateData from '../data/pronoun_templates.json';
import curriculumData from '../data/curriculum.json';
import { getBlockedLemmaSet } from './lemma-blocks';
import { cellWeight, pronounCellKey, weightedPick } from './spacing';

// ---------------------------------------------------------------------------
// Raw JSON interfaces (pre-validation)
// ---------------------------------------------------------------------------

interface RawPronounCaseForm {
	prep: string;
	bare: string;
}

type RawPronounCaseForms = Record<string, RawPronounCaseForm>;

interface RawPronounEntry {
	lemma: string;
	translation: string;
	gender: string | null;
	difficulty: string;
	categories: string[];
	forms: {
		sg: RawPronounCaseForms | null;
		pl: RawPronounCaseForms | null;
	};
	notes: Record<string, string | undefined>;
}

interface RawPronounTemplate {
	id: string;
	template: string;
	requiredCase: string;
	number: string;
	trigger: string;
	why: string;
	difficulty: string;
	pronounCategory?: string;
	requiredPronoun?: string;
	formContext?: string;
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

const VALID_GENDERS = new Set<string>(['m', 'f', 'n']);
const VALID_DIFFICULTIES = new Set<string>(['A1', 'A2', 'B1', 'B2']);
const VALID_FORM_CONTEXTS = new Set<string>(['prep', 'bare', 'either']);

function isGender(value: string): value is Gender {
	return VALID_GENDERS.has(value);
}

function isDifficulty(value: string): value is Difficulty {
	return VALID_DIFFICULTIES.has(value);
}

function isFormContext(value: string): value is PronounFormContext {
	return VALID_FORM_CONTEXTS.has(value);
}

function validatePronounCaseForms(raw: RawPronounCaseForms, lemma: string): PronounCaseForms {
	function getCaseForm(c: Case): PronounCaseForm {
		const entry = raw[c];
		if (!entry || typeof entry.prep !== 'string' || typeof entry.bare !== 'string') {
			throw new Error(`Missing or invalid case form "${c}" for pronoun "${lemma}"`);
		}
		return { prep: entry.prep, bare: entry.bare };
	}
	return {
		nom: getCaseForm('nom'),
		gen: getCaseForm('gen'),
		dat: getCaseForm('dat'),
		acc: getCaseForm('acc'),
		voc: getCaseForm('voc'),
		loc: getCaseForm('loc'),
		ins: getCaseForm('ins')
	};
}

// ---------------------------------------------------------------------------
// Caches
// ---------------------------------------------------------------------------

let cachedPronounBank: PronounEntry[] | null = null;
let cachedPronounTemplates: SentenceTemplate[] | null = null;

// ---------------------------------------------------------------------------
// 1. loadPronounBank
// ---------------------------------------------------------------------------

export function loadPronounBank(): PronounEntry[] {
	if (cachedPronounBank) return cachedPronounBank;

	const rawEntries: RawPronounEntry[] = pronounBankData;
	cachedPronounBank = rawEntries.map((entry) => {
		if (!isDifficulty(entry.difficulty)) {
			throw new Error(`Invalid difficulty "${entry.difficulty}" for pronoun "${entry.lemma}"`);
		}

		let gender: Gender | null = null;
		if (entry.gender !== null) {
			if (!isGender(entry.gender)) {
				throw new Error(`Invalid gender "${entry.gender}" for pronoun "${entry.lemma}"`);
			}
			gender = entry.gender;
		}

		let sg: PronounCaseForms | null = null;
		let pl: PronounCaseForms | null = null;

		if (entry.forms.sg !== null) {
			sg = validatePronounCaseForms(entry.forms.sg, entry.lemma);
		}
		if (entry.forms.pl !== null) {
			pl = validatePronounCaseForms(entry.forms.pl, entry.lemma);
		}

		if (sg === null && pl === null) {
			throw new Error(`Pronoun "${entry.lemma}" has neither sg nor pl forms`);
		}

		// Filter out undefined values from notes
		const notes: Record<string, string> = {};
		for (const [key, value] of Object.entries(entry.notes)) {
			if (value !== undefined) {
				notes[key] = value;
			}
		}

		const pronoun: PronounEntry = {
			lemma: entry.lemma,
			translation: entry.translation,
			gender,
			difficulty: entry.difficulty,
			categories: entry.categories,
			forms: { sg, pl },
			notes
		};
		return pronoun;
	});

	return cachedPronounBank;
}

// ---------------------------------------------------------------------------
// 2. loadPronounTemplates
// ---------------------------------------------------------------------------

export function loadPronounTemplates(): SentenceTemplate[] {
	if (cachedPronounTemplates) return cachedPronounTemplates;

	const rawEntries: RawPronounTemplate[] = pronounTemplateData;
	cachedPronounTemplates = rawEntries.map((entry) => {
		if (!isCase(entry.requiredCase)) {
			throw new Error(
				`Invalid requiredCase "${entry.requiredCase}" in pronoun template "${entry.id}"`
			);
		}
		if (!isNumber(entry.number)) {
			throw new Error(`Invalid number "${entry.number}" in pronoun template "${entry.id}"`);
		}
		if (!isDifficulty(entry.difficulty)) {
			throw new Error(`Invalid difficulty "${entry.difficulty}" in pronoun template "${entry.id}"`);
		}

		const mapped: SentenceTemplate = {
			id: entry.id,
			template: entry.template,
			lemmaCategory: entry.pronounCategory ?? 'pronoun',
			requiredCase: entry.requiredCase,
			number: entry.number,
			trigger: entry.trigger,
			why: entry.why,
			difficulty: entry.difficulty,
			// Every pronoun sentence belongs to the Mě, tě, ho deck.
			topics: ['pronouns']
		};

		if (entry.pronounCategory) {
			mapped.pronounCategory = entry.pronounCategory;
		}
		if (entry.requiredPronoun) {
			mapped.requiredPronoun = entry.requiredPronoun;
		}
		if (entry.formContext && isFormContext(entry.formContext)) {
			mapped.formContext = entry.formContext;
		}

		return mapped;
	});

	return cachedPronounTemplates;
}

/**
 * Split a potentially slash-separated form string into individual forms.
 * e.g. "mne/mně" -> ["mne", "mně"]
 */
function splitForms(value: string): string[] {
	if (value === '') return [];
	return value.split('/').map((f) => f.trim());
}

// ---------------------------------------------------------------------------
// Helper: look up pronoun form
// ---------------------------------------------------------------------------

export function getPronounForm(
	pronoun: PronounEntry,
	case_: Case,
	number_: Number_
): PronounCaseForm | null {
	const caseForms = number_ === 'sg' ? pronoun.forms.sg : pronoun.forms.pl;
	if (!caseForms) return null;
	return caseForms[case_];
}

// ---------------------------------------------------------------------------
// 8. makePlaceholderWord
// ---------------------------------------------------------------------------

export function makePlaceholderWord(pronoun: PronounEntry): WordEntry {
	const gender: Gender = pronoun.gender ?? 'm';
	const emptyForms = (): CaseForms => ['', '', '', '', '', '', ''];
	// Placeholder: pronouns don't have noun paradigms; 'pán' is arbitrary but required by WordEntry type
	return {
		lemma: pronoun.lemma,
		translation: pronoun.translation,
		gender,
		animate: false,
		paradigm: 'pán',
		difficulty: pronoun.difficulty,
		categories: pronoun.categories,
		forms: {
			sg: emptyForms(),
			pl: emptyForms()
		}
	};
}

// ---------------------------------------------------------------------------
// Placeholder template for bare form-production drills
// ---------------------------------------------------------------------------

const PRONOUN_PLACEHOLDER_TEMPLATE: SentenceTemplate = {
	id: '_pronoun_form_production',
	template: '___',
	lemmaCategory: 'pronoun',
	requiredCase: 'nom',
	number: 'sg',
	trigger: '',
	why: 'form recall · no preposition',
	difficulty: 'A1'
};

// ---------------------------------------------------------------------------
// 3. generatePronounFormProduction
// ---------------------------------------------------------------------------

export function generatePronounFormProduction(
	pronoun: PronounEntry,
	case_: Case,
	number_: Number_
): DrillQuestion | null {
	const form = getPronounForm(pronoun, case_, number_);
	if (!form) return null;

	const bareForms = splitForms(form.bare);

	// Skip standalone form-production when no bare form exists (e.g. the locative,
	// which only occurs after a preposition). The prep-only forms (mně, tobě, něm,
	// ní, ...) are ungrammatical without a preposition; presenting them as a
	// standalone answer would teach learners to use n-forms / long forms in
	// contexts where they cannot occur.
	if (bareForms.length === 0) return null;

	const correctAnswer = bareForms[0];

	// acceptedAnswers is restricted to bare forms only — the placeholder template
	// has no preposition, so accepting prep-only variants (e.g. "němu" for `on dat`
	// when the bare answer is "mu") would mark a wrong-context answer as correct.
	const acceptedAnswers = Array.from(new Set(bareForms));

	return {
		word: makePlaceholderWord(pronoun),
		template: { ...PRONOUN_PLACEHOLDER_TEMPLATE, requiredCase: case_, number: number_ },
		correctAnswer,
		case: case_,
		number: number_,
		drillType: 'form_production',
		wordCategory: 'pronoun',
		pronoun,
		acceptedAnswers,
		// Form-production placeholder template has no preposition, so only the
		// bare/clitic form is correct. Keep this in sync with `acceptedAnswers`,
		// which is also bare-only.
		expectedFormContext: 'bare'
	};
}

// ---------------------------------------------------------------------------
// 4. generatePronounSentenceDrill
// ---------------------------------------------------------------------------

export function generatePronounSentenceDrill(
	template: SentenceTemplate,
	pronoun: PronounEntry
): DrillQuestion | null {
	const form = getPronounForm(pronoun, template.requiredCase, template.number);
	if (!form) return null;

	const prepForms = splitForms(form.prep);
	const bareForms = splitForms(form.bare);
	const formContext: PronounFormContext = template.formContext ?? 'either';

	let correctAnswer: string;
	let acceptedAnswers: string[];

	switch (formContext) {
		case 'prep': {
			if (prepForms.length === 0) return null;
			correctAnswer = prepForms[0];
			acceptedAnswers = Array.from(new Set(prepForms));
			break;
		}
		case 'bare': {
			if (bareForms.length === 0) return null;
			correctAnswer = bareForms[0];
			acceptedAnswers = Array.from(new Set(bareForms));
			break;
		}
		case 'either': {
			if (prepForms.length === 0 && bareForms.length === 0) return null;
			correctAnswer = prepForms.length > 0 ? prepForms[0] : bareForms[0];
			acceptedAnswers = Array.from(new Set([...prepForms, ...bareForms]));
			break;
		}
	}

	return {
		word: makePlaceholderWord(pronoun),
		template,
		correctAnswer,
		case: template.requiredCase,
		number: template.number,
		drillType: 'sentence_fill_in',
		wordCategory: 'pronoun',
		pronoun,
		acceptedAnswers,
		expectedFormContext: formContext
	};
}

// ---------------------------------------------------------------------------
// 5. getPronounCandidates
// ---------------------------------------------------------------------------

export function getPronounCandidates(
	template: SentenceTemplate,
	progress: Progress,
	chapterPronounLemmas?: string[]
): PronounEntry[] {
	const bank = loadPronounBank();
	// Lemma blocks are stored exactly as the bank lemma string (slash-lemmas
	// like "mě/mne" included), so direct === membership works.
	const blocked = getBlockedLemmaSet('pronoun', template.id);

	// If template specifies a required pronoun, return only that one
	if (template.requiredPronoun) {
		const required = template.requiredPronoun;
		let match = bank.filter(
			(p) => p.lemma === required || p.lemma.split('/').some((part) => part === required)
		);
		if (blocked.size > 0) match = match.filter((p) => !blocked.has(p.lemma));
		return match;
	}

	const unlockedDifficulties = getUnlockedDifficulties(progress.level);
	const fallback = template.lemmaCategory;
	const categoryCandidates: string[] = template.pronounCategory
		? [template.pronounCategory]
		: Array.isArray(fallback)
			? fallback
			: [fallback];

	let candidates = bank.filter(
		(p) =>
			p.categories.some((c) => categoryCandidates.includes(c)) &&
			unlockedDifficulties.includes(p.difficulty)
	);

	if (chapterPronounLemmas) {
		candidates = candidates.filter(
			(p) =>
				chapterPronounLemmas.includes(p.lemma) ||
				chapterPronounLemmas.some((lemma) => p.lemma.split('/').some((part) => part === lemma))
		);
	}

	if (blocked.size > 0) {
		candidates = candidates.filter((p) => !blocked.has(p.lemma));
	}

	return candidates;
}

/** Only the field read here; structural typing keeps this cast-free. */
const curriculum: Record<string, { unlocked_difficulty: string[] }> = curriculumData;

/**
 * The word difficulties a level unlocks, from curriculum.json like the noun
 * and adjective drills, so a change to the curriculum reaches pronouns too.
 */
function getUnlockedDifficulties(level: Difficulty): readonly string[] {
	return curriculum[level]?.unlocked_difficulty ?? [];
}

/**
 * Whether a pronoun can be asked on its own (form production) in a case and
 * number: only with a bare form. The locative has none for any pronoun, it
 * occurs only after a preposition.
 */
export function hasBarePronounForm(pronoun: PronounEntry, case_: Case, number_: Number_): boolean {
	const form = getPronounForm(pronoun, case_, number_);
	return form !== null && splitForms(form.bare).length > 0;
}

// ---------------------------------------------------------------------------
// 6. weightedRandomPronoun
// ---------------------------------------------------------------------------

/**
 * Pick a pronoun weighted by how due its spacing cell (pronoun × case ×
 * number) is: each pronoun is its own paradigm.
 */
export function weightedRandomPronoun(
	candidates: PronounEntry[],
	progress: Progress,
	case_: Case,
	number_: Number_,
	now: number = Date.now(),
	random: () => number = Math.random
): PronounEntry {
	if (candidates.length === 0) {
		throw new Error('weightedRandomPronoun called with empty candidates array');
	}

	const schedule = progress.cellSchedule ?? {};
	const weights = candidates.map((pronoun) =>
		cellWeight(schedule[pronounCellKey(pronoun.lemma, case_, number_)], now)
	);

	return weightedPick(candidates, weights, random);
}
