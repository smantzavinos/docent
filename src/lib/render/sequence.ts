import type { Rect } from '../layout/types.js';
import type {
	Element,
	Model,
	PatternDef,
	Profile,
	Relationship,
	Sequence,
	SequenceBlock,
	SequenceItem,
	SequenceMessage,
	SequenceNote
} from '../model/types.js';
import {
	collapsibleSequenceContainers,
	isSequenceBlock,
	isSequenceMessage,
	isSequenceNote,
	resolveMessage,
	resolveParticipants,
	resolveSequenceCollapsed,
	type ResolvedMessage
} from '../model/sequences.js';
import { elementAncestors, visibleAncestor } from '../model/collapse.js';
import { divergenceId } from '../model/validate.js';
import { FONT_FAMILY, measure, truncate, wrap } from '../text/measure.js';
import { drawEdgeLine, edgeStyle, Markers, type EdgeStyle } from './edges.js';
import { buildLegend, renderLegendSvg, type Legend } from './legend.js';
import {
	badgeWidth,
	BESPOKE_LABEL,
	changeStyle,
	dashAttrs,
	drawBadge,
	hatchDefs,
	hatchFill,
	icon,
	newUsed,
	shade,
	tint,
	warningGlyph,
	type DrawCtx
} from './node.js';
import { patternCatalog, type Scene } from './scene.js';
import { el, esc, fmt, g, line, rect, text, translate } from './svg.js';
import { C, S, T } from './theme.js';

/**
 * Pure-TypeScript sequence diagram layout & SVG renderer.
 *
 * Deterministic 2-pass geometry (no ELK, no DOM):
 *  1. Measure participant lifeline cards, container grouping bands, and message widths → compute column X positions.
 *  2. Walk steps top-to-bottom tracking nested alt/opt/loop/par blocks → assign Y positions and emit SVG fragments.
 *
 * Returns a structured `SequenceDiagram` (like `Diagram` in `render/diagram.ts`) so both static
 * SVG export and the interactive viewer render the exact same drawing.
 */

export interface SequenceParticipant {
	id: string;
	el: Element;
	label: string;
	parentId?: string;
	/** True when this lifeline represents a collapsed container. */
	collapsed?: boolean;
	/** Participants hidden inside this collapsed container lifeline. */
	hiddenParticipants?: { id: string; label: string; el: Element }[];
	/** Hit rect of the `▸ N` toggle pill relative to `headerRect` (collapsed containers only). */
	toggleRect?: Rect;
	/** Lifeline center X coordinate. */
	x: number;
	headerRect: Rect;
	footerRect?: Rect;
	lifelineY1: number;
	lifelineY2: number;
	headerSvg: string;
	footerSvg?: string;
	lifelineSvg: string;
	/** Filter keys for viewer legend highlighting. */
	filterKeys: string[];
}

export interface SequenceGroupBand {
	parentId: string;
	el: Element;
	rect: Rect;
	/** True when this group container can be collapsed. */
	collapsible?: boolean;
	/** Interactive `▾` collapse button bounds in diagram coordinates. */
	toggleRect?: Rect;
	svg: string;
}

export interface SequenceInternalStep {
	stepIndex: number;
	key: string;
	message: SequenceMessage;
	resolved: ResolvedMessage;
	rel?: Relationship;
}

export interface SequenceInternalSummary {
	key: string;
	containerId: string;
	messages: SequenceInternalStep[];
	rect: Rect;
	branchPath: SequenceBranchPath[];
	svg: string;
}

export interface SequenceBranchPath {
	blockKey: string;
	branchIndex: number;
}

export interface SequenceActivation {
	participantId: string;
	rect: Rect;
	depth: number;
	branchPath: SequenceBranchPath[];
	svg: string;
}

export interface SequenceRenderedMessage {
	key: string;
	/** 1-based display index in top-to-bottom reading order. */
	stepIndex: number;
	message: SequenceMessage;
	resolved: ResolvedMessage;
	rel?: Relationship;
	/** Visible sender lifeline id (may be a collapsed container). */
	from: string;
	/** Visible receiver lifeline id (may be a collapsed container). */
	to: string;
	/** Underlying canonical sender element id. */
	originalFrom: string;
	/** Underlying canonical receiver element id. */
	originalTo: string;
	/** True when at least one endpoint was lifted to a collapsed container lifeline. */
	rerouted: boolean;
	style: 'call' | 'async' | 'return';
	edgeStyle: EdgeStyle;
	y: number;
	rect: Rect;
	/** Enclosing `alt` branch path(s) for playback sync and inactive branch dimming. */
	branchPath: SequenceBranchPath[];
	svg: string;
	filterKeys: string[];
}

export interface SequenceRenderedBlock {
	key: string;
	block: SequenceBlock;
	depth: number;
	rect: Rect;
	/** For `alt` blocks, header hit rects for each branch (0 = primary, 1+ = branches[]). */
	branchHeaders?: { branchIndex: number; label: string; rect: Rect }[];
	svg: string;
}

export interface SequenceRenderedNote {
	key: string;
	note: SequenceNote;
	rect: Rect;
	branchPath: SequenceBranchPath[];
	svg: string;
}

export interface SequenceDiagram {
	model: Model;
	profile: Profile;
	sequence: Sequence;
	prefix: string;
	width: number;
	height: number;
	participants: SequenceParticipant[];
	groups: SequenceGroupBand[];
	activations: SequenceActivation[];
	messages: SequenceRenderedMessage[];
	internalSummaries: SequenceInternalSummary[];
	blocks: SequenceRenderedBlock[];
	notes: SequenceRenderedNote[];
	/** Containers that can be collapsed in this sequence. */
	collapsible: Set<string>;
	/** Effective collapsed containers for this render. */
	collapsed: Set<string>;
	/** Original participant element id -> visible lifeline id. */
	participantMap: Map<string, string>;
	legend: Legend;
	defs: string;
	contractTags: Map<string, string>;
	patterns: Map<string, PatternDef>;
	elementsById: Map<string, Element>;
}

export interface SequenceRenderOptions {
	sequence?: string;
	idPrefix?: string;
	appendix?: boolean;
	/** Explicit set of collapsed container ids; omit to use the sequence's declarative default. */
	collapsed?: Iterable<string>;
}

export interface SequencePageResult {
	svg: string;
	width: number;
	height: number;
	diagram: SequenceDiagram;
	appendix?: string;
}

const HEAD_MIN_W = 148;
const HEAD_MAX_W = 204;
const HEAD_PAD_X = 10;
const BAND_W = 6;
const COL_GAP = 44;
const GROUP_H = 26;
const GROUP_GAP = 10;
const SELF_LOOP_W = 54;
const SELF_LOOP_H = 30;
const BLOCK_PAD_X = 14;
const BLOCK_HEAD_H = 24;
const BLOCK_DIV_H = 22;
const BLOCK_PAD_BOTTOM = 12;
const FOOTER_THRESHOLD = 520;
const SIDE_W = 330;
const SIDE_GAP = 48;
const MONO_FONT = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
const ACT_W = 8;

interface MeasuredHeader {
	id: string;
	el: Element;
	label: string;
	collapsed: boolean;
	hiddenParticipants: { id: string; label: string; el: Element }[];
	toggleLabel?: string;
	toggleRect?: Rect;
	width: number;
	height: number;
	colour?: string;
	patternLabel?: string;
	iconName: string;
	proposed: boolean;
	noPattern: boolean;
	bespoke: boolean;
	partial: boolean;
	badge?: string;
	changeStyle: ReturnType<typeof changeStyle>;
	titleLines: string[];
	filterKeys: string[];
}

