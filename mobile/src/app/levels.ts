import type { Difficulty } from '$lib/types';

/** How each level is described where the learner picks one. */
export const LEVEL_CHOICES: readonly { level: Difficulty; title: string; detail: string }[] = [
	{ level: 'A1', title: 'Starting out', detail: 'Four cases, singular only' },
	{ level: 'A2', title: 'Getting around', detail: 'All seven cases, plurals begin' },
	{ level: 'B1', title: 'Holding conversations', detail: 'Singular and plural, more words' },
	{ level: 'B2', title: 'Polishing', detail: 'Everything, rarer words included' }
];
