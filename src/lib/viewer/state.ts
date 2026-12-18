import type { Diagram } from '../render/diagram.js';
import { isBespoke } from '../model/tours.js';
import { changeStyle, isDropped } from '../render/node.js';

/**
 * Viewer filter / highlight state, kept free of Svelte so it can be unit-tested.
 *
 * Filter keys match `LegendItem.filter` (comma-separated lists are expanded):
 *   pattern:<id> · pattern:none · pattern:bespoke · change:<new|modified|reused|removed> · area:<id> ·
 *   lifecycle:<id> · edge:<edge-style key, e.g. enf:platform or kind:calls> · requirement:<id>
 */
export interface FilterState {
	/** Highlighted keys; when non-empty, everything not matching is dimmed. */
	highlight: string[];
	/** Hide unchanged (reused / no change state) items. */
	onlyChanges: boolean;
	/** Fade reused context even further (on by default, matching the static page). */
	fadeReused: boolean;
	/** Hovered item id (node or edge). */
	hover?: string;
	/** Selected item id (node or edge), shown in the side panel. */
	selected?: string;
	/** Tour step: ids lit by the step (elements, relationships). Others dim unless `dimOthers` is false. */
	spotlight?: string[];
	/** Tour step: ordered relationship ids, numbered along the connectors. */
	path?: string[];
	/** Tour step: dim what the step does not light (default true). */
	dimOthers?: boolean;
	/** Tour step: note ids (or `note:<n>`) to emphasise. */
	notes?: string[];
}

/** A bundled model (+ profile) the viewer can load. */
export interface ViewerExample {
	id: string;
	label: string;
	model: unknown;
	profile?: unknown;
}

export type Emphasis = 'normal' | 'focus' | 'dim' | 'hidden';

export function initialState(): FilterState {
	return { highlight: [], onlyChanges: false, fadeReused: true };
}

/** Toggle one legend filter (which may stand for several keys). */
export function toggleHighlight(state: FilterState, filter: string): FilterState {
	const keys = filter.split(',').filter(Boolean);
	const on = keys.every((k) => state.highlight.includes(k));
	const highlight = on ? state.highlight.filter((k) => !keys.includes(k)) : [...new Set([...state.highlight, ...keys])];
	return { ...state, highlight };
}

export function isHighlighted(state: FilterState, filter: string): boolean {
	const keys = filter.split(',').filter(Boolean);
	return keys.length > 0 && keys.every((k) => state.highlight.includes(k));
}

/** Filter keys carried by each node and edge of a diagram (including rolled-up hidden descendants & bundled edges). */
export function itemKeys(d: Diagram): Map<string, Set<string>> {
	const { profile, elementsById } = d.scene;
	const out = new Map<string, Set<string>>();
	const addElementKeys = (e: NonNullable<Diagram['nodes'][number]['el']>, keys: Set<string>, area?: string) => {
		if (e.pattern) keys.add(`pattern:${e.pattern}`);
		if (e.pattern === null) keys.add('pattern:none');
		if (isBespoke(e)) keys.add('pattern:bespoke');
		for (const p of e.patterns ?? []) keys.add(`pattern:${p}`);
		for (const part of e.parts ?? []) if (part.pattern) keys.add(`pattern:${part.pattern}`);
		// a dropped item is a difference, never unchanged context
		keys.add(isDropped(e) ? 'revision:removed' : `change:${changeStyle(profile, e.change)}`);
		if (e.lifecycle) keys.add(`lifecycle:${e.lifecycle}`);
		if (area) keys.add(`area:${area}`);
		for (const r of e.satisfies ?? []) keys.add(`requirement:${r}`);
	};
	for (const n of d.nodes) {
		const e = n.el;
		const keys = new Set<string>();
		const sn = d.scene.nodes.get(n.id);
		if (e) {
			addElementKeys(e, keys, sn?.area);
			if (sn?.collapsed && sn.collapsedSummary) {
				for (const hid of sn.collapsedSummary.hiddenIds) {
					const he = elementsById.get(hid);
					if (he) addElementKeys(he, keys, he.area ?? sn.area);
				}
			}
		}
		out.set(n.id, keys);
	}
	for (const e of d.edges) {
		const keys = new Set<string>([`edge:${e.style.key}`]);
		const rels = e.bundle ? e.bundle.relationships : [e.rel];
		for (const r of rels) {
			keys.add(isDropped(r) ? 'revision:removed' : `change:${changeStyle(profile, r.change)}`);
			for (const req of r.satisfies ?? []) keys.add(`requirement:${req}`);
		}
		out.set(e.id, keys);
	}
	return out;
}