function makeSyntheticScene(model: Model, profile: Profile, elementsById: Map<string, Element>, patterns: Map<string, PatternDef>): Scene {
	const engView = model.views.find((v) => v.kind === 'engineering') ?? model.views[0];
	const notation = profile.views[engView?.kind ?? 'engineering'] ?? profile.views.engineering ?? Object.values(profile.views)[0];
	return {
		model,
		profile,
		view: engView ?? { id: 'sequence', kind: 'engineering', title: model.title },
		notation,
		nodes: new Map(),
		order: [],
		edges: [],
		absences: [],
		notes: [],
		patterns,
		elementsById,
		allMembers: new Set(),
		collapsible: new Set(),
		collapsed: new Set(),
		edgeBundles: new Map(),
		relToEdgeId: new Map(),
		targetMap: new Map()
	};
}

function modifiedChangeKey(profile: Profile): string | undefined {
	if (profile.changeStates.modified?.style === 'modified') return 'modified';
	for (const [k, def] of Object.entries(profile.changeStates)) {
		if (def.style === 'modified') return k;
	}
	return undefined;
}

function measureParticipantHeader(
	p: {
		id: string;
		label: string;
		el: Element;
		collapsed?: boolean;
		hiddenParticipants?: { id: string; label: string; el: Element }[];
	},
	scene: Scene,
	ctx: DrawCtx
): MeasuredHeader {
	const { profile, patterns } = scene;
	const { used } = ctx;
	const e = p.el;
	const collapsed = !!p.collapsed;
	const hiddenParticipants = p.hiddenParticipants ?? [];
	const kindDef = profile.elementKinds[e.kind];
	const kindIcon = kindDef?.icon ?? 'component';
	const pat = e.pattern ? patterns.get(e.pattern) : undefined;
	const fam = pat ? profile.patternFamilies[pat.family] : undefined;
	const ownDropped = e.revision === 'removed';
	const ownStyle = ownDropped ? 'removed' : changeStyle(profile, e.change);
	let cs = ownStyle;
	let effectiveChange = e.change;

	const filterKeySet = new Set<string>([`change:${cs}`]);
	if (collapsed && hiddenParticipants.length > 0) {
		let hasChangedDescendant = false;
		for (const hp of hiddenParticipants) {
			const hcs = changeStyle(profile, hp.el.change);
			filterKeySet.add(`change:${hcs}`);
			if (hcs !== 'reused' || hp.el.revision === 'removed') hasChangedDescendant = true;
			if (hp.el.bespoke !== undefined) filterKeySet.add('pattern:bespoke');
			else if (hp.el.pattern === null) filterKeySet.add('pattern:none');
			else if (hp.el.pattern) filterKeySet.add(`pattern:${hp.el.pattern}`);
			for (const extra of hp.el.patterns ?? []) filterKeySet.add(`pattern:${extra}`);
		}
		// Never overwrite a container's own non-reused change state or dropped state.
		// A live reused container with changed/dropped hidden participants rolls up to MODIFIED.
		if (!ownDropped && ownStyle === 'reused' && hasChangedDescendant) {
			cs = 'modified';
			effectiveChange = modifiedChangeKey(profile) ?? e.change;
			filterKeySet.add('change:modified');
		}
	}
	if (ownDropped) used.dropped = true;
	else used.change.add(cs);

	let colour: string | undefined;
	let patternLabel: string | undefined;
	let iconName = kindIcon;
	let proposed = false;
	let noPattern = false;
	let bespoke = false;
	const partial = e.patternFit === 'partial';

	if (e.bespoke !== undefined) {
		bespoke = true;
		used.bespoke = true;
		patternLabel = BESPOKE_LABEL;
		filterKeySet.add('pattern:bespoke');
	} else if (e.pattern === null) {
		noPattern = true;
		used.noPattern = true;
		patternLabel = 'NO PATTERN';
		filterKeySet.add('pattern:none');
	} else if (e.pattern) {
		used.patterns.set(e.pattern, (used.patterns.get(e.pattern) ?? 0) + 1);
		used.primary.add(e.pattern);
		filterKeySet.add(`pattern:${e.pattern}`);
		for (const extra of e.patterns ?? []) {
			filterKeySet.add(`pattern:${extra}`);
		}
		colour = pat?.colour ?? fam?.colour;
		iconName = pat?.icon ?? fam?.icon ?? kindIcon;
		proposed = pat?.status === 'proposed';
		const name = (pat?.label ?? e.pattern).toUpperCase();
		patternLabel = proposed ? `PROPOSED · ${name}` : name;
	} else {
		patternLabel = (kindDef?.label ?? e.kind).toUpperCase();
	}
	if (partial) used.partial = true;

	const badgeDef = effectiveChange ? profile.changeStates[effectiveChange] : undefined;
	const badge = ownDropped
		? 'DROPPED'
		: badgeDef
			? (badgeDef.badge ?? (badgeDef.style === 'reused' ? undefined : badgeDef.label.toUpperCase()))
			: cs !== 'reused'
				? cs.toUpperCase()
				: undefined;
	const bw = badge ? Math.ceil(badgeWidth(badge) * 0.82) : 0;

	const toggleLabel = collapsed ? `▸ ${hiddenParticipants.length}` : undefined;
	const toggleW = toggleLabel ? Math.ceil(measure(toggleLabel, 9.5, 'b') + 10) : 0;
	const rightExtras = (toggleW ? toggleW + 4 : 0) + (bw ? bw + 6 : 0);

	const innerMax = HEAD_MAX_W - BAND_W - HEAD_PAD_X * 2;
	const labelW = patternLabel ? measure(patternLabel, 9, 'b', 0.05) + 16 + (partial ? 10 : 0) : 0;
	const titleSingleW = measure(p.label, 13.5, 's');
	const neededInner = Math.max(
		labelW + rightExtras,
		Math.min(titleSingleW, innerMax),
		HEAD_MIN_W - BAND_W - HEAD_PAD_X * 2
	);
	const width = Math.ceil(Math.min(HEAD_MAX_W, Math.max(HEAD_MIN_W, BAND_W + HEAD_PAD_X * 2 + neededInner)));
	const titleLines = wrap(p.label, width - BAND_W - HEAD_PAD_X * 2, 13.5, 's', 2);
	const height = 24 + titleLines.length * 17 + 10;
	const toggleRect = toggleLabel ? { x: width - toggleW - 4, y: 3.5, width: toggleW, height: 15 } : undefined;

	return {
		id: p.id,
		el: e,
		label: p.label,
		collapsed,
		hiddenParticipants,
		toggleLabel,
		toggleRect,
		width,
		height,
		colour,
		patternLabel,
		iconName,
		proposed,
		noPattern,
		bespoke,
		partial,
		badge,
		changeStyle: cs,
		titleLines,
		filterKeys: [...filterKeySet]
	};
}

