import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Difficulty, FocusTopic } from '../types';
import curriculumData from '../data/curriculum.json';
import {
	STEP_TARGET,
	availableSteps,
	formsTable,
	lessonStatus,
	lessonSteps,
	loadLessonState,
	planLesson,
	pronounTable,
	sanitizeLessonState,
	finishedIntro,
	saveIntro,
	stepCard,
	stepOf,
	stepReached
} from './deck-lessons';
import { deckSourceTemplates } from './deck-sources';
import { loadDeterminerBank } from './determiners';
import { FOCUS_DEFS, focusDef, templatesForFocus } from './focus';

const DECKS = FOCUS_DEFS.map((d) => d.id);

function deckTemplates(deck: FocusTopic, level?: Difficulty) {
	const all = templatesForFocus(deckSourceTemplates(focusDef(deck)), deck);
	if (level === undefined) return all;
	const config = curriculumData[level];
	return all.filter(
		(t) =>
			config.unlocked_cases.includes(t.requiredCase) &&
			config.unlocked_difficulty.includes(t.difficulty)
	);
}

const ids = (deck: FocusTopic, level: Difficulty) =>
	availableSteps(deck, deckTemplates(deck, level)).map((s) => s.id);

const cellText = (cell: { before: string; bold: string; after: string } | null | undefined) =>
	cell ? `${cell.before}${cell.bold}${cell.after}` : null;

describe('deck intro steps', () => {
	it.each(DECKS)('%s: every sentence belongs to exactly one step', (deck) => {
		const steps = lessonSteps(deck);
		expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
		for (const template of deckTemplates(deck)) {
			const matching = steps.filter((s) => s.matches(template));
			expect(
				matching.map((s) => s.id),
				template.id
			).toHaveLength(1);
			expect(stepOf(deck, template)?.id).toBe(matching[0].id);
		}
	});

	it.each(DECKS)('%s: every step has sentences, and a card that explains it', (deck) => {
		const steps = lessonSteps(deck);
		const all = deckTemplates(deck);
		for (const step of steps) {
			expect(all.some(step.matches), step.id).toBe(true);
			const card = stepCard(deck, focusDef(deck).label, step, steps);
			expect(card.kind).toBe('step');
			expect(card.key).toBe(`step:${deck}:${step.id}`);
			expect(card.line.length).toBeGreaterThan(20);
			expect(card.line.length).toBeLessThan(140);
			expect((card.examples?.length ?? 0) + (card.table?.rows.length ?? 0)).toBeGreaterThan(1);
			expect(card.secondary).toBe('Skip intro');
		}
	});

	it('introduces Kam? Kde? Odkud? one preposition at a time, places before people', () => {
		expect(ids('direction', 'A2')).toEqual(['do', 'v', 'z', 'na-acc', 'na-loc', 'k', 'u', 'od']);
		const steps = lessonSteps('direction');
		const card = stepCard('direction', 'Kam? Kde? Odkud?', steps[0], steps);
		expect(card.eyebrow).toBe('Kam? Kde? Odkud? · 1 of 8');
		expect(card.title).toBe('do + genitive');
		expect(card.case).toBe('gen');
		expect(card.question).toBe('Kam?');
	});

	it('leaves out a step the level has no sentences for', () => {
		// The dative opens at A2, so "k + dative" waits until then.
		expect(ids('direction', 'A1')).toEqual(['do', 'v', 'z', 'na-acc', 'na-loc', 'u', 'od']);
		expect(ids('verbs', 'A1')).toEqual(['acc', 'gen', 'loc']);
		expect(ids('verbs', 'A2')).toEqual(['acc', 'dat', 'acc-prep', 'gen', 'loc', 'ins']);
		expect(ids('numbers', 'A2')).toEqual(['one', 'few', 'many']);
	});

	it('pronouns: short forms first, then prepositions, then the later cases', () => {
		expect(ids('pronouns', 'A2')).toEqual(['acc-bare', 'dat-bare', 'acc-prep', 'dat-prep', 'gen']);
		expect(ids('pronouns', 'B1')).toEqual([
			'acc-bare',
			'dat-bare',
			'acc-prep',
			'dat-prep',
			'gen',
			'loc',
			'ins'
		]);
	});
});