/** Edges and nodes adjacent to an item (an edge's neighbours are its two ends). */
export function neighbourhood(d: Diagram, id: string): Set<string> {
	const set = new Set<string>([id]);
	const edge = d.edges.find((e) => e.id === id);
	if (edge) {
		set.add(edge.from);
		set.add(edge.to);
		return set;
	}
	for (const e of d.edges) {
		if (e.from === id || e.to === id) {
			set.add(e.id);
			set.add(e.from);
			set.add(e.to);
		}
	}
	return set;
}

function isUnchanged(keys: Set<string>): boolean {
	return (
		keys.has('change:reused') &&
		!keys.has('change:new') &&
		!keys.has('change:modified') &&
		!keys.has('change:removed') &&
		!keys.has('revision:removed')
	);
}

/**
 * Emphasis for every node and edge. Frames are never dimmed (they are structure, not content).
 * Precedence: onlyChanges (hidden) → hover/selection neighbourhood (focus/dim) → highlight (dim).
 */
export function classify(d: Diagram, state: FilterState, keys = itemKeys(d)): Map<string, Emphasis> {
	const out = new Map<string, Emphasis>();
	const ids = [...d.nodes.map((n) => n.id), ...d.edges.map((e) => e.id)];
	const resolve = (id: string) => d.scene.targetMap.get(id) ?? id;
	const highlight = new Set(state.highlight);
	const matched = new Set<string>();
	if (highlight.size) {
		for (const id of ids) if ([...(keys.get(id) ?? [])].some((k) => highlight.has(k))) matched.add(id);
		// an edge between two highlighted cards, and the two ends of a highlighted edge, stay visible
		for (const e of d.edges) {
			if (matched.has(e.from) && matched.has(e.to)) matched.add(e.id);
		}
		for (const e of d.edges) {
			if (matched.has(e.id) && [...(keys.get(e.id) ?? [])].some((k) => highlight.has(k))) {
				matched.add(e.from);
				matched.add(e.to);
			}
		}
	}
	// a tour step lights its spotlight and path (with their endpoints) on top of any highlight
	const spot = new Set((state.spotlight ?? []).map(resolve));
	const pathSet = new Set((state.path ?? []).map((id) => d.scene.relToEdgeId.get(id) ?? resolve(id)));
	const touring = spot.size > 0 || pathSet.size > 0;
	if (touring) {
		for (const id of spot) matched.add(id);
		for (const e of d.edges) {
			if (pathSet.has(e.id)) {
				matched.add(e.id);
				matched.add(e.from);
				matched.add(e.to);
			}
		}
	}
	const dims = highlight.size > 0 || (touring && state.dimOthers !== false);
	// during a tour the selection opens the panel but does not re-dim around itself; hover still does
	const rawFocus = state.hover ?? (touring ? undefined : state.selected);
	const focusId = rawFocus ? resolve(rawFocus) : undefined;
	const focus = focusId ? neighbourhood(d, focusId) : undefined;
	for (const id of ids) {
		const k = keys.get(id) ?? new Set();
		let em: Emphasis = 'normal';
		if (dims && !matched.has(id)) em = 'dim';
		if (focus) em = focus.has(id) ? 'focus' : 'dim';
		if (state.onlyChanges && isUnchanged(k) && !(focus?.has(id) && id === focusId)) em = 'hidden';
		out.set(id, em);
	}
	return out;
}

/** Opacity for an emphasis (the reused fade is already drawn into the card). */
export function opacityFor(em: Emphasis): number {
	return em === 'hidden' ? 0.06 : em === 'dim' ? 0.18 : 1;
}
