import { viewMembers } from '../model/view.js';
import { collapsibleContainers, resolveViewCollapsed, visibleAncestor } from '../model/collapse.js';
import { isBespoke } from '../model/tours.js';
import type { Absence, Element, Model, Note, PatternDef, Profile, Relationship, View, ViewNotation } from '../model/types.js';

export type SceneChangeStyle = 'new' | 'modified' | 'reused' | 'removed';

const CHANGE_RANK: Record<SceneChangeStyle, number> = {
	new: 3,
	modified: 2,
	removed: 1,
	reused: 0
};

export interface CollapsedSummary {
	/** Number of hidden descendant elements (or absences when a container holds only absences). */
	hiddenCount: number;
	/** Hidden descendant element ids in document order. */
	hiddenIds: string[];
	/** Direct visible-before-collapse child element ids in document order. */
	directChildIds: string[];
	/** Number of internal relationships dropped inside this collapsed container. */
	internalEdgeCount: number;
	/** Highest-priority rolled-up change state id across container + hidden descendants. */
	rolledUpChange?: string;
	/** Highest-priority rolled-up change style across container + hidden descendants. */
	rolledUpChangeStyle: SceneChangeStyle;
	/** True when any hidden descendant or the container itself has `revision: "removed"`. */
	hasDropped: boolean;
	/** True when any hidden descendant carries a divergence. */
	hasDivergence: boolean;
	/** True when any hidden descendant uses a proposed pattern. */
	hasProposed: boolean;
	/** True when any hidden descendant (or one of its parts) is bespoke. */
	hasBespoke: boolean;
	/** Counts of hidden descendants by change style. */
	changeCounts: { new: number; modified: number; removed: number; reused: number };
}

export interface EdgeBundle {
	/** Edge id in `scene.edges` / `diagram.edges`. */
	id: string;
	/** Visible source node id after lifting. */
	from: string;
	/** Visible target node id after lifting. */
	to: string;
	/** Underlying real model relationships represented by this edge. */
	relationships: Relationship[];
	/** True when at least one endpoint was lifted from a hidden descendant. */
	lifted: boolean;
	/** Collapsed container ids whose collapse caused this lifting (for one-click expand). */
	collapsedContainers: string[];
}

export interface SceneNode {
	id: string;
	el: Element;
	/** Parent in this view (nearest visible ancestor). */
	parent?: string;
	children: string[];
	depth: number;
	isFrame: boolean;
	/** True when this container has children in the full view and can be collapsed/expanded. */
	collapsible: boolean;
	/** True when this container is currently collapsed into a single card. */
	collapsed: boolean;
	/** Rolled-up metadata from hidden descendants when `collapsed === true`. */
	collapsedSummary?: CollapsedSummary;
	area?: string;
}

export interface SceneAbsence {
	id: string;
	absence: Absence;
	parent?: string;
}

export interface SceneOptions {
	/** Override collapsed container ids (replaces view default when provided). */
	collapsed?: Iterable<string>;
}

export interface Scene {
	model: Model;
	profile: Profile;
	view: View;
	notation: ViewNotation;
	nodes: Map<string, SceneNode>;
	/** Document order of visible elements. */
	order: string[];
	edges: Relationship[];
	absences: SceneAbsence[];
	notes: Note[];
	patterns: Map<string, PatternDef>;
	elementsById: Map<string, Element>;
	/** All element ids belonging to this view before collapsing. */
	allMembers: Set<string>;
	/** All collapsible container ids in this view. */
	collapsible: Set<string>;
	/** Effective collapsed container ids in this scene. */
	collapsed: Set<string>;
	/** Lifted/bundled edge metadata, keyed by visible edge id in `edges`. */
	edgeBundles: Map<string, EdgeBundle>;
	/** Maps every underlying real relationship id that stayed cross-boundary to its visible edge id. */
	relToEdgeId: Map<string, string>;
	/** Maps hidden element ids and hidden/bundled relationship ids to their visible node or edge id. */
	targetMap: Map<string, string>;
}

