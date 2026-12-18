import type { Point, Rect } from '../layout/types.js';
import type {
	Element,
	Model,
	Profile,
	Relationship,
	Sequence,
	SequenceItem,
	SequenceMessage
} from '../model/types.js';
import {
	isSequenceBlock,
	isSequenceMessage,
	isSequenceNote,
	resolveMessage,
	type ResolvedMessage
} from '../model/sequences.js';
import type { Diagram, DiagramEdge } from '../render/diagram.js';

/**
 * Pure, DOM-free playback compiler and state transitions for animating a `Sequence`
 * over a positioned C4 `Diagram`.
 *
 * Handles:
 *  - Granularity roll-up (component → visible container frame)
 *  - Reversed polyline traversal for `return` messages
 *  - Synthetic curved arcs when no direct ELK edge exists between the visible endpoints
 *  - Off-view participant anchors (e.g. a `person` not shown in the engineering view)
 *  - Interactive `alt` branch selection and concurrent `par` packet frames
 */

export interface PlaybackContextTag {
	kind: 'alt' | 'opt' | 'loop' | 'par';
	label: string;
}

export interface PlaybackAltGroup {
	key: string;
	options: string[];
	selected: number;
}

export interface PlaybackOffView {
	side: 'from' | 'to';
	elementId: string;
	label: string;
	anchor: Point;
}

export interface PlaybackHop {
	key: string;
	message: SequenceMessage;
	resolved: ResolvedMessage;
	sourceEl: string;
	targetEl: string;
	/** Visible node/frame id in the target C4 diagram, if resolved. */
	fromId?: string;
	toId?: string;
	fromRolledUp: boolean;
	toRolledUp: boolean;
	offView?: PlaybackOffView;
	isSelf: boolean;
	/** True when both endpoints are hidden inside the same collapsed container. */
	internalCollapsed?: boolean;
	/** Matched C4 diagram edge id, when following a real routed edge. */
	edgeId?: string;
	/** Polyline in diagram coordinates from sender to receiver. */
	points: Point[];
	synthetic: boolean;
	bounds?: Rect;
}

export interface PlaybackFrame {
	index: number;
	hops: PlaybackHop[];
	note?: { kind: string; text: string; targets: string[] };
	context: PlaybackContextTag[];
	/** Combined diagram-space bounding box of this frame's hops and endpoints. */
	bounds?: Rect;
}

export interface CompiledPlayback {
	sequence: Sequence;
	frames: PlaybackFrame[];
	altGroups: PlaybackAltGroup[];
	/** All visible element/frame ids touched across compiled frames. */
	touchedNodes: Set<string>;
	/** All matched C4 edge ids touched across compiled frames. */
	touchedEdges: Set<string>;
	/** Union bounding box of all frames in this compiled flow (for calm initial framing). */
	bounds?: Rect;
	/** Lookup from sequence message key (matching `SequenceRenderedMessage.key`) to compiled frame index. */
	frameByMessageKey: Map<string, number>;
}

export interface VisitedEdgeBadge {
	edgeId: string;
	steps: number[];
}

export const FLOW_SPEEDS = [0.2, 0.35, 0.5, 0.75, 1, 1.5, 2, 3] as const;
export type FlowSpeed = (typeof FLOW_SPEEDS)[number];

export interface FlowState {
	sequenceId: string;
	frameIndex: number;
	playing: boolean;
	speed: FlowSpeed;
	branchChoices: Record<string, number>;
	followCamera: boolean;
}

export function initialFlowState(sequenceId: string): FlowState {
	return {
		sequenceId,
		frameIndex: 0,
		playing: false,
		speed: 1,
		branchChoices: {},
		followCamera: true
	};
}

export function clampFrame(index: number, total: number): number {
	if (total <= 0) return 0;
	return Math.max(0, Math.min(total - 1, index));
}

export function nextSpeed(speed: FlowSpeed): FlowSpeed {
	const idx = FLOW_SPEEDS.indexOf(speed);
	return FLOW_SPEEDS[(idx + 1) % FLOW_SPEEDS.length];
}

/** Step duration in milliseconds for autoplay at a given speed. */
export function frameDurationMs(speed: FlowSpeed): number {
	return Math.round(1400 / speed);
}

/* ------------------------------------------------------------------------- */
/* Geometry helpers                                                          */
/* ------------------------------------------------------------------------- */

