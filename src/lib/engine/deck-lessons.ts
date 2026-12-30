import type {
	AdjectiveEntry,
	AdjectiveGenderKey,
	Case,
	FocusTopic,
	Number_,
	PronounEntry,
	SentenceTemplate
} from '../types';
import { ALL_ADJECTIVE_GENDER_KEYS, CASE_LABELS } from '../types';
import { getAdjectiveForm } from './adjective-drill';
import { loadDeterminerBank } from './determiners';
import { isFocusTopic } from './focus';
import type { CardPhrase, CardTable, LearningCardModel } from './learning-cards';
import { countBucket, type CountBucket } from './numbers';
import { applyPrepositionVoicing } from './preposition-voicing';
import { pronounContext } from './pronoun-deck';
import { getPronounForm, loadPronounBank } from './pronoun-drill';
import { isRecord } from '../utils/is-record';

/**
 * A deck's intro: its ideas met one at a time. Each deck is cut into steps
 * (one preposition, one case, one counting rule), in the order worth learning
 * them. A new learner gets the first step's card, then questions on that step
 * only; a couple of right answers bring the next card, with the earlier steps
 * mixed back in. Once every step has been met the deck asks all its sentences.
 * The whole intro can be skipped, and replayed later.
 *
 * A step is told apart by its sentences (`matches`), so a step with no
 * sentence at the learner's level simply isn't part of the intro yet; it
 * gets its card when the level opens it.
 */
export interface LessonStep {
	id: string;
	/** Whether one of the deck's sentences practises this step. */
	matches: (template: SentenceTemplate) => boolean;
	title: string;
	/** Gives the card its case badge and colours. */
	case?: Case;
	/** The question the step answers ("Kam?", "komu? čemu?"). */
	question?: string;
	line: string;
	examples?: CardPhrase[];
	/** Built when the card is shown: the forms come from the word banks. */
	table?: () => CardTable;
	note?: CardPhrase;
}

/** Right answers on a step before the next one is introduced. */
export const STEP_TARGET = 2;

/** How often, while a step is new, the next question keeps to it. */
const NEWEST_SHARE = 0.65;

const p = (before: string, bold: string, after = ''): CardPhrase => ({ before, bold, after });

/** The preposition a sentence's rule names: "do", "na", "" for none. */
function prepOf(template: Pick<SentenceTemplate, 'trigger'>): string {
	return template.trigger.split('/')[0].trim().toLowerCase();
}

const prepStep =
	(prep: string, case_: Case) =>
	(t: SentenceTemplate): boolean =>
		t.requiredCase === case_ && prepOf(t) === prep;

// --- Kam? Kde? Odkud? ---------------------------------------------------
// Enclosed places first (do, v, z), then the "na" places, then people.