describe('step tables', () => {
	it('lists the pronouns alone and after a preposition, from the bank', () => {
		const acc = pronounTable('acc', 'both', 'pro');
		expect(acc.head).toEqual(['', 'alone', 'after a preposition']);
		expect(acc.rows.map((r) => r.label)).toEqual(['já', 'ty', 'on', 'ona', 'my', 'vy', 'oni']);
		const row = (table: typeof acc, label: string) =>
			table.rows.find((r) => r.label === label)?.cells.map(cellText);
		expect(row(acc, 'ty')).toEqual(['tě', 'pro tebe']);
		expect(row(acc, 'on')).toEqual(['ho', 'pro něj']);
		expect(row(acc, 'oni')).toEqual(['je', 'pro ně']);
		// The preposition is voiced as the learner will see it: ke mně, se mnou.
		expect(row(pronounTable('dat', 'both', 'k'), 'já')).toEqual(['mi', 'ke mně']);
		expect(row(pronounTable('ins', 'prep', 's'), 'já')).toEqual(['se mnou']);
		expect(row(pronounTable('loc', 'prep', 'o'), 'ona')).toEqual(['o ní']);
		expect(row(pronounTable('dat', 'bare', ''), 'oni')).toEqual(['jim']);
	});

	it('puts genders that share a form on one row', () => {
		const ten = loadDeterminerBank().filter((d) => d.lemma === 'ten');
		const ins = formsTable(ten, 'ins');
		expect(ins.head).toEqual(['', 'ten']);
		expect(ins.rows.map((r) => [r.label, cellText(r.cells[0])])).toEqual([
			['masc. + neut.', 'tím'],
			['fem.', 'tou'],
			['plural', 'těmi']
		]);
		const acc = formsTable(ten, 'acc');
		expect(acc.rows.map((r) => [r.label, cellText(r.cells[0])])).toEqual([
			['masc. anim.', 'toho'],
			['masc. inanim.', 'ten'],
			['fem.', 'tu'],
			['neut.', 'to'],
			['pl. masc. + fem.', 'ty'],
			['pl. neut.', 'ta']
		]);
	});

	it('gives the determiner steps a column per word', () => {
		const step = lessonSteps('determiners').find((s) => s.id === 'gen');
		const table = step?.table?.();
		expect(table?.head).toEqual(['', 'můj', 'náš', 'ten']);
		expect(table?.rows[0].label).toBe('masc. + neut.');
		expect(table?.rows[0].cells.map(cellText)).toEqual(['mého', 'našeho', 'toho']);
	});
});

describe('planning the next question', () => {
	const steps = lessonSteps('direction');
	const all = () => true;
	const template = (trigger: string, requiredCase: 'gen' | 'loc') =>
		deckTemplates('direction').find(
			(t) => t.trigger === trigger && t.requiredCase === requiredCase
		);

	it('starts with the first step, and asks only its sentences', () => {
		const plan = planLesson({ steps, introduced: [], rightOnNewest: 0, askable: all });
		expect(plan.present?.id).toBe('do');
		const doTemplate = template('do', 'gen');
		const vTemplate = template('v', 'loc');
		expect(doTemplate && plan.filter?.(doTemplate)).toBe(true);
		expect(vTemplate && plan.filter?.(vTemplate)).toBe(false);
	});

	it('keeps to the steps met until the newest has enough right answers', () => {
		const vTemplate = template('v', 'loc');
		const zTemplate = template('z', 'gen');
		if (!vTemplate || !zTemplate) throw new Error('missing direction sentences');
		for (const random of [() => 0, () => 0.99]) {
			const plan = planLesson({
				steps,
				introduced: ['do', 'v'],
				rightOnNewest: STEP_TARGET - 1,
				askable: all,
				random
			});
			expect(plan.present).toBeNull();
			// The newest step either way; never one that hasn't been introduced.
			expect(plan.filter?.(vTemplate)).toBe(true);
			expect(plan.filter?.(zTemplate)).toBe(false);
		}
	});

	it('mixes earlier steps back in some of the time', () => {
		const doTemplate = template('do', 'gen');
		if (!doTemplate) throw new Error('missing direction sentences');
		const plan = (random: () => number) =>
			planLesson({ steps, introduced: ['do', 'v'], rightOnNewest: 0, askable: all, random });
		expect(plan(() => 0).filter?.(doTemplate)).toBe(false);
		expect(plan(() => 0.99).filter?.(doTemplate)).toBe(true);
	});

	it('introduces the next step once the newest is known', () => {
		const plan = planLesson({
			steps,
			introduced: ['do', 'v'],
			rightOnNewest: STEP_TARGET,
			askable: all
		});
		expect(plan.present?.id).toBe('z');
	});

	it('waits with a step the learner’s filters leave no sentence for', () => {
		// Only the genitive picked: "v + locative" cannot be asked yet.
		const plan = planLesson({
			steps,
			introduced: ['do'],
			rightOnNewest: STEP_TARGET,
			askable: (s) => s.case === 'gen'
		});
		expect(plan.present).toBeNull();
		const doTemplate = template('do', 'gen');
		expect(doTemplate && plan.filter?.(doTemplate)).toBe(true);
	});

	it('a sentence from a step not met yet is not ready to be asked', () => {
		const doTemplate = template('do', 'gen');
		const vTemplate = template('v', 'loc');
		if (!doTemplate || !vTemplate) throw new Error('missing a direction sentence');
		// A replay starts from nothing: even a missed "do" question waits.
		expect(stepReached(steps, [], doTemplate)).toBe(false);
		expect(stepReached(steps, ['do'], doTemplate)).toBe(true);
		expect(stepReached(steps, ['do'], vTemplate)).toBe(false);
		// With the intro over, everything may come back.
		const every = steps.map((s) => s.id);
		expect(stepReached(steps, every, vTemplate)).toBe(true);
	});

	it('opens the whole deck when every step has been met', () => {
		const introduced = steps.map((s) => s.id);
		expect(planLesson({ steps, introduced, rightOnNewest: 0, askable: all })).toEqual({
			present: null,
			filter: null
		});
		expect(lessonStatus(steps, introduced)).toMatchObject({ total: 8, met: 8, next: null });
		expect(lessonStatus(steps, ['do'])).toMatchObject({ met: 1 });
		expect(lessonStatus(steps, ['do']).next?.id).toBe('v');
	});

	it('a step a new level opens is introduced at once, and is then the newest', () => {
		// Everything A1 offers was met; A2 adds "k + dative", earlier in the order.
		const met = finishedIntro(steps.filter((s) => s.id !== 'k'));
		const plan = planLesson({ steps, introduced: met.met, rightOnNewest: met.right, askable: all });
		expect(plan.present?.id).toBe('k');
		expect(lessonStatus(steps, [...met.met, 'k']).newest?.id).toBe('k');
	});
});

