import ElkModule from 'elkjs/lib/elk.bundled.js';
import type { ELK as ElkInstance, ELKConstructorArguments, ElkExtendedEdge, ElkNode, LayoutOptions } from 'elkjs/lib/elk-api.js';

// elkjs is CommonJS; depending on the loader the constructor is the module or its `default`.
const ELK = ((ElkModule as unknown as { default?: unknown }).default ?? ElkModule) as unknown as new (args?: ELKConstructorArguments) => ElkInstance;
import type { EdgeGeometry, LayoutEdgeInput, LayoutEngine, LayoutInput, LayoutNodeInput, LayoutResult, Rect } from './types.js';

const DIRECTION = { right: 'RIGHT', down: 'DOWN', left: 'LEFT', up: 'UP' } as const;

export interface ElkEngineOptions {
	/** Extra ELK layout options merged into the root (advanced tuning). */
	rootOptions?: LayoutOptions;
}

/** The side on which cards of a tier start, so that cards of different size share an edge. */
const TIER_ALIGNMENT = { right: 'LEFT', down: 'TOP', left: 'RIGHT', up: 'BOTTOM' } as const;
const TIER_EDGE = '__tier:';

/** Ids of edges that run from a later tier to an earlier one (their ends may be nested inside the tiered siblings). */
function againstTiers(nodes: LayoutNodeInput[], edges: LayoutEdgeInput[]): Set<string> {
	const byId = new Map(nodes.map((n) => [n.id, n]));
	const path = (id: string): LayoutNodeInput[] => {
		const n = byId.get(id);
		return n ? [...(n.parent ? path(n.parent) : []), n] : [];
	};
	const against = (e: LayoutEdgeInput) => {
		const a = path(e.source);
		const b = path(e.target);
		const i = a.findIndex((n, k) => n !== b[k]);
		const from = a[i]?.tier;
		const to = b[i]?.tier;
		return from !== undefined && to !== undefined && from > to;
	};
	return new Set(edges.filter(against).map((e) => e.id));
}

/**
 * Invisible edges from every node of a tier to every node of the next, per parent. ELK's own
 * partitioning does this only for a flat graph: with INCLUDE_CHILDREN it does not hold inside a frame.
 */
function tierEdges(nodes: LayoutNodeInput[]): ElkExtendedEdge[] {
	const byParent = new Map<string | undefined, Map<number, string[]>>();
	for (const n of nodes) {
		if (n.tier === undefined) continue;
		const tiers = byParent.get(n.parent) ?? new Map<number, string[]>();
		byParent.set(n.parent, tiers.set(n.tier, [...(tiers.get(n.tier) ?? []), n.id]));
	}
	const out: ElkExtendedEdge[] = [];
	for (const tiers of byParent.values()) {
		const rows = [...tiers.entries()].sort(([a], [b]) => a - b).map(([, ids]) => ids);
		for (let i = 1; i < rows.length; i++)
			for (const a of rows[i - 1])
				for (const b of rows[i])
					out.push({
						id: `${TIER_EDGE}${a}:${b}`,
						sources: [a],
						targets: [b],
						// Keep the order when ELK breaks cycles, and keep the rows tight so that they line up.
						layoutOptions: { 'elk.layered.priority.direction': '100', 'elk.layered.priority.shortness': '100' }
					});
	}
	return out;
}

/** Layered, hierarchical (compound) layout with orthogonal routing via elkjs. */
export class ElkLayoutEngine implements LayoutEngine {
	readonly name = 'elk-layered';
	private elk = new ELK();
	constructor(private options: ElkEngineOptions = {}) {}

