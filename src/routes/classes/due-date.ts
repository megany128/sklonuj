/**
 * Assignment due dates, shared by the class pages and their form actions.
 *
 * A due date is stored as an instant (`timestamptz`). A teacher types it into
 * an `<input type="datetime-local">`, which yields a wall-clock string with no
 * zone ("2026-03-05T23:59"). Only the browser knows which zone that wall clock
 * is in, so the browser converts it and submits the instant in a hidden
 * `due_date_iso` field; the server validates it against the wall-clock value.
 * Without JavaScript the hidden field is empty and the server falls back to
 * reading the wall clock as UTC, which is also what the form shows then.
 *
 * Everything that displays a due date takes a `timeZone`: `SERVER_TIME_ZONE`
 * while rendering on the server (which cannot know the viewer's zone), and
 * `viewerTimeZone()` once the page is running in the browser.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_HOUR = 60 * 60 * 1000;

/** What `datetime-local` submits: minutes always, seconds only if the field has a step. */
const LOCAL_INPUT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/;
/** What `Date.prototype.toISOString` produces. */
const ISO_INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/**
 * Real zones run from UTC-12 to UTC+14, so a wall clock and the instant it
 * names never differ by more than 14 hours when the wall clock is read as UTC.
 * An hour of slack covers nothing real; it only keeps the check from being
 * knife-edged.
 */
const MAX_ZONE_OFFSET_MS = 15 * MS_PER_HOUR;

export const SERVER_TIME_ZONE = 'UTC';

/** Name of the hidden form field that carries the browser-computed instant. */
export const DUE_DATE_ISO_FIELD = 'due_date_iso';
/** Name of the visible `datetime-local` field. */
export const DUE_DATE_FIELD = 'due_date';

/** The IANA zone of the running environment; the viewer's zone in a browser. */
export function viewerTimeZone(): string {
	try {
		const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		return zone ? zone : SERVER_TIME_ZONE;
	} catch {
		return SERVER_TIME_ZONE;
	}
}

function pad2(n: number): string {
	return String(n).padStart(2, '0');
}

/**
 * A `datetime-local` value read as wall-clock time in the running environment's
 * zone, as an ISO instant. Call it in the browser. Null for an empty or
 * malformed value.
 */
export function localInputToIso(value: string): string | null {
	const trimmed = value.trim();
	if (!LOCAL_INPUT_PATTERN.test(trimmed)) return null;
	// A date-time string without an offset is parsed as local time.
	const parsed = new Date(trimmed);
	if (Number.isNaN(parsed.getTime())) return null;
	return parsed.toISOString();
}

/**
 * A stored instant as a `datetime-local` value: in the running environment's
 * zone (`'local'`, for the browser) or in UTC (`'utc'`, for server rendering
 * and the no-JavaScript fallback). Empty string for an unparseable instant.
 */
export function isoToInputValue(iso: string, mode: 'local' | 'utc'): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return '';
	if (mode === 'utc') {
		return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}T${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
	}
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/**
 * Fills in the hidden instant field from the visible one at submit time, so
 * the instant always matches the value actually being submitted (a browser
 * may restore a form field without telling the page). Call it from a form's
 * `use:enhance` callback.
 */
export function stampDueDateIso(formData: FormData): void {
	const raw = formData.get(DUE_DATE_FIELD);
	const iso = typeof raw === 'string' ? localInputToIso(raw) : null;
	formData.set(DUE_DATE_ISO_FIELD, iso ?? '');
}

export type DueDateParse = { ok: true; dueDate: string | null } | { ok: false };

/**
 * Server-side reading of the two due-date fields.
 *
 *  - no wall-clock value: no due date;
 *  - wall-clock value plus an instant from the browser: the instant, provided
 *    it is well-formed and could really be that wall clock in some time zone;
 *  - wall-clock value only (JavaScript off): the wall clock read as UTC.
 */