function drawParticipantHeader(m: MeasuredHeader, x: number, y: number, h: number, ctx: DrawCtx): string {
	const r = S.radiusSharp;
	const opacity = m.changeStyle === 'reused' ? 0.5 : 1;
	const removed = m.changeStyle === 'removed';
	const border = removed ? C.slate : m.changeStyle === 'reused' ? C.faint : C.ink;
	const borderW = m.changeStyle === 'reused' ? 1 : removed ? 1.5 : 1.5;
	const dash = removed ? '6 4' : undefined;
	const fill = removed ? C.surface : C.white;

	let headerFill: string = m.colour ? tint(m.colour, 0.15) : C.surface;
	let bandFill: string = m.colour ?? C.line;
	if (m.proposed) {
		headerFill = hatchFill(ctx, m.colour ?? C.slate, 'light');
		bandFill = hatchFill(ctx, m.colour ?? C.slate, 'strong');
	} else if (m.noPattern) {
		headerFill = C.white;
		bandFill = C.white;
	} else if (m.bespoke) {
		headerFill = C.surface;
		bandFill = C.slate;
	}

	const accentFg = m.colour ? shade(m.colour, 0.2) : C.slate;
	const left = BAND_W + HEAD_PAD_X;
	const out: string[] = [];

	if (m.collapsed) {
		// Subtle stacked-card silhouette to distinguish collapsed container lifelines
		out.push(rect(3, 3, m.width, h, { rx: r, fill: C.surface, stroke: C.line, 'stroke-width': 1 }));
	}
	out.push(rect(0, 0, m.width, h, { rx: r, fill }));
	out.push(rect(0, 0, m.width, 22, { fill: headerFill }));
	out.push(rect(0, 0, BAND_W, h, { fill: bandFill }));
	if (m.noPattern) out.push(line(BAND_W, 0, BAND_W, h, { stroke: C.faint, 'stroke-dasharray': '3 2' }));
	out.push(line(BAND_W, 22, m.width, 22, { stroke: C.hairline, 'stroke-width': 0.75 }));
	out.push(rect(0, 0, m.width, h, { rx: r, fill: 'none', stroke: border, 'stroke-width': borderW, 'stroke-dasharray': dash }));

	// Pattern / kind line in header band
	out.push(icon(m.iconName, left, 5.5, 11, accentFg, 1.5));
	const toggleSpace = m.toggleRect ? m.toggleRect.width + 8 : 0;
	if (m.patternLabel) {
		const bw = m.badge ? Math.ceil(badgeWidth(m.badge) * 0.82) + 6 : 0;
		const maxLbl = m.width - left - 15 - bw - toggleSpace - 6;
		const lbl = truncate(m.patternLabel, Math.max(20, maxLbl), 8.5, 'b');
		if (m.proposed || m.bespoke) {
			const lw = measure(lbl, 8.5, 'b', 0.05) + 6;
			out.push(rect(left + 13, 4.5, lw, 13, { rx: 2, fill: C.white, stroke: m.bespoke ? C.slate : accentFg, 'stroke-width': 0.8, 'stroke-dasharray': '3 2' }));
			out.push(text(left + 16, 13.5, lbl, { size: 8.5, weight: 700, fill: m.bespoke ? C.ink : accentFg, letterSpacing: 0.04 }));
		} else {
			out.push(text(left + 14, 14, lbl, { size: 8.5, weight: 700, fill: accentFg, letterSpacing: 0.04 }));
		}
	}
	if (m.badge) {
		const bw = badgeWidth(m.badge);
		const bx = m.width - bw * 0.82 - 5 - toggleSpace;
		out.push(g(drawBadge(0, 0, m.badge, m.changeStyle), { transform: `${translate(bx, 4)} scale(0.82)` }));
	}
	if (m.toggleRect && m.toggleLabel) {
		const tr = m.toggleRect;
		out.push(rect(tr.x, tr.y, tr.width, tr.height, { rx: 3, fill: C.white, stroke: C.line, 'stroke-width': 0.9 }));
		out.push(text(tr.x + tr.width / 2, tr.y + 11, m.toggleLabel, { size: 9.5, weight: 700, fill: C.graphite, anchor: 'middle' }));
	}

	// Title lines
	const titleFg = removed ? C.slate : C.ink;
	const titleStartY = 22 + Math.max(15, (h - 22 - m.titleLines.length * 17) / 2 + 12);
	m.titleLines.forEach((l, i) => {
		const ty = titleStartY + i * 17;
		out.push(text(left, ty, l, { size: 13.5, weight: 600, fill: titleFg }));
		if (removed) {
			const tw = measure(l, 13.5, 's') / 1.03;
			out.push(line(left, ty - 4.2, left + tw, ty - 4.2, { stroke: titleFg, 'stroke-width': 1.1 }));
		}
	});

	return g(out.join(''), {
		transform: translate(x, y),
		'data-participant': m.id,
		opacity: opacity < 1 ? opacity : undefined
	});
}

function sequenceMessageStyle(resolved: ResolvedMessage, scene: Scene): EdgeStyle {
	const { profile } = scene;
	if (resolved.style === 'return') {
		const cs = changeStyle(profile, resolved.change);
		const removed = cs === 'removed';
		return {
			stroke: removed ? C.faint : C.muted,
			width: 1.25,
			line: 'dashed',
			arrow: 'open',
			opacity: cs === 'reused' ? 0.6 : 1,
			strike: removed,
			key: 'seq:return',
			keyLabel: 'return / response',
			keyOrder: 2
		};
	}
	if (resolved.rel) {
		const base = edgeStyle(resolved.rel, scene);
		if (resolved.style === 'async') {
			return { ...base, arrow: 'open', key: `${base.key}:async`, keyLabel: `${base.keyLabel} (async)` };
		}
		return base;
	}
	const cs = changeStyle(profile, resolved.change);
	const removed = cs === 'removed';
	if (resolved.enforcement && profile.enforcement[resolved.enforcement]) {
		const enf = profile.enforcement[resolved.enforcement];
		return {
			stroke: removed ? C.faint : enf.colour,
			width: enf.width ?? 1.75,
			line: removed ? 'dashed' : enf.line,
			arrow: resolved.style === 'async' ? 'open' : 'filled',
			opacity: cs === 'reused' ? 0.55 : 1,
			strike: removed,
			key: `enf:${resolved.enforcement}`,
			keyLabel: enf.label,
			keyOrder: 10
		};
	}
	return {
		stroke: removed ? C.faint : C.runtime,
		width: 1.35,
		line: removed ? 'dashed' : 'solid',
		arrow: resolved.style === 'async' ? 'open' : 'filled',
		opacity: cs === 'reused' ? 0.55 : 1,
		strike: removed,
		key: resolved.style === 'async' ? 'seq:async' : 'seq:call',
		keyLabel: resolved.style === 'async' ? 'async message' : 'calls / message',
		keyOrder: 1
	};
}

interface MeasuredMsg {
	labelLines: string[];
	dataLine?: string;
	contractTag?: string;
	divergence?: string;
	textW: number;
	height: number;
}

function measureSeqMessage(
	resolved: ResolvedMessage,
	contractTag: string | undefined,
	isSelf: boolean,
	maxW = 240
): MeasuredMsg {
	const dv = divergenceId(resolved.rel?.divergence);
	const labelLines = resolved.label ? wrap(resolved.label, maxW, 11.5, 'm', 2) : [];
	const dataLine = resolved.data ? truncate(resolved.data, maxW + 40, 10.5, 'r') : undefined;
	let badgeExtra = 0;
	if (contractTag) badgeExtra += measure(contractTag, 9, 'b') + 14;
	if (dv) badgeExtra += 16 + measure(dv, 9.5, 'b');
	const labelW = Math.max(0, ...labelLines.map((l) => measure(l, 11.5, 'm'))) + badgeExtra;
	const dataW = dataLine ? Math.ceil(measure(dataLine, 10, 'r') * 1.08) + 14 : 0;
	const textW = Math.ceil(Math.max(labelW, dataW));
	const textH = labelLines.length * 14 + (dataLine ? 18 : 0);
	const height = isSelf ? Math.max(SELF_LOOP_H + 20, textH + 22) : Math.max(42, textH + 24);
	return { labelLines, dataLine, contractTag, divergence: dv, textW, height };
}

