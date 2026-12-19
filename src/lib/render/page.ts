import type { LayoutEngine, LayoutResult, Rect } from '../layout/types.js';
import type { Model, Note, Profile, Requirement } from '../model/types.js';
import {
	detailLines,
	durableBadgeLabel,
	groupRequirementsForReview,
	isDerived,
	isDurable,
	satisfiedBy
} from '../model/requirements.js';
import { computePlanWaves } from '../model/plan.js';
import { normalizeTestStep } from '../model/trace.js';
import { FONT_FAMILY, measure, wrap } from '../text/measure.js';
import { buildDiagram, diagramBodySvg, type Diagram } from './diagram.js';
import { renderLegendSvg } from './legend.js';
import { bespokeReasons, numberDisc } from './node.js';
import type { Scene } from './scene.js';
import { staticBadgeScale, stepBodySvg, TOUR } from './tour.js';
import type { FilterState } from '../viewer/state.js';
import { C, S, T } from './theme.js';
import { el, esc, g, rect, text, translate } from './svg.js';

export interface RenderOptions {
	/** View id (default: first view). */
	view?: string;
	/** Layout engine (default: ELK layered). */
	engine?: LayoutEngine;
	/** Prefix for SVG ids, so several diagrams can be inlined in one page. */
	idPrefix?: string;
	/**
	 * Also produce the appendix (details and contracts as markdown) and draw lettered detail tags
	 * on cards that have details (default false: the page is diagram-first).
	 */
	appendix?: boolean;
	/** Override which containers are collapsed (replaces the view default when provided). */
	collapsed?: Iterable<string>;
	/** Geometry override hook (future pinned-layout sidecar). */
	override?: (layout: LayoutResult) => LayoutResult;
	/** Render one tour step: caption instead of the review focus, the step's dimming, path and selection. */
	tour?: TourRender;
}

export interface TourRender {
	tourTitle: string;
	stepTitle: string;
	/** Plain-text narration (paragraphs separated by blank lines, `- ` bullets). */
	body?: string;
	/** 1-based step number and step count. */
	index: number;
	total: number;
	filter: FilterState;
	/** The generated requirements step: draw the requirements card under the caption. */
	requirements?: Requirement[];
}

export interface RenderResult {
	svg: string;
	width: number;
	height: number;
	/** Geometry of the diagram area (absolute rects per element id), for tests and viewers. */
	geometry: { nodes: Map<string, Rect>; diagram: Rect };
	/** The structured diagram (diagram-space coordinates). */
	diagram: Diagram;
	/** Markdown appendix (details, contracts, notes) when `appendix` was requested. */
	appendix?: string;
	warnings: string[];
}

const KIND_LABEL: Record<NonNullable<Note['kind']>, string> = { focus: 'FOCUS', risk: 'RISK', note: 'NOTE', question: 'QUESTION' };
const SIDE_W = 330;
const SIDE_GAP = 48;