const DIRECTION_STEPS: LessonStep[] = [
	{
		id: 'do',
		matches: prepStep('do', 'gen'),
		title: 'do + genitive',
		case: 'gen',
		question: 'Kam?',
		line: 'Going into a place: a building, a town, a country.',
		examples: [p('Jdu do ', 'školy', '.'), p('Jedu do ', 'Prahy', '.')]
	},
	{
		id: 'v',
		matches: prepStep('v', 'loc'),
		title: 'v + locative',
		case: 'loc',
		question: 'Kde?',
		line: 'Being in that place. Before some sounds v becomes ve.',
		examples: [p('Jsem v ', 'Praze', '.'), p('Sedíme ve ', 'škole', '.')]
	},
	{
		id: 'z',
		matches: prepStep('z', 'gen'),
		title: 'z + genitive',
		case: 'gen',
		question: 'Odkud?',
		line: 'Coming out of a place, or back from it. Before some sounds z becomes ze.',
		examples: [p('Jdu z ', 'práce', '.'), p('Vracím se ze ', 'školy', '.')]
	},
	{
		id: 'na-acc',
		matches: prepStep('na', 'acc'),
		title: 'na + accusative',
		case: 'acc',
		question: 'Kam?',
		line: 'Going to an event, an open space or an office: these places take na, not do.',
		examples: [p('Jdu na ', 'poštu', '.'), p('Jdeme na ', 'koncert', '.')]
	},
	{
		id: 'na-loc',
		matches: prepStep('na', 'loc'),
		title: 'na + locative',
		case: 'loc',
		question: 'Kde?',
		line: 'Being at one of those places. The same na, but now with the locative.',
		examples: [p('Jsem na ', 'poště', '.'), p('Jsme na ', 'koncertě', '.')],
		note: p('Coming back is still z: ', 'z pošty')
	},
	{
		id: 'k',
		matches: prepStep('k', 'dat'),
		title: 'k + dative',
		case: 'dat',
		question: 'Kam?',
		line: 'Going to a person, to their place. Before some sounds k becomes ke.',
		examples: [p('Jdu k ', 'doktorovi', '.'), p('Jedu k ', 'babičce', '.')]
	},
	{
		id: 'u',
		matches: prepStep('u', 'gen'),
		title: 'u + genitive',
		case: 'gen',
		question: 'Kde?',
		line: 'Being at a person’s place.',
		examples: [p('Jsem u ', 'babičky', '.'), p('Bydlím u ', 'kamaráda', '.')]
	},
	{
		id: 'od',
		matches: prepStep('od', 'gen'),
		title: 'od + genitive',
		case: 'gen',
		question: 'Odkud?',
		line: 'Coming from a person.',
		examples: [p('Jdu od ', 'doktora', '.'), p('Vracím se od ', 'babičky', '.')]
	}
];

// --- Verbs + case -------------------------------------------------------
// The plain object first, then the cases a verb has to be learnt with.

const VERB_STEPS: LessonStep[] = [
	{
		id: 'acc',
		matches: (t) => t.requiredCase === 'acc' && prepOf(t) === '',
		title: 'Verb + accusative',
		case: 'acc',
		question: 'koho? co?',
		line: 'Most verbs put their object in the accusative: vidět, znát, hledat, potřebovat.',
		examples: [p('Vidím ', 'Petra', '.'), p('Hledám ', 'knihu', '.')]
	},
	{
		id: 'dat',
		matches: (t) => t.requiredCase === 'dat',
		title: 'Verb + dative',
		case: 'dat',
		question: 'komu? čemu?',
		line: 'Giving, telling and helping go to someone: dát, říct, pomáhat, děkovat, rozumět.',
		examples: [p('Pomáhám ', 'mámě', '.'), p('Děkuji ', 'bratrovi', '.')]
	},
	{
		id: 'acc-prep',
		matches: (t) => t.requiredCase === 'acc' && prepOf(t) !== '',
		title: 'Verb + na / o + accusative',
		case: 'acc',
		question: 'na koho? na co?',
		line: 'Some verbs bring their own preposition: čekat na, dívat se na, těšit se na, starat se o.',
		examples: [p('Čekám na ', 'autobus', '.'), p('Starám se o ', 'psa', '.')]
	},
	{
		id: 'gen',
		matches: (t) => t.requiredCase === 'gen',
		title: 'Verb + genitive',
		case: 'gen',
		question: 'koho? čeho?',
		line: 'A small group, mostly with se or si: bát se, ptát se, všimnout si, vážit si.',
		examples: [p('Bojím se ', 'psa', '.'), p('Ptám se ', 'učitele', '.')]
	},
	{
		id: 'loc',
		matches: (t) => t.requiredCase === 'loc',
		title: 'Verb + o / na + locative',
		case: 'loc',
		question: 'o kom? o čem?',
		line: 'Talking and thinking about something: mluvit o, přemýšlet o, snít o. Also záležet na.',
		examples: [p('Mluvíme o ', 'filmu', '.'), p('Přemýšlím o ', 'práci', '.')]
	},
	{
		id: 'ins',
		matches: (t) => t.requiredCase === 'ins',
		title: 'Verb + instrumental',
		case: 'ins',
		question: 'kým? čím?',
		line: 'What someone is or becomes (být, stát se), and verbs with s: souhlasit s, setkat se s.',
		examples: [p('Bratr je ', 'učitelem', '.'), p('Souhlasím s ', 'Petrem', '.')]
	}
];

