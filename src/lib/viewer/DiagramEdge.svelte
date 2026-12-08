<script lang="ts">
	import type { DiagramEdge } from '../render/diagram.js';
	import type { Emphasis } from './state.js';
	import { opacityFor } from './state.js';

	let {
		edge,
		emphasis,
		opacityOverride,
		selected,
		commentCount = 0,
		onhover,
		onselect
	}: {
		edge: DiagramEdge;
		emphasis: Emphasis;
		opacityOverride?: number;
		selected: boolean;
		commentCount?: number;
		onhover: (id: string | undefined) => void;
		onselect: (id: string) => void;
	} = $props();

	const d = $derived(edge.points.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' '));
	const mid = $derived(edge.points[Math.floor(edge.points.length / 2)] ?? { x: 0, y: 0 });
</script>

<!-- One connector: visible line (library-drawn) + a wide invisible hit path. -->
<g
	class="edge"
	class:focus={emphasis === 'focus'}
	class:selected
	data-id={edge.id}
	style:opacity={opacityOverride ?? opacityFor(emphasis)}
	role="button"
	tabindex="-1"
	aria-label={edge.rel.label ?? `${edge.from} → ${edge.to}`}
	onpointerenter={() => onhover(edge.id)}
	onpointerleave={() => onhover(undefined)}
	onclick={(e) => {
		e.stopPropagation();
		onselect(edge.id);
	}}
	onkeydown={(e) => e.key === 'Enter' && onselect(edge.id)}
>
	{#if selected || emphasis === 'focus'}
		<path {d} fill="none" stroke={selected ? '#2563eb' : '#94a3b8'} stroke-opacity="0.35" stroke-width="8" stroke-linejoin="round" />
	{/if}
	{@html edge.svg}
	{#if commentCount > 0}
		<g class="comment-badge" transform={`translate(${mid.x}, ${mid.y - 12})`} pointer-events="none">
			<rect x="-11" y="-8.5" width="22" height="17" rx="8.5" fill="#f59e0b" stroke="#ffffff" stroke-width="1.5" />
			<text x="0" y="3.5" text-anchor="middle" font-size="10" font-weight="700" fill="#ffffff">{commentCount}</text>
		</g>
	{/if}
	<path {d} fill="none" stroke="transparent" stroke-width="14" pointer-events="stroke" class="hit" />
</g>

<style>
	.edge {
		cursor: pointer;
		transition: opacity 120ms ease;
		outline: none;
	}
</style>