export async function renderView(model: Model, profile: Profile, options: RenderOptions = {}): Promise<RenderResult> {
	const d = await buildDiagram(model, profile, {
		view: options.view,
		engine: options.engine,
		idPrefix: options.idPrefix,
		detailTags: options.appendix,
		collapsed: options.collapsed,
		override: options.override
	});
	const { scene } = d;
	const M = S.margin;
	const diagramW = d.width;
	const diagramH = d.height;

	// during a tour step, notes the step does not name recede (all of them when it names none)
	const spot = new Set(options.tour?.filter.notes ?? []);
	const noteKey = (n: Note) => n.id ?? `note:${(model.notes ?? []).indexOf(n) + 1}`;
	const cards = d.notes.map((n) => {
		const c = measureCallout(n.note, n.num, scene);
		return options.tour && !spot.has(noteKey(n.note)) ? { ...c, svg: g(c.svg, { opacity: 0.35 }) } : c;
	});
	const key = renderLegendSvg(d.legend, SIDE_W);
	// Side column (notes, then key) unless the diagram is very wide; then they go below in columns.
	const side = diagramW / Math.max(diagramH, 1) <= 2.4;
	const contentW = Math.max(side ? diagramW + SIDE_GAP + SIDE_W : diagramW, 900);

	const out: string[] = [];
	let y = M;
	out.push(text(M, y + 22, scene.view.title, { size: T.viewTitle, weight: 700, fill: C.ink }));
	y += 34;
	if (scene.view.subtitle) {
		for (const l of wrap(scene.view.subtitle, Math.min(contentW, 1100), T.viewSubtitle, 'r', 2)) {
			out.push(text(M, y + 14, l, { size: T.viewSubtitle, fill: C.muted }));
			y += 20;
		}
	}
	y += 4;
	out.push(viewBadge(M, y, scene, contentW));
	y += 24;
	const cardW = Math.min(contentW, 1100);
	if (options.tour) {
		const f = stepCaption(options.tour, cardW);
		out.push(g(f.svg, { transform: translate(M, y) }));
		y += f.height;
		if (options.tour.requirements?.length) {
			const r = requirementsCard(options.tour.requirements, cardW, scene.profile);
			out.push(g(r.svg, { transform: translate(M, y + 12) }));
			y += r.height + 12;
		}
	} else {
		// the requirements come first: the design is reviewed against them (DECISIONS 85)
		if (model.requirements?.length) {
			const r = requirementsCard(model.requirements, cardW, scene.profile);
			out.push(g(r.svg, { transform: translate(M, y) }));
			y += r.height + (scene.view.focus?.length ? 12 : 0);
		}
		if (scene.view.focus?.length) {
			const f = focusCard(scene.view.focus, cardW);
			out.push(g(f.svg, { transform: translate(M, y) }));
			y += f.height;
		}
	}
	y += 24;
	const diagramY = y;
	out.push(g(options.tour ? stepBodySvg(d, options.tour.filter, staticBadgeScale(d.width, d.height)) : diagramBodySvg(d), { transform: translate(M, diagramY), class: 'diagram' }));
	let bottom = diagramY + diagramH;

	const column = (x: number, y0: number, withKey: boolean): number => {
		let cy = y0;
		if (cards.length) {
			out.push(text(x, cy + 10, 'NOTES', { size: 10.5, weight: 700, fill: C.muted, letterSpacing: 0.12 }));
			cy += 20;
			for (const c of cards) {
				out.push(g(c.svg, { transform: translate(x, cy) }));
				cy += c.height + 12;
			}
			cy += 16;
		}
		if (withKey && key.height) {
			out.push(g(key.svg, { transform: translate(x, cy) }));
			cy += key.height;
		}
		return cy;
	};
	if (side) {
		bottom = Math.max(bottom, column(M + diagramW + SIDE_GAP, diagramY, true));
	} else {
		let cy = bottom + 36;
		const perRow = Math.max(1, Math.floor((contentW + 16) / (S.calloutW + 16)));
		if (cards.length) {
			out.push(text(M, cy + 10, 'NOTES', { size: 10.5, weight: 700, fill: C.muted, letterSpacing: 0.12 }));
			cy += 20;
			for (let i = 0; i < cards.length; i += perRow) {
				const row = cards.slice(i, i + perRow);
				row.forEach((c, j) => out.push(g(c.svg, { transform: translate(M + j * (S.calloutW + 16), cy) })));
				cy += Math.max(...row.map((c) => c.height)) + 12;
			}
			cy += 16;
		}
		out.push(g(key.svg, { transform: translate(M, cy) }));
		bottom = cy + key.height;
	}

	const width = Math.ceil(contentW + M * 2);
	const height = Math.ceil(bottom + M);
	const svg =
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${esc(FONT_FAMILY)}" role="img" aria-label="${esc(scene.view.title)}">` +
		`<title>${esc(scene.view.title)}</title>` +
		`<defs>${d.defs}</defs>` +
		rect(0, 0, width, height, { fill: C.white }) +
		out.join('') +
		`</svg>`;

	const nodes = new Map<string, Rect>();
	for (const it of [...d.frames, ...d.nodes]) nodes.set(it.id, { ...it.rect, x: it.rect.x + M, y: it.rect.y + diagramY });
	return {
		svg,
		width,
		height,
		geometry: { nodes, diagram: { x: M, y: diagramY, width: diagramW, height: diagramH } },
		diagram: d,
		appendix: options.appendix ? renderAppendix(d) : undefined,
		warnings: d.warnings
	};
}