// --- Kolik? Numbers -----------------------------------------------------

const bucketStep =
	(bucket: CountBucket) =>
	(t: SentenceTemplate): boolean =>
		countBucket(t) === bucket;

const NUMBER_STEPS: LessonStep[] = [
	{
		id: 'one',
		matches: bucketStep('one'),
		title: '1: jeden, jedna, jedno',
		line: 'One of something: the noun stays singular, and jeden takes its gender.',
		examples: [p('jeden ', 'dům'), p('jedna ', 'kniha'), p('jedno ', 'auto')]
	},
	{
		id: 'few',
		matches: bucketStep('few'),
		title: '2, 3, 4: dva, tři, čtyři',
		line: 'Two to four: plural, in the case the sentence needs. Dva is masculine; feminine and neuter take dvě.',
		examples: [p('dva ', 'domy'), p('dvě ', 'knihy'), p('tři ', 'auta')]
	},
	{
		id: 'many',
		matches: bucketStep('many'),
		title: '5 and up: pět, deset, kolik',
		case: 'gen',
		line: 'From five up, and after kolik, několik, hodně, málo: the genitive plural.',
		examples: [p('pět ', 'domů'), p('deset ', 'knih'), p('kolik ', 'aut', '?')]
	}
];

// --- Ten, ta, to and Můj, tvůj, ten: one case at a time -------------------

const GENDER_SHORT: Record<AdjectiveGenderKey, string> = {
	m_anim: 'masc. anim.',
	m_inanim: 'masc. inanim.',
	f: 'fem.',
	n: 'neut.'
};

/** "masc. + neut.", with the two masculines named as one when both are in. */
function gendersLabel(keys: readonly AdjectiveGenderKey[], number: Number_): string {
	if (keys.length === ALL_ADJECTIVE_GENDER_KEYS.length) {
		return number === 'pl' ? 'plural' : 'every gender';
	}
	const names: string[] = [];
	if (keys.includes('m_anim') && keys.includes('m_inanim')) names.push('masc.');
	else if (keys.includes('m_anim')) names.push(GENDER_SHORT.m_anim);
	else if (keys.includes('m_inanim')) names.push(GENDER_SHORT.m_inanim);
	if (keys.includes('f')) names.push(GENDER_SHORT.f);
	if (keys.includes('n')) names.push(GENDER_SHORT.n);
	return `${number === 'pl' ? 'pl. ' : ''}${names.join(' + ')}`;
}

/**
 * One case of the given words as a table: a column per word, a row per group
 * of genders that share every form (so "masc. + neut." is one row where the
 * two agree), singular then plural.
 */
export function formsTable(words: readonly AdjectiveEntry[], case_: Case): CardTable {
	const rows: CardTable['rows'] = [];
	for (const number of ['sg', 'pl'] as const) {
		const groups: { forms: string[]; keys: AdjectiveGenderKey[] }[] = [];
		for (const key of ALL_ADJECTIVE_GENDER_KEYS) {
			const forms = words.map((w) => getAdjectiveForm(w, key, case_, number) ?? '');
			const same = groups.find((g) => g.forms.join('|') === forms.join('|'));
			if (same) same.keys.push(key);
			else groups.push({ forms, keys: [key] });
		}
		for (const group of groups) {
			rows.push({
				label: gendersLabel(group.keys, number),
				cells: group.forms.map((form) => (form === '' ? null : p('', form)))
			});
		}
	}
	return { head: ['', ...words.map((w) => w.lemma)], rows };
}

function determiner(lemma: string): AdjectiveEntry {
	const found = loadDeterminerBank().find((d) => d.lemma === lemma);
	if (!found) throw new Error(`No determiner "${lemma}"`);
	return found;
}

