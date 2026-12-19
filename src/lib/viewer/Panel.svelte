<script lang="ts">
	import type { Comment, CommentTarget } from '../model/types.js';
	import type { Diagram } from '../render/diagram.js';
	import { changeStyle, isDropped } from '../render/node.js';
	import { stepsForItem, testsForTarget } from '../model/plan.js';
	import CommentThread from './CommentThread.svelte';

	let {
		diagram,
		id,
		comments = [],
		onselect,
		onopenplan,
		ontogglecollapse,
		onexpandcontainers,
		isReqOn,
		ontogglereq,
		onaddcomment,
		oneditcomment,
		onreplycomment,
		onresolvecomment,
		onreopencomment,
		ondeletecomment
	}: {
		diagram: Diagram;
		id: string;
		comments?: Comment[];
		onselect: (id: string | undefined) => void;
		onopenplan?: (targetId?: string) => void;
		ontogglecollapse?: (containerId: string) => void;
		onexpandcontainers?: (containerIds: string[], selectId?: string) => void;
		isReqOn?: (id: string) => boolean;
		ontogglereq?: (id: string) => void;
		onaddcomment?: (target: CommentTarget, body: string, author?: string, targetLabel?: string) => void;
		oneditcomment?: (id: string, body: string) => void;
		onreplycomment?: (id: string, body: string, author?: string) => void;
		onresolvecomment?: (id: string, resolution?: string) => void;
		onreopencomment?: (id: string) => void;
		ondeletecomment?: (id: string) => void;
	} = $props();

	const scene = $derived(diagram.scene);
	const profile = $derived(scene.profile);
	const node = $derived(diagram.nodes.find((n) => n.id === id) ?? diagram.frames.find((f) => f.id === id));
	const edge = $derived(diagram.edges.find((e) => e.id === id));
	const bundle = $derived(edge?.bundle);
	const notes = $derived.by(() => {
		const targets = new Set<string>([id]);
		if (node?.collapsed && node.collapsedSummary) {
			for (const hid of node.collapsedSummary.hiddenIds) targets.add(hid);
		}
		if (bundle) {
			for (const r of bundle.relationships) targets.add(r.id);
		}
		return diagram.notes.filter((n) => {
			if (!n.note.on) return false;
			if (targets.has(n.note.on)) return true;
			return scene.targetMap.get(n.note.on) === id;
		});
	});
	const list = (x: string | string[] | undefined) => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
	const title = (eid: string) => scene.elementsById.get(eid)?.title ?? eid;
	const isUrl = (s: string) => /^https?:\/\//.test(s);
	const changeLabel = (c: string | undefined) => {
		const st = changeStyle(profile, c);
		return Object.values(profile.changeStates).find((x) => x.style === st)?.label ?? st;
	};
	const patternInfo = (pid: string) => {
		const p = scene.patterns.get(pid);
		const fam = p ? profile.patternFamilies[p.family] : undefined;
		return { id: pid, label: p?.label ?? pid, family: fam?.label, colour: p?.colour ?? fam?.colour ?? '#64748b', status: p?.status, catalog: p?.catalog, description: p?.description, code: p?.code };
	};
	const reqs = $derived(new Map((scene.model.requirements ?? []).map((r) => [r.id, r])));
	const satisfies = $derived((node?.el?.satisfies ?? edge?.rel.satisfies ?? []).map((rid) => ({ id: rid, title: reqs.get(rid)?.title ?? '' })));
	const contract = $derived(
		!bundle || bundle.relationships.length <= 1
			? (edge?.rel.contract ? scene.model.contracts?.find((c) => c.id === edge!.rel.contract) : undefined)
			: undefined
	);
	const planSteps = $derived(
		bundle
			? [...new Map(bundle.relationships.flatMap((r) => stepsForItem(scene.model.plan, r.id)).map((s) => [s.id, s])).values()]
			: stepsForItem(scene.model.plan, id)
	);
	const relatedTests = $derived(
		bundle
			? [
					...new Map(
						bundle.relationships
							.flatMap((r) => (r.contract ? testsForTarget(scene.model.plan, r.contract) : []))
							.map((t) => [t.id, t])
					).values()
				]
			: contract
				? testsForTarget(scene.model.plan, contract.id)
				: []
	);
	const canComment = $derived(!!(onaddcomment && onreplycomment && onresolvecomment && onreopencomment && ondeletecomment));
	const isMultiBundle = $derived(!!bundle && bundle.relationships.length > 1);
	const commentTarget: CommentTarget | undefined = $derived(
		node?.el
			? { kind: 'element', id: node.el.id }
			: edge && !isMultiBundle
				? { kind: 'relationship', id: bundle?.relationships[0]?.id ?? edge.id }
				: undefined
	);
	const commentTargetLabel = $derived(
		node?.el
			? node.el.title
			: edge
				? (edge.rel.label ?? `${title(edge.rel.from)} → ${title(edge.rel.to)}`)
				: id
	);
	const contractFor = (cid: string | undefined) => (cid ? scene.model.contracts?.find((c) => c.id === cid) : undefined);
	const expandButtonLabel = $derived.by(() => {
		if (!bundle?.collapsedContainers.length) return 'Expand containers';
		if (bundle.collapsedContainers.length === 1) return `Expand ${title(bundle.collapsedContainers[0])}`;
		return `Expand containers (${bundle.collapsedContainers.length})`;
	});
