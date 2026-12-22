import { describe, expect, it } from 'vitest';
import { planRecipients } from './recipients';

describe('planRecipients', () => {
	const eligible = new Set(['a', 'b', 'c']);

	it('lists the addresses of opted-in students who have not finished', () => {
		const emails = new Map([
			['a', 'a@example.test'],
			['b', 'b@example.test'],
			['z', 'z@example.test']
		]);
		expect(planRecipients(['a', 'b', 'z'], eligible, emails, new Set())).toEqual({
			emails: ['a@example.test', 'b@example.test'],
			lookupFailed: 0
		});
	});

	it('counts students whose lookup failed, so the assignment can wait for them', () => {
		const emails = new Map([['a', 'a@example.test']]);
		expect(planRecipients(['a', 'b', 'c'], eligible, emails, new Set(['b', 'c']))).toEqual({
			emails: ['a@example.test'],
			lookupFailed: 2
		});
	});

	it('does not hold the reminder back for a student who simply has no address', () => {
		const emails = new Map([['a', 'a@example.test']]);
		expect(planRecipients(['a', 'b'], eligible, emails, new Set())).toEqual({
			emails: ['a@example.test'],
			lookupFailed: 0
		});
	});

	it('ignores a failed lookup for a student who is not to be reminded', () => {
		expect(planRecipients(['x'], eligible, new Map(), new Set(['x']))).toEqual({
			emails: [],
			lookupFailed: 0
		});
	});
});
