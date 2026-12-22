import { describe, expect, it } from 'vitest';
import { nounCellKey } from './spacing';
import {
	checkAnswer,
	generateFormProduction,
	generateCaseIdentification,
	generateSentenceDrill,
	getCandidates,
	loadTemplates,
	loadWordBank,
	weightedRandom,
	pickWeightedTemplate,
	applyPrepositionVoicing,
	casesWithContent,
	caseUnlockLevel,
	lockedCasesForLevel,
	hasValidForm
} from './drill.ts';
import type { Case, Difficulty, Progress } from '../types.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('loadWordBank', () => {
	it('returns non-empty array with expected shape', () => {
		const bank = loadWordBank();
		expect(bank.length).toBeGreaterThan(0);
		const first = bank[0];
		expect(first).toHaveProperty('lemma');
		expect(first).toHaveProperty('translation');
		expect(first).toHaveProperty('gender');
		expect(first).toHaveProperty('animate');
		expect(first).toHaveProperty('paradigm');
		expect(first).toHaveProperty('difficulty');
		expect(first).toHaveProperty('categories');
		expect(first).toHaveProperty('forms');
		expect(first.forms).toHaveProperty('sg');
		expect(first.forms).toHaveProperty('pl');
	});
});

describe('loadTemplates', () => {
	it('returns non-empty array of templates', () => {
		const templates = loadTemplates();
		expect(templates.length).toBeGreaterThan(0);
	});
});

describe('getCandidates', () => {
	it('filters by category - places template returns only words with places category', () => {
		const templates = loadTemplates();
		const placesTemplate = templates.find((t) => t.lemmaCategory === 'places');
		expect(placesTemplate).toBeDefined();
		if (!placesTemplate) return;
		const progress: Progress = {
			level: 'B1',
			caseScores: {},
			paradigmScores: {},
			lemmaScores: {},
			cellSchedule: {},
			lastSession: '',
			longestStreak: 0
		};
		const candidates = getCandidates(placesTemplate, progress);
		expect(candidates.length).toBeGreaterThan(0);
		for (const word of candidates) {
			expect(word.categories).toContain('places');
		}
	});
});

describe('generateFormProduction', () => {
	it('returns correct locative singular form for hrad', () => {
		const bank = loadWordBank();
		const hrad = bank.find((w) => w.lemma === 'hrad');
		expect(hrad).toBeDefined();
		if (!hrad) return;
		const question = generateFormProduction(hrad, 'loc', 'sg');
		expect(question).not.toBeNull();
		if (!question) return;
		expect(question.correctAnswer).toBe('hradě');
		expect(question.case).toBe('loc');
		expect(question.number).toBe('sg');
		expect(question.word.lemma).toBe('hrad');
		expect(question.drillType).toBe('form_production');
	});
});

describe('generateSentenceDrill', () => {
	it('returns correct answer for known template + word combo', () => {
		const templates = loadTemplates();
		const template = templates.find((t) => t.id === 'loc_v_001');
		expect(template).toBeDefined();
		if (!template) return;
		const bank = loadWordBank();
		const dum = bank.find((w) => w.lemma === 'dům');
		expect(dum).toBeDefined();
		if (!dum) return;
		const question = generateSentenceDrill(template, dum);
		expect(question).not.toBeNull();
		if (!question) return;
		// loc_v_001 requires loc sg; dům loc sg (index 5) = "domě"
		expect(question.correctAnswer).toBe('domě');
		expect(question.case).toBe('loc');
		expect(question.number).toBe('sg');
		expect(question.drillType).toBe('sentence_fill_in');
	});
});

