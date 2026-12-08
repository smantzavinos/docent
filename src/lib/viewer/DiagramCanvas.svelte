<script lang="ts">
	import type { Diagram } from '../render/diagram.js';
	import DiagramEdge from './DiagramEdge.svelte';
	import DiagramNode from './DiagramNode.svelte';
	import { opacityFor, type Emphasis } from './state.js';
	import { fitCamera, fitRectCamera, panCamera, tweenCamera, zoomCamera, type Camera, type Size } from './camera.js';
	import { dragMove, grab, release, type Drag } from './gesture.js';
	import type { Rect } from '../layout/types.js';
	import { BADGE_R, edgePathD, pathMarks, pointAt, TOUR, viewerBadgeScale } from '../render/tour.js';
	import type { PlaybackFrame, VisitedEdgeBadge } from './sequence-player.js';

	export interface FlowOverlay {
		activeFrame?: PlaybackFrame;
		visitedEdgeIds: string[];
		visitedBadges: VisitedEdgeBadge[];
		progress: number;
		reducedMotion: boolean;
		/** Optional node/frame id hovered in the floating sequence window. */
		crossHighlightId?: string;
	}

	export interface PlanOverlay {
		/** Diagram ids built in the active step. */
		currentIds: Set<string>;
		/** Active step label (e.g. "S2"). */
		currentLabel?: string;
		/** Diagram ids already built in earlier waves (id → step id). */
		priorByItem: Map<string, string>;
		/** Diagram ids built by parallel sibling steps in the same wave (id → step id). */
		parallelByItem: Map<string, string>;
		showCumulative: boolean;
		showParallel: boolean;
		/** Hover-highlighted diagram ids from hovering a test, dependency, or DAG node. */
		hoverIds?: Set<string>;
		/** Closing Ship & verify slide: all built items shown at full clarity with ✓ badges. */
		allBuilt?: boolean;
	}

	let {
		diagram,
		emphasis,
		selected,
		path = [],
		flowOverlay,
		planOverlay,
		openCommentCounts,
		zoom = $bindable(1),
		stage,
		onhover,
		onselect,
		onusercamera
	}: {
		diagram: Diagram;
		emphasis: Map<string, Emphasis>;
		selected?: string;
		/** Tour path: ordered relationship ids, drawn with a glow and numbered badges. */
		path?: string[];
		/** Active sequence animation overlay on the C4 diagram. */
		flowOverlay?: FlowOverlay;
		/** Active Plan Tour cumulative / parallel / hover overlay on the C4 diagram. */
		planOverlay?: PlanOverlay;
		/** Open review comment counts keyed by `element:<id>` / `relationship:<id>`. */
		openCommentCounts?: Map<string, number>;
		zoom?: number;
		/**
		 * The part of the viewport that no floating panel covers (the compact layout), sharing its top-left
		 * corner. Fit, the zoom buttons and tour steps frame this; given, it replaces the whole viewport.
		 */
		stage?: HTMLElement;
		/** The reader moved the camera themselves: a drag, a pinch, the wheel, a zoom button. */
		onusercamera?: () => void;
		onhover: (id: string | undefined) => void;
		onselect: (id: string | undefined) => void;
	} = $props();

	const PAD = 24;
	const vw = $derived(diagram.width + PAD * 2);
	const vh = $derived(diagram.height + PAD * 2);
	let viewport: HTMLDivElement | undefined = $state();
	let offset = $state({ x: 0, y: 0 });
	const camera = $derived({ ...offset, zoom });
	const sizeOf = (el: HTMLElement): Size => ({ width: el.clientWidth, height: el.clientHeight });

	function setCamera(next: Camera) {
		offset = { x: next.x, y: next.y };
		zoom = next.zoom;
	}

	let anim = 0;
	function stopAnim() {
		if (anim) cancelAnimationFrame(anim);
		anim = 0;
	}
	/** Glide to a camera (instant when the reader prefers reduced motion). */
	function animateTo(target: Camera, ms = 520) {
		stopAnim();
		const reduce = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
		if (reduce || ms <= 0) return setCamera(target);
		const from = camera;
		const t0 = performance.now();
		const tick = (now: number) => {
			const t = Math.min(1, (now - t0) / ms);
			setCamera(tweenCamera(from, target, t));
			anim = t < 1 ? requestAnimationFrame(tick) : 0;
		};
		anim = requestAnimationFrame(tick);
	}

	/** Frame a diagram-space rect (or the whole diagram), animated. Used by tours. */
	export function focusOn(rect: Rect | undefined, animate = true) {
		if (!viewport) return;
		endDrag();
		const port = sizeOf(stage ?? viewport);
		// a phone screen has little to spare: keep less of it free around a step
		const margin = stage ? Math.max(24, Math.min(56, Math.round(port.width / 12))) : 56;
		const target = rect
			? fitRectCamera(port, { x: rect.x + PAD, y: rect.y + PAD, width: rect.width, height: rect.height }, margin, 1.25)
			: fitCamera(port, { width: vw, height: vh });
		if (animate) animateTo(target);
		else setCamera(target);
	}

	/**
	 * Pan-only follow: ensures `rect` is inside the visible safe area above FlowPlayer
	 * without EVER changing the user's zoom. If `rect` is wider/taller than the viewport
	 * at the current zoom, centers on `anchor` (e.g. destination card) or `rect` center.
	 */
	export function ensureVisible(rect: Rect | undefined, animate = true, anchor?: Rect) {
		if (!viewport || !rect) return;
		endDrag();
		const port = sizeOf(stage ?? viewport);
		const padX = 56;
		const padTop = 48;
		const padBottom = 152; // leave room for bottom-docked FlowPlayer
		const sx1 = (rect.x + PAD) * zoom + offset.x;
		const sy1 = (rect.y + PAD) * zoom + offset.y;
		const sx2 = (rect.x + rect.width + PAD) * zoom + offset.x;
		const sy2 = (rect.y + rect.height + PAD) * zoom + offset.y;
		if (sx1 >= padX && sy1 >= padTop && sx2 <= port.width - padX && sy2 <= port.height - padBottom) {
			return;
		}
		const availW = Math.max(120, port.width - padX * 2);
		const availH = Math.max(120, port.height - padTop - padBottom);
		const focus =
			rect.width * zoom <= availW && rect.height * zoom <= availH
				? rect
				: (anchor ?? rect);
		const target: Camera = {
			zoom,
			x: port.width / 2 - (focus.x + focus.width / 2 + PAD) * zoom,
			y: (port.height - padBottom + padTop) / 2 - (focus.y + focus.height / 2 + PAD) * zoom
		};
		if (animate) animateTo(target, 380);
		else setCamera(target);
	}

	export function fit() {
		if (!viewport) return;
		stopAnim();
		endDrag();
		setCamera(fitCamera(sizeOf(stage ?? viewport), { width: vw, height: vh }));
	}

	export function zoomBy(factor: number, cx?: number, cy?: number) {
		if (!viewport) return;
		stopAnim();
		endDrag();
		// a button zooms about the middle of what is visible; the wheel about the cursor
		const about = cx === undefined && stage ? stage : viewport;
		setCamera(zoomCamera(camera, factor, {
			x: cx ?? about.clientWidth / 2,
			y: cy ?? about.clientHeight / 2
		}));
		onusercamera?.();
	}

	// One pointer pans, two pinch (gesture.ts). Each is captured by the element it went down on, so a
	// genuine card/connector tap still reaches it, and the click after a pan or a pinch is not a selection.
	let drag: Drag | undefined = $state();
	const captured = new Map<number, Element>();
	let suppressClick = false;
	function releaseCapture(id: number) {
		const target = captured.get(id);
		captured.delete(id);
		if (target?.hasPointerCapture(id)) target.releasePointerCapture(id);
	}
	function down(e: PointerEvent) {
		// a second mouse button, or a third finger, is not part of the gesture
		if (e.button !== 0 || drag?.pointers.length === 2) return;
		stopAnim();
		suppressClick = false;
		const wasMoved = drag?.moved ?? false;
		const target = e.target as Element;
		drag = grab(drag, { id: e.pointerId, x: e.clientX, y: e.clientY }, camera);
		captured.set(e.pointerId, target);
		target.setPointerCapture(e.pointerId);
		// a pinch is not a look at the card under the first finger
		if (!wasMoved && drag.moved) onhover(undefined);
	}
	function move(e: PointerEvent) {
		if (!drag) return;
		const next = dragMove(drag, e.pointerId, e.clientX, e.clientY);
		if (!next) return;
		if (next.started) onhover(undefined);
		drag = next.drag;
		if (next.camera) {
			setCamera(next.camera);
			onusercamera?.();
		}
	}
	function up(e: PointerEvent) {
		if (!drag) return;
		// taken away (cancelled, or its capture lost) while it is part of the gesture: the gesture ends,
		// and cannot select
		if (e.type !== 'pointerup') {
			if (drag.pointers.some((p) => p.id === e.pointerId)) endDrag();
			return;
		}
		const next = release(drag, e.pointerId, camera);
		releaseCapture(e.pointerId);
		// set once a pan or a pinch begins, so no finger of it can select as it lifts
		suppressClick = next.moved;
		drag = next.drag;
	}
	/** End the gesture as if nothing was tapped. */
	function endDrag() {
		if (!drag) return;
		suppressClick = true;
		const ids = drag.pointers.map((p) => p.id);
		if (drag.away) ids.push(drag.away.id);
		drag = undefined;
		ids.forEach(releaseCapture);
	}

	$effect(() => {
		const el = viewport;
		if (!el) return;
		// All wheel navigation updates the camera; there are no document scroll limits.
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			const unitX = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
			const unitY = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
			if (e.ctrlKey || e.metaKey) {
				const box = el.getBoundingClientRect();
				zoomBy(Math.exp(-e.deltaY * unitY * 0.0015), e.clientX - box.left, e.clientY - box.top);
			} else {
				endDrag();
				setCamera(panCamera(camera, -e.deltaX * unitX, -e.deltaY * unitY));
				onusercamera?.();
			}
		};
		// Run before item click handlers so a completed pan never changes selection.
		const onClick = (e: MouseEvent) => {
			if (suppressClick && e.detail > 0) {
				suppressClick = false;
				e.preventDefault();
				e.stopImmediatePropagation();
				return;
			}
			if (!(e.target as Element).closest('.node, .edge, .label')) onselect(undefined);
		};
		const onBlur = () => endDrag();
		el.addEventListener('wheel', onWheel, { passive: false });
		el.addEventListener('click', onClick, { capture: true });
		window.addEventListener('blur', onBlur);
		return () => {
			endDrag();
			el.removeEventListener('wheel', onWheel);
			el.removeEventListener('click', onClick, { capture: true });
			window.removeEventListener('blur', onBlur);
		};
	});
	const em = (id: string): Emphasis => emphasis.get(id) ?? 'normal';
	const edgeById = $derived(new Map(diagram.edges.map((e) => [e.id, e])));
	const rectById = $derived.by(() => {
		const m = new Map<string, Rect>();
		for (const f of diagram.frames) m.set(f.id, f.rect);
		for (const n of diagram.nodes) m.set(n.id, n.rect);
		return m;
	});
	// badges keep a readable on-screen size when zoomed out; placement uses a coarse scale step so it
	// does not shuffle during a camera glide
	const badgeScale = $derived(viewerBadgeScale(zoom));
	const placeScale = $derived(Math.round(badgeScale * 2) / 2);
	const marks = $derived(path.length ? pathMarks(diagram, path, placeScale) : []);
	// restart the draw-on animation whenever the path changes
	const pathKey = $derived(path.join('|'));
	const activeHopEndpoints = $derived.by(() => {
		const out: { id: string; role: 'from' | 'to'; rect: Rect }[] = [];
		const seen = new Set<string>();
		for (const h of flowOverlay?.activeFrame?.hops ?? []) {
			if (h.fromId && rectById.has(h.fromId) && !seen.has(`from:${h.fromId}`)) {
				seen.add(`from:${h.fromId}`);
				out.push({ id: h.fromId, role: 'from', rect: rectById.get(h.fromId)! });
			}
			if (h.toId && rectById.has(h.toId) && !seen.has(`to:${h.toId}`)) {
				seen.add(`to:${h.toId}`);
				out.push({ id: h.toId, role: 'to', rect: rectById.get(h.toId)! });
			}
		}
		for (const t of flowOverlay?.activeFrame?.note?.targets ?? []) {
			if (rectById.has(t) && !seen.has(`note:${t}`)) {
				seen.add(`note:${t}`);
				out.push({ id: t, role: 'to', rect: rectById.get(t)! });
			}
		}
		return out;
	});
	const polylineD = (pts: { x: number; y: number }[]) =>
		pts.map((p, i) => `${i ? 'L' : 'M'}${Math.round(p.x * 100) / 100} ${Math.round(p.y * 100) / 100}`).join(' ');
	/** Local polyline direction in degrees at normalized position `t`. */
	const angleAt = (pts: { x: number; y: number }[], t: number): number => {
		const eps = 0.025;
		const a = pointAt(pts, Math.max(0, t - eps));
		const b = pointAt(pts, Math.min(1, t + eps));
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		if (Math.hypot(dx, dy) < 0.001) return 0;
		return (Math.atan2(dy, dx) * 180) / Math.PI;
	};
	/** Sampled comet trail behind the moving packet along a polyline. */
	const trailD = (pts: { x: number; y: number }[], t0: number, t1: number): string => {
		const samples: { x: number; y: number }[] = [];
		const steps = 10;
		for (let i = 0; i <= steps; i++) {
			samples.push(pointAt(pts, t0 + ((t1 - t0) * i) / steps));
		}
		return polylineD(samples);
	};
	const crossRect = $derived(flowOverlay?.crossHighlightId ? rectById.get(flowOverlay.crossHighlightId) : undefined);
	const activeEdgeIds = $derived(new Set((flowOverlay?.activeFrame?.hops ?? []).map((h) => h.edgeId).filter((id): id is string => !!id)));

	const effectiveOpacity = (id: string): number => {
		const po = planOverlay;
		if (!po) return opacityFor(em(id));
		if (po.hoverIds?.size) {
			if (po.hoverIds.has(id)) return 1;
			if (po.currentIds.has(id)) return 0.72;
			if (po.showCumulative && po.priorByItem.has(id)) return 0.35;
			return 0.14;
		}
		if (po.allBuilt) {
			return po.priorByItem.has(id) ? 1 : 0.42;
		}
		if (po.currentIds.has(id)) return 1;
		if (po.showCumulative && po.priorByItem.has(id)) return 0.68;
		if (po.showParallel && po.parallelByItem.has(id)) return 0.62;
		return opacityFor(em(id));
	};
	const planBadgeScale = $derived(Math.min(1.35, badgeScale));
