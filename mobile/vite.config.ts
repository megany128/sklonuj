import { defineConfig } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
	plugins: [sveltekit(), tailwindcss()],
	build: {
		// The word bank (1.4 MB) and the dictionary behind the feedback tables
		// (4.3 MB, loaded on demand) are single chunks. They ship inside the app,
		// so nothing downloads them and the web's size warning does not apply.
		chunkSizeWarningLimit: 5000
	},
	server: {
		port: 5183,
		// The engine, data and components live in the website's src/lib.
		fs: { allow: ['..'] },
		// The Xcode project and the build output change in bulk on every
		// `cap sync`; watching them pins a CPU core for nothing.
		watch: { ignored: ['**/mobile/ios/**', '**/mobile/build/**'] }
	}
});