/** Details, contracts and notes as markdown — the long text that does not belong on the page. */
export function renderAppendix(d: Diagram): string {
	const { scene } = d;
	const lines: string[] = [`# ${scene.view.title} — appendix`, ''];
	if (scene.model.title) lines.push(`Model: ${scene.model.title} · view \`${scene.view.id}\``, '');
	const reqs = scene.model.requirements ?? [];
	if (reqs.length) {
		const by = satisfiedBy(scene.model);
		const title = (id: string) => scene.elementsById.get(id)?.title ?? id;
		const name = (id: string) => {
			if (scene.elementsById.has(id)) return title(id);
			const r = scene.model.relationships?.find((x) => x.id === id);
			return r ? (r.label ?? `${title(r.from)} → ${title(r.to)}`) : id;
		};
		lines.push('## Requirements', '');
		for (const grp of groupRequirementsForReview(reqs, scene.profile)) {
			lines.push(`### ${grp.label}`, '');
			for (const r of grp.items) {
				const tags: string[] = [];
				const db = durableBadgeLabel(r, scene.profile);
				if (db) tags.push(db.toLowerCase());
				if (r.category) tags.push(r.category);
				if (isDerived(r)) tags.push('*derived: confirm*');
				lines.push(`- **${r.id}** ${r.title}${tags.length ? ` — ${tags.join(' · ')}` : ''}`);
				if (r.target) lines.push(`  - Target: \`${r.target}\``);
				if (r.source) lines.push(`  - Source: ${r.source}`);
				for (const t of detailLines(r)) lines.push(`  - ${t}`);
				const sat = by.get(r.id);
				if (sat?.length) lines.push(`  - Met by: ${sat.map(name).join(', ')}`);
			}
			lines.push('');
		}
	}
	if (d.notes.length) {
		lines.push('## Notes', '');
		for (const { num, note } of d.notes) {
			const on = note.on ? ` (on ${scene.elementsById.get(note.on)?.title ?? note.on})` : '';
			lines.push(`${num}. **${KIND_LABEL[note.kind ?? 'note']}${note.title ? ` — ${note.title}` : ''}**${on}: ${note.text}`);
		}
		lines.push('');
	}
	if (d.detailTags.size) {
		lines.push('## Details', '');
		for (const [id, tag] of d.detailTags) {
			const e = scene.elementsById.get(id)!;
			lines.push(`### ${tag} · ${e.title}`, '');
			if (e.changeSummary) lines.push(`- **What changes:** ${e.changeSummary}`);
			for (const t of [...bespokeReasons(e), ...(Array.isArray(e.details) ? e.details : e.details ? [e.details] : [])]) lines.push(`- ${t}`);
			lines.push('');
		}
	}
	const relDetails = d.edges.flatMap((e) => (e.bundle ? e.bundle.relationships : [e.rel])).filter((r) => r.details);
	if (relDetails.length) {
		lines.push('## Connector details', '');
		for (const r of relDetails) {
			const from = scene.elementsById.get(r.from)?.title ?? r.from;
			const to = scene.elementsById.get(r.to)?.title ?? r.to;
			lines.push(`### ${from} → ${to}${r.label ? ` (${r.label})` : ''}`, '');
			for (const t of Array.isArray(r.details) ? r.details : [r.details!]) lines.push(`- ${t}`);
			lines.push('');
		}
	}
	if (d.contractTags.size) {
		lines.push('## Contracts', '');
		for (const [cid, tag] of d.contractTags) {
			const c = scene.model.contracts?.find((x) => x.id === cid);
			if (!c) continue;
			lines.push(`### ${tag} · ${c.title ?? c.id}`, '');
			for (const [k, v] of Object.entries(c.clauses)) lines.push(`- **${k}:** ${v}`);
			lines.push('');
		}
	}
	if (scene.model.plan) {
		const p = scene.model.plan;
		lines.push('## Implementation plan', '');
		if (p.summary) lines.push(p.summary, '');
		const { waves } = computePlanWaves(p.steps ?? []);
		if (waves.length) {
			lines.push('### Steps', '');
			for (const w of waves) {
				lines.push(`#### Wave ${w.index + 1}${w.steps.length > 1 ? ' (parallel)' : ''}`, '');
				for (const s of w.steps) {
					const deps = s.dependsOn?.length ? ` *(after ${s.dependsOn.join(', ')})*` : '';
					lines.push(`- **${s.id} · ${s.title}**${deps}`);
					if (s.summary) lines.push(`  - ${s.summary}`);
					const touched = [...(s.elements ?? []), ...(s.relationships ?? []), ...(s.contracts ?? []), ...(s.artifacts ?? []), ...(s.requirements ?? [])];
					if (touched.length) lines.push(`  - Touches: ${touched.map((id) => `\`${id}\``).join(', ')}`);
					if (s.tests?.length) lines.push(`  - Tests: ${s.tests.map((id) => `\`${id}\``).join(', ')}`);
					for (const dw of s.doneWhen ?? []) lines.push(`  - Done when: ${dw}`);
				}
				lines.push('');
			}
		}
		if (p.artifacts?.length) {
			lines.push('### Non-diagram artifacts', '');
			for (const a of p.artifacts) {
				lines.push(`- **${a.id}** \`${a.path}\` (${a.kind ?? 'file'}${a.change ? `, ${a.change}` : ''})${a.summary ? ` — ${a.summary}` : ''}`);
			}
			lines.push('');
		}
		if (p.tests?.length) {
			lines.push('### Tests', '');
			for (const t of p.tests) {
				const meta = [t.layer, t.change, t.testCaseId].filter(Boolean).join(' · ');
				lines.push(`- **${t.id}**${meta ? ` [${meta}]` : ''} ${t.title}${t.spec ? ` (\`${t.spec}\`)` : ''}`);
				if (t.testNames?.length) lines.push(`  - Test names: ${t.testNames.map((n) => `\`${n}\``).join(', ')}`);
				if (t.verifies?.length) lines.push(`  - Verifies: ${t.verifies.map((id) => `\`${id}\``).join(', ')}`);
				if (t.preconditions?.length) {
					lines.push('  - Preconditions:');
					for (const pre of t.preconditions) lines.push(`    - ${pre}`);
				}
				if (t.steps?.length) {
					lines.push('  - Script:');
					t.steps.map(normalizeTestStep).forEach((st, i) => {
						lines.push(`    ${i + 1}. ${st.action}${st.expect ? ` → *Expect:* ${st.expect}` : ''}`);
					});
				}
				for (const a of t.asserts ?? []) lines.push(`  - Asserts: ${a}`);
				if (t.evidence?.length) lines.push(`  - Evidence: ${t.evidence.join(', ')}`);
			}
			lines.push('');
		}
		if (p.gates?.length) {
			lines.push('### Gates', '');
			for (const gate of p.gates) {
				lines.push(`- **${gate.label}** (${gate.scope ?? 'plan'}): \`${gate.command}\`${gate.when ? ` — ${gate.when}` : ''}`);
			}
			lines.push('');
		}
	}
	return lines.join('\n');
}

