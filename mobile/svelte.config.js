import adapter from '@sveltejs/adapter-static';

/**
 * The iOS app: a client-only Svelte app that Capacitor wraps. It has its own
 * screens under mobile/src/routes but takes the drill engine, data and drill
 * components from the website: mobile/src/lib is a symlink to the website's
 * src/lib, so `$lib` means the same files in both and a content fix reaches
 * both.
 *
 * @type {import('@sveltejs/kit').Config}
 */
const config = {
	kit: {
		adapter: adapter({ fallback: 'index.html' }),
		alias: { $mobile: 'src/app' }
	}
};

export default config;
