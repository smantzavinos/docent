<script lang="ts">
	import type { DiagramItem } from '../render/diagram.js';
	import type { Emphasis } from './state.js';
	import { opacityFor } from './state.js';

	let {
		item,
		emphasis,
		opacityOverride,
		selected,
		commentCount = 0,
		onhover,
		onselect,
		ontogglecollapse
	}: {
		item: DiagramItem;
		emphasis: Emphasis;
		opacityOverride?: number;
		selected: boolean;
		commentCount?: number;
		onhover: (id: string | undefined) => void;
		onselect: (id: string) => void;
		ontogglecollapse?: (id: string) => void;
	} = $props();
	const r = $derived(item.rect);
	const toggle = $derived(item.collapsed ? item.toggleRect : undefined);
</script>

<!-- One card (library-drawn fragment) with selection ring, collapse toggle, and pointer handling. -->
<g
	class="node"
	class:collapsed={item.collapsed}
	data-id={item.id}
	style:opacity={opacityOverride ?? opacityFor(emphasis)}
	role="button"
	tabindex="-1"
	aria-label={item.el?.title ?? item.id}
	onpointerenter={() => onhover(item.id)}
	onpointerleave={() => onhover(undefined)}
	onclick={(e) => {
		e.stopPropagation();
		onselect(item.id);
	}}
	ondblclick={(e) => {
		if (!item.collapsed || !ontogglecollapse) return;
		e.stopPropagation();
		ontogglecollapse(item.id);
	}}
	onkeydown={(e) => e.key === 'Enter' && onselect(item.id)}
>
	{#if selected}
		<rect x={r.x - 5} y={r.y - 5} width={r.width + 10} height={r.height + 10} rx="6" fill="none" stroke="#2563eb" stroke-width="2.5" />
	{:else if emphasis === 'focus'}
		<rect x={r.x - 4} y={r.y - 4} width={r.width + 8} height={r.height + 8} rx="5" fill="none" stroke="#94a3b8" stroke-width="2" />
	{/if}
	{@html item.svg}
	{#if toggle && ontogglecollapse}
		<g
			class="collapse-toggle"
			role="button"
			tabindex="0"
			aria-label={`Expand ${item.el?.title ?? item.id} (${item.collapsedSummary?.hiddenCount ?? 0} hidden)`}
			onclick={(e) => {
				e.stopPropagation();
				ontogglecollapse(item.id);
			}}
			onkeydown={(e) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					e.stopPropagation();
					ontogglecollapse(item.id);
				}
			}}
		>
			<title>Expand {item.el?.title ?? item.id} ({item.collapsedSummary?.hiddenCount ?? 0} hidden)</title>
			<rect
				class="toggle-hit"
				x={r.x + toggle.x - 3}
				y={r.y + toggle.y - 3}
				width={toggle.width + 6}
				height={toggle.height + 6}
				rx="4"
			/>
		</g>
	{/if}
	{#if commentCount > 0}
		<g class="comment-badge" transform={`translate(${r.x + r.width - 6}, ${r.y - 6})`} pointer-events="none">
			<rect x="-12" y="-9" width="24" height="18" rx="9" fill="#f59e0b" stroke="#ffffff" stroke-width="1.5" />
			<text x="0" y="3.5" text-anchor="middle" font-size="10.5" font-weight="700" fill="#ffffff">{commentCount}</text>
		</g>
	{/if}
</g>

<style>
	.node {
		cursor: pointer;
		transition: opacity 120ms ease;
		outline: none;
	}
	.collapse-toggle {
		cursor: pointer;
		outline: none;
	}
	.toggle-hit {
		fill: transparent;
		stroke: transparent;
		stroke-width: 1.25;
		transition: fill 120ms ease, stroke 120ms ease;
	}
	.collapse-toggle:hover .toggle-hit,
	.collapse-toggle:focus-visible .toggle-hit {
		fill: rgba(15, 23, 42, 0.08);
		stroke: #475569;
	}
</style>