describe('steps met', () => {
	const storage = new Map<string, string>();

	beforeEach(() => {
		storage.clear();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => void storage.set(key, value),
			removeItem: (key: string) => void storage.delete(key)
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('remembers them per deck on this device, and forgets them for a replay', () => {
		expect(loadLessonState()).toEqual({});
		saveIntro('direction', { met: ['do', 'v', 'do'], right: 1 });
		saveIntro('pronouns', { met: ['acc-bare'], right: 0 });
		expect(loadLessonState()).toEqual({
			direction: { met: ['do', 'v'], right: 1 },
			pronouns: { met: ['acc-bare'], right: 0 }
		});
		saveIntro('direction', { met: [], right: 0 });
		expect(loadLessonState().direction).toEqual({ met: [], right: 0 });
	});

	it('drops unknown decks and steps from whatever was stored', () => {
		expect(
			sanitizeLessonState({
				direction: { met: ['do', 'nope', 3], right: 99 },
				bogus: { met: ['do'], right: 0 },
				verbs: ['acc'],
				numbers: { met: 'one' },
				pronouns: { met: ['gen'], right: 'two' }
			})
		).toEqual({
			direction: { met: ['do'], right: STEP_TARGET },
			pronouns: { met: ['gen'], right: 0 }
		});
		storage.set('sklonuj_deck_intros', '{not json');
		expect(loadLessonState()).toEqual({});
	});

	it('still moves on when storage refuses the write', () => {
		vi.stubGlobal('localStorage', {
			getItem: () => null,
			setItem: () => {
				throw new Error('quota');
			}
		});
		saveIntro('verbs', { met: ['acc'], right: 0 });
		expect(loadLessonState().verbs?.met).toEqual(['acc']);
		// A later write that goes through is read from storage again.
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => storage.get(key) ?? null,
			setItem: (key: string, value: string) => void storage.set(key, value)
		});
		saveIntro('verbs', { met: ['acc', 'dat'], right: 0 });
		expect(loadLessonState().verbs?.met).toEqual(['acc', 'dat']);
	});

	it('a skipped intro has every step met and nothing left to prove', () => {
		const steps = lessonSteps('numbers');
		expect(finishedIntro(steps)).toEqual({ met: ['one', 'few', 'many'], right: STEP_TARGET });
	});
});