export function patternCatalog(model: Model, profile: Profile): Map<string, PatternDef> {
	const m = new Map<string, PatternDef>();
	for (const [id, p] of Object.entries(profile.patterns)) m.set(id, { id, ...p });
	for (const p of model.proposedPatterns ?? []) m.set(p.id, { ...p, status: 'proposed' });
	return m;
}

const KIND_PLURALS: Record<string, [string, string]> = {
	calls: ['call', 'calls'],
	reads: ['read', 'reads'],
	writes: ['write', 'writes'],
	subscribes: ['subscription', 'subscriptions'],
	submits: ['submit', 'submits'],
	uses: ['use', 'uses'],
	references: ['reference', 'references'],
	pins: ['pin', 'pins'],
	authorizes: ['auth check', 'auth checks'],
	composes: ['composition', 'compositions']
};

function styleOf(profile: Profile, change: string | undefined): SceneChangeStyle {
	return (change && profile.changeStates[change]?.style) || 'reused';
}

function modifiedChangeKey(profile: Profile): string | undefined {
	if (profile.changeStates.modified?.style === 'modified') return 'modified';
	for (const [k, def] of Object.entries(profile.changeStates)) {
		if (def.style === 'modified') return k;
	}
	return undefined;
}

function bundleLabel(rels: Relationship[], profile: Profile): string {
	if (rels.length === 1) return rels[0].label ?? '';
	const labels = rels.map((r) => r.label?.trim()).filter((l): l is string => !!l);
	if (labels.length === rels.length && new Set(labels).size === 1) {
		const single = labels[0];
		return single.length <= 34 ? `${single} (×${rels.length})` : `${rels.length}× ${single.slice(0, 32)}…`;
	}
	if (rels.length === 2 && labels.length === 2) {
		const joined = `${labels[0]} · ${labels[1]}`;
		if (joined.length <= 38) return joined;
	}
	const counts = new Map<string, number>();
	for (const r of rels) counts.set(r.kind, (counts.get(r.kind) ?? 0) + 1);
	if (counts.size <= 2) {
		return [...counts.entries()]
			.map(([kind, n]) => {
				const pair = KIND_PLURALS[kind];
				if (pair) return `${n} ${n === 1 ? pair[0] : pair[1]}`;
				const fallback = profile.relationshipKinds[kind]?.label ?? kind;
				return `${n} ${fallback}`;
			})
			.join(', ');
	}
	const cat = profile.relationshipKinds[rels[0].kind]?.category ?? 'runtime';
	return `${rels.length} ${cat === 'data' ? 'data ops' : 'calls'}`;
}

function pickBundleKind(rels: Relationship[], profile: Profile): string {
	const kinds = new Set(rels.map((r) => r.kind));
	if (kinds.size === 1) return rels[0].kind;
	// For runtime bundles, prefer filled arrow if any edge has a filled arrow; preserve open arrow when all are open.
	const allOpen = rels.every((r) => profile.relationshipKinds[r.kind]?.arrow === 'open');
	if (allOpen) return rels[0].kind;
	if (kinds.has('calls')) return 'calls';
	const filled = rels.find((r) => (profile.relationshipKinds[r.kind]?.arrow ?? 'filled') === 'filled');
	return filled?.kind ?? rels[0].kind;
}

