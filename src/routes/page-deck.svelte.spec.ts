import { page } from 'vitest/browser';
import { describe, expect, it, vi, beforeEach } from 'vitest';

vi.mock('$app/state', () => ({
	page: {
		url: new URL('http://localhost:5173/?deck=kam-kde-odkud'),
		params: {},
		route: { id: '/' },
		status: 200,
		error: null,
		data: { user: null },
		form: null,
		state: {}
	},
	navigating: {
		from: null,
		to: null,
		type: null,
		willUnload: false,
		delta: 0,
		complete: Promise.resolve()
	},
	updated: { current: false, check: () => Promise.resolve(false) }
}));

vi.mock('$app/paths', () => ({
	base: '',
	assets: '',
	resolve: (path: string) => path
}));

const { default: Page } = await import('./+page.svelte');
const { render, cleanup } = await import('vitest-browser-svelte');
const { page: appPage } = await import('$app/state');
const { setLevel } = await import('$lib/engine/progress');
const { CHAPTER_STORAGE_KEY, parseChapterSelection, serializeChapterSelection } =
	await import('$lib/engine/chapter-selection');
const { FOCUS_DEFS } = await import('$lib/engine/focus');
const { finishedIntro, lessonSteps } = await import('$lib/engine/deck-lessons');

const DECK_QUERY = '?deck=kam-kde-odkud';

/** Past the welcome tour and every intro card, straight to the questions. */
function skipIntros(): void {
	localStorage.setItem('sklonuj_onboarded', '1');
	localStorage.setItem(
		'sklonuj_seen_cards',
		JSON.stringify([
			...FOCUS_DEFS.map((d) => `deck:${d.id}`),
			...['gen', 'dat', 'acc', 'voc', 'loc', 'ins'].map((c) => `case:${c}`)
		])
	);
	// Every step of every deck's intro met.
	localStorage.setItem(
		'sklonuj_deck_intros',
		JSON.stringify(
			Object.fromEntries(FOCUS_DEFS.map((d) => [d.id, finishedIntro(lessonSteps(d.id))]))
		)
	);
}

/** The steps of a deck's intro met so far, as stored on the device. */
function stepsMet(deck: string): string[] {
	const stored: Record<string, { met: string[] }> = JSON.parse(
		localStorage.getItem('sklonuj_deck_intros') ?? '{}'
	);
	return stored[deck]?.met ?? [];
}