/** Build a positioned, structured `SequenceDiagram` (no DOM, deterministic). */
export function buildSequenceDiagram(
	model: Model,
	profile: Profile,
	options: SequenceRenderOptions = {}
): SequenceDiagram {
	const seq = options.sequence
		? model.sequences?.find((s) => s.id === options.sequence)
		: model.sequences?.[0];
	if (!seq) {
		const have = (model.sequences ?? []).map((s) => s.id).join(', ') || 'none';
		throw new Error(`sequence "${options.sequence ?? '(first)'}" not found (have: ${have})`);
	}

	const prefix = options.idPrefix ?? `c4-seq-${seq.id}-`;
	const elementsById = new Map(model.elements.map((e) => [e.id, e]));
	const rels = new Map((model.relationships ?? []).map((r) => [r.id, r]));
	const patterns = patternCatalog(model, profile);
	const scene = makeSyntheticScene(model, profile, elementsById, patterns);
	const used = newUsed();
	const ctx: DrawCtx = {
		scene,
		used,
		prefix,
		detailTags: new Map(),
		calloutNumbers: new Map(),
		hatches: new Map()
	};
	const markers = new Markers(prefix);
	const edgeStyles = new Map<string, EdgeStyle>();
	const contractTags = new Map<string, string>();
	const tagForContract = (cid: string | undefined) => {
		if (!cid) return undefined;
		if (!contractTags.has(cid)) contractTags.set(cid, `C${contractTags.size + 1}`);
		return contractTags.get(cid);
	};

	const rawParticipants = resolveParticipants(seq, model, profile);
	const collapsible = collapsibleSequenceContainers(model, profile, seq);
	const collapsed = new Set<string>();
	if (options.collapsed !== undefined) {
		for (const id of options.collapsed) if (collapsible.has(id)) collapsed.add(id);
	} else {
		for (const id of resolveSequenceCollapsed(model, profile, seq, collapsible)) collapsed.add(id);
	}

	// Map each raw participant to its outermost collapsed ancestor (or itself when expanded)
	const participantMap = new Map<string, string>();
	const hiddenByContainer = new Map<string, { id: string; label: string; el: Element }[]>();
	const visibleList: {
		id: string;
		label: string;
		el: Element;
		collapsed: boolean;
		hiddenParticipants: { id: string; label: string; el: Element }[];
	}[] = [];
	const visibleById = new Map<string, (typeof visibleList)[number]>();

	for (const p of rawParticipants) {
		const visId = visibleAncestor(p.id, collapsed, elementsById);
		participantMap.set(p.id, visId);
		if (visId !== p.id) {
			let list = hiddenByContainer.get(visId);
			if (!list) {
				list = [];
				hiddenByContainer.set(visId, list);
			}
			list.push(p);
			let entry = visibleById.get(visId);
			if (!entry) {
				const cel = elementsById.get(visId)!;
				entry = { id: visId, label: cel.title, el: cel, collapsed: true, hiddenParticipants: list };
				visibleById.set(visId, entry);
				visibleList.push(entry);
			} else {
				entry.collapsed = true;
				entry.hiddenParticipants = list;
			}
		} else {
			let entry = visibleById.get(p.id);
			if (!entry) {
				const list = hiddenByContainer.get(p.id) ?? [];
				entry = {
					id: p.id,
					label: p.label,
					el: p.el,
					collapsed: collapsed.has(p.id) && list.length > 0,
					hiddenParticipants: list
				};
				visibleById.set(p.id, entry);
				visibleList.push(entry);
			}
		}
	}
	// Mark collapsed containers that were added directly before their hidden children
	for (const entry of visibleList) {
		const list = hiddenByContainer.get(entry.id);
		if (list && list.length > 0) {
			entry.collapsed = true;
			entry.hiddenParticipants = list;
		}
	}
	const visIdOf = (id: string): string => participantMap.get(id) ?? visibleAncestor(id, collapsed, elementsById);

	const headers = visibleList.map((p) => measureParticipantHeader(p, scene, ctx));
	const indexOf = new Map(headers.map((h, i) => [h.id, i]));
	const headerH = Math.max(54, ...headers.map((h) => h.height));

	// ---- Container group bands (multi-level contiguous runs sharing expanded ancestors) ----
	interface GroupRun {
		parentId: string;
		el: Element;
		row: number;
		start: number;
		end: number;
	}
	const ancestorsByCol: string[][] = headers.map((h) =>
		elementAncestors(h.id, elementsById)
			.filter((aid) => {
				const ae = elementsById.get(aid);
				return !!ae && profile.elementKinds[ae.kind]?.role !== 'library';
			})
			.reverse()
	);
	const groupRows = Math.max(0, ...ancestorsByCol.map((a) => a.length));
	const groupRuns: GroupRun[] = [];
	for (let row = 0; row < groupRows; row++) {
		for (let i = 0; i < headers.length; i++) {
			const pid = ancestorsByCol[i][row];
			if (!pid) continue;
			const parentEl = elementsById.get(pid);
			if (!parentEl) continue;
			const prev = groupRuns[groupRuns.length - 1];
			if (prev && prev.row === row && prev.parentId === pid && prev.end === i - 1) prev.end = i;
			else groupRuns.push({ parentId: pid, el: parentEl, row, start: i, end: i });
		}
	}
	const hasGroups = groupRows > 0;

	// ---- Pass 1: horizontal column positions ------------------------------------
	const n = headers.length;
	// minGap[i] is minimum center-to-center distance between participant i and i+1
	const minDist: number[] = [];
	for (let i = 0; i < Math.max(0, n - 1); i++) {
		minDist.push(headers[i].width / 2 + headers[i + 1].width / 2 + COL_GAP);
	}
	let rightOverflow = 0;
	let maxBlockDepth = 0;

	const scanWidths = (items: SequenceItem[], depth: number) => {
		if (depth > maxBlockDepth) maxBlockDepth = depth;
		for (const item of items) {
			if (isSequenceBlock(item)) {
				scanWidths(item.steps, depth + 1);
				for (const br of item.branches ?? []) scanWidths(br.steps, depth + 1);
				continue;
			}
			if (isSequenceNote(item)) continue;
			const resolved = resolveMessage(item, rels, profile);
			if (!resolved) continue;
			const vFrom = visIdOf(resolved.from);
			const vTo = visIdOf(resolved.to);
			const fi = indexOf.get(vFrom);
			const ti = indexOf.get(vTo);
			if (fi === undefined || ti === undefined) continue;
			const isHiddenInternal =
				vFrom === vTo && collapsed.has(vFrom) && (resolved.from !== vFrom || resolved.to !== vTo);
			if (isHiddenInternal) continue;
			const cTag = tagForContract(resolved.contract);
			const m = measureSeqMessage(resolved, cTag, fi === ti);
			if (fi === ti) {
				const need = SELF_LOOP_W + m.textW + 24;
				if (fi < n - 1) minDist[fi] = Math.max(minDist[fi], need + headers[fi + 1].width / 2 + 16);
				else rightOverflow = Math.max(rightOverflow, need - headers[fi].width / 2);
			} else {
				const lo = Math.min(fi, ti);
				const hi = Math.max(fi, ti);
				const need = m.textW + 52;
				let cur = 0;
				for (let k = lo; k < hi; k++) cur += minDist[k];
				if (need > cur) {
					const extra = (need - cur) / (hi - lo);
					for (let k = lo; k < hi; k++) minDist[k] += extra;
				}
			}
		}
	};
	scanWidths(seq.steps, 0);

	const padLeft = 24 + maxBlockDepth * BLOCK_PAD_X;
	const padRight = 24 + maxBlockDepth * BLOCK_PAD_X + Math.max(0, rightOverflow);
	const colX: number[] = [];
	for (let i = 0; i < n; i++) {
		if (i === 0) colX.push(padLeft + headers[0].width / 2);
		else colX.push(colX[i - 1] + minDist[i - 1]);
	}

	const leftEdge = n > 0 ? colX[0] - headers[0].width / 2 : 24;
	const rightEdge = n > 0 ? colX[n - 1] + headers[n - 1].width / 2 : 300;
	const diagramW = Math.ceil(Math.max(rightEdge + padRight, 420));

	const topY = 12;
	const GROUP_ROW_STEP = GROUP_H + 4;
	const headerY = hasGroups ? topY + (groupRows - 1) * GROUP_ROW_STEP + GROUP_H + GROUP_GAP : topY;
	const lifelineTop = headerY + headerH;

	// ---- Pass 2: vertical walk of steps -----------------------------------------
	const renderedMessages: SequenceRenderedMessage[] = [];
	const renderedInternals: SequenceInternalSummary[] = [];
	const renderedBlocks: SequenceRenderedBlock[] = [];
	const renderedNotes: SequenceRenderedNote[] = [];
	let cursorY = lifelineTop + 26;
	let msgCounter = 0;
	let internalCounter = 0;
	let blockCounter = 0;
	let noteCounter = 0;

	// Track which visible participants an item subtree touches (for scoping block frames)
	const spanOfItems = (items: SequenceItem[]): { minCol: number; maxCol: number } => {
		let minCol = n - 1;
		let maxCol = 0;
		let found = false;
		const visit = (list: SequenceItem[]) => {
			for (const it of list) {
				if (isSequenceBlock(it)) {
					visit(it.steps);
					for (const br of it.branches ?? []) visit(br.steps);
				} else if (isSequenceNote(it)) {
					const targets = it.on ? (Array.isArray(it.on) ? it.on : [it.on]) : [];
					for (const t of targets) {
						const ci = indexOf.get(visIdOf(t));
						if (ci !== undefined) {
							minCol = Math.min(minCol, ci);
							maxCol = Math.max(maxCol, ci);
							found = true;
						}
					}
				} else {
					const r = resolveMessage(it, rels, profile);
					if (!r) continue;
					for (const id of [visIdOf(r.from), visIdOf(r.to)]) {
						const ci = indexOf.get(id);
						if (ci !== undefined) {
							minCol = Math.min(minCol, ci);
							maxCol = Math.max(maxCol, ci);
							found = true;
						}
					}
				}
			}
		};
		visit(items);
		return found ? { minCol, maxCol } : { minCol: 0, maxCol: Math.max(0, n - 1) };
	};

	const walk = (items: SequenceItem[], depth: number, branchPath: SequenceBranchPath[]) => {
		let pendingInternal: { containerId: string; messages: SequenceInternalStep[] } | undefined;
		const flushInternal = () => {
			if (!pendingInternal || !pendingInternal.messages.length) return;
			const ci = indexOf.get(pendingInternal.containerId);
			if (ci !== undefined) {
				internalCounter++;
				const iKey = `internal:${pendingInternal.containerId}:${internalCounter}`;
				const drawn = drawInternalSummary(colX[ci], cursorY, pendingInternal.messages.length);
				renderedInternals.push({
					key: iKey,
					containerId: pendingInternal.containerId,
					messages: pendingInternal.messages,
					rect: drawn.rect,
					branchPath: [...branchPath],
					svg: drawn.svg
				});
				cursorY += drawn.rect.height + 10;
			}
			pendingInternal = undefined;
		};

		for (const item of items) {
			if (isSequenceBlock(item)) {
				flushInternal();
				blockCounter++;
				const bKey = item.id ?? `block:${blockCounter}`;
				const span = spanOfItems([item]);
				const bx = (n > 0 ? colX[span.minCol] - headers[span.minCol].width / 2 : 24) - BLOCK_PAD_X * Math.max(1, maxBlockDepth - depth + 1) + depth * 6;
				const bx2 = (n > 0 ? colX[span.maxCol] + headers[span.maxCol].width / 2 : diagramW - 24) + BLOCK_PAD_X * Math.max(1, maxBlockDepth - depth + 1) - depth * 6;
				const bw = Math.max(180, bx2 - bx);
				const by = cursorY;
				const isAlt = item.type === 'alt';
				const branchHeaders: { branchIndex: number; label: string; rect: Rect }[] | undefined = isAlt
					? [{ branchIndex: 0, label: item.label || 'branch 1', rect: { x: bx, y: by, width: bw, height: BLOCK_HEAD_H } }]
					: undefined;
				cursorY += BLOCK_HEAD_H + 10;
				walk(item.steps, depth + 1, isAlt ? [...branchPath, { blockKey: bKey, branchIndex: 0 }] : branchPath);

				const dividers: { y: number; label: string }[] = [];
				(item.branches ?? []).forEach((br, bi) => {
					cursorY += 4;
					const divLabel = br.label ?? (isAlt ? 'else' : 'and');
					dividers.push({ y: cursorY, label: divLabel });
					if (branchHeaders) {
						branchHeaders.push({
							branchIndex: bi + 1,
							label: divLabel,
							rect: { x: bx, y: cursorY, width: bw, height: BLOCK_DIV_H + 2 }
						});
					}
					cursorY += BLOCK_DIV_H + 6;
					walk(br.steps, depth + 1, isAlt ? [...branchPath, { blockKey: bKey, branchIndex: bi + 1 }] : branchPath);
				});

				cursorY += BLOCK_PAD_BOTTOM;
				const bh = cursorY - by;
				const blockSvg = drawBlockFrame(item, { x: bx, y: by, width: bw, height: bh }, dividers);
				renderedBlocks.push({
					key: bKey,
					block: item,
					depth,
					rect: { x: bx, y: by, width: bw, height: bh },
					branchHeaders,
					svg: blockSvg
				});
				cursorY += 12;
				continue;
			}

			if (isSequenceNote(item)) {
				flushInternal();
				noteCounter++;
				const nKey = item.id ?? `note:${noteCounter}`;
				const targets = item.on ? (Array.isArray(item.on) ? item.on : [item.on]) : [];
				const cols = targets.map((id) => indexOf.get(visIdOf(id))).filter((i): i is number => i !== undefined);
				let nx: number;
				let nw: number;
				if (cols.length) {
					const lo = Math.min(...cols);
					const hi = Math.max(...cols);
					nx = colX[lo] - headers[lo].width / 2;
					nw = Math.max(180, colX[hi] + headers[hi].width / 2 - nx);
				} else {
					nx = leftEdge;
					nw = Math.max(220, rightEdge - leftEdge);
				}
				const noteDrawn = drawInlineNote(item, nx, cursorY, nw);
				renderedNotes.push({ key: nKey, note: item, rect: noteDrawn.rect, branchPath: [...branchPath], svg: noteDrawn.svg });
				cursorY += noteDrawn.rect.height + 14;
				continue;
			}

			if (isSequenceMessage(item)) {
				const resolved = resolveMessage(item, rels, profile);
				if (!resolved) continue;
				const vFrom = visIdOf(resolved.from);
				const vTo = visIdOf(resolved.to);
				const fi = indexOf.get(vFrom);
				const ti = indexOf.get(vTo);
				if (fi === undefined || ti === undefined) continue;
				msgCounter++;
				const mKey = item.id ?? `msg:${msgCounter}`;
				const isHiddenInternal =
					vFrom === vTo && collapsed.has(vFrom) && (resolved.from !== vFrom || resolved.to !== vTo);
				if (isHiddenInternal) {
					if (pendingInternal && pendingInternal.containerId !== vFrom) flushInternal();
					if (!pendingInternal) pendingInternal = { containerId: vFrom, messages: [] };
					pendingInternal.messages.push({ stepIndex: msgCounter, key: mKey, message: item, resolved, rel: resolved.rel });
					continue;
				}
				flushInternal();

				const cTag = tagForContract(resolved.contract);
				const st = sequenceMessageStyle(resolved, scene);
				edgeStyles.set(st.key, st);
				if (resolved.rel?.divergence) used.divergence = true;
				const isSelf = fi === ti;
				const mm = measureSeqMessage(resolved, cTag, isSelf);

				const x1 = colX[fi];
				const x2 = colX[ti];
				const arrowY = isSelf ? cursorY + 12 : cursorY + mm.labelLines.length * 14 + (mm.dataLine ? 18 : 4) + 6;
				const drawn = drawSequenceMessage({
					stepIndex: msgCounter,
					x1,
					x2,
					topY: cursorY,
					arrowY,
					isSelf,
					measured: mm,
					style: st,
					markers,
					profile
				});

				const cs = changeStyle(profile, resolved.change);
				const filterKeys = [`edge:${st.key}`, `change:${cs}`];
				renderedMessages.push({
					key: mKey,
					stepIndex: msgCounter,
					message: item,
					resolved,
					rel: resolved.rel,
					from: vFrom,
					to: vTo,
					originalFrom: resolved.from,
					originalTo: resolved.to,
					rerouted: vFrom !== resolved.from || vTo !== resolved.to,
					style: resolved.style,
					edgeStyle: st,
					y: arrowY,
					rect: drawn.rect,
					branchPath: [...branchPath],
					svg: drawn.svg,
					filterKeys
				});
				cursorY += mm.height + 8;
			}
		}
		flushInternal();
	};
	walk(seq.steps, 0, []);

	const lifelineBottom = Math.max(lifelineTop + 80, cursorY + 16);
	const showFooters = lifelineBottom - lifelineTop > FOOTER_THRESHOLD;
	const totalH = Math.ceil(showFooters ? lifelineBottom + headerH + 16 : lifelineBottom + 16);

	// ---- Compute lifeline activation bars ---------------------------------------
	const headerById = new Map(headers.map((h) => [h.id, h]));
	const activations = buildActivations(renderedMessages, indexOf, colX, headerById, lifelineBottom);

	// ---- Draw container grouping bands (header + subtle vertical lane) ----------
	const groups: SequenceGroupBand[] = groupRuns.map((run, gi) => {
		const bandY = topY + run.row * GROUP_ROW_STEP;
		const padX = 8 + (groupRows - 1 - run.row) * 4;
		const gx = colX[run.start] - headers[run.start].width / 2 - padX;
		const gx2 = colX[run.end] + headers[run.end].width / 2 + padX;
		const gw = gx2 - gx;
		const laneH = lifelineBottom - bandY + 6;
		const r: Rect = { x: gx, y: bandY, width: gw, height: laneH };
		const kindIcon = profile.elementKinds[run.el.kind]?.icon ?? 'container';
		const canCollapse = collapsible.has(run.parentId);
		const title = truncate(run.el.title.toUpperCase(), Math.max(36, gw - (canCollapse ? 56 : 36)), 10, 'b');
		const laneFill = (gi + run.row) % 2 === 0 ? '#f8fafc' : '#f1f5f9';
		const toggleRect: Rect | undefined = canCollapse
			? { x: gx + gw - 23, y: bandY + 3, width: 19, height: 20 }
			: undefined;
		const svg = g(
			rect(gx, bandY, gw, laneH, { rx: 4, fill: laneFill, 'fill-opacity': 0.52, stroke: C.hairline, 'stroke-width': 0.9 }) +
				rect(gx, bandY, gw, GROUP_H, { rx: 3, fill: C.surface, stroke: C.line, 'stroke-width': 1 }) +
				icon(kindIcon, gx + 8, bandY + 6.5, 13, C.slate, 1.4) +
				text(gx + 26, bandY + 16.5, title, { size: 10, weight: 700, fill: C.graphite, letterSpacing: 0.06 }),
			{ 'data-group': run.parentId }
		);
		return { parentId: run.parentId, el: run.el, rect: r, collapsible: canCollapse, toggleRect, svg };
	});

	// ---- Draw participants (headers, lifelines, optional footers) ---------------
	const participants: SequenceParticipant[] = headers.map((h, i) => {
		const cx = colX[i];
		const hx = cx - h.width / 2;
		const headerRect: Rect = { x: hx, y: headerY, width: h.width, height: headerH };
		const headerSvg = drawParticipantHeader(h, hx, headerY, headerH, ctx);
		const footerRect = showFooters ? { x: hx, y: lifelineBottom, width: h.width, height: headerH } : undefined;
		const footerSvg = showFooters ? drawParticipantHeader(h, hx, lifelineBottom, headerH, ctx) : undefined;
		const lifelineSvg = line(cx, lifelineTop, cx, lifelineBottom, {
			stroke: h.changeStyle === 'reused' ? C.hairline : C.line,
			'stroke-width': h.collapsed ? 2 : 1.5,
			'stroke-dasharray': '5 4'
		});
		return {
			id: h.id,
			el: h.el,
			label: h.label,
			parentId: h.el.parent,
			collapsed: h.collapsed || undefined,
			hiddenParticipants: h.collapsed ? h.hiddenParticipants : undefined,
			toggleRect: h.toggleRect,
			x: cx,
			headerRect,
			footerRect,
			lifelineY1: lifelineTop,
			lifelineY2: lifelineBottom,
			headerSvg,
			footerSvg,
			lifelineSvg,
			filterKeys: h.filterKeys
		};
	});

	const legend = buildLegend({ ctx, edgeStyles, markers });
	const defs = hatchDefs(ctx) + markers.render();

	return {
		model,
		profile,
		sequence: seq,
		prefix,
		width: diagramW,
		height: totalH,
		participants,
		groups,
		activations,
		messages: renderedMessages,
		internalSummaries: renderedInternals,
		blocks: renderedBlocks,
		notes: renderedNotes,
		collapsible,
		collapsed,
		participantMap,
		legend,
		defs,
		contractTags,
		patterns,
		elementsById
	};
}

