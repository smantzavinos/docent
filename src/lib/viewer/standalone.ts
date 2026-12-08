import { FAVICON_DATA_URI } from '../render/favicon.js';
import { parseTourHash } from './tour.js';
import type { ViewerExample } from './state.js';

/** Initial model, profile and view/tour/flow state embedded in a standalone HTML file or passed to `<Viewer>`. */
export interface ViewerInitialData {
	model?: unknown;
	profile?: unknown;
	name?: string;
	view?: string;
	sequence?: string;
	tour?: string;
	step?: string;
	flow?: string;
}

export const STANDALONE_STYLE_ID = 'docent-style';
export const STANDALONE_DATA_ID = 'docent-data';
export const STANDALONE_SCRIPT_ID = 'docent-app';
export const STANDALONE_TITLE_MARKER = '__DOCENT_TITLE__';
export const STANDALONE_DATA_MARKER = '__DOCENT_DATA__';

export interface ResolvedViewerInit {
	src?: string;
	model?: unknown;
	profile?: unknown;
	sourceName: string;
	exampleId: string;
	viewId?: string;
	sequenceId?: string;
	flowId?: string;
	initialTour?: { tour?: string; step?: string };
}

/** Escape plain text for HTML elements / attributes. */
export function escapeHtml(s: string): string {
	return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Serialize JSON safely for embedding inside `<script type="application/json">`. */
export function safeJsonForHtml(value: unknown): string {
	return JSON.stringify(value)
		.replace(/</g, '\\u003c')
		.replace(/>/g, '\\u003e')
		.replace(/&/g, '\\u0026')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}

/** Document title for a standalone export, preferring the model's own title. */
export function standaloneTitle(model: unknown, fallback?: string): string {
	const title =
		typeof model === 'object' && model !== null && typeof (model as { title?: unknown }).title === 'string'
			? (model as { title: string }).title.trim()
			: '';
	const base = title || fallback?.trim() || '';
	return base ? `${base} — docent` : 'docent viewer';
}

/** Default download filename for an exported standalone HTML file. */
export function standaloneFilename(model: unknown, fallback = 'diagram'): string {
	const m = typeof model === 'object' && model !== null ? (model as { id?: unknown }) : undefined;
	const raw = (typeof m?.id === 'string' && m.id.trim()) || fallback.replace(/\.json$/i, '') || 'diagram';
	const slug = raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'diagram';
	return `${slug}.html`;
}

/** Build either the reusable standalone HTML template (when payload/title omitted) or a complete standalone HTML file. */
export function buildStandaloneHtml(o: { style: string; script: string; payload?: ViewerInitialData; title?: string }): string {
	const title = o.title !== undefined ? escapeHtml(o.title) : STANDALONE_TITLE_MARKER;
	const data = o.payload !== undefined ? safeJsonForHtml(o.payload) : STANDALONE_DATA_MARKER;
	const safeStyle = o.style.replace(/<\/(style)/gi, '<\\/$1');
	const safeScript = o.script.replace(/<\/(script)/gi, '<\\/$1');
	// Avoid literal `<script` / `</script>` tokens inside the bundled JS itself (HTML5 script-data-escaped safety).
	const open = (name: string, attrs = '') => `${String.fromCharCode(60)}${name}${attrs}>`;
	const close = (name: string) => `${String.fromCharCode(60)}/${name}>`;
	return [
		'<!doctype html>',
		'<html lang="en">',
		'<head>',
		'<meta charset="utf-8">',
		'<meta name="viewport" content="width=device-width, initial-scale=1">',
		`<link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}">`,
		`<title>${title}</title>`,
		`${open('style', ` id="${STANDALONE_STYLE_ID}"`)}${safeStyle}${close('style')}`,
		'</head>',
		'<body>',
		'<div id="app"></div>',
		`${open('script', ` type="application/json" id="${STANDALONE_DATA_ID}"`)}${data}${close('script')}`,
		`${open('script', ` id="${STANDALONE_SCRIPT_ID}"`)}${safeScript}${close('script')}`,
		'</body>',
		'</html>',
		''
	].join('\n');
}

function replaceOnce(haystack: string, marker: string, value: string): string {
	const idx = haystack.indexOf(marker);
	if (idx === -1) throw new Error(`standalone viewer template is missing marker "${marker}"`);
	return haystack.slice(0, idx) + value + haystack.slice(idx + marker.length);
}

/** Inject a model/profile payload and document title into the prebuilt standalone HTML template. */
export function injectStandaloneHtml(template: string, payload: ViewerInitialData, title?: string): string {
	const docTitle = title ?? standaloneTitle(payload.model, payload.name);
	const withTitle = replaceOnce(template, STANDALONE_TITLE_MARKER, escapeHtml(docTitle));
	return replaceOnce(withTitle, STANDALONE_DATA_MARKER, safeJsonForHtml(payload));
}

/**
 * Resolve initial model, profile and navigation target for `<Viewer>`.
 * Precedence for data: `?src=` (served) → `initial` (standalone / embedded) → `examples`.
 * URL query/hash params override `initial` navigation fields so deep links work on standalone files too.
 */
export function resolveViewerInit(
	params: URLSearchParams,
	hash: string,
	initial: ViewerInitialData | undefined,
	examples: ViewerExample[]
): ResolvedViewerInit {
	const src = params.get('src') ?? undefined;
	const hasExplicitNav = params.has('view') || params.has('sequence') || params.has('flow');
	const hashTour = parseTourHash(hash);
	const hasHashTour = !!(hashTour.tour || hashTour.step);

	const viewId = params.get('view') ?? (hasExplicitNav ? undefined : initial?.view);
	const sequenceId = params.get('sequence') ?? (hasExplicitNav ? undefined : initial?.sequence);
	const flowId = params.get('flow') ?? (hasExplicitNav ? undefined : initial?.flow);
	const initialTour = hasHashTour
		? hashTour
		: !hasExplicitNav && (initial?.tour || initial?.step)
			? { tour: initial.tour, step: initial.step }
			: undefined;

	if (src) {
		return {
			src,
			sourceName: params.get('name') ?? src,
			exampleId: '',
			viewId,
			sequenceId,
			flowId,
			initialTour
		};
	}

	if (initial?.model !== undefined) {
		const modelTitle =
			typeof initial.model === 'object' && initial.model !== null && typeof (initial.model as { title?: unknown }).title === 'string'
				? (initial.model as { title: string }).title
				: '';
		return {
			model: initial.model,
			profile: initial.profile,
			sourceName: params.get('name') ?? initial.name ?? modelTitle,
			exampleId: '',
			viewId,
			sequenceId,
			flowId,
			initialTour
		};
	}

	const first = examples.find((x) => x.id === params.get('example')) ?? examples[0];
	return {
		model: first?.model,
		profile: first?.profile,
		sourceName: first?.label ?? params.get('name') ?? '',
		exampleId: first?.id ?? '',
		viewId,
		sequenceId,
		flowId,
		initialTour
	};
}
