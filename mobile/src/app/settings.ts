import { writable } from 'svelte/store';
import { isRecord } from '$lib/utils/is-record';
import { isChapterSelection, type ChapterSelection } from '$lib/engine/chapter-selection';

export interface AppSettings {
	/** `unset` until the learner answers the reminder question either way. */
	reminder: 'unset' | 'on' | 'off';
	/** Local time of the daily reminder, `HH:MM`. */
	reminderTime: string;
	/** Read the answer aloud after each question. */
	speakAnswers: boolean;
	/** Sound effects on a correct answer. */
	sounds: boolean;
	/** Streak milestones already celebrated, so each gets its moment once. */
	milestonesSeen: number[];
	/** The welcome and level cards have been seen; they are dealt once. */
	welcomed: boolean;
	/** The textbook lesson last chosen; kept while the learner is back on levels. */
	chapter: ChapterSelection | null;
	/** Follow that lesson instead of the level. */
	followBook: boolean;
	/** Send anonymous usage events (no account, no answers typed). */
	analytics: boolean;
}

const STORAGE_KEY = 'sklonuj_app_settings';

export const DEFAULT_SETTINGS: AppSettings = {
	reminder: 'unset',
	reminderTime: '19:00',
	speakAnswers: true,
	sounds: true,
	milestonesSeen: [],
	welcomed: false,
	chapter: null,
	followBook: false,
	analytics: true
};

export function isReminderTime(value: unknown): value is string {
	return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

export function parseSettings(raw: unknown): AppSettings {
	if (!isRecord(raw)) return { ...DEFAULT_SETTINGS };
	const reminder = raw.reminder;
	return {
		reminder: reminder === 'on' || reminder === 'off' ? reminder : 'unset',
		reminderTime: isReminderTime(raw.reminderTime)
			? raw.reminderTime
			: DEFAULT_SETTINGS.reminderTime,
		speakAnswers: raw.speakAnswers !== false,
		sounds: raw.sounds !== false,
		milestonesSeen: Array.isArray(raw.milestonesSeen)
			? raw.milestonesSeen.filter((n): n is number => typeof n === 'number')
			: [],
		welcomed: raw.welcomed === true,
		chapter: isChapterSelection(raw.chapter)
			? { book: raw.chapter.book, chapter: raw.chapter.chapter }
			: null,
		followBook: raw.followBook === true && isChapterSelection(raw.chapter),
		analytics: raw.analytics !== false
	};
}

function load(): AppSettings {
	if (typeof localStorage === 'undefined') return { ...DEFAULT_SETTINGS };
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		return raw === null ? { ...DEFAULT_SETTINGS } : parseSettings(JSON.parse(raw));
	} catch {
		return { ...DEFAULT_SETTINGS };
	}
}

export const settings = writable<AppSettings>(load());

if (typeof localStorage !== 'undefined') {
	settings.subscribe((value) => {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
		} catch {
			// Storage full or unavailable: settings fall back to defaults next launch.
		}
	});
}

export function updateSettings(change: Partial<AppSettings>): void {
	settings.update((current) => ({ ...current, ...change }));
}

/** The lesson in force, or null when practising by level. */
export function activeChapter(s: AppSettings): ChapterSelection | null {
	return s.followBook ? s.chapter : null;
}
