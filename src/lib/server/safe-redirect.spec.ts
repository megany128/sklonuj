import { describe, expect, it } from 'vitest';
import { safeRedirectPath } from './safe-redirect';

const ORIGIN = 'https://sklonuj.com';

describe('safeRedirectPath', () => {
	it('keeps ordinary same-site paths, with their query and fragment', () => {
		expect(safeRedirectPath('/', ORIGIN)).toBe('/');
		expect(safeRedirectPath('/classes/join?code=ABC123', ORIGIN)).toBe('/classes/join?code=ABC123');
		expect(safeRedirectPath('/profile#email', ORIGIN)).toBe('/profile#email');
		expect(safeRedirectPath('/classes/1/assignments/2?mode=review#top', ORIGIN)).toBe(
			'/classes/1/assignments/2?mode=review#top'
		);
	});

	it('ignores a missing or empty value', () => {
		expect(safeRedirectPath(null, ORIGIN)).toBeNull();
		expect(safeRedirectPath('', ORIGIN)).toBeNull();
	});

	it('rejects a backslash, which browsers read as a slash', () => {
		expect(safeRedirectPath('/\\evil.example', ORIGIN)).toBeNull();
		expect(safeRedirectPath('/\\/evil.example', ORIGIN)).toBeNull();
		expect(safeRedirectPath('/ok\\path', ORIGIN)).toBeNull();
	});

	it('rejects scheme-relative URLs', () => {
		expect(safeRedirectPath('//evil.example', ORIGIN)).toBeNull();
		expect(safeRedirectPath('//evil.example/path', ORIGIN)).toBeNull();
		expect(safeRedirectPath('/.//evil.example', ORIGIN)).toBeNull();
	});

	it('rejects absolute URLs and other schemes', () => {
		expect(safeRedirectPath('https://evil.example/', ORIGIN)).toBeNull();
		expect(safeRedirectPath('https://sklonuj.com/profile', ORIGIN)).toBeNull();
		expect(safeRedirectPath('javascript:alert(1)', ORIGIN)).toBeNull();
		expect(safeRedirectPath('evil.example', ORIGIN)).toBeNull();
	});

	it('rejects control characters, which browsers strip before parsing', () => {
		expect(safeRedirectPath('/\t/evil.example', ORIGIN)).toBeNull();
		expect(safeRedirectPath('/\n/evil.example', ORIGIN)).toBeNull();
		expect(safeRedirectPath('/profile\r\nSet-Cookie: a=b', ORIGIN)).toBeNull();
		expect(safeRedirectPath('/a\u0000b', ORIGIN)).toBeNull();
	});

	it('returns the normalised path, not the raw input', () => {
		expect(safeRedirectPath('/a/../profile', ORIGIN)).toBe('/profile');
	});

	it('ignores everything when the origin itself is unusable', () => {
		expect(safeRedirectPath('/profile', 'not a url')).toBeNull();
	});
});
