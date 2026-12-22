import type { SentenceTemplate } from '../types';
import { loadTemplates } from './drill';
import { determinerSentenceTemplates } from './determiners';
import type { FocusDef } from './focus';
import { loadPronounTemplates } from './pronoun-drill';

/**
 * Where each deck's sentences live: the tagged noun sentences, the determiner
 * decks' own, or the pronoun sentences. `templatesForFocus` then keeps the
 * ones tagged with the deck.
 */
export function deckSourceTemplates(def: Pick<FocusDef, 'source'>): SentenceTemplate[] {
	if (def.source === 'pronouns') return loadPronounTemplates();
	return def.source !== undefined ? determinerSentenceTemplates() : loadTemplates();
}

/** Every deck's sentences together, for the Decks page. */
export function allDeckTemplates(): SentenceTemplate[] {
	return [...loadTemplates(), ...determinerSentenceTemplates(), ...loadPronounTemplates()];
}
