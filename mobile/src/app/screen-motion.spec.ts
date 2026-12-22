import { describe, expect, it } from 'vitest';
import { screenMove } from './screen-motion';

describe('screenMove', () => {
	it('pushes deeper screens in and pops them back out', () => {
		expect(screenMove('/', '/settings')).toBe('forward');
		expect(screenMove('/settings', '/account')).toBe('forward');
		expect(screenMove('/account', '/settings')).toBe('back');
		expect(screenMove('/achievements', '/')).toBe('back');
	});

	it('fades to and from the review, and between screens of one depth', () => {
		expect(screenMove('/', '/session')).toBe('fade');
		expect(screenMove('/session', '/')).toBe('fade');
		expect(screenMove('/account', '/session')).toBe('fade');
		expect(screenMove('/settings', '/achievements')).toBe('fade');
	});
});
