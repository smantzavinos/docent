import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { injectStandaloneHtml, type ViewerInitialData } from '../viewer/standalone.js';
import { viewerRoot } from './serve.js';

/** Read the prebuilt standalone viewer template (`build/standalone.html`), building once in a source checkout if missing. */
export function standaloneTemplate(rebuild = false): string {
	const dir = viewerRoot(rebuild);
	const file = join(dir, 'standalone.html');
	if (!existsSync(file)) throw new Error(`no standalone viewer template at ${file} (set DOCENT_VIEWER_DIR or run pnpm run build:viewer)`);
	return readFileSync(file, 'utf8');
}

/** Produce one self-contained interactive HTML file with the model, optional profile and initial viewer state embedded. */
export function renderStandaloneHtml(payload: ViewerInitialData, options: { title?: string; rebuild?: boolean } = {}): string {
	return injectStandaloneHtml(standaloneTemplate(options.rebuild), payload, options.title);
}