describe('generateCaseIdentification', () => {
	it('returns the case abbreviation as correctAnswer', () => {
		const templates = loadTemplates();
		const template = templates.find((t) => t.id === 'loc_v_001');
		expect(template).toBeDefined();
		if (!template) return;
		const bank = loadWordBank();
		const dum = bank.find((w) => w.lemma === 'dům');
		expect(dum).toBeDefined();
		if (!dum) return;
		const question = generateCaseIdentification(template, dum);
		expect(question.correctAnswer).toBe('loc');
		expect(question.case).toBe('loc');
		expect(question.drillType).toBe('case_identification');
	});

	it('checkAnswer correctly validates case identification', () => {
		const templates = loadTemplates();
		const template = templates.find((t) => t.id === 'acc_vid_006');
		expect(template).toBeDefined();
		if (!template) return;
		const bank = loadWordBank();
		const word = bank[0];
		const question = generateCaseIdentification(template, word);
		const correct = checkAnswer(question, 'acc');
		expect(correct).not.toBeNull();
		if (!correct) return;
		expect(correct.correct).toBe(true);
		const wrong = checkAnswer(question, 'loc');
		expect(wrong).not.toBeNull();
		if (!wrong) return;
		expect(wrong.correct).toBe(false);
	});
});

describe('checkAnswer', () => {
	it('exact match returns correct true', () => {
		const bank = loadWordBank();
		const dum = bank.find((w) => w.lemma === 'dům');
		expect(dum).toBeDefined();
		if (!dum) return;
		const question = generateFormProduction(dum, 'loc', 'sg');
		expect(question).not.toBeNull();
		if (!question) return;
		const result = checkAnswer(question, 'domě');
		expect(result).not.toBeNull();
		if (!result) return;
		expect(result.correct).toBe(true);
		expect(result.nearMiss).toBe(false);
	});

	it('near miss with wrong diacritics counts as correct with nearMiss true', () => {
		const bank = loadWordBank();
		const dum = bank.find((w) => w.lemma === 'dům');
		expect(dum).toBeDefined();
		if (!dum) return;
		const question = generateFormProduction(dum, 'loc', 'sg');
		expect(question).not.toBeNull();
		if (!question) return;
		// correctAnswer is "domě", user types "dome" (missing háček)
		const result = checkAnswer(question, 'dome');
		expect(result).not.toBeNull();
		if (!result) return;
		expect(result.correct).toBe(true);
		expect(result.nearMiss).toBe(true);
	});

	it('wrong answer returns correct false and nearMiss false', () => {
		const bank = loadWordBank();
		const dum = bank.find((w) => w.lemma === 'dům');
		expect(dum).toBeDefined();
		if (!dum) return;
		const question = generateFormProduction(dum, 'loc', 'sg');
		expect(question).not.toBeNull();
		if (!question) return;
		// correctAnswer is "domě", user types "xyz" — completely wrong
		const result = checkAnswer(question, 'xyz');
		expect(result).not.toBeNull();
		if (!result) return;
		expect(result.correct).toBe(false);
		expect(result.nearMiss).toBe(false);
	});

	it('at A1, near-miss (wrong diacritics) counts as correct with nearMiss true', () => {
		const bank = loadWordBank();
		const dum = bank.find((w) => w.lemma === 'dům');
		expect(dum).toBeDefined();
		if (!dum) return;
		const question = generateFormProduction(dum, 'loc', 'sg');
		expect(question).not.toBeNull();
		if (!question) return;
		// correctAnswer is "domě", user types "dome" (missing háček), level A1
		const result = checkAnswer(question, 'dome', 'A1');
		expect(result).not.toBeNull();
		if (!result) return;
		expect(result.correct).toBe(true);
		expect(result.nearMiss).toBe(true);
	});

	it('at B1, near-miss (wrong diacritics) counts as INCORRECT with nearMiss true', () => {
		const bank = loadWordBank();
		const dum = bank.find((w) => w.lemma === 'dům');
		expect(dum).toBeDefined();
		if (!dum) return;
		const question = generateFormProduction(dum, 'loc', 'sg');
		expect(question).not.toBeNull();
		if (!question) return;
		// correctAnswer is "domě", user types "dome" (missing háček), level B1
		const result = checkAnswer(question, 'dome', 'B1');
		expect(result).not.toBeNull();
		if (!result) return;
		expect(result.correct).toBe(false);
		expect(result.nearMiss).toBe(true);
	});

	it('at B2, near-miss (wrong diacritics) counts as INCORRECT with nearMiss true', () => {
		const bank = loadWordBank();
		const dum = bank.find((w) => w.lemma === 'dům');
		expect(dum).toBeDefined();
		if (!dum) return;
		const question = generateFormProduction(dum, 'loc', 'sg');
		expect(question).not.toBeNull();
		if (!question) return;
		// correctAnswer is "domě", user types "dome" (missing háček), level B2
		const result = checkAnswer(question, 'dome', 'B2');
		expect(result).not.toBeNull();
		if (!result) return;
		expect(result.correct).toBe(false);
		expect(result.nearMiss).toBe(true);
	});

	it('at A2, near-miss (wrong diacritics) counts as correct with nearMiss true', () => {
		const bank = loadWordBank();
		const dum = bank.find((w) => w.lemma === 'dům');
		expect(dum).toBeDefined();
		if (!dum) return;
		const question = generateFormProduction(dum, 'loc', 'sg');
		expect(question).not.toBeNull();
		if (!question) return;
		// correctAnswer is "domě", user types "dome" (missing háček), level A2
		const result = checkAnswer(question, 'dome', 'A2');
		expect(result).not.toBeNull();
		if (!result) return;
		expect(result.correct).toBe(true);
		expect(result.nearMiss).toBe(true);
	});

	it('variant form is accepted as correct', () => {
		const bank = loadWordBank();
		const dum = bank.find((w) => w.lemma === 'dům');
		expect(dum).toBeDefined();
		if (!dum) return;
		const question = generateFormProduction(dum, 'loc', 'sg');
		expect(question).not.toBeNull();
		if (!question) return;
		// Primary form is "domě", variant is "domu" — both should be correct
		const result = checkAnswer(question, 'domu');
		expect(result).not.toBeNull();
		if (!result) return;
		expect(result.correct).toBe(true);
		expect(result.nearMiss).toBe(false);
	});
});