function viewBadge(x: number, y: number, scene: Scene, maxW: number): string {
	const label = `${scene.notation.label.toUpperCase()} VIEW`;
	const w = measure(label, 9.5, 'b', 0.1) + 14;
	const r = scene.notation.corners === 'rounded' ? 8 : 1;
	const meaning = scene.notation.colour.meaning;
	return (
		rect(x, y, w, 16, { rx: r, fill: C.graphite }) +
		text(x + 7, y + 11.5, label, { size: 9.5, weight: 700, fill: C.white, letterSpacing: 0.1 }) +
		(scene.model.title && maxW > 0 ? text(x + w + 10, y + 12, `${scene.model.title} · ${meaning}`, { size: 11, fill: C.muted }) : '')
	);
}

function stepCaption(t: TourRender, width: number): { svg: string; height: number } {
	const out: string[] = [];
	const inner = width - 36;
	out.push(text(16, 18, `TOUR · ${t.index} / ${t.total} · ${t.tourTitle.toUpperCase()}`, { size: 9.5, weight: 700, fill: TOUR, letterSpacing: 0.12 }));
	let y = 42;
	for (const l of wrap(t.stepTitle, inner, 17, 'b', 2)) {
		out.push(text(16, y, l, { size: 17, weight: 700, fill: C.ink }));
		y += 22;
	}
	y += 2;
	for (const para of (t.body ?? '').split(/\n\s*\n/)) {
		for (const raw of para.split('\n')) {
			if (!raw.trim()) continue;
			const bullet = /^\s*[-*]\s+/.test(raw);
			const line = raw.replace(/^\s*[-*]\s+/, '').trim();
			const x = bullet ? 30 : 16;
			if (bullet) out.push(el('circle', { cx: 22, cy: y - 4, r: 2.2, fill: C.ink }));
			for (const l of wrap(line, inner - (x - 16), 13, 'r', 4)) {
				out.push(text(x, y, l, { size: 13, fill: C.graphite }));
				y += 19;
			}
		}
		y += 5;
	}
	const height = y + 4;
	return {
		svg: rect(0, 0, width, height, { fill: '#eff6ff', stroke: '#bfdbfe', 'stroke-width': 1 }) + rect(0, 0, 4, height, { fill: TOUR }) + out.join(''),
		height
	};
}