describe('?deck= URL param', () => {
	beforeEach(() => {
		cleanup();
		localStorage.clear();
		setLevel('A1');
		appPage.url.search = DECK_QUERY;
	});

	it('shows the deck banner with a way back to all decks', async () => {
		render(Page);

		const banner = page.getByTestId('deck-banner');
		await expect.element(banner).toBeInTheDocument();
		await expect.element(banner).toHaveTextContent('Kam? Kde? Odkud?');
		await expect.element(page.getByRole('link', { name: 'All decks' })).toBeInTheDocument();
	});

	it('leaving the deck removes the banner', async () => {
		render(Page);

		await page.getByRole('button', { name: 'Leave deck' }).click();
		await expect.element(page.getByTestId('deck-banner')).not.toBeInTheDocument();
	});

	it('picking one of its cases keeps the deck', async () => {
		render(Page);

		await expect.element(page.getByTestId('deck-banner')).toBeInTheDocument();
		const gen = page.getByRole('button', { name: /Gen/ }).first();
		await gen.click();
		await expect.element(gen).toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByTestId('deck-banner')).toBeInTheDocument();
	});

	it('picking a case outside the deck asks before leaving it', async () => {
		// The direction deck has no nominative sentences.
		skipIntros();
		render(Page);

		await expect.element(page.getByTestId('deck-banner')).toBeInTheDocument();
		const nom = page.getByRole('button', { name: /Nom/ }).first();
		await expect.element(nom).toHaveAttribute('title', 'Not in this deck');

		await nom.click();
		const dialog = page.getByRole('dialog', { name: /Leave the/ });
		await expect.element(dialog).toHaveTextContent('Leave the Kam? Kde? Odkud? deck?');
		await dialog.getByRole('button', { name: 'Stay' }).click();
		await expect.element(page.getByRole('dialog', { name: /Leave the/ })).not.toBeInTheDocument();
		await expect.element(page.getByTestId('deck-banner')).toBeInTheDocument();
		await expect.element(nom).toHaveAttribute('aria-pressed', 'false');

		await nom.click();
		await page
			.getByRole('dialog', { name: /Leave the/ })
			.getByRole('button', { name: 'Leave deck' })
			.click();
		await expect.element(page.getByTestId('deck-banner')).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: /Nom/ }).first())
			.toHaveAttribute('aria-pressed', 'true');
	});

	it('leaves the deck when the case filter excludes all of its sentences', async () => {
		// The direction deck asks genitive, accusative, locative and dative.
		appPage.url.search = `${DECK_QUERY}&cases=nom,voc`;
		render(Page);

		await expect.element(page.getByRole('button', { name: /Nom/ }).first()).toBeInTheDocument();
		await expect.element(page.getByTestId('deck-banner')).not.toBeInTheDocument();
	});

	it('returns to the chapter the deck was started from, even after a reload', async () => {
		const chapter = { book: 'kzk1', chapter: 'kzk1_03' } as const;
		localStorage.setItem(CHAPTER_STORAGE_KEY, serializeChapterSelection(chapter));

		render(Page);
		await expect.element(page.getByTestId('deck-banner')).toBeInTheDocument();
		// The deck runs in free practice.
		expect(parseChapterSelection(localStorage.getItem(CHAPTER_STORAGE_KEY))).toBeNull();

		// A reload builds the page again, with nothing kept in memory.
		cleanup();
		render(Page);
		await page.getByRole('button', { name: 'Leave deck' }).click();
		await expect.element(page.getByTestId('deck-banner')).not.toBeInTheDocument();
		expect(parseChapterSelection(localStorage.getItem(CHAPTER_STORAGE_KEY))).toEqual(chapter);
	});

	it('goes back to that chapter when practice is opened without the deck', async () => {
		const chapter = { book: 'kzk1', chapter: 'kzk1_03' } as const;
		localStorage.setItem(CHAPTER_STORAGE_KEY, serializeChapterSelection(chapter));

		render(Page);
		await expect.element(page.getByTestId('deck-banner')).toBeInTheDocument();

		cleanup();
		appPage.url.search = '';
		render(Page);
		await expect
			.poll(() => parseChapterSelection(localStorage.getItem(CHAPTER_STORAGE_KEY)))
			.toEqual(chapter);
		await expect.element(page.getByTestId('deck-banner')).not.toBeInTheDocument();
	});

	it('a word-pattern link does not bring the chapter back', async () => {
		const chapter = { book: 'kzk1', chapter: 'kzk1_03' } as const;
		localStorage.setItem(CHAPTER_STORAGE_KEY, serializeChapterSelection(chapter));

		render(Page);
		await expect.element(page.getByTestId('deck-banner')).toBeInTheDocument();

		cleanup();
		appPage.url.search = '?selectParadigm=hrad';
		render(Page);
		await expect.element(page.getByRole('button', { name: /Nom/ }).first()).toBeInTheDocument();
		expect(parseChapterSelection(localStorage.getItem(CHAPTER_STORAGE_KEY))).toBeNull();
	});

	it('the Numbers deck stays locked below A2', async () => {
		appPage.url.search = '?deck=numbers';
		setLevel('A1');
		render(Page);
		await expect.element(page.getByRole('button', { name: /Nom/ }).first()).toBeInTheDocument();
		await expect.element(page.getByTestId('deck-banner')).not.toBeInTheDocument();
	});

	it('the Numbers deck at A2 hides the Number setting and asks plurals to a new learner', async () => {
		// A new A2 learner: no scores, and the level's default of singular only.
		appPage.url.search = '?deck=numbers';
		setLevel('A2');
		// The welcome tour would cover the settings button.
		skipIntros();
		render(Page);
		await expect.element(page.getByTestId('deck-banner')).toHaveTextContent('Kolik? Numbers');

		await page.getByRole('button', { name: 'Exercise settings' }).click();
		await expect.element(page.getByRole('group', { name: 'Exercise type' })).toBeInTheDocument();
		await expect
			.element(page.getByRole('group', { name: 'Grammatical number' }))
			.not.toBeInTheDocument();

		// Three of the deck's four kinds of sentence are plural; a fresh question
		// per render finds one quickly.
		const pluralCue =
			/jsou|pracují|tři|čtyři|pět|šest|sedm|osm|deset|dvacet|několik|hodně|málo|mnoho|Kolik|dva|dvě/;
		let sawPlural = false;
		for (let i = 0; i < 25 && !sawPlural; i++) {
			cleanup();
			render(Page);
			await expect.element(page.getByTestId('deck-banner')).toBeInTheDocument();
			// The banner's own description names numbers, so leave it out.
			const banner = page.getByTestId('deck-banner').element().textContent ?? '';
			sawPlural = pluralCue.test((document.body.textContent ?? '').replace(banner, ''));
		}
		expect(sawPlural).toBe(true);
	});

	it('the Můj, tvůj, ten deck asks for a determiner, not a noun', async () => {
		appPage.url.search = '?deck=muj-tvuj-ten';
		setLevel('A2');
		skipIntros();
		render(Page);
		await expect.element(page.getByTestId('deck-banner')).toHaveTextContent('Můj, tvůj, ten');

		// Every question in this deck is a sentence with a typed answer, and the
		// word to decline is one of the five.
		const input = page.getByRole('textbox').first();
		await expect.element(input).toBeInTheDocument();
		const banner = page.getByTestId('deck-banner').element().textContent ?? '';
		const card = (document.body.textContent ?? '').replace(banner, '');
		expect(card).toMatch(/(můj|tvůj|náš|váš|ten)/);
		expect(card).toMatch(/Petr|Eva|Děti|Kde|To je/);

		// Leaving the deck goes back to ordinary practice.
		await page.getByRole('button', { name: 'Leave deck' }).click();
		await expect.element(page.getByTestId('deck-banner')).not.toBeInTheDocument();
	});

	it('the Ten, ta, to deck asks for a form of ten at A2', async () => {
		appPage.url.search = '?deck=ten-ta-to';
		setLevel('A2');
		skipIntros();
		render(Page);
		await expect.element(page.getByTestId('deck-banner')).toHaveTextContent('Ten, ta, to');

		const input = page.getByRole('textbox').first();
		await expect.element(input).toBeInTheDocument();
		const banner = page.getByTestId('deck-banner').element().textContent ?? '';
		const card = (document.body.textContent ?? '').replace(banner, '');
		expect(card).toMatch(/\bten(hle|to)?\b/);

		// The deck picks its words and asks only fill-ins: the settings keep to Number.
		await page.getByRole('button', { name: 'Exercise settings' }).click();
		await expect
			.element(page.getByRole('group', { name: 'Grammatical number' }))
			.toBeInTheDocument();
		await expect.element(page.getByRole('group', { name: 'Content type' })).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('group', { name: 'Exercise type' }))
			.not.toBeInTheDocument();
	});

	it('picking a case keeps the Ten, ta, to deck and asks that case', async () => {
		appPage.url.search = '?deck=ten-ta-to';
		setLevel('A2');
		skipIntros();
		render(Page);
		await expect.element(page.getByTestId('deck-banner')).toHaveTextContent('Ten, ta, to');

		const gen = page.getByRole('button', { name: /Gen/ }).first();
		await gen.click();
		await expect.element(gen).toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByTestId('deck-banner')).toBeInTheDocument();
		await expect.element(page.getByRole('textbox').first()).toBeInTheDocument();
	});

	it('the Ten, ta, to banner narrows the deck to one word', async () => {
		appPage.url.search = '?deck=ten-ta-to';
		setLevel('A2');
		skipIntros();
		render(Page);

		const words = page.getByRole('group', { name: 'Word to practise' });
		await expect
			.element(words.getByRole('button', { name: 'All three' }))
			.toHaveAttribute('aria-pressed', 'true');
		const tento = words.getByRole('button', { name: 'tento', exact: true });
		await tento.click();
		await expect.element(tento).toHaveAttribute('aria-pressed', 'true');

		// The card names the word to decline above the sentence.
		await expect.element(page.getByRole('textbox').first()).toBeInTheDocument();
		const banner = page.getByTestId('deck-banner').element().textContent ?? '';
		const card = (document.body.textContent ?? '').replace(banner, '');
		expect(card).toMatch(/\btento\b/);
		expect(card).not.toMatch(/\btenhle\b/);
	});

	it('opens a deck with its intro card, then asks once it is dismissed', async () => {
		appPage.url.search = '?deck=ten-ta-to';
		setLevel('A2');
		localStorage.setItem('sklonuj_onboarded', '1');
		render(Page);

		const card = page.getByTestId('learning-card');
		await expect.element(card).toHaveTextContent('New deck');
		await expect.element(card).toHaveTextContent('tenhle, tento');
		await card.getByRole('button', { name: 'Start' }).click();
		// Then the deck's first step, with the forms it is about.
		await expect.element(card).toHaveTextContent('Ten, ta, to · 1 of 6');
		await expect.element(card).toHaveTextContent('Nominative');
		await expect.element(page.getByTestId('learning-card-table')).toHaveTextContent('ten');
		expect(stepsMet('demonstratives')).toEqual([]);
		await card.getByRole('button', { name: 'Got it' }).click();
		// No general case card on top: the step has said what the case is for.
		await expect.element(page.getByRole('textbox').first()).toBeInTheDocument();
		expect(document.querySelector('[data-testid="learning-card"]')).toBeNull();
		expect(JSON.parse(localStorage.getItem('sklonuj_seen_cards') ?? '[]')).toContain(
			'deck:demonstratives'
		);
		expect(stepsMet('demonstratives')).toEqual(['nom']);
		await expect.element(page.getByTestId('deck-intro')).toHaveTextContent('Intro: step 1 of 6');
	});

	it('introduces Kam? Kde? Odkud? one preposition at a time', async () => {
		localStorage.setItem('sklonuj_onboarded', '1');
		render(Page);

		const card = page.getByTestId('learning-card');
		await expect.element(card).toHaveTextContent('New deck');
		await expect.element(card).not.toHaveTextContent('short steps');
		await card.getByRole('button', { name: 'Start' }).click();
		await expect.element(card).toHaveTextContent('do + genitive');
		await expect.element(card).toHaveTextContent('Kam?');
		await card.getByRole('button', { name: 'Got it' }).click();

		// Only "do" has been met, so that is what gets asked.
		await expect.element(page.getByTestId('deck-intro')).toHaveTextContent('Intro: step 1 of 7');
		for (let i = 0; i < 6; i++) {
			cleanup();
			render(Page);
			await expect.element(page.getByTestId('deck-banner')).toBeInTheDocument();
			const banner = page.getByTestId('deck-banner').element().textContent ?? '';
			const body = (document.body.textContent ?? '').replace(banner, '');
			expect(body).toMatch(/(Jdu|Vracím se) do\b/);
		}
		expect(stepsMet('direction')).toEqual(['do']);
	});

	it('does not hold a returning learner to the intro when their answers arrive late', async () => {
		const { applyAccountDeckProgress } = await import('$lib/engine/deck-progress');
		localStorage.setItem('sklonuj_onboarded', '1');
		render(Page);

		// A new device: the deck opens as new, with an intro card up (its first
		// card, or its first step if that one has been seen), and nothing is
		// saved about its intro until the learner does something.
		const card = page.getByTestId('learning-card');
		await expect.element(card).toBeInTheDocument();
		expect(localStorage.getItem('sklonuj_deck_intros')).toBeNull();

		// The account's answers from another device land after the deck opened.
		applyAccountDeckProgress({ direction: { attempts: 12, correct: 9, last: 1 } }, {});
		await expect.element(page.getByTestId('deck-intro')).toHaveTextContent('Replay intro');

		// Going on from the card already up asks from the whole deck: no step
		// card follows, and the deck does not drop back into its intro.
		await card.getByRole('button', { name: /^(Start|Got it)$/ }).click();
		await expect
			.poll(() => /Which case\?|What paradigm|Skip/.test(document.body.textContent ?? ''))
			.toBe(true);
		expect(document.querySelector('[data-testid="learning-card"]')).toBeNull();
		await expect.element(page.getByTestId('deck-intro')).toHaveTextContent('Replay intro');
	});

	it('skipping the intro opens the whole deck, and it can be replayed', async () => {
		localStorage.setItem('sklonuj_onboarded', '1');
		render(Page);

		const card = page.getByTestId('learning-card');
		await card.getByRole('button', { name: 'Skip intro' }).click();
		expect(document.querySelector('[data-testid="learning-card"]')).toBeNull();
		expect(stepsMet('direction')).toEqual(['do', 'v', 'z', 'na-acc', 'na-loc', 'u', 'od']);

		const intro = page.getByTestId('deck-intro');
		await intro.getByRole('button', { name: 'Replay intro' }).click();
		await expect.element(page.getByTestId('learning-card')).toHaveTextContent('do + genitive');
		expect(stepsMet('direction')).toEqual([]);
		// The banner's own way out, with the card still up.
		await intro.getByRole('button', { name: 'Skip intro' }).click();
		expect(document.querySelector('[data-testid="learning-card"]')).toBeNull();
		await expect.element(intro.getByRole('button', { name: 'Replay intro' })).toBeInTheDocument();
	});

	it('the Pronouns deck opens at A2 and asks for a pronoun in a sentence', async () => {
		appPage.url.search = '?deck=pronouns';
		setLevel('A2');
		localStorage.setItem('sklonuj_onboarded', '1');
		render(Page);
		await expect.element(page.getByTestId('deck-banner')).toHaveTextContent('Pronouns');

		const card = page.getByTestId('learning-card');
		await expect.element(card).toHaveTextContent('after a preposition');
		await card.getByRole('button', { name: 'Start' }).click();
		// The first step is the short accusative, with its table of forms.
		await expect.element(card).toHaveTextContent('Accusative: mě, tě, ho');
		const table = page.getByTestId('learning-card-table');
		await expect.element(table).toHaveTextContent('ona');
		await expect.element(table).toHaveTextContent('ji');
		await card.getByRole('button', { name: 'Got it' }).click();

		await expect.element(page.getByRole('textbox').first()).toBeInTheDocument();
		expect(stepsMet('pronouns')).toEqual(['acc-bare']);
		// Its words and exercise type are its own: the settings keep out of it.
		await page.getByRole('button', { name: 'Exercise settings' }).click();
		await expect.element(page.getByRole('group', { name: 'Content type' })).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('group', { name: 'Exercise type' }))
			.not.toBeInTheDocument();
	});

	it('skips intros for a deck and cases the learner has already practised', async () => {
		const { progress } = await import('$lib/engine/progress');
		const { recordDeckAnswer } = await import('$lib/engine/deck-progress');
		const score = { attempts: 12, correct: 9 };
		progress.update((p) => ({
			...p,
			caseScores: Object.fromEntries(
				['gen', 'dat', 'acc', 'voc', 'loc', 'ins'].map((c) => [`${c}_sg`, score])
			)
		}));
		recordDeckAnswer('direction', true);
		localStorage.setItem('sklonuj_onboarded', '1');
		render(Page);

		// Straight to a question, whatever its type.
		await expect
			.poll(() => /Which case\?|What paradigm|Skip/.test(document.body.textContent ?? ''))
			.toBe(true);
		expect(document.querySelector('[data-testid="learning-card"]')).toBeNull();
	});

	it('mistake review and a deck do not run at once: the review link wins', async () => {
		const { addMistake, clearMistakes } = await import('$lib/engine/mistakes');
		clearMistakes();
		addMistake({
			lemma: 'hrad',
			translation: 'castle',
			targetCase: 'gen',
			targetNumber: 'sg',
			userAnswer: 'hrade',
			correctAnswer: 'hradu',
			drillType: 'form_production',
			wordCategory: 'noun'
		});
		appPage.url.search = `${DECK_QUERY}&mode=review`;
		render(Page);
		await expect.element(page.getByRole('button', { name: /Nom/ }).first()).toBeInTheDocument();
		// Reviewing asks bare forms on any topic, so the deck is left, not shown.
		await expect.element(page.getByTestId('deck-banner')).not.toBeInTheDocument();
		clearMistakes();
	});
});