describe('applyPrepositionVoicing', () => {
	it('changes "bez ___" to "beze ___" before mne and mě only', () => {
		expect(applyPrepositionVoicing('Bez ___ to nejde.', 'mne')).toBe('Beze ___ to nejde.');
		expect(applyPrepositionVoicing('Šel jsem bez ___.', 'mě')).toBe('Šel jsem beze ___.');
		expect(applyPrepositionVoicing('Šel jsem bez ___.', 'tebe')).toBe('Šel jsem bez ___.');
		expect(applyPrepositionVoicing('Nejedu bez ___.', 'mapy')).toBe('Nejedu bez ___.');
	});

	it('voices on the word right after the preposition: an adjective before the noun', () => {
		// Multi-step questions with an adjective voice on the adjective.
		expect(applyPrepositionVoicing('Jdu s ___.', 'ségrami')).toBe('Jdu se ___.');
		expect(applyPrepositionVoicing('Jdu s ___.', 'malými')).toBe('Jdu s ___.');
	});

	it('changes "v ___" to "ve ___" before words starting with v', () => {
		const result = applyPrepositionVoicing('Bydlím v ___.', 'Vršovicích');
		expect(result).toBe('Bydlím ve ___.');
	});

	it('changes "s ___" to "se ___" before words starting with s', () => {
		const result = applyPrepositionVoicing('Jdu tam s ___.', 'sestrou');
		expect(result).toBe('Jdu tam se ___.');
	});

	it('keeps "s ___" before words starting with a vowel', () => {
		const result = applyPrepositionVoicing('Jdu tam s ___.', 'otcem');
		expect(result).toBe('Jdu tam s ___.');
	});

	it('changes "z ___" to "ze ___" before words starting with z', () => {
		const result = applyPrepositionVoicing('Přijel jsem z ___.', 'zahrady');
		expect(result).toBe('Přijel jsem ze ___.');
	});

	it('keeps template unchanged when no voicing needed', () => {
		const result = applyPrepositionVoicing('Bydlím v ___.', 'Praze');
		expect(result).toBe('Bydlím v ___.');
	});

	it('voices a capitalized sentence-initial preposition and keeps the capital', () => {
		expect(applyPrepositionVoicing('S ___ kamarádem jsme šli do kina.', 'starým')).toBe(
			'Se ___ kamarádem jsme šli do kina.'
		);
		expect(applyPrepositionVoicing('S ___ kamarádem jsme šli do kina.', 'dobrým')).toBe(
			'S ___ kamarádem jsme šli do kina.'
		);
	});

	it('voices before tř, dř, sl, zr, zl groups (ÚJČ)', () => {
		expect(applyPrepositionVoicing('Sedíme v ___.', 'třídě')).toBe('Sedíme ve ___.');
		expect(applyPrepositionVoicing('Je to z ___.', 'dřeva')).toBe('Je to ze ___.');
		expect(applyPrepositionVoicing('Jdu k ___.', 'slečně')).toBe('Jdu ke ___.');
		expect(applyPrepositionVoicing('Jdu k ___.', 'zrcadlu')).toBe('Jdu ke ___.');
		expect(applyPrepositionVoicing('Jdu k ___.', 'zlodějům')).toBe('Jdu ke ___.');
		expect(applyPrepositionVoicing('Ležím v ___.', 'slunci')).toBe('Ležím ve ___.');
	});

	it('keeps k unvocalized before dř and r/l groups', () => {
		expect(applyPrepositionVoicing('Jdu k ___.', 'dřevěné')).toBe('Jdu k ___.');
		expect(applyPrepositionVoicing('Jdu k ___.', 'bratrovi')).toBe('Jdu k ___.');
		expect(applyPrepositionVoicing('Bydlím v ___.', 'Brně')).toBe('Bydlím v ___.');
		expect(applyPrepositionVoicing('Jdu s ___.', 'trenérem')).toBe('Jdu s ___.');
	});

	it('voices before s/z/š/ž + consonant after k and v', () => {
		expect(applyPrepositionVoicing('Jdu k ___.', 'zdi')).toBe('Jdu ke ___.');
		expect(applyPrepositionVoicing('Stojím v ___.', 'sněhu')).toBe('Stojím ve ___.');
		expect(applyPrepositionVoicing('Jdu k ___.', 'zvířeti')).toBe('Jdu ke ___.');
	});

	it('handles lexicalized forms', () => {
		expect(applyPrepositionVoicing('Jdu tam s ___.', 'psem')).toBe('Jdu tam se ___.');
		expect(applyPrepositionVoicing('Jdu tam s ___.', 'lvem')).toBe('Jdu tam se ___.');
		expect(applyPrepositionVoicing('Jsem z ___.', 'vsi')).toBe('Jsem ze ___.');
		expect(applyPrepositionVoicing('Bydlím v ___.', 'městě')).toBe('Bydlím ve ___.');
		expect(applyPrepositionVoicing('Přijdu v ___.', 'měsíci')).toBe('Přijdu v ___.');
	});

	it('voices before mn- only for já and mnoho', () => {
		expect(applyPrepositionVoicing('Jdi k ___.', 'mně')).toBe('Jdi ke ___.');
		expect(applyPrepositionVoicing('Pojď s ___.', 'mnou')).toBe('Pojď se ___.');
		expect(applyPrepositionVoicing('V ___ zemích.', 'mnoha')).toBe('Ve ___ zemích.');
		expect(applyPrepositionVoicing('Bydlím v ___.', 'Mnichově')).toBe('Bydlím v ___.');
		expect(applyPrepositionVoicing('Jedu z ___.', 'Mnichova')).toBe('Jedu z ___.');
		expect(applyPrepositionVoicing('Záleží na tom v ___.', 'množství')).toBe(
			'Záleží na tom v ___.'
		);
	});

	it('does not touch a k/s/v/z that ends a longer word', () => {
		expect(applyPrepositionVoicing('Petrův ___ je tady.', 'vůz')).toBe('Petrův ___ je tady.');
	});
});

