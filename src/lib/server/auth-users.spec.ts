import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lookupUserEmails, type EmailLookupClient } from './auth-users';

type Reply = { data: unknown; error: unknown };

/** A client whose answer for each 500-id request is decided by `answer`. */
function clientAnswering(answer: (ids: string[]) => Reply | Promise<Reply>): {
	client: EmailLookupClient;
	requests: string[][];
} {
	const requests: string[][] = [];
	return {
		requests,
		client: {
			rpc: async (_fn, args) => {
				requests.push(args.p_ids);
				return answer(args.p_ids);
			}
		}
	};
}

function rowsFor(ids: readonly string[]): Reply {
	return { data: ids.map((id) => ({ id, email: `${id}@example.test` })), error: null };
}

const ids = Array.from({ length: 1200 }, (_, i) => `user-${String(i).padStart(4, '0')}`);
const firstBatch = ids.slice(0, 500);
const secondBatch = ids.slice(500, 1000);
const thirdBatch = ids.slice(1000);

describe('lookupUserEmails', () => {
	beforeEach(() => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('asks 500 ids at a time and resolves them all when every request succeeds', async () => {
		const { client, requests } = clientAnswering(rowsFor);
		const result = await lookupUserEmails(client, ids);
		expect(requests.map((r) => r.length)).toEqual([500, 500, 200]);
		expect(result.emailById.size).toBe(1200);
		expect(result.emailById.get('user-0777')).toBe('user-0777@example.test');
		expect(result.failedIds.size).toBe(0);
	});

	it('reports exactly the ids of a request that returned an error', async () => {
		const { client } = clientAnswering((batch) =>
			batch[0] === secondBatch[0] ? { data: null, error: { message: 'timeout' } } : rowsFor(batch)
		);
		const result = await lookupUserEmails(client, ids);
		expect(Array.from(result.failedIds).sort()).toEqual(secondBatch);
		expect(Array.from(result.emailById.keys()).sort()).toEqual([...firstBatch, ...thirdBatch]);
	});

	it('reports exactly the ids of a request that threw', async () => {
		const { client } = clientAnswering((batch) => {
			if (batch[0] === thirdBatch[0]) throw new Error('network down');
			return rowsFor(batch);
		});
		const result = await lookupUserEmails(client, ids);
		expect(Array.from(result.failedIds).sort()).toEqual(thirdBatch);
		expect(Array.from(result.emailById.keys()).sort()).toEqual([...firstBatch, ...secondBatch]);
	});

	it('leaves a user with no address out of both collections', async () => {
		const { client } = clientAnswering((batch) => ({
			data: batch.filter((id) => id !== 'b').map((id) => ({ id, email: `${id}@example.test` })),
			error: null
		}));
		const result = await lookupUserEmails(client, ['a', 'b', 'a']);
		expect(Array.from(result.emailById.keys())).toEqual(['a']);
		expect(result.failedIds.size).toBe(0);
	});

	it('makes no request for an empty list', async () => {
		const { client, requests } = clientAnswering(rowsFor);
		const result = await lookupUserEmails(client, []);
		expect(requests).toEqual([]);
		expect(result.emailById.size + result.failedIds.size).toBe(0);
	});
});