const REQ_ACCENT = '#b45309';
const DURABLE_ACCENT = '#1d4ed8';

/** The requirements, grouped for review; durable & derived ones carry compact badges. */
export function requirementsCard(reqs: Requirement[], width: number, profile?: Profile): { svg: string; height: number } {
	const out: string[] = [];
	const idW = Math.max(28, ...reqs.map((r) => measure(r.id, 12.5, 'b'))) + 12;
	const derivedTag = 'DERIVED · CONFIRM';
	const x0 = 16;
	const textX = x0 + idW;
	let y = 26;
	for (const grp of groupRequirementsForReview(reqs, profile)) {
		y += 8;
		out.push(text(x0, y, grp.label.toUpperCase(), { size: 9, weight: 700, fill: C.muted, letterSpacing: 0.1 }));
		y += 18;
		for (const r of grp.items) {
			const derived = isDerived(r);
			const durableLabel = isDurable(r) ? durableBadgeLabel(r, profile) : undefined;
			const badges: { label: string; fill: string; stroke: string; color: string; w: number }[] = [];
			if (durableLabel) {
				badges.push({ label: durableLabel, fill: '#eff6ff', stroke: DURABLE_ACCENT, color: DURABLE_ACCENT, w: measure(durableLabel, 9, 'b', 0.08) + 12 });
			}
			if (derived) {
				badges.push({ label: derivedTag, fill: '#fffbeb', stroke: REQ_ACCENT, color: REQ_ACCENT, w: measure(derivedTag, 9, 'b', 0.08) + 12 });
			}
			const totalBadgeW = badges.reduce((a, b) => a + b.w, 0) + Math.max(0, badges.length - 1) * 6;
			const fullInner = width - textX - 16;
			const firstInner = totalBadgeW > 0 ? fullInner - totalBadgeW - 10 : fullInner;
			out.push(text(x0, y, r.id, { size: 12.5, weight: 700, fill: C.ink }));
			let bx = width - 16;
			for (let bi = badges.length - 1; bi >= 0; bi--) {
				const b = badges[bi];
				bx -= b.w;
				out.push(rect(bx, y - 11, b.w, 15, { rx: 2, fill: b.fill, stroke: b.stroke, 'stroke-width': 1 }));
				out.push(text(bx + 6, y - 0.5, b.label, { size: 9, weight: 700, fill: b.color, letterSpacing: 0.08 }));
				bx -= 6;
			}
			let titleLines: string[];
			if (totalBadgeW === 0 || measure(r.title, 12.5, 'r') <= firstInner) {
				titleLines = wrap(r.title, fullInner, 12.5, 'r', 3);
			} else {
				const first = wrap(r.title, firstInner, 12.5, 'r');
				const rest = first.slice(1).join(' ');
				titleLines = [first[0], ...(rest ? wrap(rest, fullInner, 12.5, 'r', 2) : [])];
			}
			for (const l of titleLines) {
				out.push(text(textX, y, l, { size: 12.5, fill: C.ink }));
				y += 18;
			}
			const subParts = [r.source?.trim() ? `Source: ${r.source.trim()}` : '', r.target?.trim() ? `Target: ${r.target.trim()}` : ''].filter(Boolean);
			if (subParts.length) {
				for (const l of wrap(subParts.join(' · '), fullInner, 11, 'r', 1)) out.push(text(textX, y - 2, l, { size: 11, fill: C.muted }));
				y += 15;
			}
			y += 4;
		}
	}
	const height = y + 2;
	return {
		svg:
			rect(0, 0, width, height, { fill: '#fffdf7', stroke: '#fcd34d', 'stroke-width': 1 }) +
			rect(0, 0, 4, height, { fill: REQ_ACCENT }) +
			text(x0, 17, 'REQUIREMENTS', { size: 9.5, weight: 700, fill: REQ_ACCENT, letterSpacing: 0.12 }) +
			out.join(''),
		height
	};
}

