/**
 * Openings of stories on Lingofable, the reading app by the maker of Skloňuj:
 * three per level. The story card in the drill (`engine/story-ad.ts`) shows
 * one at the learner's level and links to Lingofable's library at that level.
 *
 * The Czech text, titles and reading times are copied from
 * `scripts/lingofable/story-excerpts.json`, Lingofable's own export (a spec
 * checks the text against it). The word meanings, and which words count as
 * likely new at the level, were written for this card, in context. Lingofable's text is its own, used with permission, and is not
 * covered by this repository's licences: see DATA_SOURCES.md.
 */
import type { Difficulty } from '$lib/types';

export interface StoryWord {
	/** The word as printed, with any punctuation attached. */
	text: string;
	meaning: string;
	/**
	 * A word a reader at the story's level probably hasn't met yet: a
	 * hand-made guess. The card underlines these, as Lingofable's reader
	 * underlines new words.
	 */
	likelyNew?: boolean;
}

export interface LingofableStory {
	/** The story's id on Lingofable: its page is `/story/<id>`. */
	id: string;
	level: Difficulty;
	czechTitle: string;
	minutes: number;
	words: StoryWord[];
}

export const LINGOFABLE_STORIES: Record<Difficulty, LingofableStory[]> = {
	A1: [
		{
			id: '5a9a7a06-d216-43c2-b391-7574fc963504',
			level: 'A1',
			czechTitle: 'Telefon zná jeho číslo',
			minutes: 2,
			words: [
				{ text: 'Marek', meaning: 'Marek (a name)' },
				{ text: 'jede', meaning: 'is driving' },
				{ text: 'autem', meaning: 'by car' },
				{ text: 'a', meaning: 'and' },
				{ text: 'je', meaning: 'is' },
				{ text: 'moc', meaning: 'very' },
				{ text: 'unavený.', meaning: 'tired', likelyNew: true },
				{ text: 'Je', meaning: 'he is' },
				{ text: 'v', meaning: 'in' },
				{ text: 'Austrálii,', meaning: 'Australia' },
				{ text: 'je', meaning: 'it is' },
				{ text: 'horko', meaning: 'hot', likelyNew: true },
				{ text: 'a', meaning: 'and' },
				{ text: 'cesta', meaning: 'the road', likelyNew: true },
				{ text: 'je', meaning: 'is' },
				{ text: 'dlouhá.', meaning: 'long' }
			]
		},
		{
			id: '8d6630d1-17d0-4dff-8a1c-218f8b4dbca8',
			level: 'A1',
			czechTitle: 'Bára a žena na lavičce',
			minutes: 2,
			words: [
				{ text: 'Bára', meaning: 'Bára (a name)' },
				{ text: 'stojí', meaning: 'is standing', likelyNew: true },
				{ text: 'u', meaning: 'by' },
				{ text: 'dveří', meaning: 'the door' },
				{ text: 'a', meaning: 'and' },
				{ text: 'dívá', meaning: 'is looking (dívat se: to look)', likelyNew: true },
				{ text: 'se', meaning: 'goes with dívá (dívat se: to look)' },
				{ text: 'na', meaning: 'at' },
				{ text: 'Martina.', meaning: 'Martin (a name)' },
				{ text: 'Chce', meaning: 'she wants' },
				{ text: 'ven.', meaning: 'out, outside', likelyNew: true }
			]
		},
		{
			id: '562bcb9b-ef68-4ae8-b10a-231ef8733f85',
			level: 'A1',
			czechTitle: 'Kapitán z moře',
			minutes: 2,
			words: [
				{ text: 'Maren', meaning: 'Maren (a name)' },
				{ text: 'bydlí', meaning: 'lives' },
				{ text: 'v', meaning: 'in' },
				{ text: 'malém', meaning: 'small' },
				{ text: 'domě', meaning: 'house' },
				{ text: 'u', meaning: 'by' },
				{ text: 'moře.', meaning: 'the sea', likelyNew: true },
				{ text: 'Nemá', meaning: "she doesn't have" },
				{ text: 'peníze,', meaning: 'money' },
				{ text: 'ale', meaning: 'but' },
				{ text: 'moře', meaning: 'the sea', likelyNew: true },
				{ text: 'dává', meaning: 'gives', likelyNew: true },
				{ text: 'dřevo.', meaning: 'wood', likelyNew: true }
			]
		}
	],
	A2: [
		{
			id: '666c8d02-f03c-4539-8fdd-64e4a8be81f8',
			level: 'A2',
			czechTitle: 'Medaile, která chytila slunce',
			minutes: 3,
			words: [
				{ text: 'Prach,', meaning: 'dust', likelyNew: true },
				{ text: 'tma', meaning: 'darkness' },
				{ text: 'a', meaning: 'and' },
				{ text: 'pavouci.', meaning: 'spiders', likelyNew: true },
				{ text: 'Markéta', meaning: 'Markéta (a name)' },
				{ text: 'si', meaning: 'for herself' },
				{ text: 'svítila', meaning: 'was shining a light', likelyNew: true },
				{ text: 'mobilem', meaning: 'with her phone' },
				{ text: 'na', meaning: 'onto' },
				{ text: 'cestu', meaning: 'the way' },
				{ text: 'mezi', meaning: 'between' },
				{ text: 'starými', meaning: 'old' },
				{ text: 'skříněmi.', meaning: 'wardrobes' }
			]
		},
		{
			id: '92aab38a-c5db-4a1c-9cfe-799606464515',
			level: 'A2',
			czechTitle: 'Co spadlo za noční stolek',
			minutes: 2,
			words: [
				{ text: 'Johaně', meaning: 'Johana (a name)' },
				{ text: 'je', meaning: 'is' },
				{ text: 'dvacet', meaning: 'twenty' },
				{ text: 'let.', meaning: 'years' },
				{ text: 'Toto', meaning: 'this' },
				{ text: 'léto', meaning: 'summer' },
				{ text: 'pracuje', meaning: 'she is working' },
				{ text: 'v', meaning: 'in' },
				{ text: 'malém', meaning: 'small' },
				{ text: 'hotelu', meaning: 'hotel' },
				{ text: 'u', meaning: 'by' },
				{ text: 'jezera', meaning: 'lake', likelyNew: true },
				{ text: 'Bled', meaning: 'Bled (a lake)' },
				{ text: 've', meaning: 'in' },
				{ text: 'Slovinsku.', meaning: 'Slovenia' }
			]
		},
		{
			id: '50f918c5-7892-47ce-a85b-d8490d5486f6',
			level: 'A2',
			czechTitle: 'Úsměv v učebnici biologie',
			minutes: 2,
			words: [
				{ text: 'Filip', meaning: 'Filip (a name)' },
				{ text: 'jede', meaning: 'goes, rides' },
				{ text: 'v', meaning: 'on' },
				{ text: 'úterý', meaning: 'Tuesday' },
				{ text: 'ráno', meaning: 'in the morning' },
				{ text: 'tramvají', meaning: 'by tram' },
				{ text: 'do', meaning: 'to' },
				{ text: 'práce.', meaning: 'work' },
				{ text: 'Pracuje', meaning: 'he works' },
				{ text: 'v', meaning: 'in' },
				{ text: 'malém', meaning: 'small' },
				{ text: 'knihkupectví', meaning: 'bookshop', likelyNew: true },
				{ text: 'v', meaning: 'in' },
				{ text: 'centru', meaning: 'the centre' },
				{ text: 'Brna.', meaning: 'of Brno (a city)' }
			]
		}
	],
	B1: [
		{
			id: 'f47452c0-bca3-4af7-b831-0e7e7117941f',
			level: 'B1',
			czechTitle: 'Sloka, kterou Filip nenapsal',
			minutes: 3,
			words: [
				{ text: 'Voda', meaning: 'water' },
				{ text: 've', meaning: 'in' },
				{ text: 'sklepě', meaning: 'the cellar' },
				{ text: 'sahala', meaning: 'reached', likelyNew: true },
				{ text: 'Filipovi', meaning: 'Filip (a name)' },
				{ text: 'ke', meaning: 'up to' },
				{ text: 'kolenům.', meaning: 'knees' },
				{ text: 'Byl', meaning: 'it was' },
				{ text: 'listopad', meaning: 'November' },
				{ text: 'a', meaning: 'and' },
				{ text: 'v', meaning: 'in' },
				{ text: 'Benátkách', meaning: 'Venice', likelyNew: true },
				{ text: 'zase', meaning: 'again' },
				{ text: 'stoupal', meaning: 'was rising', likelyNew: true },
				{ text: 'příliv.', meaning: 'the tide', likelyNew: true }
			]
		},
		{
			id: '3ae0cb7c-6913-4d44-a7e5-20afaef239a4',
			level: 'B1',
			czechTitle: 'Klapání za závěsem',
			minutes: 3,
			words: [
				{ text: 'Krabice', meaning: 'the box' },
				{ text: 'z', meaning: 'from' },
				{ text: 'Vídně', meaning: 'Vienna' },
				{ text: 'byla', meaning: 'was' },
				{ text: 'těžká', meaning: 'heavy' },
				{ text: 'a', meaning: 'and' },
				{ text: 'krásně', meaning: 'beautifully' },
				{ text: 'voněla', meaning: 'smelled', likelyNew: true },
				{ text: 'olejem.', meaning: 'of oil' }
			]
		},
		{
			id: 'c7d4a9bb-795c-4c35-82b5-0db00d8e1d18',
			level: 'B1',
			czechTitle: 'Teplo ho vezme',
			minutes: 3,
			words: [
				{ text: 'Královna', meaning: 'Queen' },
				{ text: 'Alena', meaning: 'Alena (a name)' },
				{ text: 'vlastníma', meaning: 'her own', likelyNew: true },
				{ text: 'rukama', meaning: 'with her hands' },
				{ text: 'zhasla', meaning: 'put out', likelyNew: true },
				{ text: 'poslední', meaning: 'the last' },
				{ text: 'svíčku', meaning: 'candle', likelyNew: true },
				{ text: 'v', meaning: 'in' },
				{ text: 'paláci.', meaning: 'the palace' },
				{ text: '„Žádný', meaning: 'no' },
				{ text: 'oheň,“', meaning: 'fire' },
				{ text: 'řekla', meaning: 'she said' },
				{ text: 'svým', meaning: 'to her' },
				{ text: 'lidem.', meaning: 'people' }
			]
		}
	],
	B2: [
		{
			id: '84c0cd9a-3c8d-4bfe-b3a4-623974d4c38f',
			level: 'B2',
			czechTitle: 'Odpolední světlo dle fotodokumentace',
			minutes: 4,
			words: [
				{ text: 'Pan', meaning: 'Mr' },
				{ text: 'Hrubý', meaning: 'Hrubý (a surname)' },
				{ text: 'přiložil', meaning: 'held up', likelyNew: true },
				{ text: 'papírovou', meaning: 'paper' },
				{ text: 'fotografii', meaning: 'photograph' },
				{ text: 'k', meaning: 'to' },
				{ text: 'oknu', meaning: 'the window' },
				{ text: 'obývacího', meaning: 'living (obývací pokoj: living room)' },
				{ text: 'pokoje', meaning: 'room' },
				{ text: 'a', meaning: 'and' },
				{ text: 'přimhouřil', meaning: 'narrowed', likelyNew: true },
				{ text: 'oči.', meaning: 'his eyes' },
				{ text: '„Tady', meaning: 'here' },
				{ text: 'něco', meaning: 'something' },
				{ text: 'nesedí.“', meaning: "isn't right", likelyNew: true }
			]
		},
		{
			id: '875b767d-0f71-4f8e-bf49-a34c7ee19776',
			level: 'B2',
			czechTitle: 'Těžká saka z Bukoviny',
			minutes: 5,
			words: [
				{ text: 'Plechová', meaning: 'tin', likelyNew: true },
				{ text: 'krabice', meaning: 'box' },
				{ text: 'se', meaning: 'with' },
				{ text: 'známkami', meaning: 'tokens', likelyNew: true },
				{ text: 'od', meaning: 'from' },
				{ text: 'šatny', meaning: 'the cloakroom' },
				{ text: 'páchla', meaning: 'reeked', likelyNew: true },
				{ text: 'starým', meaning: 'old' },
				{ text: 'železem.', meaning: 'of iron' }
			]
		},
		{
			id: '9c7009c0-0aa6-40ee-91d2-4986ea224f59',
			level: 'B2',
			czechTitle: 'Červený vosk, římský inkoust',
			minutes: 4,
			words: [
				{ text: 'Zaostřovací', meaning: 'focusing', likelyNew: true },
				{ text: 'kroužek', meaning: 'ring' },
				{ text: 'byl', meaning: 'was' },
				{ text: 'zapečetěný', meaning: 'sealed', likelyNew: true },
				{ text: 'proužkem', meaning: 'with a strip', likelyNew: true },
				{ text: 'červeného', meaning: 'red' },
				{ text: 'vosku.', meaning: 'wax', likelyNew: true },
				{ text: 'Sára', meaning: 'Sára (a name)' },
				{ text: 'Kratochvílová', meaning: 'Kratochvílová (a surname)' },
				{ text: 'ho', meaning: 'it' },
				{ text: 'zlomila', meaning: 'broke' },
				{ text: 'nehtem', meaning: 'with her fingernail', likelyNew: true },
				{ text: 'dřív,', meaning: 'sooner' },
				{ text: 'než', meaning: 'than' },
				{ text: 'si', meaning: 'goes with rozmyslet (rozmyslet si: to think over)' },
				{ text: 'to', meaning: 'it' },
				{ text: 'stačila', meaning: 'managed to' },
				{ text: 'rozmyslet.', meaning: 'think it over' }
			]
		}
	]
};

/**
 * The story for a learner's nth showing of the card (0 for the first), so
 * each showing brings a different one.
 */
export function storyForShowing(level: Difficulty, showing: number): LingofableStory {
	const stories = LINGOFABLE_STORIES[level];
	return stories[Math.max(0, showing) % stories.length];
}

/** A word without the punctuation printed around it. */
export function bareWord(text: string): string {
	return text.replace(/[„“.,]/g, '');
}
