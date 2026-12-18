<script lang="ts">
	import type { SequenceBranchPath, SequenceDiagram } from '../render/sequence.js';
	import { fitCamera, fitRectCamera, panCamera, tweenCamera, zoomCamera, type Camera, type Size } from './camera.js';
	import { dragMove, grab, release, type Drag } from './gesture.js';
	import type { Rect } from '../layout/types.js';
	import { TOUR } from '../render/tour.js';

	let {
		diagram,
		highlight = [],
		selected,
		activeKeys = [],
		branchChoices,
		crossHighlightElementId,
		fitMode = 'contain',
		zoom = $bindable(1),
		stage,
		onselect,
		onhoverparticipant,
		onbranch,
		ontogglecollapse,
		onusercamera
	}: {
		diagram: SequenceDiagram;
		highlight?: string[];
		/** Selected participant element id, message key, or internal summary key. */
		selected?: string;
		/** Active playback message key(s) synced with C4 FlowPlayer. */
		activeKeys?: string[];
		/** Active `alt` branch selections; messages in other branches dim cleanly. */
		branchChoices?: Record<string, number>;
		/** Element id hovered or selected in the companion C4 diagram. */
		crossHighlightElementId?: string;
		/** 'contain' fits the entire diagram; 'width' fits horizontally for tall floating windows. */
		fitMode?: 'contain' | 'width';
		zoom?: number;
		stage?: HTMLElement;
		onselect: (id: string | undefined) => void;
		onhoverparticipant?: (id: string | undefined) => void;
		onbranch?: (blockKey: string, branchIndex: number) => void;
		ontogglecollapse?: (containerId: string) => void;
		onusercamera?: () => void;
	} = $props();

	const PAD = 24;
	const vw = $derived(diagram.width + PAD * 2);
	const vh = $derived(diagram.height + PAD * 2);
	let viewport: HTMLDivElement | undefined = $state();
	let offset = $state({ x: 0, y: 0 });
	let hovered: string | undefined = $state();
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
	function animateTo(target: Camera, ms = 360) {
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

	export function focusOn(rect: Rect | undefined, animate = true) {
		if (!viewport) return;
		endDrag();
		const port = sizeOf(stage ?? viewport);
		const margin = stage ? Math.max(24, Math.min(56, Math.round(port.width / 12))) : 56;
		const target = rect
			? fitRectCamera(port, { x: rect.x + PAD, y: rect.y + PAD, width: rect.width, height: rect.height }, margin, 1.25)
			: fitCamera(port, { width: vw, height: vh });
		if (animate) animateTo(target);
		else setCamera(target);
	}

	/** Smoothly scroll/pan so a message row is comfortably visible without changing zoom. */
	export function ensureMessageVisible(key: string, animate = true) {
		if (!viewport) return;
		const m = diagram.messages.find((x) => x.key === key);
		if (!m) return;
		const port = sizeOf(stage ?? viewport);
		if (port.width <= 0 || port.height <= 0) return;
		const topScreen = (m.rect.y + PAD) * zoom + offset.y;
		const botScreen = (m.rect.y + m.rect.height + PAD) * zoom + offset.y;
		const padY = Math.min(56, port.height * 0.2);
		if (topScreen >= padY && botScreen <= port.height - padY) return;
		const targetY = Math.min(16, port.height * 0.45 - (m.rect.y + m.rect.height / 2 + PAD) * zoom);
		const target: Camera = { x: offset.x, y: targetY, zoom };
		if (animate) animateTo(target, 280);
		else setCamera(target);
	}

	export function fit() {
		if (!viewport) return;
		stopAnim();
		endDrag();
		const port = sizeOf(stage ?? viewport);
		if (fitMode === 'width' && port.width > 0 && port.height > 0) {
			const pad = 12;
			const z = Math.min(1, Math.max(0.35, (port.width - pad * 2) / vw));
			const x = Math.round((port.width - vw * z) / 2);
			const y = vh * z <= port.height ? Math.round((port.height - vh * z) / 2) : pad;
			setCamera({ x, y, zoom: z });
			return;
		}
		setCamera(fitCamera(port, { width: vw, height: vh }));
	}

	/** Smoothly glide to fit the whole sequence diagram (used by collapse/expand actions). */
	export function glideToFit(ms = 280) {
		if (!viewport) return;
		endDrag();
		const port = sizeOf(stage ?? viewport);
		if (fitMode === 'width' && port.width > 0 && port.height > 0) {
			const pad = 12;
			const z = Math.min(1, Math.max(0.35, (port.width - pad * 2) / vw));
			const x = Math.round((port.width - vw * z) / 2);
			const y = vh * z <= port.height ? Math.round((port.height - vh * z) / 2) : pad;
			animateTo({ x, y, zoom: z }, ms);
			return;
		}
		animateTo(fitCamera(port, { width: vw, height: vh }), ms);
	}

	export function zoomBy(factor: number, cx?: number, cy?: number) {
		if (!viewport) return;
		stopAnim();
		endDrag();
		const about = cx === undefined && stage ? stage : viewport;
		setCamera(
			zoomCamera(camera, factor, {
				x: cx ?? about.clientWidth / 2,
				y: cy ?? about.clientHeight / 2
			})
		);
		onusercamera?.();
	}

	let drag: Drag | undefined = $state();
	const captured = new Map<number, Element>();
	let suppressClick = false;
	function releaseCapture(id: number) {
		const target = captured.get(id);
		captured.delete(id);
		if (target?.hasPointerCapture(id)) target.releasePointerCapture(id);
	}
	function down(e: PointerEvent) {
		if (e.button !== 0 || drag?.pointers.length === 2) return;
		stopAnim();
		suppressClick = false;
		const target = e.target as Element;
		drag = grab(drag, { id: e.pointerId, x: e.clientX, y: e.clientY }, camera);
		captured.set(e.pointerId, target);
		target.setPointerCapture(e.pointerId);
	}
	function move(e: PointerEvent) {
		if (!drag) return;
		const next = dragMove(drag, e.pointerId, e.clientX, e.clientY);
		if (!next) return;
		drag = next.drag;
		if (next.camera) {
			setCamera(next.camera);
			onusercamera?.();
		}
	}
	function up(e: PointerEvent) {
		if (!drag) return;
		if (e.type !== 'pointerup') {
			if (drag.pointers.some((p) => p.id === e.pointerId)) endDrag();
			return;
		}
		const next = release(drag, e.pointerId, camera);
		releaseCapture(e.pointerId);
		suppressClick = next.moved;
		drag = next.drag;
	}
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
		const onClick = (e: MouseEvent) => {
			if (suppressClick && e.detail > 0) {
				suppressClick = false;
				e.preventDefault();
				e.stopImmediatePropagation();
				return;
			}
			if (!(e.target as Element).closest('.seq-hit')) onselect(undefined);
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

	// Legend highlight, active playback, branch dimming, and C4 cross-hover matching
	const hlSet = $derived(new Set(highlight));
	const activeSet = $derived(new Set(activeKeys));
	const isInactiveBranch = (bp: SequenceBranchPath[]): boolean => {
		if (!branchChoices || !bp.length) return false;
		for (const p of bp) {
			const chosen = branchChoices[p.blockKey] ?? 0;
			if (p.branchIndex !== chosen) return true;
		}
		return false;
	};
	const matchesCrossEl = (elId: string): boolean => {
		if (!crossHighlightElementId) return false;
		if (elId === crossHighlightElementId) return true;
		// Container highlighted on C4 → light up its child participants in the sequence
		let cur = diagram.elementsById.get(elId)?.parent;
		const seen = new Set<string>();
		while (cur && !seen.has(cur)) {
			if (cur === crossHighlightElementId) return true;
			seen.add(cur);
			cur = diagram.elementsById.get(cur)?.parent;
		}
		// Child highlighted on C4 → light up its collapsed container lifeline in the sequence
		if (diagram.participantMap.get(crossHighlightElementId) === elId) return true;
		return false;
	};
	const participantOpacity = (id: string, keys: string[]) => {
		if (hlSet.size) {
			if (keys.some((k) => hlSet.has(k))) return 1;
			if (diagram.messages.some((m) => (m.from === id || m.to === id) && m.filterKeys.some((k) => hlSet.has(k)))) return 1;
			return 0.22;
		}
		return 1;
	};
	const messageOpacity = (from: string, to: string, keys: string[], bp: SequenceBranchPath[], msgKey: string) => {
		if (activeSet.has(msgKey)) return 1;
		if (isInactiveBranch(bp)) return 0.26;
		if (hlSet.size) {
			if (keys.some((k) => hlSet.has(k))) return 1;
			const pf = diagram.participants.find((p) => p.id === from);
			const pt = diagram.participants.find((p) => p.id === to);
			if (pf?.filterKeys.some((k) => hlSet.has(k)) && pt?.filterKeys.some((k) => hlSet.has(k))) return 1;
			return 0.2;
		}
		if (crossHighlightElementId && !matchesCrossEl(from) && !matchesCrossEl(to)) {
			return 0.45;
		}
		return 1;
	};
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
		aria-label={diagram.sequence.title}
	>
		<defs>{@html diagram.defs}</defs>
		<rect x={-PAD} y={-PAD} width={vw} height={vh} fill="#ffffff" />

		<g class="seq-groups">
			{#each diagram.groups as gr (gr.parentId + ':' + gr.rect.x + ':' + gr.rect.y)}
				<g>
					{@html gr.svg}
					{#if gr.collapsible && gr.toggleRect && ontogglecollapse}
						{@const tr = gr.toggleRect}
						<g
							class="seq-hit seq-collapse-toggle"
							role="button"
							tabindex="0"
							aria-label={`Collapse ${gr.el.title}`}
							onclick={(e) => {
								e.stopPropagation();
								ontogglecollapse(gr.parentId);
							}}
							onkeydown={(e) => {
								if (e.key === 'Enter' || e.key === ' ') {
									e.preventDefault();
									e.stopPropagation();
									ontogglecollapse(gr.parentId);
								}
							}}
						>
							<title>Collapse {gr.el.title}</title>
							<rect class="group-toggle-bg" x={tr.x} y={tr.y} width={tr.width} height={tr.height} rx="3" />
							<text class="group-toggle-glyph" x={tr.x + tr.width / 2} y={tr.y + 13.5} text-anchor="middle" font-size="10.5" font-weight="700">▾</text>
						</g>
					{/if}
				</g>
			{/each}
		</g>

		<g class="seq-lifelines">
			{#each diagram.participants as p (p.id)}
				<g style:opacity={participantOpacity(p.id, p.filterKeys)}>{@html p.lifelineSvg}</g>
			{/each}
		</g>

		<g class="seq-blocks">
			{#each diagram.blocks as b (b.key)}
				<g>{@html b.svg}</g>
				{#if onbranch && b.branchHeaders?.length}
					{#each b.branchHeaders as bh (b.key + ':' + bh.branchIndex)}
						{@const chosen = (branchChoices?.[b.key] ?? 0) === bh.branchIndex}
						<rect
							class="seq-hit branch-hit"
							x={bh.rect.x}
							y={bh.rect.y}
							width={bh.rect.width}
							height={bh.rect.height}
							rx="3"
							fill={chosen ? TOUR : 'transparent'}
							fill-opacity={chosen ? 0.08 : 0}
							role="button"
							tabindex="-1"
							aria-label="Switch branch to {bh.label}"
							onclick={(e) => {
								e.stopPropagation();
								onbranch(b.key, bh.branchIndex);
							}}
							onkeydown={(e) => e.key === 'Enter' && onbranch(b.key, bh.branchIndex)}
						>
							<title>Click to switch to [{bh.label}]</title>
						</rect>
					{/each}
				{/if}
			{/each}
		</g>

		<g class="seq-activations">
			{#each diagram.activations as act, ai (act.participantId + ':' + ai)}
				<g style:opacity={isInactiveBranch(act.branchPath) ? 0.22 : 1}>{@html act.svg}</g>
			{/each}
		</g>

		<g class="seq-headers">
			{#each diagram.participants as p (p.id)}
				{@const isSel = selected === p.id}
				{@const isHov = hovered === p.id}
				{@const isCross = matchesCrossEl(p.id)}
				<g
					class="seq-hit"
					style:opacity={participantOpacity(p.id, p.filterKeys)}
					role="button"
					tabindex="-1"
					aria-label={p.label}
					onpointerenter={() => {
						hovered = p.id;
						onhoverparticipant?.(p.id);
					}}
					onpointerleave={() => {
						hovered = undefined;
						onhoverparticipant?.(undefined);
					}}
					onclick={(e) => {
						e.stopPropagation();
						onselect(p.id);
					}}
					ondblclick={(e) => {
						if (!p.collapsed || !ontogglecollapse) return;
						e.stopPropagation();
						ontogglecollapse(p.id);
					}}
					onkeydown={(e) => e.key === 'Enter' && onselect(p.id)}
				>
					{#if isSel || isHov || isCross}
						<rect
							x={p.headerRect.x - 4}
							y={p.headerRect.y - 4}
							width={p.headerRect.width + 8}
							height={p.headerRect.height + 8}
							rx="5"
							fill={isCross && !isSel ? TOUR : 'none'}
							fill-opacity={isCross && !isSel ? 0.08 : 0}
							stroke={isSel || isCross ? TOUR : '#94a3b8'}
							stroke-width={isSel || isCross ? 2.5 : 1.5}
							stroke-dasharray={isCross && !isSel ? '5 3' : undefined}
						/>
					{/if}
					{@html p.headerSvg}
					{#if p.collapsed && p.toggleRect && ontogglecollapse}
						<g
							class="seq-hit seq-collapse-toggle"
							role="button"
							tabindex="0"
							aria-label={`Expand ${p.label} (${p.hiddenParticipants?.length ?? 0} hidden)`}
							onclick={(e) => {
								e.stopPropagation();
								ontogglecollapse(p.id);
							}}
							onkeydown={(e) => {
								if (e.key === 'Enter' || e.key === ' ') {
									e.preventDefault();
									e.stopPropagation();
									ontogglecollapse(p.id);
								}
							}}
						>
							<title>Expand {p.label} ({p.hiddenParticipants?.length ?? 0} hidden)</title>
							<rect
								class="pill-toggle-hit"
								x={p.headerRect.x + p.toggleRect.x - 3}
								y={p.headerRect.y + p.toggleRect.y - 3}
								width={p.toggleRect.width + 6}
								height={p.toggleRect.height + 6}
								rx="4"
							/>
						</g>
					{/if}
				</g>
				{#if p.footerSvg && p.footerRect}
					<g
						class="seq-hit"
						style:opacity={participantOpacity(p.id, p.filterKeys)}
						role="button"
						tabindex="-1"
						aria-label={p.label}
						onpointerenter={() => {
							hovered = p.id;
							onhoverparticipant?.(p.id);
						}}
						onpointerleave={() => {
							hovered = undefined;
							onhoverparticipant?.(undefined);
						}}
						onclick={(e) => {
							e.stopPropagation();
							onselect(p.id);
						}}
						ondblclick={(e) => {
							if (!p.collapsed || !ontogglecollapse) return;
							e.stopPropagation();
							ontogglecollapse(p.id);
						}}
						onkeydown={(e) => e.key === 'Enter' && onselect(p.id)}
					>
						{@html p.footerSvg}
						{#if p.collapsed && p.toggleRect && ontogglecollapse}
							<g
								class="seq-hit seq-collapse-toggle"
								role="button"
								tabindex="0"
								aria-label={`Expand ${p.label}`}
								onclick={(e) => {
									e.stopPropagation();
									ontogglecollapse(p.id);
								}}
								onkeydown={(e) => {
									if (e.key === 'Enter' || e.key === ' ') {
										e.preventDefault();
										e.stopPropagation();
										ontogglecollapse(p.id);
									}
								}}
							>
								<title>Expand {p.label}</title>
								<rect
									class="pill-toggle-hit"
									x={p.footerRect.x + p.toggleRect.x - 3}
									y={p.footerRect.y + p.toggleRect.y - 3}
									width={p.toggleRect.width + 6}
									height={p.toggleRect.height + 6}
									rx="4"
								/>
							</g>
						{/if}
					</g>
				{/if}
			{/each}
		</g>

		<g class="seq-notes">
			{#each diagram.notes as n (n.key)}
				<g style:opacity={isInactiveBranch(n.branchPath) ? 0.25 : 1}>{@html n.svg}</g>
			{/each}
		</g>

		<g class="seq-internals">
			{#each diagram.internalSummaries as s (s.key)}
				{@const isSel = selected === s.key}
				{@const isHov = hovered === s.key}
				<g
					class="seq-hit seq-internal"
					style:opacity={isInactiveBranch(s.branchPath) ? 0.25 : 1}
					role="button"
					tabindex="-1"
					aria-label={`${s.messages.length} internal step${s.messages.length === 1 ? '' : 's'} inside ${diagram.elementsById.get(s.containerId)?.title ?? s.containerId}`}
					onpointerenter={() => (hovered = s.key)}
					onpointerleave={() => (hovered = undefined)}
					onclick={(e) => {
						e.stopPropagation();
						onselect(s.key);
					}}
					ondblclick={(e) => {
						if (!ontogglecollapse) return;
						e.stopPropagation();
						ontogglecollapse(s.containerId);
					}}
					onkeydown={(e) => e.key === 'Enter' && onselect(s.key)}
				>
					<title>{s.messages.length} internal step{s.messages.length === 1 ? '' : 's'} — click to inspect, double-click to expand</title>
					{#if isSel || isHov}
						<rect
							x={s.rect.x - 3}
							y={s.rect.y - 3}
							width={s.rect.width + 6}
							height={s.rect.height + 6}
							rx="13"
							fill={isSel ? '#eff6ff' : 'none'}
							stroke={isSel ? TOUR : '#64748b'}
							stroke-width={isSel ? 1.8 : 1.1}
						/>
					{/if}
					{@html s.svg}
				</g>
			{/each}
		</g>

		<g class="seq-messages">
			{#each diagram.messages as m (m.key)}
				{@const isActive = activeSet.has(m.key)}
				{@const isSel = selected === m.key}
				{@const isHov = hovered === m.key}
				<g
					class="seq-hit"
					style:opacity={messageOpacity(m.from, m.to, m.filterKeys, m.branchPath, m.key)}
					role="button"
					tabindex="-1"
					aria-label="{m.stepIndex}. {m.resolved.label}"
					onpointerenter={() => (hovered = m.key)}
					onpointerleave={() => (hovered = undefined)}
					onclick={(e) => {
						e.stopPropagation();
						onselect(m.key);
					}}
					onkeydown={(e) => e.key === 'Enter' && onselect(m.key)}
				>
					{#if isActive}
						<rect
							x={10}
							y={m.rect.y - 3}
							width={Math.max(40, diagram.width - 20)}
							height={m.rect.height + 6}
							rx="5"
							fill="#eff6ff"
							fill-opacity="0.88"
							stroke={TOUR}
							stroke-width="2"
						/>
						<rect x={10} y={m.rect.y - 3} width="5" height={m.rect.height + 6} rx="2" fill={TOUR} />
					{:else if isSel || isHov}
						<rect
							x={m.rect.x - 6}
							y={m.rect.y - 2}
							width={Math.max(40, m.rect.width + 12)}
							height={m.rect.height + 4}
							rx="4"
							fill={isSel ? '#eff6ff' : '#f8fafc'}
							fill-opacity="0.7"
							stroke={isSel ? TOUR : '#cbd5e1'}
							stroke-width={isSel ? 1.8 : 1}
						/>
					{/if}
					{@html m.svg}
					<rect
						x={m.rect.x - 6}
						y={m.rect.y - 2}
						width={Math.max(40, m.rect.width + 12)}
						height={m.rect.height + 4}
						fill="transparent"
					/>
				</g>
			{/each}
		</g>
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
	.seq-hit {
		cursor: pointer;
		transition: opacity 120ms ease;
		outline: none;
	}
	.group-toggle-bg {
		fill: rgba(255, 255, 255, 0.85);
		stroke: #cbd5e1;
		stroke-width: 1;
		transition: fill 120ms ease, stroke 120ms ease;
	}
	.group-toggle-glyph {
		fill: #475569;
		pointer-events: none;
		transition: fill 120ms ease;
	}
	.seq-collapse-toggle:hover .group-toggle-bg,
	.seq-collapse-toggle:focus-visible .group-toggle-bg {
		fill: #e2e8f0;
		stroke: #475569;
	}
	.seq-collapse-toggle:hover .group-toggle-glyph,
	.seq-collapse-toggle:focus-visible .group-toggle-glyph {
		fill: #0f172a;
	}
	.pill-toggle-hit {
		fill: transparent;
		stroke: transparent;
		stroke-width: 1.25;
		transition: fill 120ms ease, stroke 120ms ease;
	}
	.seq-collapse-toggle:hover .pill-toggle-hit,
	.seq-collapse-toggle:focus-visible .pill-toggle-hit {
		fill: rgba(15, 23, 42, 0.08);
		stroke: #475569;
	}
</style>