function focusCard(items: string[], width: number): { svg: string; height: number } {
	const out: string[] = [];
	const inner = width - 36;
	let y = 30;
	for (const item of items) {
		const lines = wrap(item, inner, 12.5, 'r', 3);
		out.push(el('circle', { cx: 22, cy: y - 4, r: 2.2, fill: C.ink }));
		for (const l of lines) {
			out.push(text(30, y, l, { size: 12.5, fill: C.ink }));
			y += 18;
		}
		y += 3;
	}
	const height = y - 3 + 6;
	return {
		svg:
			rect(0, 0, width, height, { fill: C.surface, stroke: C.hairline, 'stroke-width': 1 }) +
			rect(0, 0, 4, height, { fill: C.ink }) +
			text(16, 17, 'REVIEW FOCUS', { size: 9.5, weight: 700, fill: C.slate, letterSpacing: 0.12 }) +
			out.join(''),
		height
	};
}

function measureCallout(n: Note, num: number, scene: Scene): { svg: string; height: number } {
	const W = S.calloutW;
	const inner = W - 24;
	const out: string[] = [];
	const kind = KIND_LABEL[n.kind ?? 'note'];
	const target = n.on ? (scene.elementsById.get(n.on)?.title ?? scene.edges.find((r) => r.id === n.on)?.label ?? n.on) : 'whole view';
	out.push(numberDisc(14, 14, num));
	out.push(text(30, 18, kind, { size: 9.5, weight: 700, fill: n.kind === 'risk' ? C.ink : C.slate, letterSpacing: 0.1 }));
	const kw = measure(kind, 9.5, 'b', 0.1);
	out.push(text(30 + kw + 8, 18, truncateTo(`· ${target}`, inner - kw - 20), { size: 10, fill: C.muted }));
	let y = 36;
	if (n.title) {
		for (const l of wrap(n.title, inner, T.calloutTitle, 'b', 2)) {
			out.push(text(12, y, l, { size: T.calloutTitle, weight: 700, fill: C.ink }));
			y += 16;
		}
		y += 2;
	}
	for (const l of wrap(n.text, inner, T.calloutBody, 'r', 10)) {
		out.push(text(12, y, l, { size: T.calloutBody, fill: C.slate }));
		y += 16;
	}
	const height = y - 4;
	return {
		svg:
			rect(0, 0, W, height, { fill: C.white, stroke: n.kind === 'risk' ? C.graphite : C.line, 'stroke-width': n.kind === 'risk' ? 1.5 : 1, rx: 2 }) + out.join(''),
		height
	};
}

function truncateTo(s: string, w: number): string {
	return wrap(s, w, 10, 'r', 1)[0] ?? '';
}