function drawBlockFrame(
	block: SequenceBlock,
	box: Rect,
	dividers: { y: number; label: string }[]
): string {
	const out: string[] = [];
	const tag = block.type.toUpperCase();
	const tagW = Math.ceil(measure(tag, 9.5, 'b', 0.08) + 14);
	out.push(rect(box.x, box.y, box.width, box.height, { rx: 3, fill: '#f8fafc', 'fill-opacity': 0.55, stroke: C.line, 'stroke-width': 1.25 }));
	// Pentagon-like tab in top-left
	out.push(
		el('path', {
			d: `M${fmt(box.x)} ${fmt(box.y)} H${fmt(box.x + tagW + 6)} L${fmt(box.x + tagW)} ${fmt(box.y + BLOCK_HEAD_H - 4)} H${fmt(box.x)} Z`,
			fill: C.graphite
		})
	);
	out.push(text(box.x + 7, box.y + 14, tag, { size: 9.5, weight: 700, fill: C.white, letterSpacing: 0.08 }));
	if (block.label) {
		const maxLbl = Math.max(40, box.width - tagW - 22);
		const cond = truncate(`[${block.label}]`, maxLbl, 11, 'm');
		out.push(text(box.x + tagW + 14, box.y + 15, cond, { size: 11, weight: 600, fill: C.graphite }));
	}
	for (const div of dividers) {
		out.push(line(box.x, div.y, box.x + box.width, div.y, { stroke: C.line, 'stroke-width': 1, 'stroke-dasharray': '5 4' }));
		if (div.label) {
			const cond = truncate(`[${div.label}]`, Math.max(40, box.width - 24), 10.5, 'm');
			const cw = measure(cond, 10.5, 'm') + 10;
			out.push(rect(box.x + 10, div.y + 4, cw, 16, { rx: 2, fill: C.white }));
			out.push(text(box.x + 15, div.y + 15.5, cond, { size: 10.5, weight: 600, fill: C.slate }));
		}
	}
	return g(out.join(''), { class: 'seq-block', 'data-block': block.type });
}