/** What each case is for, in words true of ten and of můj and náš alike. */
const AGREEMENT_LINES: Record<Exclude<Case, 'voc'>, string> = {
	nom: 'The form to start from. It takes the gender of its noun.',
	acc: 'The object of the verb. Masculine animate borrows the genitive form; masculine inanimate and neuter keep the nominative.',
	gen: 'After z, do, bez, u, and for “of”. Masculine and neuter share a form.',
	loc: 'After v, na, o. Masculine and neuter share a form.',
	dat: 'To or for someone, and after k. Masculine and neuter share a form.',
	ins: 'After s (with), and for “by means of”. Masculine and neuter share a form.'
};

/** The order the cases open in (`curriculum.json`): A1's four, then A2's. */
const CASE_ORDER: Exclude<Case, 'voc'>[] = ['nom', 'acc', 'gen', 'loc', 'dat', 'ins'];

function agreementSteps(
	lemmas: readonly string[],
	examples: Record<Exclude<Case, 'voc'>, CardPhrase[]>,
	note?: CardPhrase
): LessonStep[] {
	return CASE_ORDER.map((case_) => ({
		id: case_,
		matches: (t: SentenceTemplate) => t.requiredCase === case_,
		title: CASE_LABELS[case_],
		case: case_,
		line: AGREEMENT_LINES[case_],
		table: () => formsTable(lemmas.map(determiner), case_),
		examples: examples[case_],
		note
	}));
}

const DEMONSTRATIVE_STEPS = agreementSteps(
	['ten'],
	{
		nom: [p('', 'Ten', ' pes spí.'), p('', 'Ta', ' kniha je nová.')],
		acc: [p('Vidím ', 'toho', ' psa.'), p('Čtu ', 'tu', ' knihu.')],
		gen: [p('Bojím se ', 'toho', ' psa.'), p('Jdu do ', 'té', ' školy.')],
		loc: [p('Bydlím v ', 'tom', ' domě.'), p('Mluvíme o ', 'té', ' knize.')],
		dat: [p('Pomáhám ', 'tomu', ' klukovi.'), p('Jdu k ', 'té', ' škole.')],
		ins: [p('Jdu s ', 'tím', ' klukem.'), p('Píšu ', 'tou', ' tužkou.')]
	},
	p('Tenhle and tento are the same forms plus -hle / -to: ', 'toho → tohohle, tohoto')
);

// Third-person subjects on purpose: with "I" or "you" Czech wants svůj.
const DETERMINER_STEPS = agreementSteps(
	['můj', 'náš', 'ten'],
	{
		nom: [p('To je ', 'můj', ' bratr.'), p('Kde je ', 'naše', ' auto?')],
		acc: [p('Petr zná ', 'mého', ' bratra.'), p('Jana má ', 'tvoji', ' knihu.')],
		gen: [p('To je auto ', 'mého', ' bratra.'), p('Jdou do ', 'naší', ' školy.')],
		loc: [p('Bydlí v ', 'našem', ' domě.'), p('Mluví o ', 'tvé', ' sestře.')],
		dat: [p('Pomáhá ', 'mému', ' bratrovi.'), p('Jde k ', 'naší', ' babičce.')],
		ins: [p('Jde s ', 'mým', ' bratrem.'), p('Mluví s ', 'naší', ' sestrou.')]
	},
	p('Tvůj goes like můj, and váš like náš: ', 'mého → tvého, našeho → vašeho')
);

// --- Pronouns -----------------------------------------------------------
// The short everyday forms first (accusative, then dative), then what a
// preposition does to each, then the cases that come later in the course.

/** The pronouns a table lists, in the order learners know them. */
const TABLE_PRONOUNS = ['já', 'ty', 'on', 'ona', 'my', 'vy', 'oni'];

function tablePronouns(): PronounEntry[] {
	const bank = loadPronounBank();
	return TABLE_PRONOUNS.flatMap((lemma) => bank.filter((pr) => pr.lemma === lemma));
}

