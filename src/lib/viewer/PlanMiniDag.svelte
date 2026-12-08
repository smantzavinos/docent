<script lang="ts">
	import type { Comment, Model, Tour } from '../model/types.js';
	import { PLAN_OVERVIEW_STEP_ID, PLAN_SHIP_STEP_ID, computePlanWaves, stepDiagramSpotlight } from '../model/plan.js';
	import { openCommentCounts } from '../model/comments.js';

	let {
		tour,
		model,
		comments = [],
		index,
		ongoto,
		onhoverstep
	}: {
		tour: Tour;
		model: Model;
		comments?: Comment[];
		index: number;
		ongoto: (index: number) => void;
		onhoverstep?: (stepId: string | undefined) => void;
	} = $props();

	interface DagNode {
		id: string;
		label: string;
		title: string;
		tourIndex: number;
		col: number;
		x: number;
		y: number;
		w: number;
		h: number;
		kind: 'overview' | 'step' | 'ship';
		waveIdx?: number;
		openComments: number;
	}

	interface DagEdge {
		id: string;
		d: string;
		active: boolean;
		done: boolean;
	}

	const openCounts = $derived(openCommentCounts(comments));

	const layout = $derived.by(() => {
		const steps = model.plan?.steps ?? [];
		const { waves } = computePlanWaves(steps);
		const idxById = new Map(tour.steps.map((s, i) => [s.id, i]));
		const activeStep = tour.steps[index];
		const activeWaveIdx =
			activeStep?.generated === 'plan-step' && activeStep.planStepId
				? waves.findIndex((w) => w.steps.some((s) => s.id === activeStep.planStepId))
				: activeStep?.generated === 'plan-ship'
					? waves.length
					: -1;

		const hasOverview = idxById.has(PLAN_OVERVIEW_STEP_ID);
		const hasShip = idxById.has(PLAN_SHIP_STEP_ID);
		const colStart = hasOverview ? 1 : 0;
		const totalCols = (hasOverview ? 1 : 0) + waves.length + (hasShip ? 1 : 0);

		const NODE_W = 40;
		const NODE_H = 22;
		const COL_GAP = 16;
		const ROW_GAP = 8;
		const PAD_X = 6;
		const PAD_Y = 8;

		const maxRows = Math.max(1, ...waves.map((w) => w.steps.length));
		const innerH = maxRows * NODE_H + Math.max(0, maxRows - 1) * ROW_GAP;
		const width = PAD_X * 2 + totalCols * NODE_W + Math.max(0, totalCols - 1) * COL_GAP;
		const height = PAD_Y * 2 + innerH;

		const colX = (c: number) => PAD_X + c * (NODE_W + COL_GAP);
		const rowY = (row: number, count: number) => {
			const groupH = count * NODE_H + Math.max(0, count - 1) * ROW_GAP;
			return PAD_Y + (innerH - groupH) / 2 + row * (NODE_H + ROW_GAP);
		};

		const stepOpenComments = (stepId: string): number => {
			let n = openCounts.get(`planStep:${stepId}`) ?? 0;
			const ps = steps.find((s) => s.id === stepId);
			if (ps) {
				for (const itemId of stepDiagramSpotlight(model, ps)) {
					n += (openCounts.get(`element:${itemId}`) ?? 0) + (openCounts.get(`relationship:${itemId}`) ?? 0);
				}
			}
			return n;
		};

		const nodes: DagNode[] = [];
		const nodeById = new Map<string, DagNode>();

		if (hasOverview) {
			const n: DagNode = {
				id: PLAN_OVERVIEW_STEP_ID,
				label: 'Intro',
				title: 'Implementation plan overview',
				tourIndex: idxById.get(PLAN_OVERVIEW_STEP_ID)!,
				col: 0,
				x: colX(0),
				y: rowY(0, 1),
				w: NODE_W,
				h: NODE_H,
				kind: 'overview',
				openComments: openCounts.get('model:plan') ?? 0
			};
			nodes.push(n);
			nodeById.set(n.id, n);
		}

		waves.forEach((w, wi) => {
			w.steps.forEach((ps, ri) => {
				const ti = idxById.get(ps.id);
				if (ti === undefined) return;
				const n: DagNode = {
					id: ps.id,
					label: ps.id,
					title: `Wave ${wi + 1}${w.steps.length > 1 ? ' (parallel)' : ''} · ${ps.id}: ${ps.title}`,
					tourIndex: ti,
					col: colStart + wi,
					x: colX(colStart + wi),
					y: rowY(ri, w.steps.length),
					w: NODE_W,
					h: NODE_H,
					kind: 'step',
					waveIdx: wi,
					openComments: stepOpenComments(ps.id)
				};
				nodes.push(n);
				nodeById.set(n.id, n);
			});
		});

		if (hasShip) {
			const shipCol = colStart + waves.length;
			const n: DagNode = {
				id: PLAN_SHIP_STEP_ID,
				label: 'Ship',
				title: 'Ship & verify readiness checklist',
				tourIndex: idxById.get(PLAN_SHIP_STEP_ID)!,
				col: shipCol,
				x: colX(shipCol),
				y: rowY(0, 1),
				w: NODE_W,
				h: NODE_H,
				kind: 'ship',
				openComments: 0
			};
			nodes.push(n);
			nodeById.set(n.id, n);
		}

		const curve = (a: DagNode, b: DagNode) => {
			const x1 = a.x + a.w;
			const y1 = a.y + a.h / 2;
			const x2 = b.x;
			const y2 = b.y + b.h / 2;
			const mx = (x1 + x2) / 2;
			return `M${x1} ${y1} C${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
		};

		const edges: DagEdge[] = [];
		const hasDepFrom = new Set<string>();

		// Real step dependency edges
		for (const ps of steps) {
			const to = nodeById.get(ps.id);
			if (!to) continue;
			for (const dep of ps.dependsOn ?? []) {
				const from = nodeById.get(dep);
				if (!from) continue;
				hasDepFrom.add(dep);
				const active = activeStep?.planStepId === ps.id || activeStep?.planStepId === dep;
				const done = activeWaveIdx > (to.waveIdx ?? 99);
				edges.push({ id: `${dep}->${ps.id}`, d: curve(from, to), active, done });
			}
		}

		// Overview → root steps (wave 0)
		const ov = nodeById.get(PLAN_OVERVIEW_STEP_ID);
		if (ov && waves[0]) {
			for (const ps of waves[0].steps) {
				const to = nodeById.get(ps.id);
				if (to) edges.push({ id: `ov->${ps.id}`, d: curve(ov, to), active: false, done: activeWaveIdx >= 0 });
			}
		}

		// Terminal steps (no dependents) → Ship
		const sh = nodeById.get(PLAN_SHIP_STEP_ID);
		if (sh) {
			for (const ps of steps) {
				if (hasDepFrom.has(ps.id)) continue;
				const from = nodeById.get(ps.id);
				if (from) edges.push({ id: `${ps.id}->ship`, d: curve(from, sh), active: activeStep?.generated === 'plan-ship', done: activeStep?.generated === 'plan-ship' });
			}
		}

		return { width, height, nodes, edges, activeWaveIdx };
	});

	function nodeState(n: DagNode): 'active' | 'done' | 'parallel' | 'upcoming' {
		if (n.tourIndex === index) return 'active';
		if (n.kind === 'overview') return index > 0 ? 'done' : 'upcoming';
		if (n.kind === 'ship') return 'upcoming';
		const wi = n.waveIdx ?? 0;
		if (layout.activeWaveIdx > wi) return 'done';
		if (layout.activeWaveIdx === wi) return 'parallel';
		return 'upcoming';
	}
</script>

<div class="dag-wrap" role="navigation" aria-label="Implementation plan waves">
	<svg
		class="dag-svg"
		viewBox="0 0 {layout.width} {layout.height}"
		width={layout.width}
		height={layout.height}
		preserveAspectRatio="xMidYMid meet"
	>
		<g class="dag-edges">
			{#each layout.edges as e (e.id)}
				<path d={e.d} class="dag-edge" class:active={e.active} class:done={e.done} fill="none" />
			{/each}
		</g>
		<g class="dag-nodes">
			{#each layout.nodes as n (n.id)}
				{@const st = nodeState(n)}
				<g
					class="dag-node {st}"
					role="button"
					tabindex="0"
					aria-label={n.title}
					aria-current={st === 'active' ? 'step' : undefined}
					onclick={() => ongoto(n.tourIndex)}
					onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && ongoto(n.tourIndex)}
					onpointerenter={() => n.kind === 'step' && onhoverstep?.(n.id)}
					onpointerleave={() => n.kind === 'step' && onhoverstep?.(undefined)}
				>
					<title>{n.title}{n.openComments > 0 ? ` (${n.openComments} open comment${n.openComments === 1 ? '' : 's'})` : ''}</title>
					{#if st === 'active'}
						<rect x={n.x - 2.5} y={n.y - 2.5} width={n.w + 5} height={n.h + 5} rx="7" class="active-ring" />
					{/if}
					<rect x={n.x} y={n.y} width={n.w} height={n.h} rx="5" class="box" />
					<text x={n.x + n.w / 2} y={n.y + n.h / 2 + 3.5} text-anchor="middle" class="lbl">{n.label}</text>
					{#if n.openComments > 0}
						<circle cx={n.x + n.w - 2} cy={n.y + 2} r="4" class="cmt-dot" />
					{/if}
				</g>
			{/each}
		</g>
	</svg>
</div>

<style>
	.dag-wrap {
		margin-top: 10px;
		padding: 6px 4px;
		background: #ffffff;
		border: 1px solid #cbd5e1;
		border-radius: 6px;
		overflow-x: auto;
		display: flex;
		justify-content: center;
	}
	.dag-svg {
		display: block;
		max-width: 100%;
		height: auto;
	}
	.dag-edge {
		stroke: #cbd5e1;
		stroke-width: 1.5;
	}
	.dag-edge.done {
		stroke: #6ee7b7;
	}
	.dag-edge.active {
		stroke: #0f766e;
		stroke-width: 2;
	}
	.dag-node {
		cursor: pointer;
		outline: none;
	}
	.dag-node .box {
		fill: #f8fafc;
		stroke: #cbd5e1;
		stroke-width: 1.3;
		transition: fill 120ms ease, stroke 120ms ease;
	}
	.dag-node .lbl {
		font-size: 10px;
		font-weight: 700;
		fill: #475569;
		pointer-events: none;
	}
	.dag-node:hover .box {
		stroke: #0f766e;
	}
	.dag-node.done .box {
		fill: #ecfdf5;
		stroke: #10b981;
	}
	.dag-node.done .lbl {
		fill: #047857;
	}
	.dag-node.parallel .box {
		fill: #eef2ff;
		stroke: #6366f1;
		stroke-dasharray: 3 2;
	}
	.dag-node.parallel .lbl {
		fill: #4338ca;
	}
	.dag-node.active .box {
		fill: #0f766e;
		stroke: #0f766e;
	}
	.dag-node.active .lbl {
		fill: #ffffff;
	}
	.active-ring {
		fill: none;
		stroke: #0f766e;
		stroke-opacity: 0.25;
		stroke-width: 2.5;
	}
	.cmt-dot {
		fill: #f59e0b;
		stroke: #ffffff;
		stroke-width: 1.5;
	}
</style>