function drawInternalSummary(cx: number, y: number, count: number): { rect: Rect; svg: string } {
	const label = `··· ${count} internal step${count === 1 ? '' : 's'} ···`;
	const w = Math.max(122, Math.ceil(measure(label, 10.5, 'm') + 20));
	const h = 22;
	const x = cx - w / 2;
	const svg = g(
		rect(x, y, w, h, {
			rx: 11,
			fill: C.surface,
			stroke: C.line,
			'stroke-width': 1,
			'stroke-dasharray': '3 2'
		}) +
			text(cx, y + 14.5, label, { size: 10.5, weight: 500, fill: C.slate, anchor: 'middle' }),
		{ class: 'seq-internal-pill' }
	);
	return { rect: { x, y, width: w, height: h }, svg };
}

function drawInlineNote(note: SequenceNote, x: number, y: number, w: number): { rect: Rect; svg: string } {
	const kind = (note.kind ?? 'note').toUpperCase();
	const lines = wrap(note.text, w - 24, 11.5, 'r', 5);
	const h = 22 + lines.length * 16 + 8;
	const isRisk = note.kind === 'risk';
	const stroke = isRisk ? '#f59e0b' : C.line;
	const fill = isRisk ? '#fffbeb' : C.surface;
	const bar = isRisk ? '#b45309' : C.slate;
	const out: string[] = [
		rect(x, y, w, h, { rx: 3, fill, stroke, 'stroke-width': 1 }),
		rect(x, y, 4, h, { fill: bar }),
		text(x + 12, y + 16, kind, { size: 9, weight: 700, fill: bar, letterSpacing: 0.1 })
	];
	lines.forEach((l, i) => {
		out.push(text(x + 12, y + 32 + i * 16, l, { size: 11.5, fill: C.graphite }));
	});
	return { rect: { x, y, width: w, height: h }, svg: g(out.join(''), { class: 'seq-note' }) };
}