describe('weightedRandom', () => {
	it('returns a word from the candidates array', () => {
		const bank = loadWordBank();
		const candidates = bank.slice(0, 5);
		const progress: Progress = {
			level: 'A1',
			caseScores: {},
			paradigmScores: {},
			lemmaScores: {},
			cellSchedule: {},
			lastSession: '',
			longestStreak: 0
		};
		const picked = weightedRandom(candidates, progress, 'nom', 'sg');
		expect(candidates).toContainEqual(picked);
	});

	it('favors unseen lemmas over well-known ones of the same paradigm', () => {
		const bank = loadWordBank();
		const [known1, known2, unseen] = bank.filter((w) => w.paradigm === 'hrad');
		const candidates = [known1, known2, unseen];
		const progress: Progress = {
			level: 'A1',
			caseScores: {},
			paradigmScores: {},
			lemmaScores: {
				[`${known1.lemma}_loc_sg`]: { attempts: 20, correct: 20 },
				[`${known2.lemma}_loc_sg`]: { attempts: 20, correct: 20 }
			},
			cellSchedule: {},
			lastSession: '',
			longestStreak: 0
		};

		let unseenPicks = 0;
		const iterations = 1000;
		for (let i = 0; i < iterations; i++) {
			if (weightedRandom(candidates, progress, 'loc', 'sg') === unseen) unseenPicks++;
		}

		// Unseen lemma: weight 10. Seen lemmas: ~0.91 each, so ~85% of the picks.
		expect(unseenPicks).toBeGreaterThan(iterations * 0.7);
	});

	it('prefers a word whose spacing cell is due over one just practised', () => {
		const bank = loadWordBank();
		const hrad = bank.find((w) => w.paradigm === 'hrad');
		const zena = bank.find((w) => w.paradigm === 'žena');
		expect(hrad).toBeDefined();
		expect(zena).toBeDefined();
		if (!hrad || !zena) return;
		const candidates = [hrad, zena];
		const now = 10 * DAY_MS;
		// hrad's cell was just seen, žena's is a week overdue.
		const progress: Progress = {
			level: 'A1',
			caseScores: {},
			paradigmScores: {},
			lemmaScores: {},
			cellSchedule: {
				[nounCellKey('hrad', 'loc', 'sg')]: { last: now, box: 1, streak: 1 },
				[nounCellKey('žena', 'loc', 'sg')]: { last: now - 8 * DAY_MS, box: 1, streak: 1 }
			},
			lastSession: '',
			longestStreak: 0
		};
		// hrad weighs 0.5 (floor), žena 5.75 (capped overdue): hrad's share is 8%.
		expect(weightedRandom(candidates, progress, 'loc', 'sg', now, () => 0.2)).toBe(zena);
		expect(weightedRandom(candidates, progress, 'loc', 'sg', now, () => 0.05)).toBe(hrad);
	});

	/** A seeded generator, so the frequency tests below cannot flake. */
	function seeded(seed: number): () => number {
		let state = seed;
		return () => {
			state = (state * 1664525 + 1013904223) % 4294967296;
			return state / 4294967296;
		};
	}

	const blank = (cellSchedule: Progress['cellSchedule']): Progress => ({
		level: 'A1',
		caseScores: {},
		paradigmScores: {},
		lemmaScores: {},
		cellSchedule,
		lastSession: '',
		longestStreak: 0
	});

	it('picks an overdue rare paradigm far more often than a just-seen common one', () => {
		const bank = loadWordBank();
		// The whole bank's hrad nouns (hundreds) against its kuře nouns (a handful).
		const common = bank.filter((w) => w.paradigm === 'hrad');
		const rare = bank.filter((w) => w.paradigm === 'kuře');
		expect(rare.length).toBeGreaterThan(0);
		expect(common.length).toBeGreaterThan(rare.length * 10);
		const candidates = [...common, ...rare];
		const now = 30 * DAY_MS;
		const progress = blank({
			[nounCellKey('hrad', 'gen', 'sg')]: { last: now, box: 2, streak: 2 },
			[nounCellKey('kuře', 'gen', 'sg')]: { last: now - 10 * DAY_MS, box: 1, streak: 1 }
		});

		const random = seeded(7);
		let rarePicks = 0;
		const iterations = 2000;
		for (let i = 0; i < iterations; i++) {
			if (weightedRandom(candidates, progress, 'gen', 'sg', now, random).paradigm === 'kuře') {
				rarePicks++;
			}
		}
		// Cell weights 5.75 (overdue) against 0.5 (just seen): 92% for kuře,
		// however few kuře nouns there are.
		expect(rarePicks).toBeGreaterThan(iterations * 0.85);
	});

	it('weighs unseen paradigms equally, whatever their share of the candidates', () => {
		const bank = loadWordBank();
		const common = bank.filter((w) => w.paradigm === 'hrad');
		const rare = bank.filter((w) => w.paradigm === 'kuře');
		const candidates = [...common, ...rare];

		const random = seeded(11);
		let rarePicks = 0;
		const iterations = 2000;
		for (let i = 0; i < iterations; i++) {
			if (weightedRandom(candidates, blank({}), 'gen', 'sg', 0, random).paradigm === 'kuře') {
				rarePicks++;
			}
		}
		expect(rarePicks).toBeGreaterThan(iterations * 0.4);
		expect(rarePicks).toBeLessThan(iterations * 0.6);
	});
});

