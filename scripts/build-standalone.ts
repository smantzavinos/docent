// Builds the self-contained standalone viewer shell (build/standalone.html) using Vite's JS API.
// Mounts the exact same Viewer.svelte component as /viewer, bundled as a single classic IIFE script
// with inlined CSS + Latin Noto Sans woff2 fonts so exported HTML files work offline over file://.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';
import { buildStandaloneHtml } from '../src/lib/viewer/standalone.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outFile = resolve(root, 'build', 'standalone.html');

const result = await build({
	root,
	configFile: false,
	logLevel: 'warn',
	plugins: [svelte()],
	build: {
		write: false,
		cssCodeSplit: false,
		assetsInlineLimit: 10 * 1024 * 1024,
		rollupOptions: {
			input: resolve(root, 'src/standalone/main.ts'),
			output: {
				format: 'iife',
				name: 'DocentViewer',
				codeSplitting: false
			}
		}
	}
});

const outputs = Array.isArray(result) ? result : [result];
const items = outputs.flatMap((o) => ('output' in o ? o.output : []));

const chunks = items.filter((i): i is Extract<(typeof items)[number], { type: 'chunk' }> => i.type === 'chunk');
if (chunks.length !== 1) {
	throw new Error(`expected 1 JS chunk for standalone viewer, got ${chunks.length}: ${chunks.map((c) => c.fileName).join(', ')}`);
}
const cssAssets = items.filter((i): i is Extract<(typeof items)[number], { type: 'asset' }> => i.type === 'asset' && i.fileName.endsWith('.css'));
const otherAssets = items.filter((i) => i.type === 'asset' && !i.fileName.endsWith('.css'));
if (otherAssets.length) {
	throw new Error(`standalone viewer left uninlined asset(s): ${otherAssets.map((a) => a.fileName).join(', ')}`);
}

const style = cssAssets.map((a) => (typeof a.source === 'string' ? a.source : Buffer.from(a.source).toString('utf8'))).join('\n');
const script = chunks[0].code;
const html = buildStandaloneHtml({ style, script });

mkdirSync(dirname(outFile), { recursive: true });
writeFileSync(outFile, html, 'utf8');
console.log(`wrote build/standalone.html (${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB)`);