function drawSequenceMessage(args: {
	stepIndex: number;
	x1: number;
	x2: number;
	topY: number;
	arrowY: number;
	isSelf: boolean;
	measured: MeasuredMsg;
	style: EdgeStyle;
	markers: Markers;
	profile: Profile;
}): { rect: Rect; svg: string } {
	const { stepIndex, x1, x2, topY, arrowY, isSelf, measured, style, markers, profile } = args;
	const out: string[] = [];
	const fg = style.strike ? C.faint : C.ink;

	if (isSelf) {
		const pts = [
			{ x: x1, y: arrowY },
			{ x: x1 + SELF_LOOP_W, y: arrowY },
			{ x: x1 + SELF_LOOP_W, y: arrowY + SELF_LOOP_H },
			{ x: x1 + 2, y: arrowY + SELF_LOOP_H }
		];
		out.push(drawEdgeLine(pts, style, markers));
		const tx = x1 + SELF_LOOP_W + 10;
		let ty = arrowY + 11;
		out.push(drawStepNum(x1 - 14, arrowY + SELF_LOOP_H / 2, stepIndex));
		measured.labelLines.forEach((l) => {
			out.push(text(tx, ty, l, { size: 11.5, weight: 500, fill: fg }));
			ty += 14;
		});
		if (measured.dataLine) {
			out.push(drawDataPill(tx, ty - 10, measured.dataLine));
		}
		const bx = x1 - 24;
		const bw = SELF_LOOP_W + measured.textW + 46;
		return {
			rect: { x: bx, y: topY, width: bw, height: measured.height },
			svg: g(out.join(''), { class: 'seq-msg' })
		};
	}

	const dir = x2 > x1 ? 1 : -1;
	const startX = x1 + dir * 2;
	const endX = x2 - dir * 3;
	const pts = [
		{ x: startX, y: arrowY },
		{ x: endX, y: arrowY }
	];
	out.push(drawEdgeLine(pts, style, markers));
	// Small origin dot on sender lifeline
	out.push(el('circle', { cx: x1, cy: arrowY, r: 2.5, fill: style.stroke, opacity: style.opacity < 1 ? style.opacity : undefined }));

	const midX = (x1 + x2) / 2;
	let ty = topY + 13;
	// Step number pill near sender
	out.push(drawStepNum(x1 + dir * 16, arrowY - 12, stepIndex));

	// Action label + optional contract / divergence badges centered over arrow
	measured.labelLines.forEach((l, idx) => {
		const lw = measure(l, 11.5, 'm');
		const showExtras = idx === measured.labelLines.length - 1;
		let extraW = 0;
		if (showExtras && measured.contractTag) extraW += measure(measured.contractTag, 9, 'b') + 12;
		if (showExtras && measured.divergence) extraW += 16 + measure(measured.divergence, 9.5, 'b');
		const startTextX = midX - (lw + extraW) / 2;
		out.push(rect(startTextX - 3, ty - 11, lw + extraW + 6, 14, { rx: 2, fill: C.white, opacity: 0.9 }));
		out.push(text(startTextX, ty, l, { size: 11.5, weight: 500, fill: fg }));
		if (style.strike) {
			out.push(line(startTextX, ty - 3.6, startTextX + lw / 1.03, ty - 3.6, { stroke: fg, 'stroke-width': 1 }));
		}
		if (showExtras) {
			let ex = startTextX + lw + 5;
			if (measured.divergence) {
				const dcol = profile.divergenceColour ?? '#be123c';
				out.push(warningGlyph(ex + 5, ty - 3.5, dcol, 11));
				out.push(text(ex + 13, ty, measured.divergence, { size: 9.5, weight: 700, fill: dcol }));
				ex += 16 + measure(measured.divergence, 9.5, 'b');
			}
			if (measured.contractTag) {
				const cw = measure(measured.contractTag, 9, 'b') + 8;
				out.push(rect(ex, ty - 10, cw, 13, { rx: 2, fill: C.surface, stroke: C.faint, 'stroke-width': 0.75 }));
				out.push(text(ex + cw / 2, ty - 0.5, measured.contractTag, { size: 9, weight: 700, fill: C.slate, anchor: 'middle' }));
			}
		}
		ty += 14;
	});

	if (measured.dataLine) {
		const pw = Math.ceil(measure(measured.dataLine, 10, 'r') * 1.08) + 14;
		out.push(drawDataPill(midX - pw / 2, ty - 10, measured.dataLine));
	}

	const bx = Math.min(x1, x2);
	const bw = Math.abs(x2 - x1);
	return {
		rect: { x: bx, y: topY, width: bw, height: measured.height },
		svg: g(out.join(''), { class: 'seq-msg' })
	};
}

function drawStepNum(cx: number, cy: number, n: number): string {
	return (
		el('circle', { cx, cy, r: 8.5, fill: C.surface, stroke: C.line, 'stroke-width': 1 }) +
		text(cx, cy + 3.2, String(n), { size: 9.5, weight: 700, fill: C.slate, anchor: 'middle' })
	);
}

function branchPathCompatible(a: SequenceBranchPath[], b: SequenceBranchPath[]): boolean {
	for (const pa of a) {
		const pb = b.find((x) => x.blockKey === pa.blockKey);
		if (pb && pb.branchIndex !== pa.branchIndex) return false;
	}
	return true;
}

/**
 * Derive subtle vertical lifeline activation bars from call/return pairs and self-calls.
 * Respects `alt` branch boundaries so one branch's return does not close another branch's call.
 */
function buildActivations(
	messages: SequenceRenderedMessage[],
	indexOf: Map<string, number>,
	colX: number[],
	headerById: Map<string, MeasuredHeader>,
	lifelineBottom: number
): SequenceActivation[] {
	interface OpenAct {
		participantId: string;
		callerId: string;
		startY: number;
		depth: number;
		branchPath: SequenceBranchPath[];
	}
	const openByParticipant = new Map<string, OpenAct[]>();
	const out: SequenceActivation[] = [];

	const emitBar = (participantId: string, y1: number, y2: number, depth: number, branchPath: SequenceBranchPath[]) => {
		const ci = indexOf.get(participantId);
		if (ci === undefined) return;
		const h = Math.max(16, y2 - y1);
		const x = colX[ci] - ACT_W / 2 + depth * 3.5;
		const hdr = headerById.get(participantId);
		const fill = hdr?.colour ? tint(hdr.colour, 0.14) : C.surface;
		const stroke = hdr?.colour ? shade(hdr.colour, 0.15) : C.slate;
		const r: Rect = { x, y: y1, width: ACT_W, height: h };
		out.push({
			participantId,
			rect: r,
			depth,
			branchPath,
			svg: rect(x, y1, ACT_W, h, {
				rx: 2,
				fill,
				stroke,
				'stroke-width': 1,
				'data-activation': participantId
			})
		});
	};

	for (const m of messages) {
		if (m.from === m.to) {
			const stack = openByParticipant.get(m.from) ?? [];
			emitBar(m.from, m.y - 2, m.y + SELF_LOOP_H + 2, stack.length, m.branchPath);
			continue;
		}
		if (m.style === 'return') {
			const stack = openByParticipant.get(m.from);
			if (stack && stack.length) {
				// Find most recent compatible open activation on sender (prefer matching caller)
				let idx = -1;
				for (let i = stack.length - 1; i >= 0; i--) {
					if (branchPathCompatible(stack[i].branchPath, m.branchPath) && stack[i].callerId === m.to) {
						idx = i;
						break;
					}
				}
				if (idx < 0) {
					for (let i = stack.length - 1; i >= 0; i--) {
						if (branchPathCompatible(stack[i].branchPath, m.branchPath)) {
							idx = i;
							break;
						}
					}
				}
				if (idx >= 0) {
					const act = stack[idx];
					// If opened before an `alt` branch and closed inside one, keep it open for sibling branches
					const openedBeforeBranch = act.branchPath.length < m.branchPath.length;
					if (!openedBeforeBranch) stack.splice(idx, 1);
					emitBar(act.participantId, act.startY, m.y + 2, act.depth, m.branchPath);
					continue;
				}
			}
			continue;
		}
		// Call or async message into receiver
		const stack = openByParticipant.get(m.to) ?? [];
		stack.push({
			participantId: m.to,
			callerId: m.from,
			startY: m.y - 2,
			depth: stack.length,
			branchPath: m.branchPath
		});
		openByParticipant.set(m.to, stack);
	}

	// Close any unreturned activations (e.g. one-way DB write) as compact execution bars
	for (const [, stack] of openByParticipant) {
		for (const act of stack) {
			// Skip if already emitted by an alt-branch return
			const alreadyClosed = out.some(
				(existing) => existing.participantId === act.participantId && Math.abs(existing.rect.y - act.startY) < 0.5
			);
			if (alreadyClosed) continue;
			const endY = Math.min(lifelineBottom - 8, act.startY + 24);
			emitBar(act.participantId, act.startY, endY, act.depth, act.branchPath);
		}
	}

	return out;
}

