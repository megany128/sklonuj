import { describe, expect, it, vi } from 'vitest';
import {
	BatchQueryError,
	EMAIL_BATCH_SIZE,
	fetchAllRows,
	sendKeyedEmailBatches,
	subjectLine,
	type KeyedEmail
} from './cron-helpers';

describe('fetchAllRows', () => {
	function pagedSource(total: number) {
		const calls: Array<[number, number]> = [];
		const page = async (from: number, to: number) => {
			calls.push([from, to]);
			const data = [];
			for (let i = from; i <= to && i < total; i++) data.push({ id: i });
			return { data, error: null };
		};
		return { calls, page };
	}

	it('keeps asking until a page comes back short', async () => {
		const { calls, page } = pagedSource(2500);
		const rows = await fetchAllRows('class_memberships', page);
		expect(rows).toHaveLength(2500);
		expect(rows[2499]).toEqual({ id: 2499 });
		expect(calls).toEqual([
			[0, 999],
			[1000, 1999],
			[2000, 2999]
		]);
	});

	it('asks once more when the last page is exactly full', async () => {
		const { calls, page } = pagedSource(1000);
		expect(await fetchAllRows('class_memberships', page)).toHaveLength(1000);
		expect(calls).toHaveLength(2);
	});

	it('throws with the table name when any page fails', async () => {
		let n = 0;
		const page = async () =>
			n++ === 0
				? { data: Array.from({ length: 3 }, (_, id) => ({ id })), error: null }
				: { data: null, error: { message: 'timeout' } };
		const failure = await fetchAllRows('assignment_progress', page, 3).catch((e: unknown) => e);
		expect(failure).toBeInstanceOf(BatchQueryError);
		expect(failure instanceof BatchQueryError && failure.table).toBe('assignment_progress');
	});
});

describe('subjectLine', () => {
	it('leaves an ordinary subject alone, quotes and ampersands included', () => {
		expect(subjectLine('Reminder: "Akuzativ & spol." is due tomorrow')).toBe(
			'Reminder: "Akuzativ & spol." is due tomorrow'
		);
	});

	it('removes line breaks and control characters that could start a header', () => {
		expect(subjectLine('Homework\r\nBcc: victim@example.com')).toBe(
			'Homework Bcc: victim@example.com'
		);
		expect(subjectLine('a\u0000b\tc\u2028d\u0085e')).toBe('a b c d e');
	});

	it('collapses whitespace and caps the length', () => {
		expect(subjectLine('  a   b  ')).toBe('a b');
		const long = subjectLine('x'.repeat(500));
		expect(long).toHaveLength(200);
		expect(long.endsWith('…')).toBe(true);
	});
});

describe('sendKeyedEmailBatches', () => {
	function emails(count: number, keyOf: (i: number) => string): KeyedEmail[] {
		return Array.from({ length: count }, (_, i) => ({
			key: keyOf(i),
			email: { from: 'a@sklonuj.com', to: [`s${i}@example.com`], subject: 's', html: '<p>h</p>' }
		}));
	}

	it('sends one request per 100 emails, one at a time', async () => {
		let inFlight = 0;
		let maxInFlight = 0;
		const sizes: number[] = [];
		const client = {
			batch: {
				send: async (payload: unknown[]) => {
					inFlight++;
					maxInFlight = Math.max(maxInFlight, inFlight);
					await Promise.resolve();
					sizes.push(payload.length);
					inFlight--;
					return { error: null };
				}
			}
		};
		const outcome = await sendKeyedEmailBatches(
			client,
			emails(250, () => 'a1'),
			'test'
		);
		expect(sizes).toEqual([EMAIL_BATCH_SIZE, EMAIL_BATCH_SIZE, 50]);
		expect(maxInFlight).toBe(1);
		expect(outcome).toEqual({ sent: 250, failed: 0, failedKeys: new Set() });
	});

	it('reports every key touched by a refused or thrown batch, and keeps going', async () => {
		const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
		let call = 0;
		const client = {
			batch: {
				send: async () => {
					call++;
					if (call === 1) return { error: { message: 'rate limited' } };
					if (call === 2) throw new Error('network');
					return { error: null };
				}
			}
		};
		// Keys change every 60 emails: a1 = 0..59, a2 = 60..119, a3 = 120..179, …
		const outcome = await sendKeyedEmailBatches(
			client,
			emails(250, (i) => `a${Math.floor(i / 60) + 1}`),
			'test'
		);
		expect(outcome.sent).toBe(50);
		expect(outcome.failed).toBe(200);
		expect([...outcome.failedKeys].sort()).toEqual(['a1', 'a2', 'a3', 'a4']);
		expect(outcome.failedKeys.has('a5')).toBe(false);
		errorLog.mockRestore();
	});

	it('sends nothing for an empty list', async () => {
		const send = vi.fn(async () => ({ error: null }));
		const outcome = await sendKeyedEmailBatches({ batch: { send } }, [], 'test');
		expect(send).not.toHaveBeenCalled();
		expect(outcome.sent).toBe(0);
	});
});
