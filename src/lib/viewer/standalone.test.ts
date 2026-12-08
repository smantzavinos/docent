import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FAVICON_DATA_URI, FAVICON_SVG } from '../render/favicon.js';
import {
	buildStandaloneHtml,
	injectStandaloneHtml,
	resolveViewerInit,
	safeJsonForHtml,
	STANDALONE_DATA_ID,
	STANDALONE_DATA_MARKER,
	STANDALONE_SCRIPT_ID,
	STANDALONE_STYLE_ID,
	STANDALONE_TITLE_MARKER,
	standaloneFilename,
	standaloneTitle
} from './standalone.js';

describe('standalone HTML helpers', () => {
	it('escapes HTML-unsafe sequences in JSON while preserving exact round-trip parsing', () => {
		const input = {
			title: '</script><script>alert(1)</script> & <!-- comment -->',
			lineSep: 'a\u2028b\u2029c',
			dollars: 'price $& $$ $\' $`'
		};
		const encoded = safeJsonForHtml(input);
		expect(encoded).not.toContain('</script');
		expect(encoded).not.toContain('<');
		expect(encoded).not.toContain('>');
		expect(encoded).not.toContain('&');
		expect(encoded).not.toContain('\u2028');
		expect(encoded).not.toContain('\u2029');
		expect(JSON.parse(encoded)).toEqual(input);
	});

	it('builds a template and injects payload safely (immune to $-replacement and </script>)', () => {
		const template = buildStandaloneHtml({
			style: 'body{margin:0}/* </style> */',
			script: 'console.log("ok </script>");'
		});
		expect(template).toContain(`href="${FAVICON_DATA_URI}"`);
		expect(template).toContain(STANDALONE_TITLE_MARKER);
		expect(template).toContain(STANDALONE_DATA_MARKER);
		expect(template).toContain(`id="${STANDALONE_STYLE_ID}"`);
		expect(template).toContain(`id="${STANDALONE_DATA_ID}"`);
		expect(template).toContain(`id="${STANDALONE_SCRIPT_ID}"`);
		expect(template).not.toContain('console.log("ok </script>")');

		const payload = {
			model: {
				schemaVersion: 1,
				title: 'A & B <Design> $& $$',
				notes: [{ text: 'close </script> tag and $& token' }]
			},
			profile: { profileVersion: 0, extends: 'default' },
			name: 'design.docent.json',
			tour: 'review',
			step: 'intro'
		};
		const html = injectStandaloneHtml(template, payload);
		expect(html).not.toContain(STANDALONE_TITLE_MARKER);
		expect(html).not.toContain(STANDALONE_DATA_MARKER);
		expect(html).toContain('<title>A &amp; B &lt;Design&gt; $&amp; $$ — docent</title>');

		const dataMatch = html.match(new RegExp(`<script type="application/json" id="${STANDALONE_DATA_ID}">([\\s\\S]*?)</script>`));
		expect(dataMatch).not.toBeNull();
		expect(JSON.parse(dataMatch![1])).toEqual(payload);

		// Re-exporting from the standalone DOM (style + script textContent) is idempotent on style/script
		const styleMatch = html.match(new RegExp(`<style id="${STANDALONE_STYLE_ID}">([\\s\\S]*?)</style>`));
		const scriptMatch = html.match(new RegExp(`<script id="${STANDALONE_SCRIPT_ID}">([\\s\\S]*?)</script>`));
		const nextPayload = { model: { schemaVersion: 1, title: 'Second' }, name: 'second.json' };
		const reexported = buildStandaloneHtml({
			style: styleMatch![1],
			script: scriptMatch![1],
			payload: nextPayload,
			title: standaloneTitle(nextPayload.model, nextPayload.name)
		});
		const styleMatch2 = reexported.match(new RegExp(`<style id="${STANDALONE_STYLE_ID}">([\\s\\S]*?)</style>`));
		const scriptMatch2 = reexported.match(new RegExp(`<script id="${STANDALONE_SCRIPT_ID}">([\\s\\S]*?)</script>`));
		const dataMatch2 = reexported.match(new RegExp(`<script type="application/json" id="${STANDALONE_DATA_ID}">([\\s\\S]*?)</script>`));
		expect(styleMatch2![1]).toBe(styleMatch![1]);
		expect(scriptMatch2![1]).toBe(scriptMatch![1]);
		expect(JSON.parse(dataMatch2![1])).toEqual(nextPayload);
	});

	it('keeps favicon.svg and src/app.html in sync with the embedded favicon constant', () => {
		const normalized = readFileSync('favicon.svg', 'utf8').replace(/>\s+</g, '><').trim();
		expect(normalized).toBe(FAVICON_SVG);
		expect(readFileSync('src/app.html', 'utf8')).toContain(`href="${FAVICON_DATA_URI}"`);
	});

	it('throws when the standalone template is missing expected markers', () => {
		expect(() => injectStandaloneHtml('<html></html>', { model: {} })).toThrow(/missing marker/);
	});

	it('derives titles and filenames cleanly', () => {
		expect(standaloneTitle({ title: 'Paged Reads' }, 'model.json')).toBe('Paged Reads — docent');
		expect(standaloneTitle({}, 'model.json')).toBe('model.json — docent');
		expect(standaloneTitle(undefined)).toBe('docent viewer');

		expect(standaloneFilename({ id: 'paged-reads' }, 'model.docent.json')).toBe('paged-reads.html');
		expect(standaloneFilename({}, 'my plan.json')).toBe('my-plan.html');
		expect(standaloneFilename(undefined)).toBe('diagram.html');
	});
});

