import type { CollapseSpec, Element, Model, Profile, TourStep, View } from './types.js';
import { viewMembers } from './view.js';

/**
 * Pure container collapse resolution for C4 views, tour steps, and sequence diagrams.
 *
 * A container is collapsible in a view when it has at least one child element (or absence) shown
 * in that view; in a sequence, when it is a strict ancestor of at least one participant.
 */

/** Strict ancestors of `id` in nearest-first order (`[parent, grandparent, ...]`), stopping on cycles or outside `boundary`. */
export function elementAncestors(
	id: string,
	elementsById: Map<string, Element>,
	boundary?: ReadonlySet<string>
): string[] {
	const out: string[] = [];
	const seen = new Set<string>([id]);
	let cur = elementsById.get(id)?.parent;
	while (cur && !seen.has(cur) && (!boundary || boundary.has(cur))) {
		seen.add(cur);
		out.push(cur);
		cur = elementsById.get(cur)?.parent;
	}
	return out;
}

/**
 * Map `id` to its visible node under `collapsed`:
 * if any strict ancestor (within `boundary`) is in `collapsed`, returns the outermost such ancestor;
 * otherwise returns `id` itself (a collapsed container is itself visible unless hidden inside a collapsed ancestor).
 */
export function visibleAncestor(
	id: string,
	collapsed: ReadonlySet<string>,
	elementsById: Map<string, Element>,
	boundary?: ReadonlySet<string>
): string {
	if (collapsed.size === 0) return id;
	const ancestors = elementAncestors(id, elementsById, boundary);
	// Scan outermost -> innermost so nested collapsed containers map to the visible top collapsed one.
	for (let i = ancestors.length - 1; i >= 0; i--) {
		if (collapsed.has(ancestors[i])) return ancestors[i];
	}
	return id;
}

/** Element ids in `view` that have at least one direct child element or absence shown in `view`. */
export function collapsibleContainers(
	model: Model,
	profile: Profile,
	view: View,
	members?: ReadonlySet<string>
): Set<string> {
	const m = members ?? viewMembers(model, profile, view);
	const out = new Set<string>();
	for (const e of model.elements) {
		if (e.parent && m.has(e.id) && m.has(e.parent)) out.add(e.parent);
	}
	for (const a of model.absences ?? []) {
		if (a.parent && m.has(a.parent) && (!a.views || a.views.includes(view.id))) out.add(a.parent);
	}
	return out;
}

/** Resolve a `(collapsed, expanded)` pair against the set of collapsible container ids. */
export function resolveCollapseSpec(
	spec: CollapseSpec | undefined,
	expanded: string[] | undefined,
	collapsible: ReadonlySet<string>,
	elementsById: Map<string, Element>,
	boundary?: ReadonlySet<string>
): Set<string> {
	const out = new Set<string>();
	if (spec === 'all') {
		for (const id of collapsible) out.add(id);
	} else if (Array.isArray(spec)) {
		for (const id of spec) if (collapsible.has(id)) out.add(id);
	}
	for (const id of expanded ?? []) {
		out.delete(id);
		// Expanding a nested container requires its ancestors to be expanded so it is visible.
		for (const anc of elementAncestors(id, elementsById, boundary)) out.delete(anc);
	}
	return out;
}

/** Default collapsed container ids for a C4 view. */
export function resolveViewCollapsed(
	model: Model,
	profile: Profile,
	view: View,
	members?: ReadonlySet<string>,
	collapsible?: ReadonlySet<string>
): Set<string> {
	const m = members ?? viewMembers(model, profile, view);
	const c = collapsible ?? collapsibleContainers(model, profile, view, m);
	const byId = new Map(model.elements.map((e) => [e.id, e]));
	return resolveCollapseSpec(view.collapsed, view.expanded, c, byId, m);
}

/**
 * Effective collapsed container ids for a tour step:
 * starts from `step.collapsed` if given (replacing `view.collapsed`), otherwise the view default;
 * applies `step.expanded`; then automatically expands any collapsed container whose strict descendant
 * is referenced by `step.focus`, `step.select`, or `step.path` unless that container is explicitly
 * listed in `step.collapsed`.
 */
export function resolveTourStepCollapsed(
	model: Model,
	profile: Profile,
	view: View,
	step: TourStep,
	members?: ReadonlySet<string>,
	collapsible?: ReadonlySet<string>
): Set<string> {
	const m = members ?? viewMembers(model, profile, view);
	const c = collapsible ?? collapsibleContainers(model, profile, view, m);
	const byId = new Map(model.elements.map((e) => [e.id, e]));
	const relsById = new Map((model.relationships ?? []).map((r) => [r.id, r]));

	const out =
		step.collapsed !== undefined
			? resolveCollapseSpec(step.collapsed, step.expanded, c, byId, m)
			: resolveViewCollapsed(model, profile, view, m, c);

	if (step.collapsed === undefined && step.expanded?.length) {
		for (const id of step.expanded) {
			out.delete(id);
			for (const anc of elementAncestors(id, byId, m)) out.delete(anc);
		}
	}

	// Containers explicitly pinned collapsed by an array on this step stay collapsed even if a descendant is referenced.
	const pinned = new Set<string>();
	if (Array.isArray(step.collapsed)) {
		for (const id of step.collapsed) if (c.has(id)) pinned.add(id);
		for (const id of step.expanded ?? []) {
			pinned.delete(id);
			for (const anc of elementAncestors(id, byId, m)) pinned.delete(anc);
		}
	}

	// Auto-expand strict ancestors of elements directly referenced by focus, select, or path.
	const referenced = new Set<string>();
	const refId = (id: string) => {
		if (byId.has(id)) {
			referenced.add(id);
		} else {
			const rel = relsById.get(id);
			if (rel) {
				referenced.add(rel.from);
				referenced.add(rel.to);
			}
		}
	};
	for (const id of step.focus ?? []) refId(id);
	if (step.select) refId(step.select);
	for (const p of step.path ?? []) if (typeof p === 'string') refId(p);
	if (step.notes?.length && model.notes?.length) {
		const noteIds = new Set(step.notes);
		for (const n of model.notes) {
			if (n.id && noteIds.has(n.id) && n.on) refId(n.on);
		}
	}

	for (const eid of referenced) {
		for (const anc of elementAncestors(eid, byId, m)) {
			if (!pinned.has(anc)) out.delete(anc);
		}
	}

	return out;
}

/**
 * Hidden descendant element ids (in `members`) inside `containerId`.
 * Returns direct and transitive descendants within `members`.
 */
export function containerDescendants(
	containerId: string,
	members: ReadonlySet<string>,
	elementsById: Map<string, Element>
): string[] {
	const out: string[] = [];
	for (const id of members) {
		if (id === containerId) continue;
		if (elementAncestors(id, elementsById, members).includes(containerId)) {
			out.push(id);
		}
	}
	return out;
}

/** Equality check for two sets of strings. */
export function sameIdSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
	if (a.size !== b.size) return false;
	for (const id of a) if (!b.has(id)) return false;
	return true;
}