export function buildScene(model: Model, profile: Profile, viewId?: string, options?: SceneOptions): Scene {
	const view = viewId ? model.views.find((v) => v.id === viewId) : model.views[0];
	if (!view) throw new Error(`view "${viewId}" not found (have: ${model.views.map((v) => v.id).join(', ')})`);
	const notation = profile.views[view.kind];
	if (!notation) throw new Error(`view kind "${view.kind}" is not in the profile`);

	const byId = new Map(model.elements.map((e) => [e.id, e]));
	const patterns = patternCatalog(model, profile);
	const proposed = new Set((model.proposedPatterns ?? []).map((p) => p.id));

	const allMembers = viewMembers(model, profile, view);
	const collapsible = collapsibleContainers(model, profile, view, allMembers);
	const collapsed =
		options?.collapsed !== undefined
			? new Set([...options.collapsed].filter((id) => collapsible.has(id)))
			: resolveViewCollapsed(model, profile, view, allMembers, collapsible);

	// Partition allMembers into visible nodes and hidden descendants mapped to their visible collapsed container.
	const visibleMembers = new Set<string>();
	const hiddenToVisible = new Map<string, string>();
	for (const id of allMembers) {
		const vis = visibleAncestor(id, collapsed, byId, allMembers);
		if (vis === id) visibleMembers.add(id);
		else hiddenToVisible.set(id, vis);
	}

	const nearestMemberParent = (e: Element, set: ReadonlySet<string>): string | undefined => {
		let p = e.parent ? byId.get(e.parent) : undefined;
		while (p && !set.has(p.id)) p = p.parent ? byId.get(p.parent) : undefined;
		return p?.id;
	};

	const order = model.elements.filter((e) => visibleMembers.has(e.id)).map((e) => e.id);
	const nodes = new Map<string, SceneNode>();
	for (const id of order) {
		const el = byId.get(id)!;
		const isCollapsed = collapsed.has(id);
		nodes.set(id, {
			id,
			el,
			parent: nearestMemberParent(el, visibleMembers),
			children: [],
			depth: 0,
			isFrame: false,
			collapsible: collapsible.has(id),
			collapsed: isCollapsed
		});
	}

	// Absences: hide ones inside collapsed containers (they roll up into hiddenCount if a container has only absences).
	const allViewAbsences = (model.absences ?? []).filter((a) => (!a.views || a.views.includes(view.id)) && (!a.parent || allMembers.has(a.parent)));
	const absences: SceneAbsence[] = [];
	const hiddenAbsenceCounts = new Map<string, number>();
	for (const a of allViewAbsences) {
		if (a.parent) {
			const visParent = hiddenToVisible.get(a.parent) ?? a.parent;
			if (collapsed.has(visParent)) {
				hiddenAbsenceCounts.set(visParent, (hiddenAbsenceCounts.get(visParent) ?? 0) + 1);
				continue;
			}
		}
		absences.push({ id: a.id, absence: a, parent: a.parent });
	}

	for (const n of nodes.values()) if (n.parent) nodes.get(n.parent)!.children.push(n.id);
	for (const a of absences) if (a.parent) nodes.get(a.parent)!.children.push(a.id);

	const area = (n: SceneNode): string | undefined =>
		n.el.area ?? (n.parent ? area(nodes.get(n.parent)!) : undefined) ?? profile.elementKinds[n.el.kind]?.area;
	const depth = (n: SceneNode): number => (n.parent ? depth(nodes.get(n.parent)!) + 1 : 0);
	for (const n of nodes.values()) {
		n.isFrame = n.children.length > 0;
		n.depth = depth(n);
		n.area = area(n);
	}

	// Compute rolled-up summaries for every visible collapsed container.
	if (collapsed.size > 0) {
		const hiddenByContainer = new Map<string, string[]>();
		const directByContainer = new Map<string, string[]>();
		for (const e of model.elements) {
			const vis = hiddenToVisible.get(e.id);
			if (!vis) continue;
			const list = hiddenByContainer.get(vis) ?? [];
			list.push(e.id);
			hiddenByContainer.set(vis, list);
			if (nearestMemberParent(e, allMembers) === vis) {
				const dlist = directByContainer.get(vis) ?? [];
				dlist.push(e.id);
				directByContainer.set(vis, dlist);
			}
		}
		for (const n of nodes.values()) {
			if (!n.collapsed) continue;
			const hiddenIds = hiddenByContainer.get(n.id) ?? [];
			const directChildIds = directByContainer.get(n.id) ?? [];
			const absCount = hiddenAbsenceCounts.get(n.id) ?? 0;
			const changeCounts = { new: 0, modified: 0, removed: 0, reused: 0 };
			const ownDropped = n.el.revision === 'removed';
			const ownStyle: SceneChangeStyle = styleOf(profile, n.el.change);
			let hasDropped = ownDropped;
			let hasChangedDescendant = false;
			let hasDivergence = false;
			let hasProposed = false;
			let hasBespoke = false;

			for (const hid of hiddenIds) {
				const he = byId.get(hid)!;
				const hs = styleOf(profile, he.change);
				changeCounts[hs]++;
				if (hs !== 'reused') hasChangedDescendant = true;
				if (he.revision === 'removed') {
					hasDropped = true;
					hasChangedDescendant = true;
				}
				if (he.divergence || (he.ties ?? []).some((t) => t.divergence)) hasDivergence = true;
				const elPatterns = [he.pattern, ...(he.patterns ?? []), ...(he.parts ?? []).map((p) => p.pattern)].filter((p): p is string => !!p);
				if (elPatterns.some((p) => proposed.has(p))) hasProposed = true;
				if (isBespoke(he)) hasBespoke = true;
			}

			// Never overwrite a container's own non-reused change state or dropped flag.
			// When a reused/omitted live container holds any changed or dropped descendant,
			// roll its badge/style up to MODIFIED (never NEW, never DROPPED).
			const rollToModified = !ownDropped && ownStyle === 'reused' && hasChangedDescendant;
			const rolledUpChangeStyle: SceneChangeStyle = rollToModified ? 'modified' : ownStyle;
			const rolledUpChange = rollToModified ? (modifiedChangeKey(profile) ?? n.el.change) : n.el.change;

			n.collapsedSummary = {
				hiddenCount: hiddenIds.length > 0 ? hiddenIds.length : absCount,
				hiddenIds,
				directChildIds,
				internalEdgeCount: 0,
				rolledUpChange,
				rolledUpChangeStyle,
				hasDropped,
				hasDivergence,
				hasProposed,
				hasBespoke,
				changeCounts
			};
		}
	}

	// ---- relationships: drop internal edges, lift & bundle cross-boundary edges ---
	const omit = new Set(view.omitRelationships ?? []);
	const rawEdges = (model.relationships ?? []).filter(
		(r) => !omit.has(r.id) && allMembers.has(r.from) && allMembers.has(r.to) && (!r.views || r.views.includes(view.id))
	);
	const rawEdgeIds = new Set(rawEdges.map((r) => r.id));

	const targetMap = new Map<string, string>(hiddenToVisible);
	const relToEdgeId = new Map<string, string>();
	const edgeBundles = new Map<string, EdgeBundle>();

	interface BucketItem {
		rel: Relationship;
		lifted: boolean;
		fromLifted: boolean;
		toLifted: boolean;
	}
	interface Bucket {
		vFrom: string;
		vTo: string;
		channelKey: string;
		removedGroup: 'live' | 'removed' | 'dropped';
		items: BucketItem[];
	}

	const buckets = new Map<string, Bucket>();
	const bucketOrder: Bucket[] = [];

	for (const r of rawEdges) {
		const vFrom = hiddenToVisible.get(r.from) ?? r.from;
		const vTo = hiddenToVisible.get(r.to) ?? r.to;
		if (vFrom === vTo) {
			const container = nodes.get(vFrom);
			if (container?.collapsedSummary) container.collapsedSummary.internalEdgeCount++;
			targetMap.set(r.id, vFrom);
			continue;
		}
		const cs = styleOf(profile, r.change);
		const removedGroup: Bucket['removedGroup'] =
			r.revision === 'removed' ? 'dropped' : cs === 'removed' || r.delta === 'removed' ? 'removed' : 'live';
		const kindDef = profile.relationshipKinds[r.kind];
		const cat = kindDef?.category ?? 'runtime';
		const channelKey =
			cat === 'data'
				? notation.colour.edges === 'kind'
					? `data:${r.kind}:${r.enforcement ?? '?'}`
					: `data:${r.enforcement ?? '?'}`
				: cat === 'runtime'
					? 'runtime'
					: `${cat}:${r.kind}`;

		const key = `${vFrom}\0${vTo}\0${channelKey}\0${removedGroup}`;
		let b = buckets.get(key);
		if (!b) {
			b = { vFrom, vTo, channelKey, removedGroup, items: [] };
			buckets.set(key, b);
			bucketOrder.push(b);
		}
		const fromLifted = vFrom !== r.from;
		const toLifted = vTo !== r.to;
		b.items.push({ rel: r, lifted: fromLifted || toLifted, fromLifted, toLifted });
	}

	const usedEdgeIds = new Set<string>(rawEdgeIds);
	const edges: Relationship[] = [];

	for (const b of bucketOrder) {
		const anyLifted = b.items.some((x) => x.lifted);
		if (!anyLifted) {
			// Untouched direct edges never bundle — preserves authored parallel edges verbatim.
			for (const item of b.items) {
				edges.push(item.rel);
				relToEdgeId.set(item.rel.id, item.rel.id);
			}
			continue;
		}

		const collapsedSet = new Set<string>();
		for (const item of b.items) {
			if (item.fromLifted) collapsedSet.add(b.vFrom);
			if (item.toLifted) collapsedSet.add(b.vTo);
		}
		const collapsedContainers = [...collapsedSet];

		if (b.items.length === 1) {
			const item = b.items[0];
			const r = item.rel;
			const liftedRel: Relationship = {
				...r,
				from: b.vFrom,
				to: b.vTo,
				...(item.fromLifted ? { fromField: undefined } : {}),
				...(item.toLifted ? { toField: undefined } : {})
			};
			edges.push(liftedRel);
			relToEdgeId.set(r.id, r.id);
			edgeBundles.set(r.id, {
				id: r.id,
				from: b.vFrom,
				to: b.vTo,
				relationships: [r],
				lifted: true,
				collapsedContainers
			});
			continue;
		}

		const rels = b.items.map((x) => x.rel);
		let id = `bundle:${b.vFrom}->${b.vTo}:${b.channelKey}:${b.removedGroup}`;
		while (usedEdgeIds.has(id)) id += '_';
		usedEdgeIds.add(id);

		// Highest-priority change state so changed bundles never dim like reused edges.
		let bestChange = rels[0].change;
		let bestRank = CHANGE_RANK[styleOf(profile, bestChange)];
		for (const r of rels) {
			const rank = CHANGE_RANK[styleOf(profile, r.change)];
			if (rank > bestRank) {
				bestRank = rank;
				bestChange = r.change;
			}
		}

		const distinctContracts = new Set(rels.map((r) => r.contract).filter((c): c is string => !!c));
		const satisfies = [...new Set(rels.flatMap((r) => r.satisfies ?? []))];
		const firstDiv = rels.find((r) => r.divergence)?.divergence;
		const bundledRel: Relationship = {
			id,
			from: b.vFrom,
			to: b.vTo,
			kind: pickBundleKind(rels, profile),
			...(rels[0].enforcement ? { enforcement: rels[0].enforcement } : {}),
			...(bestChange !== undefined ? { change: bestChange } : {}),
			label: bundleLabel(rels, profile),
			...(distinctContracts.size === 1 ? { contract: [...distinctContracts][0] } : {}),
			...(firstDiv ? { divergence: firstDiv } : {}),
			...(b.removedGroup === 'dropped'
				? { revision: 'removed' as const }
				: b.removedGroup === 'removed' && rels.every((r) => r.delta === 'removed')
					? { delta: 'removed' as const }
					: rels.some((r) => r.delta === 'added')
						? { delta: 'added' as const }
						: {}),
			...(satisfies.length ? { satisfies } : {})
		};

		edges.push(bundledRel);
		edgeBundles.set(id, {
			id,
			from: b.vFrom,
			to: b.vTo,
			relationships: rels,
			lifted: true,
			collapsedContainers
		});
		for (const r of rels) {
			relToEdgeId.set(r.id, id);
			targetMap.set(r.id, id);
		}
	}

	const notes = (model.notes ?? []).filter(
		(n) => (!n.views || n.views.includes(view.id)) && (!n.on || allMembers.has(n.on) || rawEdgeIds.has(n.on))
	);

	return {
		model,
		profile,
		view,
		notation,
		nodes,
		order,
		edges,
		absences,
		notes,
		patterns,
		elementsById: byId,
		allMembers,
		collapsible,
		collapsed,
		edgeBundles,
		relToEdgeId,
		targetMap
	};
}
