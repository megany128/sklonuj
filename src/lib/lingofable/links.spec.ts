import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Difficulty } from '$lib/types';
import {
	LINGOFABLE_CAMPAIGN,
	lingofableBrowseUrl,
	lingofableUrl,
	type LingofablePlacement
} from './links';
import { LINGOFABLE_STORIES } from './stories';

// What Lingofable accepts in a label; it drops any other.
const LABEL = /^[A-Za-z0-9 _.~+:|/-]{1,100}$/;

const placements: LingofablePlacement[] = [
	'drill-card',
	'practice-strip',
	'resources-card',
	'about',
	'footer',
	'ios-summary',
	'ios-settings',
	'ios-today'
];

describe('lingofableUrl', () => {
	it('builds the link Lingofable counts', () => {
		expect(lingofableUrl('/czech-stories', 'resources-card')).toBe(
			'https://app.lingofable.com/czech-stories?utm_source=sklonuj&utm_medium=referral&utm_campaign=czech-launch&utm_content=resources-card'
		);
	});

	it('goes straight to the app, never the marketing site', () => {
		for (const placement of placements) {
			expect(new URL(lingofableUrl('/czech-level-test', placement)).host).toBe(
				'app.lingofable.com'
			);
		}
	});

	it('keeps source, medium and campaign the same and changes only the placement', () => {
		for (const placement of placements) {
			const params = new URL(lingofableUrl('/czech-stories', placement)).searchParams;
			expect(Object.fromEntries(params)).toEqual({
				...LINGOFABLE_CAMPAIGN,
				utm_content: placement
			});
		}
	});

	it('uses only lowercase labels Lingofable accepts', () => {
		for (const label of [...Object.values(LINGOFABLE_CAMPAIGN), ...placements]) {
			expect(label).toMatch(LABEL);
			expect(label).toBe(label.toLowerCase());
		}
	});

	it('opens the library with Czech and the level already picked', () => {
		const levels: Difficulty[] = ['A1', 'A2', 'B1', 'B2'];
		for (const level of levels) {
			const url = new URL(lingofableBrowseUrl(level, 'drill-card'));
			expect(url.host).toBe('app.lingofable.com');
			expect(url.pathname).toBe('/browse');
			expect(Object.fromEntries(url.searchParams)).toEqual({
				lang: 'cs',
				level,
				...LINGOFABLE_CAMPAIGN,
				utm_content: 'drill-card'
			});
		}
	});

	it('links a story by its id and nothing else', () => {
		for (const story of Object.values(LINGOFABLE_STORIES).flat()) {
			const url = new URL(lingofableUrl(`/story/${story.id}`, 'drill-card'));
			expect(url.pathname).toBe(`/story/${story.id}`);
			expect([...url.searchParams.keys()]).toEqual([
				'utm_source',
				'utm_medium',
				'utm_campaign',
				'utm_content'
			]);
		}
	});
});

describe('Lingofable links in the app', () => {
	const sources = [
		'src/lib/components/LingofableStoryCard.svelte',
		'src/lib/components/LingofableStrip.svelte',
		'src/routes/+layout.svelte',
		'src/routes/resources/+page.svelte',
		'src/routes/about/+page.svelte',
		'mobile/src/app/components/StoryCard.svelte',
		'mobile/src/routes/settings/+page.svelte',
		'mobile/src/routes/+page.svelte'
	].map((file) => ({ file, text: readFileSync(file, 'utf8') }));

	it('are all built by lingofableUrl, not written out by hand', () => {
		for (const { file, text } of sources) {
			expect(text, file).toMatch(/lingofable(Browse)?Url\(/);
			expect(text, file).not.toContain('app.lingofable.com');
			// Nor the marketing site, which does not read the labels.
			expect(text, file).not.toContain('//lingofable.com');
			expect(text, file).not.toContain('utm_');
		}
	});

	it('keep the referrer: no rel="noreferrer" on a campaign link', () => {
		for (const { file, text } of sources) {
			// Each campaign link, from its <a to its </a, so every attribute is in view.
			const anchors = text.match(/<a\b[^>]*lingofable(?:Browse)?Url\([\s\S]*?<\/a/g) ?? [];
			expect(anchors.length, file).toBeGreaterThan(0);
			for (const anchor of anchors) expect(anchor, file).not.toContain('noreferrer');
		}
	});
});