function drawDataPill(x: number, y: number, data: string): string {
	const w = Math.ceil(measure(data, 10, 'r') * 1.08) + 14;
	return (
		rect(x, y, w, 16, { rx: 3, fill: '#f1f5f9', stroke: '#cbd5e1', 'stroke-width': 0.75 }) +
		el(
			'text',
			{
				x: fmt(x + 7),
				y: fmt(y + 11.4),
				'font-size': 10,
				'font-family': MONO_FONT,
				fill: C.graphite
			},
			esc(data)
		)
	);
}

/** Combine a `SequenceDiagram`'s fragments into one `<g>` body (for static pages). */
export function sequenceBodySvg(d: SequenceDiagram): string {
	return (
		`<g class="seq-groups">${d.groups.map((gr) => gr.svg).join('')}</g>` +
		`<g class="seq-lifelines">${d.participants.map((p) => p.lifelineSvg).join('')}</g>` +
		`<g class="seq-blocks">${d.blocks.map((b) => b.svg).join('')}</g>` +
		`<g class="seq-activations">${d.activations.map((a) => a.svg).join('')}</g>` +
		`<g class="seq-headers">${d.participants.map((p) => p.headerSvg).join('')}</g>` +
		`<g class="seq-footers">${d.participants.map((p) => p.footerSvg ?? '').join('')}</g>` +
		`<g class="seq-notes">${d.notes.map((n) => n.svg).join('')}</g>` +
		`<g class="seq-internals">${d.internalSummaries.map((s) => s.svg).join('')}</g>` +
		`<g class="seq-messages">${d.messages.map((m) => m.svg).join('')}</g>`
	);
}

/** Render a standalone SVG page for one sequence diagram (matching `renderView` page anatomy). */
export function renderSequence(
	model: Model,
	profile: Profile,
	options: SequenceRenderOptions = {}
): SequencePageResult {
	const d = buildSequenceDiagram(model, profile, options);
	const { sequence } = d;
	const M = S.margin;
	const key = renderLegendSvg(d.legend, SIDE_W);
	const side = d.width / Math.max(d.height, 1) <= 2.4;
	const contentW = Math.max(side ? d.width + SIDE_GAP + SIDE_W : d.width, 900);

	const out: string[] = [];
	let y = M;
	out.push(text(M, y + 22, sequence.title, { size: T.viewTitle, weight: 700, fill: C.ink }));
	y += 34;
	if (sequence.subtitle) {
		for (const l of wrap(sequence.subtitle, Math.min(contentW, 1100), T.viewSubtitle, 'r', 2)) {
			out.push(text(M, y + 14, l, { size: T.viewSubtitle, fill: C.muted }));
			y += 20;
		}
	}
	y += 4;
	// View badge
	const badgeLabel = 'SEQUENCE VIEW';
	const badgeW = measure(badgeLabel, 9.5, 'b', 0.1) + 14;
	out.push(
		rect(M, y, badgeW, 16, { rx: 1, fill: C.graphite }) +
			text(M + 7, y + 11.5, badgeLabel, { size: 9.5, weight: 700, fill: C.white, letterSpacing: 0.1 }) +
			text(M + badgeW + 10, y + 12, `${model.title} · ${d.legend.meaning}`, { size: 11, fill: C.muted })
	);
	y += 24;

	if (sequence.focus?.length) {
		const f = focusCard(sequence.focus, Math.min(contentW, 1100));
		out.push(g(f.svg, { transform: translate(M, y) }));
		y += f.height;
	}
	y += 20;
	const diagramY = y;
	out.push(g(sequenceBodySvg(d), { transform: translate(M, diagramY), class: 'sequence-diagram' }));
	let bottom = diagramY + d.height;

	if (key.height) {
		if (side) {
			out.push(g(key.svg, { transform: translate(M + d.width + SIDE_GAP, diagramY) }));
			bottom = Math.max(bottom, diagramY + key.height);
		} else {
			const cy = bottom + 32;
			out.push(g(key.svg, { transform: translate(M, cy) }));
			bottom = cy + key.height;
		}
	}

	const width = Math.ceil(contentW + M * 2);
	const height = Math.ceil(bottom + M);
	const svg =
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="${esc(FONT_FAMILY)}" role="img" aria-label="${esc(sequence.title)}">` +
		`<title>${esc(sequence.title)}</title>` +
		`<defs>${d.defs}</defs>` +
		rect(0, 0, width, height, { fill: C.white }) +
		out.join('') +
		`</svg>`;

	return {
		svg,
		width,
		height,
		diagram: d,
		appendix: options.appendix ? renderSequenceAppendix(d) : undefined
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

export function renderSequenceAppendix(d: SequenceDiagram): string {
	const lines: string[] = [`# ${d.sequence.title} — appendix`, ''];
	lines.push(`Model: ${d.model.title} · sequence \`${d.sequence.id}\``, '');
	if (d.messages.length) {
		lines.push('## Steps', '');
		for (const m of d.messages) {
			const from = d.elementsById.get(m.originalFrom)?.title ?? m.originalFrom;
			const to = d.elementsById.get(m.originalTo)?.title ?? m.originalTo;
			const arrow = m.style === 'return' ? '⇢' : '→';
			const data = m.resolved.data ? ` — \`${m.resolved.data}\`` : '';
			const cTag = m.resolved.contract ? ` (${d.contractTags.get(m.resolved.contract) ?? m.resolved.contract})` : '';
			lines.push(`${m.stepIndex}. **${from} ${arrow} ${to}**: ${m.resolved.label}${data}${cTag}`);
			const det = m.message.details ?? m.rel?.details;
			for (const t of Array.isArray(det) ? det : det ? [det] : []) lines.push(`   - ${t}`);
		}
		lines.push('');
	}
	if (d.contractTags.size) {
		lines.push('## Contracts', '');
		for (const [cid, tag] of d.contractTags) {
			const c = d.model.contracts?.find((x) => x.id === cid);
			if (!c) continue;
			lines.push(`### ${tag} · ${c.title ?? c.id}`, '');
			for (const [k, v] of Object.entries(c.clauses)) lines.push(`- **${k}:** ${v}`);
			lines.push('');
		}
	}
	return lines.join('\n');
}

export { dashAttrs };
