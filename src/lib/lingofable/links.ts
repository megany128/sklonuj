/**
 * Links from Skloňuj to Lingofable, the reading app by the maker of Skloňuj.
 *
 * Lingofable stores each visitor's first campaign touch and writes it to the
 * account at sign-up, so a link only counts as a Skloňuj visit if it follows
 * these rules. Build every link here:
 *
 * - Straight to `app.lingofable.com`. The marketing site (`lingofable.com`)
 *   does not read the labels.
 * - Source, medium and campaign are the same on every link; only
 *   `utm_content`, the placement, changes.
 * - A label may hold only letters, digits, space and `_ . ~ + : | / -`, at
 *   most 100 characters, and is case-sensitive: Lingofable drops any other.
 * - The `<a>` must not carry `rel="noreferrer"` (`noopener` is fine):
 *   Lingofable also stores the referring host.
 * - Never a user id, an email or anything else personal in a label.
 */
import type { Difficulty } from '$lib/types';

/** Where on Skloňuj the link sits. One fixed value per placement. */
export type LingofablePlacement =
	| 'drill-card'
	| 'practice-strip'
	| 'resources-card'
	| 'about'
	| 'footer'
	// The iOS app: the card on a review's summary, the row in Settings, and
	// the row last on Today.
	| 'ios-summary'
	| 'ios-settings'
	| 'ios-today';

/** The pages on Lingofable a link may land on (never `/auth/…`). */
export type LingofablePath =
	| '/browse'
	| '/czech-stories'
	| '/czech-level-test'
	| `/story/${string}`;

export const LINGOFABLE_APP_ORIGIN = 'https://app.lingofable.com';

export const LINGOFABLE_CAMPAIGN = {
	utm_source: 'sklonuj',
	utm_medium: 'referral',
	utm_campaign: 'czech-launch'
};

export function lingofableUrl(
	path: LingofablePath,
	placement: LingofablePlacement,
	filters: Record<string, string> = {}
): string {
	const url = new URL(path, LINGOFABLE_APP_ORIGIN);
	for (const [name, value] of Object.entries({ ...filters, ...LINGOFABLE_CAMPAIGN })) {
		url.searchParams.set(name, value);
	}
	url.searchParams.set('utm_content', placement);
	return url.href;
}

/**
 * Lingofable's library with Czech and one level already picked: the page a
 * signed-out visitor can browse, with covers, genres and search. The drill
 * card links here, not to the story it quotes, because a story page shows
 * three sentences and then the sign-up wall. `lang` and `level` are the
 * names the browse page itself writes into its address.
 */
export function lingofableBrowseUrl(level: Difficulty, placement: LingofablePlacement): string {
	return lingofableUrl('/browse', placement, { lang: 'cs', level });
}