</script>

<div
	class="viewport"
	class:panning={drag?.moved}
	bind:this={viewport}
	onpointerdown={down}
	onpointermove={move}
	onpointerup={up}
	onpointercancel={up}
	onlostpointercapture={up}
	role="presentation"
>
	<svg
		xmlns="http://www.w3.org/2000/svg"
		width={vw}
		height={vh}
		viewBox="{-PAD} {-PAD} {vw} {vh}"
		style:transform={`translate(${offset.x}px, ${offset.y}px) scale(${zoom})`}
		font-family="'Noto Sans', 'Helvetica Neue', Arial, sans-serif"
		role="img"
		aria-label={diagram.scene.view.title}
	>
		<defs>{@html diagram.defs}</defs>
		<rect x={-PAD} y={-PAD} width={vw} height={vh} fill="#ffffff" />
		<g class="frames">
			{#each diagram.frames as f (f.id)}
				<g data-id={f.id}>{@html f.svg}</g>
			{/each}
		</g>
		{#key pathKey}
			<g class="path-glow" pointer-events="none">
				{#each path as id, i (i)}
					{@const e = edgeById.get(id)}
					{#if e}
						<path d={edgePathD(e)} pathLength="1" style:animation-delay="{i * 260}ms" fill="none" stroke={TOUR} stroke-opacity="0.3" stroke-width="9" stroke-linejoin="round" stroke-linecap="round" />
					{/if}
				{/each}
			</g>
		{/key}
		<g class="edges">
			{#each diagram.edges as e (e.id)}
				<DiagramEdge
					edge={e}
					emphasis={em(e.id)}
					opacityOverride={planOverlay ? effectiveOpacity(e.id) : undefined}
					selected={selected === e.id}
					commentCount={openCommentCounts?.get(`relationship:${e.id}`) ?? 0}
					{onhover}
					{onselect}
				/>
			{/each}
		</g>
		<g class="nodes">
			{#each diagram.nodes as n (n.id)}
				<DiagramNode
					item={n}
					emphasis={em(n.id)}
					opacityOverride={planOverlay ? effectiveOpacity(n.id) : undefined}
					selected={selected === n.id}
					commentCount={openCommentCounts?.get(`element:${n.id}`) ?? 0}
					{onhover}
					{onselect}
				/>
			{/each}
		</g>
		<g class="labels">
			{#each diagram.edges as e (e.id)}
				{#if e.label}
					<g
						class="label"
						style:opacity={effectiveOpacity(e.id)}
						role="button"
						tabindex="-1"
						onpointerenter={() => onhover(e.id)}
						onpointerleave={() => onhover(undefined)}
						onclick={(ev) => {
							ev.stopPropagation();
							onselect(e.id);
						}}
						onkeydown={(ev) => ev.key === 'Enter' && onselect(e.id)}
					>
						{@html e.label.svg}
					</g>
				{/if}
			{/each}
		</g>
		<g class="discs" pointer-events="none">
			{#each diagram.discs as d (d.on)}
				<g style:opacity={effectiveOpacity(d.on)}>{@html d.svg}</g>
			{/each}
		</g>
		{#key pathKey}
			<g class="path-badges" pointer-events="none">
				{#each marks as m (m.n)}
					<g transform="translate({m.x} {m.y}) scale({badgeScale})">
						<g class="badge" style:animation-delay="{(m.n - 1) * 260 + 180}ms">
							<circle r={BADGE_R} fill={TOUR} stroke="#fff" stroke-width="2.5" />
							<text y="4" text-anchor="middle" font-size="11.5" font-weight="700" fill="#fff">{m.n}</text>
						</g>
					</g>
				{/each}
			</g>
		{/key}

		{#if planOverlay}
			<g class="plan-overlay" pointer-events="none">
				<!-- Earlier waves (already built): soft emerald edge glow + ✓ step pills on nodes -->
				{#if planOverlay.showCumulative || planOverlay.allBuilt}
					{#each diagram.edges as e (e.id)}
						{#if planOverlay.priorByItem.has(e.id)}
							<path d={edgePathD(e)} fill="none" stroke="#10b981" stroke-opacity="0.24" stroke-width="6" stroke-linejoin="round" stroke-linecap="round" />
						{/if}
					{/each}
					{#each diagram.nodes as n (n.id)}
						{@const priorStep = planOverlay.priorByItem.get(n.id)}
						{#if priorStep}
							{@const r = n.rect}
							{@const lbl = `✓ ${priorStep}`}
							{@const pw = Math.max(28, lbl.length * 6.2 + 10)}
							<rect x={r.x - 3} y={r.y - 3} width={r.width + 6} height={r.height + 6} rx="6" fill="none" stroke="#10b981" stroke-opacity="0.65" stroke-width="1.8" />
							<g transform={`translate(${r.x + 2}, ${r.y - 4}) scale(${planBadgeScale})`}>
								<rect x="0" y="-9" width={pw} height="17" rx="8.5" fill="#ecfdf5" stroke="#10b981" stroke-width="1.3" />
								<text x={pw / 2} y="3" text-anchor="middle" font-size="9.5" font-weight="700" fill="#047857">{lbl}</text>
							</g>
						{/if}
					{/each}
				{/if}

				<!-- Parallel sibling steps in the same wave: dashed indigo outline + ∥ step pills -->
				{#if planOverlay.showParallel && !planOverlay.allBuilt}
					{#each diagram.edges as e (e.id)}
						{#if planOverlay.parallelByItem.has(e.id)}
							<path d={edgePathD(e)} fill="none" stroke="#6366f1" stroke-opacity="0.34" stroke-width="6" stroke-dasharray="7 5" stroke-linejoin="round" stroke-linecap="round" />
						{/if}
					{/each}
					{#each diagram.nodes as n (n.id)}
						{@const parStep = planOverlay.parallelByItem.get(n.id)}
						{#if parStep}
							{@const r = n.rect}
							{@const lbl = `∥ ${parStep}`}
							{@const pw = Math.max(28, lbl.length * 6.2 + 10)}
							<rect x={r.x - 3.5} y={r.y - 3.5} width={r.width + 7} height={r.height + 7} rx="6" fill="none" stroke="#6366f1" stroke-dasharray="5 3" stroke-width="2" />
							<g transform={`translate(${r.x + 2}, ${r.y - 4}) scale(${planBadgeScale})`}>
								<rect x="0" y="-9" width={pw} height="17" rx="8.5" fill="#eef2ff" stroke="#6366f1" stroke-width="1.3" />
								<text x={pw / 2} y="3" text-anchor="middle" font-size="9.5" font-weight="700" fill="#4338ca">{lbl}</text>
							</g>
						{/if}
					{/each}
				{/if}

				<!-- Current step (building now): crisp teal edge glow + teal node halo & pill -->
				{#if planOverlay.currentIds.size && !planOverlay.allBuilt}
					{#each diagram.edges as e (e.id)}
						{#if planOverlay.currentIds.has(e.id)}
							<path d={edgePathD(e)} fill="none" stroke="#0f766e" stroke-opacity="0.28" stroke-width="7" stroke-linejoin="round" stroke-linecap="round" />
						{/if}
					{/each}
					{#each diagram.nodes as n (n.id)}
						{#if planOverlay.currentIds.has(n.id)}
							{@const r = n.rect}
							{@const lbl = planOverlay.currentLabel ?? 'Now'}
							{@const pw = Math.max(24, lbl.length * 6.5 + 10)}
							<rect x={r.x - 4} y={r.y - 4} width={r.width + 8} height={r.height + 8} rx="6" fill="none" stroke="#0f766e" stroke-width="2.4" />
							<g transform={`translate(${r.x + 2}, ${r.y - 4}) scale(${planBadgeScale})`}>
								<rect x="0" y="-9" width={pw} height="17" rx="8.5" fill="#0f766e" stroke="#ffffff" stroke-width="1.3" />
								<text x={pw / 2} y="3" text-anchor="middle" font-size="9.5" font-weight="700" fill="#ffffff">{lbl}</text>
							</g>
						{/if}
					{/each}
				{/if}

				<!-- Hover preview from TourCard (hovering a test, dependency, or mini-DAG node) -->
				{#if planOverlay.hoverIds?.size}
					{#each diagram.edges as e (e.id)}
						{#if planOverlay.hoverIds.has(e.id)}
							<path d={edgePathD(e)} fill="none" stroke="#2563eb" stroke-opacity="0.45" stroke-width="9" stroke-linejoin="round" stroke-linecap="round" />
						{/if}
					{/each}
					{#each diagram.nodes as n (n.id)}
						{#if planOverlay.hoverIds.has(n.id)}
							{@const r = n.rect}
							<rect x={r.x - 6} y={r.y - 6} width={r.width + 12} height={r.height + 12} rx="7" fill="none" stroke="#2563eb" stroke-width="3" />
						{/if}
					{/each}
				{/if}
			</g>
		{/if}

		{#if flowOverlay}
			<g class="flow-overlay" pointer-events="none">
				<!-- Visited edges breadcrumb trail -->
				{#each flowOverlay.visitedEdgeIds as eid (eid)}
					{@const e = edgeById.get(eid)}
					{#if e}
						<path
							d={edgePathD(e)}
							fill="none"
							stroke={TOUR}
							stroke-opacity="0.18"
							stroke-width="7"
							stroke-linejoin="round"
							stroke-linecap="round"
						/>
					{/if}
				{/each}

				<!-- Visited step number badges (grouped when an edge is traversed multiple times) -->
				{#each flowOverlay.visitedBadges as badge (badge.edgeId)}
					{@const e = edgeById.get(badge.edgeId)}
					{#if e && e.points.length >= 2 && !activeEdgeIds.has(badge.edgeId)}
						{@const mp = pointAt(e.points, 0.5)}
						{@const lbl = badge.steps.join(',')}
						{@const bw = Math.max(20, lbl.length * 6.5 + 10)}
						<g transform="translate({mp.x} {mp.y}) scale({Math.min(1.4, badgeScale)})">
							<rect x={-bw / 2} y="-10" width={bw} height="20" rx="10" fill="#ffffff" stroke={TOUR} stroke-width="1.6" />
							<text y="3.5" text-anchor="middle" font-size="10" font-weight="700" fill={TOUR}>{lbl}</text>
						</g>
					{/if}
				{/each}

				<!-- Cross-hover highlight from floating sequence diagram -->
				{#if crossRect}
					<rect
						x={crossRect.x - 8}
						y={crossRect.y - 8}
						width={crossRect.width + 16}
						height={crossRect.height + 16}
						rx="8"
						fill={TOUR}
						fill-opacity="0.08"
						stroke={TOUR}
						stroke-width="2.5"
						stroke-dasharray="6 3"
					/>
				{/if}

				<!-- Active endpoint highlight rings + arrival pulse -->
				{#each activeHopEndpoints as ep (ep.role + ':' + ep.id)}
					{@const arrival = !flowOverlay.reducedMotion && ep.role === 'to' && flowOverlay.progress >= 0.78 ? (flowOverlay.progress - 0.78) / 0.22 : 0}
					{#if arrival > 0}
						{@const spread = 6 + arrival * 14}
						<rect
							x={ep.rect.x - spread}
							y={ep.rect.y - spread}
							width={ep.rect.width + spread * 2}
							height={ep.rect.height + spread * 2}
							rx={6 + arrival * 6}
							fill="none"
							stroke={TOUR}
							stroke-width={2.6 - arrival * 1.4}
							stroke-opacity={(1 - arrival) * 0.65}
						/>
					{/if}
					<rect
						x={ep.rect.x - 5}
						y={ep.rect.y - 5}
						width={ep.rect.width + 10}
						height={ep.rect.height + 10}
						rx="6"
						fill="none"
						stroke={TOUR}
						stroke-width={ep.role === 'to' ? 2.8 : 2}
						stroke-dasharray={ep.role === 'from' ? '5 3' : undefined}
						stroke-opacity="0.85"
					/>
				{/each}

				<!-- Active hop paths, directional comet packet, off-view anchors and label pill -->
				{#each flowOverlay.activeFrame?.hops ?? [] as hop (hop.key)}
					{#if hop.points.length >= 2}
						{@const dStr = polylineD(hop.points)}
						{@const mid = pointAt(hop.points, 0.5)}
						{@const prog = flowOverlay.reducedMotion ? 0.5 : flowOverlay.progress}
						{@const pkt = pointAt(hop.points, prog)}
						{@const deg = angleAt(hop.points, prog)}
						{@const pillText = hop.resolved.data ? `${hop.resolved.label} · ${hop.resolved.data}` : hop.resolved.label}
						{@const trimmed = pillText.length > 44 ? pillText.slice(0, 43) + '…' : pillText}
						{@const pillW = Math.max(64, trimmed.length * 6.4 + 16)}
						<path
							d={dStr}
							fill="none"
							stroke={TOUR}
							stroke-opacity="0.24"
							stroke-width="10"
							stroke-linejoin="round"
							stroke-linecap="round"
						/>
						<path
							d={dStr}
							fill="none"
							stroke={TOUR}
							stroke-width="2.6"
							stroke-dasharray={hop.resolved.style === 'return' || hop.synthetic ? '6 4' : undefined}
							stroke-linejoin="round"
							stroke-linecap="round"
						/>
						{#if hop.offView}
							{@const aw = Math.max(54, hop.offView.label.length * 6.8 + 16)}
							<g transform="translate({hop.offView.anchor.x} {hop.offView.anchor.y})">
								<rect x={-aw / 2} y="-12" width={aw} height="24" rx="12" fill="#0f172a" />
								<text y="4" text-anchor="middle" font-size="11" font-weight="600" fill="#ffffff">{hop.offView.label}</text>
							</g>
						{/if}
						{#if !flowOverlay.reducedMotion}
							{#if prog > 0.03}
								<path
									d={trailD(hop.points, Math.max(0, prog - 0.18), prog)}
									fill="none"
									stroke={TOUR}
									stroke-opacity="0.6"
									stroke-width="5.5"
									stroke-linecap="round"
								/>
							{/if}
							<g transform="translate({pkt.x} {pkt.y}) rotate({deg}) scale({Math.min(1.6, badgeScale)})">
								<circle r="9.5" fill={TOUR} fill-opacity="0.22" />
								<path d="M-6,-5.5 L7.5,0 L-6,5.5 L-3,0 Z" fill={TOUR} stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round" />
							</g>
						{:else}
							<g transform="translate({pkt.x} {pkt.y}) rotate({deg}) scale({Math.min(1.4, badgeScale)})">
								<path d="M-5,-4.5 L6.5,0 L-5,4.5 L-2.5,0 Z" fill={TOUR} stroke="#ffffff" stroke-width="1.4" stroke-linejoin="round" />
							</g>
						{/if}
						{#if trimmed}
							<g transform="translate({mid.x} {mid.y - 18}) scale({Math.min(1.4, badgeScale)})">
								<rect x={-pillW / 2} y="-11" width={pillW} height="22" rx="4" fill="#0f172a" fill-opacity="0.92" />
								<text y="3.5" text-anchor="middle" font-size="10.5" font-weight="600" fill="#ffffff">{trimmed}</text>
							</g>
						{/if}
					{/if}
				{/each}
			</g>
		{/if}
	</svg>
</div>

<style>
	.viewport {
		position: absolute;
		inset: 0;
		overflow: hidden;
		background: #f8fafc;
		cursor: grab;
		touch-action: none;
		user-select: none;
	}
	.viewport.panning,
	.viewport.panning :global(*) {
		cursor: grabbing;
	}
	svg {
		display: block;
		transform-origin: 0 0;
		background: #fff;
	}
	.path-glow path {
		stroke-dasharray: 1;
		stroke-dashoffset: 1;
		animation: draw 420ms ease-out forwards;
	}
	.path-badges .badge {
		opacity: 0;
		animation: pop 220ms ease-out forwards;
	}
	@keyframes draw {
		to {
			stroke-dashoffset: 0;
		}
	}
	@keyframes pop {
		from {
			opacity: 0;
			transform: scale(0.6);
		}
		to {
			opacity: 1;
			transform: scale(1);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.path-glow path {
			animation: none;
			stroke-dashoffset: 0;
		}
		.path-badges .badge {
			animation: none;
			opacity: 1;
		}
	}
	.label {
		cursor: pointer;
		transition: opacity 120ms ease;
		outline: none;
	}
</style>
