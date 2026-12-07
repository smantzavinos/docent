import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sveltekit } from '@sveltejs/kit/vite';
import adapter from '@sveltejs/adapter-static';
import { defineConfig, type Plugin } from 'vitest/config';

/** Serve the prebuilt standalone HTML template during `vite dev` so the viewer's "Export HTML" button works locally. */
function serveStandaloneTemplate(): Plugin {
	const file = resolve('build/standalone.html');
	return {
		name: 'docent-standalone-template',
		configureServer(server) {
			server.middlewares.use('/standalone.html', (_req, res, next) => {
				if (!existsSync(file)) return next();
				res.setHeader('content-type', 'text/html; charset=utf-8');
				res.setHeader('cache-control', 'no-store');
				res.end(readFileSync(file));
			});
		}
	};
}

export default defineConfig({
	plugins: [serveStandaloneTemplate(), sveltekit({ adapter: adapter({ fallback: undefined, strict: true }) })],
	server: { fs: { allow: ['examples'] } },
	test: { include: ['src/**/*.test.ts'], environment: 'node' }
});
