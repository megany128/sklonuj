/**
 * The Lingofable story card: an ad for the reading app by the maker of
 * Skloňuj. In free practice it takes a question's place, the way a learning
 * card does, and shows the opening of a story at the learner's level.
 *
 * This module decides when. It is pure apart from the record of past
 * showings, which lives in localStorage (per device: a learner who hides the
 * card on one device may see it once on another).
 */

/**
 * Answers in this visit before the card can come up. Past ten, so it does
 * not land on top of the "10 in a row" toast.
 */
export const STORY_AD_MIN_ANSWERS = 12;
/** Showings per device, one a day at most, before it stops for good. */
export const STORY_AD_MAX_SHOWS = 3;

export interface StoryAdRecord {
	shows: number;
	/** Local day of the last showing (YYYY-MM-DD), or null if never shown. */
	lastShown: string | null;
	/** "Don't show this again", or the learner opened the story. */
	hidden: boolean;
}

export interface StoryAdMoment {
	/** Answers given since the page loaded. */
	sessionAnswers: number;
	/** The learner is moving on from an answer they got right. */
	afterCorrectAnswer: boolean;
	/**
	 * Something else has the learner's attention: the welcome tour, mistake
	 * review, an assignment, a "Practise 5" run, or a re-ask of a missed question.
	 */
	busy: boolean;
	/** Local day, YYYY-MM-DD. */
	today: string;
}

const EMPTY: StoryAdRecord = { shows: 0, lastShown: null, hidden: false };

/**
 * Whether the card may take the next question's place. Only on a good note
 * (after a right answer), only once the learner has settled in, once a day,
 * a few times in all, and never again once hidden.
 */
export function shouldShowStoryAd(record: StoryAdRecord, moment: StoryAdMoment): boolean {
	if (record.hidden || record.shows >= STORY_AD_MAX_SHOWS) return false;
	if (record.lastShown !== null && record.lastShown >= moment.today) return false;
	if (moment.busy || !moment.afterCorrectAnswer) return false;
	return moment.sessionAnswers >= STORY_AD_MIN_ANSWERS;
}

/**
 * A debugging switch, temporary while the card is being reviewed: with
 * `?storyad` in the address the card comes up before every question, whatever
 * the rules above say, and nothing is recorded or logged. `?storyad=1` and
 * `?storyad=2` pick the level's second and third story.
 *
 * Returns which showing to imitate, or null when the switch is off.
 */
export function storyAdDebugShowing(param: string | null): number | null {
	if (param === null) return null;
	const n = Number.parseInt(param, 10);
	return Number.isInteger(n) && n > 0 ? n : 0;
}

/** Today as YYYY-MM-DD in local time. */
export function localDay(now: Date): string {
	const pad = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// --- The record (this device only) ---

const RECORD_KEY = 'sklonuj_lingofable_ad';

// What happened this page load, kept apart from storage so the card still
// counts its showings and stays hidden when storage is blocked or full.
let thisLoad: StoryAdRecord = EMPTY;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function readStored(): StoryAdRecord {
	try {
		const raw = localStorage.getItem(RECORD_KEY);
		const parsed: unknown = raw === null ? null : JSON.parse(raw);
		if (!isRecord(parsed)) return EMPTY;
		const { shows, lastShown, hidden } = parsed;
		return {
			shows: typeof shows === 'number' && Number.isInteger(shows) && shows > 0 ? shows : 0,
			lastShown:
				typeof lastShown === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(lastShown) ? lastShown : null,
			hidden: hidden === true
		};
	} catch {
		return EMPTY;
	}
}

export function loadStoryAdRecord(): StoryAdRecord {
	const stored = readStored();
	const days = [stored.lastShown, thisLoad.lastShown].filter((d): d is string => d !== null);
	return {
		shows: Math.max(stored.shows, thisLoad.shows),
		lastShown: days.length === 0 ? null : days.reduce((a, b) => (a > b ? a : b)),
		hidden: stored.hidden || thisLoad.hidden
	};
}

function save(record: StoryAdRecord): void {
	thisLoad = record;
	try {
		localStorage.setItem(RECORD_KEY, JSON.stringify(record));
	} catch {
		// Private mode or a full quota: remembered for this page load only.
	}
}

/** Count one showing, today. */
export function recordStoryAdShown(today: string): void {
	const record = loadStoryAdRecord();
	save({ ...record, shows: record.shows + 1, lastShown: today });
}

/** Stop showing the card on this device. */
export function hideStoryAd(): void {
	save({ ...loadStoryAdRecord(), hidden: true });
}

/** Forget this page load's record. For tests. */
export function resetStoryAdMemory(): void {
	thisLoad = EMPTY;
}