</script>

<aside class="panel">
	<button class="close" onclick={() => onselect(undefined)} aria-label="Close">×</button>
	{#if node?.el}
		{@const e = node.el}
		<p class="kind">{profile.elementKinds[e.kind]?.label ?? e.kind} · <span class="change {changeStyle(profile, e.change)}">{changeLabel(e.change)}</span></p>
		{#if isDropped(e)}<p class="dropped">Dropped: only the earlier version has this.</p>{/if}
		<h2>{e.title}</h2>
		{#if e.subtitle}<p class="sub">{e.subtitle}</p>{/if}
		{#if e.changeSummary}
			<div class="change-summary">
				<span class="cs-label">Δ What changes</span>
				<p>{e.changeSummary}</p>
			</div>
		{/if}

		{#if node.collapsed && node.collapsedSummary}
			{@const sum = node.collapsedSummary}
			<div class="collapse-banner">
				<div class="collapse-banner-info">
					<strong>Collapsed container</strong> · {sum.hiddenCount} hidden element{sum.hiddenCount === 1 ? '' : 's'}{#if sum.internalEdgeCount > 0} · {sum.internalEdgeCount} internal link{sum.internalEdgeCount === 1 ? '' : 's'}{/if}
				</div>
				{#if ontogglecollapse}
					<button class="expand-btn" onclick={() => ontogglecollapse(node.id)}>▸ Expand container</button>
				{/if}
			</div>
			{#if sum.directChildIds.length}
				<h3>Contains ({sum.hiddenCount})</h3>
				<ul class="hidden-children">
					{#each sum.directChildIds as cid (cid)}
						{@const child = scene.elementsById.get(cid)}
						{#if child}
							{@const cs = changeStyle(profile, child.change)}
							<li>
								{#if onexpandcontainers}
									<button class="child-link" onclick={() => onexpandcontainers([node.id], cid)}>
										<span class="child-title">{child.title}</span>
										{#if cs !== 'reused'}<span class="tag">{changeLabel(child.change)}</span>{/if}
									</button>
								{:else}
									<span class="child-title">{child.title}</span>
									{#if cs !== 'reused'}<span class="tag">{changeLabel(child.change)}</span>{/if}
								{/if}
							</li>
						{/if}
					{/each}
				</ul>
			{/if}
		{:else if node.kind === 'frame' && node.collapsible && ontogglecollapse}
			<div class="collapse-action-row">
				<button class="collapse-btn-subtle" onclick={() => ontogglecollapse(node.id)}>▾ Collapse container</button>
			</div>
		{/if}

		{#if e.pattern || e.pattern === null || e.bespoke !== undefined || e.patterns?.length}
			<h3>Pattern</h3>
			{#if e.pattern === null}<p class="muted"><em>Deliberately no pattern.</em></p>{/if}
			{#if e.bespoke !== undefined}<p><span class="tag bespoke">bespoke</span> {e.bespoke}</p>{/if}
			{#each [e.pattern, ...(e.patterns ?? [])].filter((p): p is string => !!p) as pid, i (pid)}
				{@const p = patternInfo(pid)}
				<div class="pattern" style:--c={p.colour}>
					<strong>{p.label}</strong>
					{#if i === 0 && e.patternFit === 'partial'}<span class="tag">partial fit</span>{/if}
					{#if p.status === 'proposed'}<span class="tag proposed">proposed</span>{/if}
					{#if i > 0}<span class="tag">tag</span>{/if}
					<div class="muted small">{p.family ?? ''} · <code>{p.id}</code></div>
					{#if p.description}<p class="small">{p.description}</p>{/if}
					{#if p.code?.length}
						<div class="small">Reference: {#each p.code as ref, j (ref)}{j ? ', ' : ''}<code>{ref}</code>{/each}</div>
					{/if}
					{#if p.catalog}
						<div class="small">Catalog: {#if isUrl(p.catalog)}<a href={p.catalog} target="_blank" rel="noreferrer">{p.catalog}</a>{:else}<code>{p.catalog}</code>{/if}</div>
					{/if}
				</div>
			{/each}
		{/if}

		{#if e.parts?.length}
			<h3>Parts</h3>
			<ul>
				{#each e.parts as part (part.title)}
					<li>
						{part.title}{#if part.pattern} — <span class="muted">{patternInfo(part.pattern).label}{part.patternFit === 'partial' ? ' (partial fit)' : ''}</span>{/if}
						{#if part.bespoke !== undefined} — <span class="tag bespoke">bespoke</span> <span class="muted">{part.bespoke}</span>{/if}
					</li>
				{/each}
			</ul>
		{/if}

		{#if list(e.details).length}
			<h3>Details</h3>
			<ul>
				{#each list(e.details) as d, i (i)}<li>{d}</li>{/each}
			</ul>
		{/if}

		{#if e.libraries?.length}
			<h3>Libraries</h3>
			<ul>
				{#each e.libraries as lid (lid)}
					{@const lib = scene.elementsById.get(lid)}
					<li>{lib?.title ?? lid}{lib?.version ? ` ${lib.version}` : ''} <span class="muted">· {changeLabel(lib?.change)}</span></li>
				{/each}
			</ul>
		{/if}

		{#if e.fields?.length}
			<h3>Fields</h3>
			<table>
				<tbody>
					{#each e.fields as f (f.id)}
						<tr class={changeStyle(profile, f.change)}><td>{f.title ?? f.id}</td><td class="muted">{f.type ?? ''}</td><td class="muted small">{changeStyle(profile, f.change) === 'reused' ? '' : changeLabel(f.change)}</td></tr>
					{/each}
				</tbody>
			</table>
		{/if}

		{#if e.implementedBy?.length}
			<h3>Implemented by</h3>
			<ul>
				{#each e.implementedBy as iid (iid)}<li>{title(iid)}</li>{/each}
			</ul>
		{/if}
	{:else if edge && bundle && bundle.relationships.length > 1}
		{@const r = edge.rel}
		{@const kind = profile.relationshipKinds[r.kind]}
		{@const enf = r.enforcement ? profile.enforcement[r.enforcement] : undefined}
		<p class="kind">Bundled connector · {bundle.relationships.length} relationships</p>
		<h2>{r.label ?? `${title(r.from)} → ${title(r.to)}`}</h2>
		<p class="route">
			<button class="link" onclick={() => onselect(r.from)}>{title(r.from)}</button> →
			<button class="link" onclick={() => onselect(r.to)}>{title(r.to)}</button>
		</p>
		{#if onexpandcontainers && bundle.collapsedContainers.length}
			<div class="collapse-banner">
				<div class="collapse-banner-info">Lifted across collapsed container{bundle.collapsedContainers.length === 1 ? '' : 's'}</div>
				<button class="expand-btn" onclick={() => onexpandcontainers(bundle.collapsedContainers)}>{expandButtonLabel}</button>
			</div>
		{/if}
		{#if enf}
			<h3>Enforcement</h3>
			<p><span class="swatch" style:background={enf.colour}></span><strong>{enf.label}</strong></p>
			{#if enf.description}<p class="small muted">{enf.description}</p>{/if}
		{:else if kind?.category === 'data'}
			<p class="warn">Enforcement not stated.</p>
		{/if}
		<h3>Underlying relationships ({bundle.relationships.length})</h3>
		<div class="bundle-list">
			{#each bundle.relationships as br (br.id)}
				{@const bKind = profile.relationshipKinds[br.kind]}
				{@const bEnf = br.enforcement ? profile.enforcement[br.enforcement] : undefined}
				{@const bContract = contractFor(br.contract)}
				<div class="bundle-card">
					<p class="kind">
						{bKind?.label ?? br.kind} · <span class="change {changeStyle(profile, br.change)}">{changeLabel(br.change)}</span>
					</p>
					{#if br.label}<p class="bundle-title"><strong>{br.label}</strong></p>{/if}
					<p class="small bundle-route">
						<span>{title(br.from)}</span> → <span>{title(br.to)}</span>
					</p>
					{#if bEnf}
						<p class="small"><span class="swatch" style:background={bEnf.colour}></span>{bEnf.label}</p>
					{:else if bKind?.category === 'data'}
						<p class="small warn">Enforcement not stated.</p>
					{/if}
					{#if list(br.details).length}
						<ul class="small">
							{#each list(br.details) as d, i (i)}<li>{d}</li>{/each}
						</ul>
					{/if}
					{#if bContract}
						<div class="bundle-contract">
							<p class="small"><strong>Contract {diagram.contractTags.get(bContract.id) ?? ''} · {bContract.title ?? bContract.id}</strong></p>
							<dl>
								{#each Object.entries(bContract.clauses) as [k, v] (k)}
									<dt>{k}</dt>
									<dd class="small">{v}</dd>
								{/each}
							</dl>
						</div>
					{/if}
					{#if br.divergence}
						<p class="small warn">Divergence: {typeof br.divergence === 'string' ? br.divergence : `${br.divergence.id}${br.divergence.text ? ` — ${br.divergence.text}` : ''}`}</p>
					{/if}
				</div>
			{/each}
		</div>
	{:else if edge}
		{@const r = bundle?.relationships[0] ?? edge.rel}
		{@const kind = profile.relationshipKinds[r.kind]}
		{@const enf = r.enforcement ? profile.enforcement[r.enforcement] : undefined}
		<p class="kind">{bundle?.lifted ? 'Lifted · ' : ''}{kind?.label ?? r.kind} · <span class="change {changeStyle(profile, r.change)}">{changeLabel(r.change)}</span></p>
		{#if isDropped(r)}<p class="dropped">Dropped: only the earlier version has this.</p>{/if}
		<h2>{r.label ?? `${title(r.from)} → ${title(r.to)}`}</h2>
		<p class="route">
			{#if bundle?.lifted}
				<span>{title(r.from)}</span> → <span>{title(r.to)}</span>
				<span class="muted small"> (shown on {title(edge.from)} → {title(edge.to)})</span>
			{:else}
				<button class="link" onclick={() => onselect(r.from)}>{title(r.from)}</button> →
				<button class="link" onclick={() => onselect(r.to)}>{title(r.to)}</button>
			{/if}
		</p>
		{#if bundle?.lifted && onexpandcontainers && bundle.collapsedContainers.length}
			<div class="collapse-banner">
				<div class="collapse-banner-info">Endpoint hidden inside collapsed container{bundle.collapsedContainers.length === 1 ? '' : 's'}</div>
				<button class="expand-btn" onclick={() => onexpandcontainers(bundle.collapsedContainers, r.id)}>{expandButtonLabel}</button>
			</div>
		{/if}
		{#if enf}
			<h3>Enforcement</h3>
			<p><span class="swatch" style:background={enf.colour}></span><strong>{enf.label}</strong></p>
			{#if enf.description}<p class="small muted">{enf.description}</p>{/if}
		{:else if kind?.category === 'data'}
			<p class="warn">Enforcement not stated.</p>
		{/if}
		{#if list(r.details).length}
			<h3>Details</h3>
			<ul>
				{#each list(r.details) as d, i (i)}<li>{d}</li>{/each}
			</ul>
		{/if}
		{#if contract}
			<h3>Contract {diagram.contractTags.get(contract.id) ?? ''} · {contract.title ?? contract.id}</h3>
			<dl>
				{#each Object.entries(contract.clauses) as [k, v] (k)}
					<dt>{k}</dt>
					<dd>{v}</dd>
				{/each}
			</dl>
		{/if}
		{#if r.divergence}
			<h3>Divergence</h3>
			<p>{typeof r.divergence === 'string' ? r.divergence : `${r.divergence.id}${r.divergence.text ? ` — ${r.divergence.text}` : ''}`}</p>
		{/if}
	{/if}

	{#if satisfies.length}
		<h3>Meets requirements</h3>
		<ul class="meets">
			{#each satisfies as r (r.id)}
				<li>
					{#if ontogglereq}
						<button class="req-btn" class:on={isReqOn?.(r.id)} onclick={() => ontogglereq(r.id)} title="Highlight all items that meet this requirement">
							<strong>{r.id}</strong> {r.title}
						</button>
					{:else}
						<strong>{r.id}</strong> {r.title}
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if planSteps.length || relatedTests.length}
		<h3>Implementation plan</h3>
		<ul class="plan-links">
			{#each planSteps as step (step.id)}
				<li>
					{#if onopenplan}
						<button class="req-btn" onclick={() => onopenplan(step.id)}>
							<strong>{step.id}</strong> {step.title}
						</button>
					{:else}
						<strong>{step.id}</strong> {step.title}
					{/if}
				</li>
			{/each}
			{#each relatedTests as t (t.id)}
				<li>
					{#if onopenplan}
						<button class="req-btn" onclick={() => onopenplan(t.id)}>
							<strong>{t.id}</strong> [{t.layer}] {t.title}
						</button>
					{:else}
						<strong>{t.id}</strong> [{t.layer}] {t.title}
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if notes.length}
		<h3>Notes</h3>
		{#each notes as n (n.num)}
			<div class="note {n.note.kind ?? 'note'}">
				<span class="disc">{n.num}</span>
				<strong>{(n.note.kind ?? 'note').toUpperCase()}{n.note.title ? ` — ${n.note.title}` : ''}</strong>
				{#if n.note.on && n.note.on !== id}
					<span class="muted small"> (on {title(n.note.on)})</span>
				{/if}
				<p>{n.note.text}</p>
			</div>
		{/each}
	{/if}

	{#if canComment && commentTarget}
		<CommentThread
			target={commentTarget}
			targetLabel={commentTargetLabel}
			{comments}
			onadd={onaddcomment!}
			onedit={oneditcomment}
			onreply={onreplycomment!}
			onresolve={onresolvecomment!}
			onreopen={onreopencomment!}
			ondelete={ondeletecomment!}
		/>
	{/if}
</aside>

<style>
	.panel {
		position: relative;
		padding: 16px 18px 24px;
		font-size: 13.5px;
		line-height: 1.45;
		color: #0f172a;
	}
	.close {
		position: absolute;
		right: 10px;
		top: 8px;
		border: 0;
		background: none;
		font-size: 22px;
		cursor: pointer;
		color: #64748b;
		/* Set where fingers, not cursors, tap: the hit area grows by this much on every side. */
		padding: var(--close-pad, 0px);
		margin: calc(-1 * var(--close-pad, 0px));
		touch-action: manipulation;
	}
	.kind {
		margin: 0;
		font-size: 11px;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #64748b;
		font-weight: 700;
	}
	h2 {
		margin: 4px 0 4px;
		font-size: 18px;
	}
	h3 {
		margin: 16px 0 6px;
		font-size: 11px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #475569;
	}
	.sub {
		margin: 0;
		color: #334155;
	}
	.change-summary {
		margin: 10px 0 2px;
		padding: 8px 10px;
		background: #f8fafc;
		border: 1px solid #e2e8f0;
		border-left: 3px solid #475569;
		border-radius: 4px;
	}
	.cs-label {
		display: block;
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #475569;
		margin-bottom: 3px;
	}
	.change-summary p {
		margin: 0;
		font-size: 12.5px;
		color: #0f172a;
		line-height: 1.45;
	}
	ul {
		margin: 0;
		padding-left: 18px;
	}
	li {
		margin: 2px 0;
	}
	.muted {
		color: #64748b;
	}
	.small {
		font-size: 12px;
	}
	.pattern {
		border-left: 5px solid var(--c);
		background: color-mix(in srgb, var(--c) 10%, white);
		padding: 6px 10px;
		margin-bottom: 6px;
	}
	.pattern p {
		margin: 4px 0 0;
	}
	.tag {
		display: inline-block;
		margin-left: 6px;
		font-size: 10.5px;
		padding: 0 5px;
		border: 1px solid #94a3b8;
		border-radius: 3px;
		color: #475569;
	}
	.tag.proposed {
		border-style: dashed;
	}
	.tag.bespoke {
		margin-left: 0;
		border: 1px dashed #475569;
		color: #0f172a;
		font-weight: 700;
	}
	.change {
		color: #0f172a;
	}
	.change.reused {
		color: #94a3b8;
	}
	.change.removed {
		text-decoration: line-through;
	}
	.dropped {
		color: #dc2626;
		font-weight: 600;
	}
	table {
		border-collapse: collapse;
		width: 100%;
		font-size: 12.5px;
	}
	td {
		border-top: 1px solid #e2e8f0;
		padding: 2px 4px;
	}
	tr.new td:first-child {
		font-weight: 700;
	}
	tr.removed td:first-child {
		text-decoration: line-through;
		color: #94a3b8;
	}
	.swatch {
		display: inline-block;
		width: 22px;
		height: 3px;
		margin-right: 8px;
		vertical-align: middle;
	}
	.warn {
		color: #c026d3;
	}
	dl {
		margin: 0;
	}
	dt {
		font-weight: 700;
		font-size: 12px;
	}
	dd {
		margin: 0 0 6px 0;
	}
	.route {
		margin: 0;
	}
	.link {
		border: 0;
		background: none;
		padding: 0;
		color: #2563eb;
		cursor: pointer;
		font: inherit;
		text-decoration: underline;
		touch-action: manipulation;
	}
	.meets {
		list-style: none;
		padding-left: 0;
	}
	.req-btn {
		display: block;
		width: 100%;
		padding: 3px 6px;
		border: 1px solid transparent;
		border-radius: 3px;
		background: none;
		text-align: left;
		font: inherit;
		color: inherit;
		cursor: pointer;
		touch-action: manipulation;
	}
	.req-btn:hover {
		background: #fef3c7;
	}
	.req-btn.on {
		background: #fde68a;
		border-color: #b45309;
	}
	.note {
		border: 1px solid #e2e8f0;
		padding: 6px 10px;
		margin-bottom: 6px;
	}
	.note.risk {
		border-color: #334155;
		border-width: 1.5px;
	}
	.note p {
		margin: 4px 0 0;
	}
	.disc {
		display: inline-grid;
		place-items: center;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		background: #0f172a;
		color: #fff;
		font-size: 10.5px;
		font-weight: 700;
		margin-right: 6px;
	}
	.plan-links {
		list-style: none;
		padding-left: 0;
	}
	.plan-links li {
		margin: 3px 0;
	}
	.collapse-banner {
		margin: 10px 0 8px;
		padding: 8px 10px;
		background: #f8fafc;
		border: 1px solid #cbd5e1;
		border-radius: 5px;
		display: flex;
		flex-direction: column;
		gap: 7px;
	}
	.collapse-banner-info {
		font-size: 12px;
		color: #334155;
	}
	.expand-btn {
		align-self: flex-start;
		border: 1px solid #2563eb;
		background: #eff6ff;
		color: #1d4ed8;
		border-radius: 4px;
		padding: 4px 10px;
		font: inherit;
		font-size: 12px;
		font-weight: 600;
		cursor: pointer;
		touch-action: manipulation;
	}
	.expand-btn:hover {
		background: #dbeafe;
	}
	.collapse-action-row {
		margin: 8px 0 4px;
	}
	.collapse-btn-subtle {
		border: 1px solid #cbd5e1;
		background: #f8fafc;
		color: #334155;
		border-radius: 4px;
		padding: 3px 9px;
		font: inherit;
		font-size: 12px;
		cursor: pointer;
	}
	.collapse-btn-subtle:hover {
		background: #e2e8f0;
	}
	.hidden-children {
		list-style: none;
		padding-left: 0;
	}
	.hidden-children li {
		margin: 2px 0;
	}
	.child-link {
		display: flex;
		align-items: center;
		width: 100%;
		gap: 4px;
		border: 1px solid transparent;
		border-radius: 3px;
		background: none;
		padding: 3px 5px;
		text-align: left;
		font: inherit;
		font-size: 12.5px;
		color: #1e293b;
		cursor: pointer;
	}
	.child-link:hover {
		background: #f1f5f9;
		border-color: #e2e8f0;
	}
	.child-title {
		font-weight: 500;
	}
	.bundle-list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.bundle-card {
		border: 1px solid #e2e8f0;
		border-radius: 4px;
		padding: 8px 10px;
		background: #ffffff;
	}
	.bundle-title {
		margin: 2px 0 2px;
		font-size: 13px;
	}
	.bundle-route {
		margin: 2px 0 4px;
		color: #475569;
	}
	.bundle-contract {
		margin-top: 6px;
		padding-top: 6px;
		border-top: 1px solid #e2e8f0;
	}
	.bundle-contract p {
		margin: 0 0 4px;
	}
</style>
