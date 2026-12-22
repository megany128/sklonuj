import { describe, expect, it } from 'vitest';
import { loadAdjectiveBank } from './adjective-drill.ts';
import {
	adjectiveCellsByCase,
	cachedPoolSize,
	nounCellsByCase,
	pronounCellsByCase
} from './cell-pools.ts';
import { loadWordBank } from './drill.ts';
import { generatePronounFormProduction, loadPronounBank } from './pronoun-drill.ts';
import type { Case, Number_ } from '../types.ts';

describe('nounCellsByCase', () => {
	it('lists recognition cells only for numbers with a drillable word', () => {
		const bank = loadWordBank();
		const pluralOnly = bank.find((w) => w.pluralOnly === true);
		expect(pluralOnly).toBeDefined();
		if (!pluralOnly) return;
		expect(nounCellsByCase([pluralOnly], ['gen'], ['sg', 'pl'], 'recognition').get('gen')).toEqual([
			'c:gen:pl'
		]);
	});

	it('lists only slots with a valid form and adds the recognition cell', () => {
		const bank = loadWordBank();
		const hrad = bank.find((w) => w.lemma === 'hrad');
		expect(hrad).toBeDefined();
		if (!hrad) return;
		const production = nounCellsByCase([hrad], ['gen', 'voc'], ['sg', 'pl'], 'production');
		// hrad is an inanimate place noun: no vocative drilling.
		expect(production.get('voc')).toEqual([]);
		expect(production.get('gen')).toEqual(['n:hrad:gen:sg', 'n:hrad:gen:pl']);
		const recognition = nounCellsByCase([hrad], ['gen', 'voc'], ['sg', 'pl'], 'recognition');
		expect(recognition.get('voc')).toEqual([]);
		expect(recognition.get('gen')).toEqual(['c:gen:sg', 'c:gen:pl']);
	});

	it('dedupes paradigms across words', () => {
		const bank = loadWordBank();
		const hrads = bank.filter((w) => w.paradigm === 'hrad').slice(0, 5);
		expect(hrads.length).toBeGreaterThan(1);
		expect(nounCellsByCase(hrads, ['dat'], ['sg'], 'production').get('dat')).toEqual([
			'n:hrad:dat:sg'
		]);
	});
});

describe('adjectiveCellsByCase', () => {
	it('crosses paradigm types with the genders the nouns can take in that slot', () => {
		const adjectives = loadAdjectiveBank();
		const hard = adjectives.find((a) => a.paradigmType === 'hard');
		const soft = adjectives.find((a) => a.paradigmType === 'soft');
		const bank = loadWordBank();
		const hrad = bank.find((w) => w.lemma === 'hrad');
		expect(hard && soft && hrad).toBeTruthy();
		if (!hard || !soft || !hrad) return;
		const cells = adjectiveCellsByCase([hard, soft], [hrad], ['acc', 'voc'], ['sg']);
		expect(cells.get('acc')?.sort()).toEqual(['a:hard:m_inanim:acc:sg', 'a:soft:m_inanim:acc:sg']);
		expect(cells.get('voc')).toEqual([]);
	});
});

describe('pronounCellsByCase', () => {
	it('skips numbers a pronoun lacks; recognition cells only when anything is drillable', () => {
		const ja = loadPronounBank().find((p) => p.lemma === 'já');
		expect(ja).toBeDefined();
		if (!ja) return;
		// "já" has no plural forms.
		expect(pronounCellsByCase([ja], ['dat'], ['sg', 'pl'], 'production').get('dat')).toEqual([
			'p:já:dat:sg'
		]);
		// Recognition cells only for the numbers something can be asked in.
		expect(pronounCellsByCase([ja], ['dat'], ['sg', 'pl'], 'recognition').get('dat')).toEqual([
			'c:dat:sg'
		]);
		expect(pronounCellsByCase([ja], ['dat'], ['pl'], 'production').get('dat')).toEqual([]);
		expect(pronounCellsByCase([ja], ['dat'], ['pl'], 'recognition').get('dat')).toEqual([]);
	});
});

describe('pronounCellsByCase for form production', () => {
	it('lists no locative cells: no pronoun has a bare locative', () => {
		const bank = loadPronounBank();
		const cells = pronounCellsByCase(bank, ['dat', 'loc'], ['sg', 'pl'], 'form_production');
		expect(cells.get('loc')).toEqual([]);
		expect(cells.get('dat')?.length).toBeGreaterThan(0);
		// In a sentence the locative is asked after its preposition, so it stays.
		expect(
			pronounCellsByCase(bank, ['loc'], ['sg', 'pl'], 'production').get('loc')?.length
		).toBeGreaterThan(0);
	});

	it('lists exactly the cells generatePronounFormProduction can ask', () => {
		const bank = loadPronounBank();
		const cases: Case[] = ['nom', 'gen', 'dat', 'acc', 'loc', 'ins'];
		const numbers: Number_[] = ['sg', 'pl'];
		for (const number_ of numbers) {
			const cells = pronounCellsByCase(bank, cases, [number_], 'form_production');
			for (const c of cases) {
				const askable = bank
					.filter((p) => generatePronounFormProduction(p, c, number_) !== null)
					.map((p) => `p:${p.lemma}:${c}:${number_}`);
				expect(cells.get(c)).toEqual(askable);
			}
		}
	});
});

describe('nounCellsByCase for form production', () => {
	it('is the same cells as production', () => {
		const hrads = loadWordBank()
			.filter((w) => w.paradigm === 'hrad')
			.slice(0, 5);
		expect(nounCellsByCase(hrads, ['gen', 'voc'], ['sg', 'pl'], 'form_production')).toEqual(
			nounCellsByCase(hrads, ['gen', 'voc'], ['sg', 'pl'], 'production')
		);
	});
});

describe('cachedPoolSize', () => {
	it('evaluates each template once', () => {
		let calls = 0;
		const size = cachedPoolSize((t: { id: string }) => {
			calls++;
			return t.id.length;
		});
		expect(size({ id: 'abc' })).toBe(3);
		expect(size({ id: 'abc' })).toBe(3);
		expect(size({ id: 'de' })).toBe(2);
		expect(calls).toBe(2);
	});
});
