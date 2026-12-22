import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The iOS app. The web code is built from mobile/ (see mobile/svelte.config.js)
 * and the Xcode project lives in mobile/ios; this file sits at the repo root
 * because the Capacitor CLI reads its plugins from the root package.json.
 */
const config: CapacitorConfig = {
	appId: 'com.sklonuj.app',
	appName: 'Skloňuj',
	webDir: 'mobile/build',
	ios: {
		path: 'mobile/ios',
		// The page pads itself with env(safe-area-inset-*); a second inset from
		// the web view would double it.
		contentInset: 'never',
		backgroundColor: '#fbf6f3'
	},
	plugins: {
		Keyboard: {
			// The web view keeps its full height, so the page colour shows behind
			// the keyboard's rounded corners instead of a black window. The page
			// makes room itself: see --keyboard-height in mobile/src/app.css.
			resize: 'none'
		}
	}
};

export default config;