describe('casesWithContent', () => {
	const nounsOnly = (level: Difficulty, numberMode: 'sg' | 'pl' | 'both' = 'sg'): Case[] =>
		casesWithContent({
			level,
			includeNouns: true,
			includePronouns: false,
			includeAdjectives: false,
			numberMode
		});

	it('A1 nouns-only stays within the unlocked case set and excludes dat/ins/voc', () => {
		const cases = nounsOnly('A1');
		const allowed: Case[] = ['nom', 'acc', 'gen', 'loc'];
		for (const c of cases) expect(allowed).toContain(c);
		expect(cases).not.toContain('dat');
		expect(cases).not.toContain('ins');
		expect(cases).not.toContain('voc');
		// nom always has content
		expect(cases).toContain('nom');
	});

	it('higher levels expose the full 7-case set', () => {
		for (const level of ['A2', 'B1', 'B2'] as Difficulty[]) {
			const cases = nounsOnly(level);
			expect(cases.length).toBe(7);
		}
	});

	it('no-silent-empty invariant: every returned case has ≥1 backing word', () => {
		const bank = loadWordBank();
		for (const level of ['A1', 'A2', 'B1', 'B2'] as Difficulty[]) {
			const cases = nounsOnly(level);
			for (const c of cases) {
				const hasWord = bank.some((w) => hasValidForm(w, c, 'sg'));
				expect(hasWord).toBe(true);
			}
		}
	});

	it('paradigm filter to a never-vocative paradigm (stavení) excludes voc', () => {
		// stavení is neuter inanimate with no vocative-eligible lemmas, so the
		// auto-hide-empty net must drop voc even though the level unlocks it.
		const cases = casesWithContent({
			level: 'B2',
			includeNouns: true,
			includePronouns: false,
			includeAdjectives: false,
			numberMode: 'sg',
			nounFilter: (w) => w.paradigm === 'stavení'
		});
		expect(cases).not.toContain('voc');
		expect(cases).toContain('acc');
	});

	it('pronoun-only at B1 returns cases that all have a pronoun form', () => {
		const cases = casesWithContent({
			level: 'B1',
			includeNouns: false,
			includePronouns: true,
			includeAdjectives: false,
			numberMode: 'sg'
		});
		expect(cases.length).toBeGreaterThan(0);
	});
});

