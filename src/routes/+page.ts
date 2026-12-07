import { check, renderSequence, renderView } from '../lib/index.js';
import profile from '../../examples/profile.docent.json';
import pagedReads from '../../examples/paged-reads/model.docent.json';
import versionedWiring from '../../examples/versioned-wiring/model.docent.json';
import type { PageLoad } from './$types';

export const prerender = true;

const examples = [
	{ id: 'paged-reads', json: pagedReads as unknown },
	{ id: 'versioned-wiring', json: versionedWiring as unknown }
];

export const load: PageLoad = async () => {
	const diagrams = [];
	for (const ex of examples) {
		const res = check(ex.json, profile);
		if (!res.model || !res.profile) {
			diagrams.push({ example: ex.id, view: '-', title: ex.id, svg: '', diagnostics: res.diagnostics.map((d) => d.message) });
			continue;
		}
		for (const v of res.model.views) {
			const r = await renderView(res.model, res.profile, { view: v.id, idPrefix: `${ex.id}-${v.id}-` });
			diagrams.push({ example: ex.id, view: v.id, title: v.title, svg: r.svg, diagnostics: res.diagnostics.map((d) => d.message) });
		}
		for (const seq of res.model.sequences ?? []) {
			const r = renderSequence(res.model, res.profile, { sequence: seq.id, idPrefix: `${ex.id}-seq-${seq.id}-` });
			diagrams.push({ example: ex.id, view: `seq-${seq.id}`, title: seq.title, svg: r.svg, diagnostics: [] });
		}
	}
	return { diagrams };
};