describe('resolveViewerInit', () => {
	const examples = [
		{ id: 'ex1', label: 'Example 1', model: { title: 'Ex1' }, profile: { id: 'p1' } },
		{ id: 'ex2', label: 'Example 2', model: { title: 'Ex2' } }
	];

	it('prefers ?src= over initial and examples', () => {
		const r = resolveViewerInit(
			new URLSearchParams('src=/__docent/model.json&name=live.json'),
			'#tour=t1&step=s1',
			{ model: { title: 'Embedded' }, tour: 'embedded-tour' },
			examples
		);
		expect(r.src).toBe('/__docent/model.json');
		expect(r.model).toBeUndefined();
		expect(r.sourceName).toBe('live.json');
		expect(r.initialTour).toEqual({ tour: 't1', step: 's1' });
	});

	it('uses initial payload when ?src= is absent and preserves embedded navigation defaults', () => {
		const r = resolveViewerInit(
			new URLSearchParams(),
			'',
			{ model: { title: 'Embedded Design' }, profile: { extends: 'default' }, name: 'design.json', tour: 'review', step: 's2' },
			examples
		);
		expect(r.src).toBeUndefined();
		expect(r.model).toEqual({ title: 'Embedded Design' });
		expect(r.profile).toEqual({ extends: 'default' });
		expect(r.sourceName).toBe('design.json');
		expect(r.exampleId).toBe('');
		expect(r.initialTour).toEqual({ tour: 'review', step: 's2' });
	});

	it('lets URL query params and hash override embedded initial navigation', () => {
		const withView = resolveViewerInit(
			new URLSearchParams('view=containers'),
			'',
			{ model: { title: 'Embedded' }, sequence: 'seq1', tour: 'review', flow: 'f1' },
			[]
		);
		expect(withView.viewId).toBe('containers');
		expect(withView.sequenceId).toBeUndefined();
		expect(withView.flowId).toBeUndefined();
		expect(withView.initialTour).toBeUndefined();

		const withHash = resolveViewerInit(
			new URLSearchParams(),
			'#tour=other&step=final',
			{ model: { title: 'Embedded' }, tour: 'review', step: 'first' },
			[]
		);
		expect(withHash.initialTour).toEqual({ tour: 'other', step: 'final' });
	});

	it('falls back to examples when neither ?src= nor initial model is provided', () => {
		const r = resolveViewerInit(new URLSearchParams('example=ex2'), '', undefined, examples);
		expect(r.exampleId).toBe('ex2');
		expect(r.model).toEqual({ title: 'Ex2' });
		expect(r.sourceName).toBe('Example 2');
	});
});