function pronounForm(pronoun: PronounEntry, case_: Case, context: 'prep' | 'bare'): string {
	const number: Number_ = pronoun.forms.sg !== null ? 'sg' : 'pl';
	return (getPronounForm(pronoun, case_, number)?.[context] ?? '').split('/')[0].trim();
}

/** "ke **mně**": the form after a preposition, with the preposition voiced. */
function afterPrep(prep: string, form: string): CardPhrase {
	const [before = ''] = applyPrepositionVoicing(`${prep} ___`, form).split('___');
	return p(before, form);
}

/**
 * One case of the personal pronouns: the form on its own, the form after a
 * preposition (shown with `prep`), or both side by side.
 */
export function pronounTable(
	case_: Case,
	columns: 'bare' | 'prep' | 'both',
	prep: string
): CardTable {
	const head =
		columns === 'both'
			? ['', 'alone', 'after a preposition']
			: ['', columns === 'bare' ? 'alone' : 'after a preposition'];
	const rows = tablePronouns().map((pronoun) => {
		const bare = pronounForm(pronoun, case_, 'bare');
		const prepForm = pronounForm(pronoun, case_, 'prep');
		const bareCell = bare === '' ? null : p('', bare);
		const prepCell = prepForm === '' ? null : afterPrep(prep, prepForm);
		return {
			label: pronoun.lemma,
			cells: columns === 'both' ? [bareCell, prepCell] : [columns === 'bare' ? bareCell : prepCell]
		};
	});
	return { head, rows };
}

const pronounStep =
	(case_: Case, context?: 'prep' | 'bare') =>
	(t: SentenceTemplate): boolean =>
		t.requiredCase === case_ && (context === undefined || pronounContext(t) === context);

const PRONOUN_STEPS: LessonStep[] = [
	{
		id: 'acc-bare',
		matches: pronounStep('acc', 'bare'),
		title: 'Accusative: mě, tě, ho',
		case: 'acc',
		question: 'koho? co?',
		line: 'Who the verb is done to. Straight after the verb, with no preposition, Czech uses the short forms.',
		table: () => pronounTable('acc', 'bare', ''),
		examples: [p('Vidím ', 'tě', '.'), p('Znám ', 'ho', '.')]
	},
	{
		id: 'dat-bare',
		matches: pronounStep('dat', 'bare'),
		title: 'Dative: mi, ti, mu',
		case: 'dat',
		question: 'komu? čemu?',
		line: 'Who something is given, said or done for. Again no preposition, so the short forms.',
		table: () => pronounTable('dat', 'bare', ''),
		examples: [p('Dej ', 'mi', ' to.'), p('Pomůžu ', 'ti', '.')]
	},
	{
		id: 'acc-prep',
		matches: pronounStep('acc', 'prep'),
		title: 'Accusative after a preposition',
		case: 'acc',
		question: 'na koho? pro koho?',
		line: 'After na, pro, za: tě becomes tebe, and on, ona, oni start with n- (ho → něj, ji → ni, je → ně).',
		table: () => pronounTable('acc', 'both', 'pro'),
		examples: [p('Čekám na ', 'tebe', '.'), p('To je pro ', 'něj', '.')]
	},
	{
		id: 'dat-prep',
		matches: pronounStep('dat', 'prep'),
		title: 'Dative after a preposition',
		case: 'dat',
		question: 'ke komu?',
		line: 'The same after k, proti, díky: mi and ti become mně and tobě, and on, ona, oni start with n- (mu → němu).',
		table: () => pronounTable('dat', 'both', 'k'),
		examples: [p('Přijď ke ', 'mně', '.'), p('Jdu k ', 'němu', '.')]
	},
	{
		id: 'gen',
		matches: pronounStep('gen'),
		title: 'Genitive: bez tebe, u něj',
		case: 'gen',
		question: 'koho? čeho?',
		line: 'Mostly after bez, od, u, do. The forms are those of the accusative, except jí (ona) and jich (oni).',
		table: () => pronounTable('gen', 'both', 'u'),
		examples: [p('Bez ', 'tebe', ' to nejde.'), p('Bydlí u ', 'něj', '.')]
	},
	{
		id: 'loc',
		matches: pronounStep('loc'),
		title: 'Locative: o mně, o něm',
		case: 'loc',
		question: 'o kom? o čem?',
		line: 'Only ever after a preposition (o, na, v, po), so there is no short form to learn.',
		table: () => pronounTable('loc', 'prep', 'o'),
		examples: [p('Mluvili jsme o ', 'tobě', '.'), p('Přemýšlím o ', 'něm', '.')]
	},
	{
		id: 'ins',
		matches: pronounStep('ins'),
		title: 'Instrumental: se mnou, s ním',
		case: 'ins',
		question: 's kým? s čím?',
		line: 'With someone (s), or behind, in front of, between them (za, před, mezi).',
		table: () => pronounTable('ins', 'prep', 's'),
		examples: [p('Pojď se ', 'mnou', '.'), p('Sedím za ', 'ním', '.')]
	}
];

