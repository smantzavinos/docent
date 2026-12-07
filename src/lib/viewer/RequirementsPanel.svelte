<script lang="ts">
	import type { Model } from '../model/types.js';
	import { detailLines, groupRequirements, isDerived, satisfiedBy } from '../model/requirements.js';

	/**
	 * The model's requirements, first in the side column (DECISIONS 85). A requirement that some
	 * element or connector `satisfies` is a button: it lights them on the diagram, like a key row.
	 */
	let { model, isOn, ontoggle }: { model: Model; isOn: (id: string) => boolean; ontoggle: (id: string) => void } = $props();

	const groups = $derived(groupRequirements(model.requirements ?? []));
	const by = $derived(satisfiedBy(model));
	const derivedCount = $derived((model.requirements ?? []).filter(isDerived).length);
	let open = $state(true);
</script>

<section class="reqs" aria-label="Requirements">
	<button class="head" onclick={() => (open = !open)} aria-expanded={open}>
		<span aria-hidden="true">{open ? '▾' : '▸'}</span>
		<h3>Requirements</h3>
		<span class="count">{model.requirements?.length ?? 0}{#if derivedCount}, {derivedCount} derived{/if}</span>
	</button>
	{#if open}
		<div class="list">
			{#each groups as grp (grp.kind)}
				<h4>{grp.label}</h4>
				<ul>
					{#each grp.items as r (r.id)}
						{@const n = by.get(r.id)?.length ?? 0}
						{@const details = detailLines(r)}
						<li class:derived={isDerived(r)}>
							{#if n}
								<button class="req" class:on={isOn(r.id)} onclick={() => ontoggle(r.id)} title={`Highlight the ${n} item${n === 1 ? '' : 's'} that meet it`}>
									<span class="rid">{r.id}</span>
									<span class="rt">
										{r.title}{#if isDerived(r)}<em class="tag">derived · confirm</em>{/if}<span class="met">→ {n}</span>
										{#if r.source}<small class="meta">Source: {r.source}</small>{/if}
									</span>
								</button>
							{:else}
								<div class="req">
									<span class="rid">{r.id}</span>
									<span class="rt">
										{r.title}{#if isDerived(r)}<em class="tag">derived · confirm</em>{/if}
										{#if r.source}<small class="meta">Source: {r.source}</small>{/if}
									</span>
								</div>
							{/if}
							{#if details.length}
								<details class="more">
									<summary>Details</summary>
									{#each details as line, i (i)}<p>{line}</p>{/each}
								</details>
							{/if}
						</li>
					{/each}
				</ul>
			{/each}
		</div>
	{/if}
</section>

<style>
	.reqs {
		margin: 12px 14px 0;
		padding: 6px 10px 8px 12px;
		border-left: 4px solid #b45309;
		background: #fffdf7;
		font-size: 12.5px;
	}
	.head {
		display: flex;
		align-items: baseline;
		gap: 6px;
		width: 100%;
		padding: 2px 0;
		border: 0;
		background: none;
		cursor: pointer;
		text-align: left;
		color: #b45309;
		font: inherit;
		touch-action: manipulation;
	}
	h3 {
		margin: 0;
		font-size: 10.5px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #b45309;
	}
	.count {
		margin-left: auto;
		font-size: 11px;
		color: #64748b;
	}
	.list {
		max-height: 40vh;
		overflow-y: auto;
		padding-right: 2px;
	}
	h4 {
		margin: 8px 0 2px;
		font-size: 10px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #64748b;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.req {
		display: flex;
		gap: 8px;
		box-sizing: border-box;
		width: 100%;
		padding: 3px 4px;
		border: 1px solid transparent;
		border-radius: 3px;
		background: none;
		text-align: left;
		font: inherit;
		color: #0f172a;
		line-height: 1.4;
	}
	button.req {
		cursor: pointer;
		touch-action: manipulation;
	}
	button.req:hover {
		background: #fef3c7;
	}
	button.req.on {
		background: #fde68a;
		border-color: #b45309;
	}
	.rid {
		flex: none;
		min-width: 26px;
		font-weight: 700;
	}
	.tag {
		display: inline-block;
		margin-left: 6px;
		padding: 0 5px;
		border: 1px solid #b45309;
		border-radius: 2px;
		color: #b45309;
		font-size: 10px;
		font-style: normal;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		background: #fffbeb;
	}
	.met {
		margin-left: 6px;
		color: #64748b;
		font-size: 11px;
	}
	.meta {
		display: block;
		color: #64748b;
		font-size: 11px;
	}
	.more {
		margin: 0 0 4px 38px;
		font-size: 11.5px;
		color: #475569;
	}
	.more summary {
		cursor: pointer;
		color: #92400e;
		font-size: 11px;
		touch-action: manipulation;
	}
	.more p {
		margin: 3px 0 0;
		line-height: 1.4;
	}
</style>
