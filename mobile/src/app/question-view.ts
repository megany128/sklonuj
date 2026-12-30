import type { Case, DrillQuestion, DrillResult } from '$lib/types';
import { CASE_INDEX, CASE_LABELS, CASE_NUMBER, isCase } from '$lib/types';
import { applyPrepositionVoicing } from '$lib/engine/preposition-voicing';
import { explainWrongEnding } from '$lib/utils/wrong-ending';

/**
 * What the review screen shows for a question and its answer, worked out
 * apart from the markup so it can be tested. Nouns only, like the app.
 */

/** Templates that are a bare "give me this form", with no sentence to explain. */
const FORM_TEMPLATE_IDS = new Set(['_form_production']);

/** The word in the case and number the question asks for. */
export function targetForm(q: DrillQuestion): string {
	return q.word.forms[q.number][CASE_INDEX[q.case]];
}

/** The dictionary form in the question's number ("ženy" for a plural question). */
export function baseForm(q: DrillQuestion): string {
	return q.word.forms[q.number][0] || q.word.lemma;
}

/** The sentence either side of its blank, with the preposition voiced for the answer. */
export function sentenceParts(q: DrillQuestion): { before: string; after: string } {
	const [before = '', after = ''] = applyPrepositionVoicing(
		q.template.template,
		targetForm(q)
	).split('___');
	return { before, after };
}

/** Every spelling the "type it again" field accepts, lower-cased. */
export function acceptedForms(q: DrillQuestion): string[] {
	const forms = [
		...q.correctAnswer.split('/'),
		...(q.acceptedAnswers ?? []),
		...(q.word.variantForms?.[q.number]?.[CASE_INDEX[q.case]] ?? [])
	];
	return forms.map((form) => form.trim().toLowerCase()).filter((form) => form !== '');
}

function hash(text: string): number {
	let h = 0;
	for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
	return h;
}

/** A small seeded generator, so a question always offers the same choices. */
function seeded(seed: number): () => number {
	let s = seed | 0;
	return () => {
		s = (s + 0x6d2b79f5) | 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * The choices for a "which case?" question: the right one and up to two
 * others from the learner's level, in case order. Three large buttons fit
 * under a thumb; seven do not.
 */
export function caseChoices(q: DrillQuestion, cases: readonly Case[], max = 3): Case[] {
	const others = cases.filter((c) => c !== q.case);
	const random = seeded(hash(q.case + q.word.lemma + q.template.id));
	const shuffled = others
		.map((c) => ({ c, order: random() }))
		.sort((a, b) => a.order - b.order)
		.map((entry) => entry.c);
	return [q.case, ...shuffled.slice(0, max - 1)].sort((a, b) => CASE_NUMBER[a] - CASE_NUMBER[b]);
}

export type Tone = 'correct' | 'almost' | 'wrong' | 'skipped';

export interface Verdict {
	tone: Tone;
	title: string;
	/** One line on what went wrong, when there is something to say. */
	detail: string | null;
}

function numberWord(number: DrillQuestion['number']): string {
	return number === 'pl' ? 'plural' : 'singular';
}

/** The headline and the one-line diagnosis for an answer. */
export function verdictFor(result: DrillResult): Verdict {
	const q = result.question;
	const typed = result.userAnswer.trim();

	if (result.correct) {
		const title = result.retry
			? 'Got it this time'
			: result.hinted
				? 'Correct, with a hint'
				: 'Correct';
		if (result.nearMiss) {
			return {
				tone: 'almost',
				title: 'Correct, but watch the accents',
				detail: `It is written ${result.matchedForm ?? q.correctAnswer}.`
			};
		}
		const primary = q.correctAnswer.split('/')[0].trim();
		if (q.drillType !== 'case_identification' && typed.toLowerCase() !== primary.toLowerCase()) {
			return { tone: 'correct', title, detail: `Also accepted. More common: ${primary}.` };
		}
		return { tone: 'correct', title, detail: null };
	}

	if (q.drillType === 'case_identification') {
		const picked = isCase(result.userAnswer) ? result.userAnswer : null;
		return {
			tone: 'wrong',
			title: 'Not quite',
			detail: picked
				? `You chose ${CASE_LABELS[picked].toLowerCase()}. This is ${CASE_LABELS[q.case].toLowerCase()}.`
				: null
		};
	}

	if (result.skipped === true || typed === '') {
		return { tone: 'skipped', title: 'Here is the answer', detail: null };
	}
	if (result.nearMiss) {
		return {
			tone: 'almost',
			title: 'Almost: check the accents',
			detail: 'Right letters, but the accents count.'
		};
	}

	const other = result.accidentalCase;
	if (other) {
		if (other.case === q.case) {
			return {
				tone: 'wrong',
				title: 'Right case, wrong number',
				detail: `${typed} is ${numberWord(other.number)}. This needs the ${numberWord(q.number)}.`
			};
		}
		return {
			tone: 'wrong',
			title: 'Wrong case',
			detail: `${typed} is the ${CASE_LABELS[other.case].toLowerCase()}. This needs the ${CASE_LABELS[q.case].toLowerCase()}.`
		};
	}

	return {
		tone: 'wrong',
		title: 'Not quite',
		detail: explainWrongEnding(q.word, { case: q.case, number: q.number }, typed)
	};
}

export interface WhyLine {
	/** A leading label such as "Pattern" or "Note", shown in bold. */
	label: string | null;
	/** Text split on `**bold**` markers: odd pieces are the bold ones. */
	pieces: string[];
}

const LABEL = /^([A-Z][^:→]{0,40}):\s+(.+)$/;

function toLines(text: string): WhyLine[] {
	return text
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '')
		.map((line) => {
			const match = LABEL.exec(line);
			const body = match ? match[2] : line;
			return { label: match ? match[1] : null, pieces: body.split(/\*\*(.+?)\*\*/) };
		});
}

/**
 * The explanation under an answer: why the sentence takes this case, then
 * how this word forms it.
 */
export function whyLines(
	q: DrillQuestion,
	paradigmNotes: Record<string, string> | null
): { rule: WhyLine[]; note: WhyLine[] } {
	const rule = FORM_TEMPLATE_IDS.has(q.template.id) ? [] : toLines(q.template.why);
	// The screen already shows "voda → vody" in large type above the note.
	const note = toLines(paradigmNotes?.[`${q.case}_${q.number}`] ?? '').filter(
		(line) => line.label !== null || !/^\S+ → \S+$/.test(line.pieces.join(''))
	);
	return { rule, note };
}