const LESSONS: Record<FocusTopic, readonly LessonStep[]> = {
	direction: DIRECTION_STEPS,
	verbs: VERB_STEPS,
	numbers: NUMBER_STEPS,
	demonstratives: DEMONSTRATIVE_STEPS,
	determiners: DETERMINER_STEPS,
	pronouns: PRONOUN_STEPS
};

/** Every step of a deck's intro, in teaching order. */
export function lessonSteps(deck: FocusTopic): readonly LessonStep[] {
	return LESSONS[deck];
}

/** The steps that have a sentence among `templates` (the deck's, at the learner's level). */
export function availableSteps(
	deck: FocusTopic,
	templates: readonly SentenceTemplate[]
): LessonStep[] {
	return LESSONS[deck].filter((step) => templates.some(step.matches));
}

/** The step a sentence practises, if any. */
export function stepOf(deck: FocusTopic, template: SentenceTemplate): LessonStep | null {
	return LESSONS[deck].find((step) => step.matches(template)) ?? null;
}

export interface LessonStatus {
	/** Steps the level offers. */
	total: number;
	/** Of those, how many the learner has met. */
	met: number;
	/** The newest step met: the one being practised. */
	newest: LessonStep | null;
	/** The first step not met yet; null once the intro is over. */
	next: LessonStep | null;
}

/**
 * `introduced` is in the order the steps were met, so its last is the newest
 * even when a level opens a step that sits earlier in the teaching order.
 */
export function lessonStatus(
	steps: readonly LessonStep[],
	introduced: readonly string[]
): LessonStatus {
	const met = introduced.flatMap((id) => steps.filter((s) => s.id === id));
	return {
		total: steps.length,
		met: met.length,
		newest: met[met.length - 1] ?? null,
		next: steps.find((s) => !introduced.includes(s.id)) ?? null
	};
}

/**
 * Whether the intro has reached the sentence's step, so it may be asked (a
 * missed question waiting to come back, say). Always true once the intro is
 * over, and for a sentence no step of the level covers.
 */
export function stepReached(
	steps: readonly LessonStep[],
	introduced: readonly string[],
	template: SentenceTemplate
): boolean {
	if (lessonStatus(steps, introduced).next === null) return true;
	const step = steps.find((s) => s.matches(template));
	return step === undefined || introduced.includes(step.id);
}

export interface LessonPlan {
	/** The step to introduce before the next question. */
	present: LessonStep | null;
	/** The sentences the next question may come from; null for the whole deck. */
	filter: ((template: SentenceTemplate) => boolean) | null;
}

/**
 * What the intro wants of the next question. With every step met: nothing,
 * the whole deck is open. Otherwise the next step is introduced as soon as
 * the newest one has `STEP_TARGET` right answers (or at once, when nothing
 * has been met), and until then questions keep to the steps met so far,
 * mostly the newest. A step the learner's own filters leave no sentence for
 * (`askable`) waits, so picking a case never dead-ends the deck.
 */