describe('caseUnlockLevel', () => {
	it('nom unlocks at A1 (every level has it)', () => {
		expect(caseUnlockLevel('nom')).toBe('A1');
	});

	it('dat and ins first unlock at A2', () => {
		expect(caseUnlockLevel('dat')).toBe('A2');
		expect(caseUnlockLevel('ins')).toBe('A2');
	});
});

describe('lockedCasesForLevel', () => {
	it('A1 locks dat and ins, each pointing at A2', () => {
		const locked = lockedCasesForLevel('A1');
		const map = new Map(locked.map((l) => [l.case, l.unlockLevel]));
		expect(map.get('dat')).toBe('A2');
		expect(map.get('ins')).toBe('A2');
		// A1-unlocked cases are never reported as locked.
		expect(map.has('nom')).toBe(false);
		expect(map.has('acc')).toBe(false);
	});

	it('A2+ unlock all 7 cases, so nothing is locked', () => {
		for (const level of ['A2', 'B1', 'B2'] as Difficulty[]) {
			expect(lockedCasesForLevel(level)).toEqual([]);
		}
	});

	it('locked + unlocked partition is exactly the cases a higher level adds', () => {
		// Honesty check against casesWithContent: a case is either available now
		// or locked-for-later, never both, and never silently dropped.
		const locked = lockedCasesForLevel('A1').map((l) => l.case);
		const available = casesWithContent({
			level: 'A1',
			includeNouns: true,
			includePronouns: true,
			includeAdjectives: true,
			numberMode: 'both'
		});
		for (const c of locked) expect(available).not.toContain(c);
	});
});