function rectCenter(r: Rect): Point {
	return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

/** Point on the boundary of rect `r` along the ray from its center toward `target`. */
function rectBoundary(r: Rect, target: Point): Point {
	const c = rectCenter(r);
	const dx = target.x - c.x;
	const dy = target.y - c.y;
	if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return c;
	const hw = r.width / 2;
	const hh = r.height / 2;
	const sx = Math.abs(dx) > 0.001 ? hw / Math.abs(dx) : Infinity;
	const sy = Math.abs(dy) > 0.001 ? hh / Math.abs(dy) : Infinity;
	const t = Math.min(sx, sy);
	return { x: c.x + dx * t, y: c.y + dy * t };
}

/** Sample a smooth quadratic Bezier arc from `a` to `b`, gently bowed to avoid hiding behind straight lines. */
function curvedArc(a: Point, b: Point, bow = 1): Point[] {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const dist = Math.hypot(dx, dy);
	if (dist < 1) return [a, b];
	const offset = Math.min(54, Math.max(18, dist * 0.18)) * bow;
	const nx = (-dy / dist) * offset;
	const ny = (dx / dist) * offset;
	const ctrl = { x: (a.x + b.x) / 2 + nx, y: (a.y + b.y) / 2 + ny };
	const steps = 16;
	const pts: Point[] = [];
	for (let i = 0; i <= steps; i++) {
		const t = i / steps;
		const u = 1 - t;
		pts.push({
			x: u * u * a.x + 2 * u * t * ctrl.x + t * t * b.x,
			y: u * u * a.y + 2 * u * t * ctrl.y + t * t * b.y
		});
	}
	return pts;
}

/** Small rounded self-loop on the top-right corner of a card for self-calls / rolled-up internal hops. */
function selfLoopPoints(r: Rect): Point[] {
	const x0 = r.x + r.width - Math.min(28, r.width * 0.25);
	const y0 = r.y;
	const x1 = r.x + r.width;
	const y1 = r.y + Math.min(28, r.height * 0.35);
	const outX = x1 + 26;
	const outY = y0 - 22;
	return [
		{ x: x0, y: y0 },
		{ x: x0, y: outY },
		{ x: outX, y: outY },
		{ x: outX, y: y1 },
		{ x: x1, y: y1 }
	];
}

function unionRects(rects: Rect[]): Rect | undefined {
	if (!rects.length) return undefined;
	const x = Math.min(...rects.map((r) => r.x));
	const y = Math.min(...rects.map((r) => r.y));
	const x2 = Math.max(...rects.map((r) => r.x + r.width));
	const y2 = Math.max(...rects.map((r) => r.y + r.height));
	return { x, y, width: x2 - x, height: y2 - y };
}

function pointsBounds(pts: Point[]): Rect | undefined {
	if (!pts.length) return undefined;
	const xs = pts.map((p) => p.x);
	const ys = pts.map((p) => p.y);
	const x = Math.min(...xs);
	const y = Math.min(...ys);
	return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

/* ------------------------------------------------------------------------- */
/* Compilation                                                               */
/* ------------------------------------------------------------------------- */

/**
 * Compile a `Sequence` against a positioned C4 `Diagram` into playable frames.
 */
export function compilePlayback(
	model: Model,
	profile: Profile,
	sequence: Sequence,
	diagram: Diagram,
	branchChoices: Record<string, number> = {}
): CompiledPlayback {
	const elementsById = new Map<string, Element>(model.elements.map((e) => [e.id, e]));
	const relsById = new Map<string, Relationship>((model.relationships ?? []).map((r) => [r.id, r]));
	const visibleRects = new Map<string, Rect>();
	for (const f of diagram.frames) visibleRects.set(f.id, f.rect);
	for (const n of diagram.nodes) visibleRects.set(n.id, n.rect);
	const edgesById = new Map<string, DiagramEdge>(diagram.edges.map((e) => [e.id, e]));

	const resolveVisible = (elId: string): { id: string; rolledUp: boolean } | undefined => {
		const seen = new Set<string>();
		let cur: string | undefined = elId;
		while (cur && !seen.has(cur)) {
			if (visibleRects.has(cur)) return { id: cur, rolledUp: cur !== elId };
			seen.add(cur);
			cur = elementsById.get(cur)?.parent;
		}
		return undefined;
	};

	const buildHop = (key: string, msg: SequenceMessage, resolved: ResolvedMessage): PlaybackHop => {
		const fromVis = resolveVisible(resolved.from);
		const toVis = resolveVisible(resolved.to);
		const isReturn = resolved.style === 'return';

		// Case 1: Both endpoints resolve to visible nodes/frames in this diagram
		if (fromVis && toVis) {
			const fromRect = visibleRects.get(fromVis.id)!;
			const toRect = visibleRects.get(toVis.id)!;
			if (fromVis.id === toVis.id) {
				const internalCollapsed =
					diagram.scene.collapsed.has(fromVis.id) && (fromVis.rolledUp || toVis.rolledUp);
				if (internalCollapsed) {
					return {
						key,
						message: msg,
						resolved,
						sourceEl: resolved.from,
						targetEl: resolved.to,
						fromId: fromVis.id,
						toId: toVis.id,
						fromRolledUp: fromVis.rolledUp,
						toRolledUp: toVis.rolledUp,
						isSelf: true,
						internalCollapsed: true,
						points: [],
						synthetic: true,
						bounds: fromRect
					};
				}
				const pts = selfLoopPoints(fromRect);
				return {
					key,
					message: msg,
					resolved,
					sourceEl: resolved.from,
					targetEl: resolved.to,
					fromId: fromVis.id,
					toId: toVis.id,
					fromRolledUp: fromVis.rolledUp,
					toRolledUp: toVis.rolledUp,
					isSelf: true,
					points: pts,
					synthetic: true,
					bounds: unionRects([fromRect, pointsBounds(pts)!])
				};
			}

			// Prefer exact linked relationship edge (including lifted/bundled container edges)
			if (resolved.rel) {
				const mappedId = diagram.scene.relToEdgeId.get(resolved.rel.id) ?? resolved.rel.id;
				const linkedEdge = edgesById.get(mappedId);
				if (linkedEdge && linkedEdge.points.length >= 2) {
					const reverseDir =
						linkedEdge.from === toVis.id && linkedEdge.to === fromVis.id
							? true
							: linkedEdge.from === fromVis.id && linkedEdge.to === toVis.id
								? false
								: isReturn;
					const pts = reverseDir ? [...linkedEdge.points].reverse() : [...linkedEdge.points];
					return {
						key,
						message: msg,
						resolved,
						sourceEl: resolved.from,
						targetEl: resolved.to,
						fromId: fromVis.id,
						toId: toVis.id,
						fromRolledUp: fromVis.rolledUp,
						toRolledUp: toVis.rolledUp,
						isSelf: false,
						edgeId: linkedEdge.id,
						points: pts,
						synthetic: false,
						bounds: unionRects([fromRect, toRect, pointsBounds(pts)!])
					};
				}
			}

			const pickBest = (candidates: DiagramEdge[]): DiagramEdge | undefined => {
				if (candidates.length <= 1) return candidates[0];
				if (resolved.enforcement) {
					const byEnf = candidates.find((e) => e.rel.enforcement === resolved.enforcement);
					if (byEnf) return byEnf;
				}
				if (resolved.kind) {
					const byKind = candidates.find((e) => e.rel.kind === resolved.kind);
					if (byKind) return byKind;
				}
				return candidates[0];
			};

			// Next, match any visible edge between the resolved endpoints
			const direct = pickBest(diagram.edges.filter((e) => e.from === fromVis.id && e.to === toVis.id));
			if (direct && direct.points.length >= 2) {
				return {
					key,
					message: msg,
					resolved,
					sourceEl: resolved.from,
					targetEl: resolved.to,
					fromId: fromVis.id,
					toId: toVis.id,
					fromRolledUp: fromVis.rolledUp,
					toRolledUp: toVis.rolledUp,
					isSelf: false,
					edgeId: direct.id,
					points: [...direct.points],
					synthetic: false,
					bounds: unionRects([fromRect, toRect, pointsBounds(direct.points)!])
				};
			}
			const reverse = pickBest(diagram.edges.filter((e) => e.from === toVis.id && e.to === fromVis.id));
			if (reverse && reverse.points.length >= 2 && isReturn) {
				const pts = [...reverse.points].reverse();
				return {
					key,
					message: msg,
					resolved,
					sourceEl: resolved.from,
					targetEl: resolved.to,
					fromId: fromVis.id,
					toId: toVis.id,
					fromRolledUp: fromVis.rolledUp,
					toRolledUp: toVis.rolledUp,
					isSelf: false,
					edgeId: reverse.id,
					points: pts,
					synthetic: false,
					bounds: unionRects([fromRect, toRect, pointsBounds(pts)!])
				};
			}

			// Fallback: synthetic curved arc between the two visible rects
			const a = rectBoundary(fromRect, rectCenter(toRect));
			const b = rectBoundary(toRect, rectCenter(fromRect));
			const pts = curvedArc(a, b, isReturn ? -1 : 1);
			return {
				key,
				message: msg,
				resolved,
				sourceEl: resolved.from,
				targetEl: resolved.to,
				fromId: fromVis.id,
				toId: toVis.id,
				fromRolledUp: fromVis.rolledUp,
				toRolledUp: toVis.rolledUp,
				isSelf: false,
				points: pts,
				synthetic: true,
				bounds: unionRects([fromRect, toRect, pointsBounds(pts)!])
			};
		}

		// Case 2: One endpoint is off-view (e.g. external actor / person)
		if (fromVis || toVis) {
			const visId = (fromVis ?? toVis)!.id;
			const visRect = visibleRects.get(visId)!;
			const offSide: 'from' | 'to' = fromVis ? 'to' : 'from';
			const offElId = offSide === 'from' ? resolved.from : resolved.to;
			const offLabel = elementsById.get(offElId)?.title ?? offElId;
			const anchor: Point =
				offSide === 'from'
					? { x: visRect.x - 68, y: visRect.y + visRect.height / 2 }
					: { x: visRect.x + visRect.width + 68, y: visRect.y + visRect.height / 2 };
			const boundary = rectBoundary(visRect, anchor);
			const pts = offSide === 'from' ? [anchor, boundary] : [boundary, anchor];
			return {
				key,
				message: msg,
				resolved,
				sourceEl: resolved.from,
				targetEl: resolved.to,
				fromId: fromVis?.id,
				toId: toVis?.id,
				fromRolledUp: fromVis?.rolledUp ?? false,
				toRolledUp: toVis?.rolledUp ?? false,
				offView: { side: offSide, elementId: offElId, label: offLabel, anchor },
				isSelf: false,
				points: pts,
				synthetic: true,
				bounds: unionRects([visRect, pointsBounds(pts)!])
			};
		}

		// Case 3: Neither endpoint appears in this C4 view
		return {
			key,
			message: msg,
			resolved,
			sourceEl: resolved.from,
			targetEl: resolved.to,
			fromRolledUp: false,
			toRolledUp: false,
			isSelf: resolved.from === resolved.to,
			points: [],
			synthetic: true
		};
	};

	const altGroups: PlaybackAltGroup[] = [];
	let msgCounter = 0;
	let blockCounter = 0;

	/** Advance counters through unchosen alt branches so keys match `buildSequenceDiagram` 1-to-1. */
	const skipItems = (items: SequenceItem[]) => {
		for (const item of items) {
			if (isSequenceMessage(item)) {
				if (resolveMessage(item, relsById, profile)) msgCounter++;
			} else if (isSequenceBlock(item)) {
				blockCounter++;
				skipItems(item.steps);
				for (const br of item.branches ?? []) skipItems(br.steps);
			}
		}
	};

	const compileItems = (items: SequenceItem[], context: PlaybackContextTag[]): Omit<PlaybackFrame, 'index'>[] => {
		const out: Omit<PlaybackFrame, 'index'>[] = [];
		for (const item of items) {
			if (isSequenceMessage(item)) {
				const resolved = resolveMessage(item, relsById, profile);
				if (!resolved) continue;
				msgCounter++;
				const key = item.id ?? `msg:${msgCounter}`;
				const hop = buildHop(key, item, resolved);
				out.push({
					hops: [hop],
					context: [...context],
					bounds: hop.bounds
				});
				continue;
			}

			if (isSequenceNote(item)) {
				const targets = (item.on ? (Array.isArray(item.on) ? item.on : [item.on]) : [])
					.map((id) => resolveVisible(id)?.id)
					.filter((id): id is string => !!id);
				const rects = targets.map((id) => visibleRects.get(id)!).filter(Boolean);
				out.push({
					hops: [],
					note: { kind: item.kind ?? 'note', text: item.text, targets },
					context: [...context],
					bounds: unionRects(rects)
				});
				continue;
			}

			if (isSequenceBlock(item)) {
				blockCounter++;
				const bKey = item.id ?? `block:${blockCounter}`;
				if (item.type === 'alt') {
					const allBranches = [
						{ label: item.label || 'branch 1', steps: item.steps },
						...(item.branches ?? []).map((b, i) => ({ label: b.label || `else ${i + 1}`, steps: b.steps }))
					];
					const chosen = Math.max(0, Math.min(allBranches.length - 1, branchChoices[bKey] ?? 0));
					altGroups.push({
						key: bKey,
						options: allBranches.map((b) => b.label),
						selected: chosen
					});
					for (let bi = 0; bi < allBranches.length; bi++) {
						if (bi === chosen) {
							out.push(
								...compileItems(allBranches[bi].steps, [...context, { kind: 'alt', label: allBranches[bi].label }])
							);
						} else {
							skipItems(allBranches[bi].steps);
						}
					}
				} else if (item.type === 'par') {
					const lanes = [item.steps, ...(item.branches ?? []).map((b) => b.steps)].map((steps) =>
						compileItems(steps, [...context, { kind: 'par', label: item.label }])
					);
					const maxLen = Math.max(0, ...lanes.map((l) => l.length));
					for (let i = 0; i < maxLen; i++) {
						const slice = lanes.map((l) => l[i]).filter((f): f is Omit<PlaybackFrame, 'index'> => !!f);
						const hops = slice.flatMap((f) => f.hops);
						const note = slice.find((f) => f.note)?.note;
						const bounds = unionRects(slice.map((f) => f.bounds).filter((r): r is Rect => !!r));
						out.push({
							hops,
							note,
							context: [...context, { kind: 'par', label: item.label }],
							bounds
						});
					}
				} else {
					// opt or loop (plays 1 pass with visible context tag)
					out.push(...compileItems(item.steps, [...context, { kind: item.type, label: item.label }]));
				}
			}
		}
		return out;
	};

	const rawFrames = compileItems(sequence.steps, []);
	const frames: PlaybackFrame[] = rawFrames.map((f, index) => ({ ...f, index }));

	const touchedNodes = new Set<string>();
	const touchedEdges = new Set<string>();
	const frameByMessageKey = new Map<string, number>();
	const frameBounds: Rect[] = [];
	for (const f of frames) {
		if (f.bounds) frameBounds.push(f.bounds);
		for (const h of f.hops) {
			frameByMessageKey.set(h.key, f.index);
			if (h.fromId) touchedNodes.add(h.fromId);
			if (h.toId) touchedNodes.add(h.toId);
			if (h.edgeId) touchedEdges.add(h.edgeId);
		}
		for (const t of f.note?.targets ?? []) touchedNodes.add(t);
	}

	return {
		sequence,
		frames,
		altGroups,
		touchedNodes,
		touchedEdges,
		bounds: unionRects(frameBounds),
		frameByMessageKey
	};
}

/** Nodes & edges that should stay lit while a flow frame is active. */
export function flowSpotlight(compiled: CompiledPlayback, frameIndex: number): string[] {
	const lit = new Set<string>();
	const limit = clampFrame(frameIndex, compiled.frames.length);
	for (let i = 0; i <= limit && i < compiled.frames.length; i++) {
		const f = compiled.frames[i];
		for (const h of f.hops) {
			if (h.fromId) lit.add(h.fromId);
			if (h.toId) lit.add(h.toId);
			if (h.edgeId) lit.add(h.edgeId);
		}
		if (i === limit) {
			for (const t of f.note?.targets ?? []) lit.add(t);
		}
	}
	return [...lit];
}

/**
 * Compute grouped 1-based step numbers for each visited C4 edge up through `frameIndex`.
 * Repeated traversals on the same edge stack cleanly (e.g. `[1, 5]`).
 */
export function visitedEdgeBadges(compiled: CompiledPlayback, frameIndex: number): VisitedEdgeBadge[] {
	const map = new Map<string, number[]>();
	const limit = clampFrame(frameIndex, compiled.frames.length);
	for (let i = 0; i <= limit && i < compiled.frames.length; i++) {
		for (const h of compiled.frames[i].hops) {
			if (!h.edgeId) continue;
			const list = map.get(h.edgeId) ?? [];
			const stepNum = i + 1;
			if (list[list.length - 1] !== stepNum) list.push(stepNum);
			map.set(h.edgeId, list);
		}
	}
	return [...map.entries()].map(([edgeId, steps]) => ({ edgeId, steps }));
}
