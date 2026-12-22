/**
 * Validates a post-login `returnTo` value and returns the same-site path to
 * redirect to, or null when it must be ignored.
 *
 * A prefix check (`startsWith('/') && !startsWith('//')`) is not enough:
 * browsers read a backslash as a slash, so `/\evil.example` leaves the site,
 * and tabs or newlines are stripped before the URL is parsed, so
 * `/<tab>/evil.example` does too. The value is therefore rejected if it
 * holds a backslash or a control character, parsed against the site's origin
 * the way a browser would, and only the parsed path, query and fragment are
 * returned — never the raw input.
 */
export function safeRedirectPath(returnTo: string | null, origin: string): string | null {
	if (returnTo === null || !returnTo.startsWith('/') || returnTo.startsWith('//')) return null;

	for (let i = 0; i < returnTo.length; i++) {
		const code = returnTo.charCodeAt(i);
		// Backslash, C0 controls and DEL.
		if (code === 0x5c || code <= 0x1f || code === 0x7f) return null;
	}

	let target: URL;
	let site: URL;
	try {
		site = new URL(origin);
		target = new URL(returnTo, site);
	} catch {
		return null;
	}
	if (target.origin !== site.origin) return null;

	const path = target.pathname + target.search + target.hash;
	// Normalisation (`/./ /host`, dot segments) must not produce a
	// scheme-relative URL either.
	if (path.startsWith('//')) return null;
	return path;
}