	async layout(input: LayoutInput): Promise<LayoutResult> {
		const warnings: string[] = [];
		const spacing = { node: 40, layer: 64, edge: 14, ...input.spacing };
		// Laid out the other way round, then turned back, so that they do not loop around the diagram.
		const reversed = againstTiers(input.nodes, input.edges);
		const byId = new Map<string, ElkNode>();
		const roots: ElkNode[] = [];
		const hasChildren = new Set(input.nodes.filter((n) => n.parent).map((n) => n.parent!));
		// ELK reads spacing from each compound node itself (no inheritance), so every graph level gets it.
		const spacingOptions: LayoutOptions = {
			'elk.spacing.nodeNode': String(spacing.node),
			'elk.layered.spacing.nodeNodeBetweenLayers': String(spacing.layer),
			'elk.spacing.edgeNode': String(Math.round(spacing.edge * 1.5)),
			'elk.spacing.edgeEdge': String(spacing.edge),
			'elk.layered.spacing.edgeNodeBetweenLayers': String(Math.round(spacing.edge * 1.5)),
			'elk.layered.spacing.edgeEdgeBetweenLayers': String(spacing.edge)
		};

		for (const n of input.nodes) {
			if (n.fixed) warnings.push(`elk: fixed position for "${n.id}" ignored (pins are not supported yet)`);
			const node: ElkNode = { id: n.id, layoutOptions: {} };
			if (hasChildren.has(n.id)) {
				const p = n.padding ?? { top: 40, right: 16, bottom: 16, left: 16 };
				node.layoutOptions!['elk.padding'] = `[top=${p.top},left=${p.left},bottom=${p.bottom},right=${p.right}]`;
				node.layoutOptions!['elk.nodeSize.constraints'] = 'MINIMUM_SIZE';
				node.layoutOptions!['elk.nodeSize.minimum'] = `(${n.minWidth ?? n.width},${p.top + p.bottom + 24})`;
				Object.assign(node.layoutOptions!, spacingOptions);
				node.children = [];
			} else {
				node.width = n.width;
				node.height = n.height;
			}
			if (n.ports?.length) {
				node.layoutOptions!['elk.portConstraints'] = 'FIXED_POS';
				node.ports = n.ports.map((p) => ({
					id: p.id,
					width: 1,
					height: 1,
					x: p.side === 'left' ? 0 : p.side === 'right' ? n.width - 1 : p.offset,
					y: p.side === 'top' ? 0 : p.side === 'bottom' ? n.height - 1 : p.offset,
					layoutOptions: { 'elk.port.side': p.side.toUpperCase() }
				}));
			}
			if (n.tier !== undefined) node.layoutOptions!['elk.alignment'] = TIER_ALIGNMENT[input.direction];
			byId.set(n.id, node);
		}
		for (const n of input.nodes) {
			const node = byId.get(n.id)!;
			const parent = n.parent ? byId.get(n.parent) : undefined;
			if (n.parent && !parent) throw new Error(`layout: unknown parent "${n.parent}" for "${n.id}"`);
			(parent ? parent.children! : roots).push(node);
		}

		const edges: ElkExtendedEdge[] = input.edges.map((e) => {
			const source = e.sourcePort ?? e.source;
			const target = e.targetPort ?? e.target;
			return {
				id: e.id,
				sources: [reversed.has(e.id) ? target : source],
				targets: [reversed.has(e.id) ? source : target],
				labels: e.label ? [{ id: `${e.id}__label`, text: ' ', width: e.label.width, height: e.label.height, layoutOptions: { 'elk.edgeLabels.inline': 'true' } }] : [],
				layoutOptions: e.priority ? { 'elk.layered.priority.shortness': String(e.priority), 'elk.layered.priority.straightness': String(e.priority) } : undefined
			};
		});
		edges.push(...tierEdges(input.nodes));

		const graph: ElkNode = {
			id: '__root',
			layoutOptions: {
				'elk.algorithm': 'layered',
				'elk.direction': DIRECTION[input.direction],
				'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
				'elk.edgeRouting': 'ORTHOGONAL',
				'elk.json.edgeCoords': 'ROOT',
				'elk.json.shapeCoords': 'ROOT',
				...spacingOptions,
				'elk.spacing.edgeLabel': '4',
				'elk.spacing.labelNode': '6',
				'elk.edgeLabels.placement': 'CENTER',
				'elk.edgeLabels.inline': 'true',
				'elk.layered.edgeLabels.sideSelection': 'SMART_DOWN',
				'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
				'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
				'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
				'elk.layered.mergeEdges': 'false',
				'elk.layered.thoroughness': '20',
				'elk.spacing.componentComponent': String(spacing.node),
				'elk.padding': '[top=0,left=0,bottom=0,right=0]',
				...this.options.rootOptions
			},
			children: roots,
			edges
		};

		const out = await this.elk.layout(graph);

		const nodes = new Map<string, Rect>();
		const walk = (n: ElkNode) => {
			for (const c of n.children ?? []) {
				nodes.set(c.id, { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 });
				walk(c);
			}
		};
		walk(out);

		const edgeGeo = new Map<string, EdgeGeometry>();
		const collect = (n: ElkNode) => {
			for (const e of (n.edges ?? []) as ElkExtendedEdge[]) {
				const s = e.sections?.[0];
				if (!s || e.id.startsWith(TIER_EDGE)) continue;
				const points = [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p) => ({ x: p.x, y: p.y }));
				if (reversed.has(e.id)) points.reverse();
				const l = e.labels?.[0];
				edgeGeo.set(e.id, {
					points,
					label: l ? { x: l.x ?? 0, y: l.y ?? 0, width: l.width ?? 0, height: l.height ?? 0 } : undefined
				});
			}
			for (const c of n.children ?? []) collect(c);
		};
		collect(out);
		for (const e of input.edges) if (!edgeGeo.has(e.id)) warnings.push(`elk: no route for edge "${e.id}"`);

		return { width: out.width ?? 0, height: out.height ?? 0, nodes, edges: edgeGeo, warnings };
	}
}