describe('pickWeightedTemplate', () => {
	const templates = [
		{ id: 'tiny', pool: 9 },
		{ id: 'big', pool: 900 }
	];
	const bySize = (t: { pool: number }) => t.pool;

	it('returns null for an empty list', () => {
		expect(pickWeightedTemplate([], bySize, [])).toBeNull();
	});

	it('weights by the square root of the pool size', () => {
		// sqrt(9)=3, sqrt(900)=30: the first 3/33 of the unit interval picks "tiny".
		expect(pickWeightedTemplate(templates, bySize, [], () => 0.05)?.id).toBe('tiny');
		expect(pickWeightedTemplate(templates, bySize, [], () => 0.1)?.id).toBe('big');
		expect(pickWeightedTemplate(templates, bySize, [], () => 0.99)?.id).toBe('big');
	});

	it('skips recently used templates when others remain', () => {
		expect(pickWeightedTemplate(templates, bySize, ['big'], () => 0.99)?.id).toBe('tiny');
		// Everything recent: fall back to the full list.
		expect(pickWeightedTemplate(templates, bySize, ['big', 'tiny'], () => 0.99)?.id).toBe('big');
	});

	it('falls back to a uniform pick when every pool is empty', () => {
		expect(
			pickWeightedTemplate(
				templates,
				() => 0,
				[],
				() => 0.6
			)?.id
		).toBe('big');
		expect(
			pickWeightedTemplate(
				templates,
				() => 0,
				[],
				() => 0.4
			)?.id
		).toBe('tiny');
	});

	it('never picks a template whose pool is empty when another has words', () => {
		const mixed = [
			{ id: 'empty', pool: 0 },
			{ id: 'full', pool: 4 }
		];
		for (const r of [0, 0.25, 0.5, 0.99]) {
			expect(pickWeightedTemplate(mixed, bySize, [], () => r)?.id).toBe('full');
		}
	});
});

describe('sentence template pools', () => {
	const progressB2: Progress = {
		level: 'B2',
		caseScores: {},
		paradigmScores: {},
		lemmaScores: {},
		cellSchedule: {},
		lastSession: '',
		longestStreak: 0
	};

	it('every template can drill at least one noun at B2', () => {
		for (const template of loadTemplates()) {
			expect(getCandidates(template, progressB2).length, template.id).toBeGreaterThan(0);
		}
	});

	it('no template drills a noun tagged no_templates', () => {
		for (const template of loadTemplates()) {
			const leaked = getCandidates(template, progressB2).filter((w) =>
				w.categories.includes('no_templates')
			);
			expect(
				leaked.map((w) => w.lemma),
				template.id
			).toEqual([]);
		}
	});
});