export function parseDueDateFields(isoRaw: string, localRaw: string): DueDateParse {
	const local = localRaw.trim();
	if (local === '') return { ok: true, dueDate: null };
	if (!LOCAL_INPUT_PATTERN.test(local)) return { ok: false };

	const asUtc = new Date(`${local}Z`);
	if (Number.isNaN(asUtc.getTime())) return { ok: false };

	const iso = isoRaw.trim();
	if (iso === '') return { ok: true, dueDate: asUtc.toISOString() };

	if (!ISO_INSTANT_PATTERN.test(iso)) return { ok: false };
	const instant = new Date(iso);
	if (Number.isNaN(instant.getTime())) return { ok: false };
	if (Math.abs(instant.getTime() - asUtc.getTime()) > MAX_ZONE_OFFSET_MS) return { ok: false };

	return { ok: true, dueDate: instant.toISOString() };
}

interface ZonedParts {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
}

function zonedParts(date: Date, timeZone: string): ZonedParts {
	let formatter: Intl.DateTimeFormat;
	const options: Intl.DateTimeFormatOptions = {
		hourCycle: 'h23',
		year: 'numeric',
		month: 'numeric',
		day: 'numeric',
		hour: 'numeric',
		minute: 'numeric'
	};
	try {
		formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone });
	} catch {
		// Unknown zone name: fall back to UTC rather than fail to render.
		formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone: SERVER_TIME_ZONE });
	}
	const parts: ZonedParts = { year: 0, month: 1, day: 1, hour: 0, minute: 0 };
	for (const part of formatter.formatToParts(date)) {
		if (
			part.type === 'year' ||
			part.type === 'month' ||
			part.type === 'day' ||
			part.type === 'hour' ||
			part.type === 'minute'
		) {
			parts[part.type] = Number(part.value);
		}
	}
	return parts;
}

/** Whole calendar days from `now` to `due` as seen in `timeZone` (negative when past). */
export function calendarDayDiff(due: Date, now: Date, timeZone: string): number {
	const d = zonedParts(due, timeZone);
	const n = zonedParts(now, timeZone);
	return Math.round(
		(Date.UTC(d.year, d.month - 1, d.day) - Date.UTC(n.year, n.month - 1, n.day)) / MS_PER_DAY
	);
}

/** True when the instant is exactly midnight in `timeZone` (a date with no time of day). */
export function isMidnightInZone(date: Date, timeZone: string): boolean {
	const p = zonedParts(date, timeZone);
	return p.hour === 0 && p.minute === 0;
}

/** Calendar year of the instant in `timeZone`. */
export function yearInZone(date: Date, timeZone: string): number {
	return zonedParts(date, timeZone).year;
}

function safeZone(timeZone: string): string {
	try {
		new Intl.DateTimeFormat('en-US', { timeZone });
		return timeZone;
	} catch {
		return SERVER_TIME_ZONE;
	}
}

/** "3:00 PM" in `timeZone`. */
export function formatDueTime(date: Date, timeZone: string): string {
	return date.toLocaleTimeString('en-US', {
		timeZone: safeZone(timeZone),
		hour: 'numeric',
		minute: '2-digit'
	});
}

/** " at 3:00 PM" in `timeZone`, or an empty string for a midnight (date-only) due date. */
export function formatDueTimeSuffix(date: Date, timeZone: string): string {
	if (isMidnightInZone(date, timeZone)) return '';
	return ` at ${formatDueTime(date, timeZone)}`;
}

/** "Mar 5" (or "Mar 5, 2027" with `withYear`) in `timeZone`. */
export function formatDueDay(date: Date, timeZone: string, withYear = false): string {
	return date.toLocaleDateString('en-US', {
		timeZone: safeZone(timeZone),
		month: 'short',
		day: 'numeric',
		...(withYear ? { year: 'numeric' } : {})
	});
}

/** "Mar 5, 2026, 3:00 PM" in `timeZone`; the time is left off for a midnight due date. */
export function formatDueDateTime(date: Date, timeZone: string): string {
	const day = formatDueDay(date, timeZone, true);
	if (isMidnightInZone(date, timeZone)) return day;
	return `${day}, ${formatDueTime(date, timeZone)}`;
}

/** "3/5/2026" in `timeZone`, for CSV export. */
export function formatDueDateNumeric(date: Date, timeZone: string): string {
	return date.toLocaleDateString('en-US', { timeZone: safeZone(timeZone) });
}