export function planLesson(opts: {
	/** The steps the level offers, in order. */
	steps: readonly LessonStep[];
	introduced: readonly string[];
	/** Right answers on the newest step since its card. */
	rightOnNewest: number;
	askable: (step: LessonStep) => boolean;
	random?: () => number;
}): LessonPlan {
	const { steps, introduced, askable } = opts;
	const random = opts.random ?? Math.random;
	const { newest, next } = lessonStatus(steps, introduced);
	if (next === null) return { present: null, filter: null };
	const passed = newest === null || opts.rightOnNewest >= STEP_TARGET;
	if (passed && askable(next)) return { present: next, filter: next.matches };
	const met = steps.filter((s) => introduced.includes(s.id) && askable(s));
	if (met.length === 0) return { present: null, filter: null };
	if (newest !== null && !passed && askable(newest) && random() < NEWEST_SHARE) {
		return { present: null, filter: newest.matches };
	}
	return { present: null, filter: (t) => met.some((s) => s.matches(t)) };
}

/** The card that introduces a step: "Kam? Kde? Odkud? · 2 of 8". */
export function stepCard(
	deck: FocusTopic,
	deckLabel: string,
	step: LessonStep,
	steps: readonly LessonStep[]
): LearningCardModel {
	const position = steps.findIndex((s) => s.id === step.id) + 1;
	return {
		kind: 'step',
		key: `step:${deck}:${step.id}`,
		eyebrow: position > 0 ? `${deckLabel} · ${position} of ${steps.length}` : deckLabel,
		title: step.title,
		case: step.case,
		question: step.question,
		line: step.line,
		table: step.table?.(),
		examples: step.examples,
		note: step.note,
		highlight: 'text',
		primary: 'Got it',
		secondary: 'Skip intro'
	};
}

// --- Where a learner is in each intro (this device only, like seen cards) ---

export interface DeckIntroState {
	/** Step ids met, in the order they were met. */
	met: string[];
	/** Right answers on the newest step since its card, up to `STEP_TARGET`. */
	right: number;
}

/** A deck with no entry has never been opened on this device. */
export type LessonState = Partial<Record<FocusTopic, DeckIntroState>>;

/** Every step of a deck met and known: its intro is over (or was skipped). */
export function finishedIntro(steps: readonly LessonStep[]): DeckIntroState {
	return { met: steps.map((s) => s.id), right: STEP_TARGET };
}

const STORAGE_KEY = 'sklonuj_deck_intros';

// Set only when storage refused a write, so an intro still moves on for this
// page load when storage is blocked or full.
let unsaved: LessonState | null = null;

export function sanitizeLessonState(raw: unknown): LessonState {
	const out: LessonState = {};
	if (!isRecord(raw)) return out;
	for (const [deck, value] of Object.entries(raw)) {
		if (!isFocusTopic(deck) || !isRecord(value)) continue;
		const { met, right } = value;
		if (!Array.isArray(met)) continue;
		const known = new Set(LESSONS[deck].map((s) => s.id));
		const ids = met.filter((id): id is string => typeof id === 'string' && known.has(id));
		out[deck] = {
			met: [...new Set(ids)],
			right:
				typeof right === 'number' && Number.isFinite(right)
					? Math.min(STEP_TARGET, Math.max(0, Math.floor(right)))
					: 0
		};
	}
	return out;
}

export function loadLessonState(): LessonState {
	if (unsaved !== null) return unsaved;
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		return raw ? sanitizeLessonState(JSON.parse(raw)) : {};
	} catch {
		return {};
	}
}

/** Record where `deck`'s intro has got to, and return every deck's. */
export function saveIntro(deck: FocusTopic, state: DeckIntroState): LessonState {
	const next = sanitizeLessonState({ ...loadLessonState(), [deck]: state });
	try {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
		unsaved = null;
	} catch {
		// Private mode or a full quota: remembered for this page load only.
		unsaved = next;
	}
	return next;
}
