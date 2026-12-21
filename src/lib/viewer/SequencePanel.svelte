<script lang="ts">
	import type { Comment, CommentTarget } from '../model/types.js';
	import type { SequenceDiagram } from '../render/sequence.js';
	import { changeStyle } from '../render/node.js';
	import CommentThread from './CommentThread.svelte';

	let {
		diagram,
		id,
		comments = [],
		onselect,
		ontogglecollapse,
		onexpandcontainers,
		onaddcomment,
		oneditcomment,
		onreplycomment,
		onresolvecomment,
		onreopencomment,
		ondeletecomment
	}: {
		diagram: SequenceDiagram;
		id: string;
		comments?: Comment[];
		onselect: (id: string | undefined) => void;
		ontogglecollapse?: (containerId: string) => void;
		onexpandcontainers?: (containerIds: string[], selectId?: string) => void;
		onaddcomment?: (target: CommentTarget, body: string, author?: string, targetLabel?: string) => void;
		oneditcomment?: (id: string, body: string) => void;
		onreplycomment?: (id: string, body: string, author?: string) => void;
		onresolvecomment?: (id: string, resolution?: string) => void;
		onreopencomment?: (id: string) => void;
		ondeletecomment?: (id: string) => void;
	} = $props();

	const profile = $derived(diagram.profile);
	const participant = $derived(diagram.participants.find((p) => p.id === id));
	const msg = $derived(diagram.messages.find((m) => m.key === id));
	const internalSummary = $derived(diagram.internalSummaries.find((s) => s.key === id));
	const reroutedContainers = $derived.by(() => {
		if (!msg?.rerouted) return [];
		const out = new Set<string>();
		if (msg.from !== msg.originalFrom && diagram.collapsed.has(msg.from)) out.add(msg.from);
		if (msg.to !== msg.originalTo && diagram.collapsed.has(msg.to)) out.add(msg.to);
		return [...out];
	});
	const list = (x: string | string[] | undefined) => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
	const title = (eid: string) => diagram.elementsById.get(eid)?.title ?? eid;
	const isUrl = (s: string) => /^https?:\/\//.test(s);
	const changeLabel = (c: string | undefined) => {
		const st = changeStyle(profile, c);
		return Object.values(profile.changeStates).find((x) => x.style === st)?.label ?? st;
	};
	const patternInfo = (pid: string) => {
		const p = diagram.patterns.get(pid);
		const fam = p ? profile.patternFamilies[p.family] : undefined;
		return {
			id: pid,
			label: p?.label ?? pid,
			family: fam?.label,
			colour: p?.colour ?? fam?.colour ?? '#64748b',
			status: p?.status,
			catalog: p?.catalog,
			description: p?.description,
			code: p?.code
		};
	};
	const contract = $derived(
		msg?.resolved.contract ? diagram.model.contracts?.find((c) => c.id === msg!.resolved.contract) : undefined
	);
	const canComment = $derived(!!(onaddcomment && onreplycomment && onresolvecomment && onreopencomment && ondeletecomment));
	const commentTarget: CommentTarget | undefined = $derived(
		participant
			? { kind: 'element', id: participant.id }
			: msg
				? { kind: 'sequence', id: diagram.sequence.id, subId: msg.message.id ?? msg.key }
				: undefined
	);
	const commentTargetLabel = $derived(
		participant
			? participant.el.title
			: msg
				? `${diagram.sequence.title} · ${msg.resolved.label || `${title(msg.from)} → ${title(msg.to)}`}`
				: id
	);
</script>

<aside class="panel">
	<button class="close" onclick={() => onselect(undefined)} aria-label="Close">×</button>

	{#if participant}
		{@const e = participant.el}
		<p class="kind">
			{profile.elementKinds[e.kind]?.label ?? e.kind} ·
			<span class="change {changeStyle(profile, e.change)}">{changeLabel(e.change)}</span>
		</p>
		<h2>{e.title}</h2>
		{#if e.subtitle}<p class="sub">{e.subtitle}</p>{/if}

		{#if participant.collapsed && participant.hiddenParticipants?.length}
			<div class="collapse-banner">
				<div class="collapse-banner-info">
					<strong>Collapsed container lifeline</strong> · {participant.hiddenParticipants.length} hidden participant{participant.hiddenParticipants.length === 1 ? '' : 's'}
				</div>
				{#if ontogglecollapse}
					<button class="expand-btn" onclick={() => ontogglecollapse(participant.id)}>▸ Expand container</button>
				{/if}
			</div>
			<h3>Participants inside ({participant.hiddenParticipants.length})</h3>
			<ul class="hidden-children">
				{#each participant.hiddenParticipants as hp (hp.id)}
					{@const cs = changeStyle(profile, hp.el.change)}
					<li>
						{#if onexpandcontainers}
							<button class="child-link" onclick={() => onexpandcontainers([participant.id], hp.id)}>
								<span class="child-title">{hp.label}</span>
								{#if cs !== 'reused'}<span class="tag">{changeLabel(hp.el.change)}</span>{/if}
							</button>
						{:else}
							<span class="child-title">{hp.label}</span>
							{#if cs !== 'reused'}<span class="tag">{changeLabel(hp.el.change)}</span>{/if}
						{/if}
					</li>
				{/each}
			</ul>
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
					{#if p.catalog}
						<div class="small">
							Catalog: {#if isUrl(p.catalog)}<a href={p.catalog} target="_blank" rel="noreferrer">{p.catalog}</a>{:else}<code>{p.catalog}</code>{/if}
						</div>
					{/if}
				</div>
			{/each}
		{/if}

		{#if list(e.details).length}
			<h3>Details</h3>
			<ul>
				{#each list(e.details) as d, i (i)}<li>{d}</li>{/each}
			</ul>
		{/if}

		{#if e.fields?.length}
			<h3>Fields</h3>
			<table>
				<tbody>
					{#each e.fields as f (f.id)}
						<tr class={changeStyle(profile, f.change)}>
							<td>{f.title ?? f.id}</td>
							<td class="muted">{f.type ?? ''}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		{/if}
	{:else if internalSummary}
		<p class="kind">Internal steps · {internalSummary.messages.length} hidden</p>
		<h2>Inside {title(internalSummary.containerId)}</h2>
		{#if onexpandcontainers}
			<div class="collapse-banner">
				<div class="collapse-banner-info">Messages between participants inside this collapsed container</div>
				<button
					class="expand-btn"
					onclick={() => onexpandcontainers([internalSummary.containerId], internalSummary.messages[0]?.key)}
				>
					▸ Expand {title(internalSummary.containerId)}
				</button>
			</div>
		{/if}
		<h3>Hidden messages ({internalSummary.messages.length})</h3>
		<div class="internal-list">
			{#each internalSummary.messages as im (im.key)}
				{@const enf = im.resolved.enforcement ? profile.enforcement[im.resolved.enforcement] : undefined}
				{@const kind = im.resolved.kind ? profile.relationshipKinds[im.resolved.kind] : undefined}
				<div class="internal-card">
					<p class="kind">
						Step {im.stepIndex} · {im.resolved.style === 'return' ? 'Return' : kind?.label ?? im.resolved.style}
						{#if im.resolved.change}
							· <span class="change {changeStyle(profile, im.resolved.change)}">{changeLabel(im.resolved.change)}</span>
						{/if}
					</p>
					<p class="internal-title"><strong>{im.resolved.label || `${title(im.resolved.from)} → ${title(im.resolved.to)}`}</strong></p>
					<p class="small muted internal-route">
						{title(im.resolved.from)} {im.resolved.style === 'return' ? '⇢' : '→'} {title(im.resolved.to)}
					</p>
					{#if im.resolved.data}
						<pre class="payload small-payload"><code>{im.resolved.data}</code></pre>
					{/if}
					{#if enf}
						<p class="small"><span class="swatch" style:background={enf.colour}></span>{enf.label}</p>
					{/if}
				</div>
			{/each}
		</div>
	{:else if msg}
		{@const r = msg.resolved}
		{@const enf = r.enforcement ? profile.enforcement[r.enforcement] : undefined}
		{@const kind = r.kind ? profile.relationshipKinds[r.kind] : undefined}
		<p class="kind">
			{msg.rerouted ? 'Re-routed · ' : ''}Step {msg.stepIndex} · {msg.style === 'return' ? 'Return' : kind?.label ?? msg.style}
			{#if r.change}
				· <span class="change {changeStyle(profile, r.change)}">{changeLabel(r.change)}</span>
			{/if}
		</p>
		<h2>{r.label || `${title(msg.originalFrom)} → ${title(msg.originalTo)}`}</h2>
		<p class="route">
			{#if msg.rerouted}
				<span>{title(msg.originalFrom)}</span>
				{msg.style === 'return' ? '⇢' : '→'}
				<span>{title(msg.originalTo)}</span>
				<span class="muted small"> (shown on {title(msg.from)} {msg.style === 'return' ? '⇢' : '→'} {title(msg.to)})</span>
			{:else}
				<button class="link" onclick={() => onselect(msg.from)}>{title(msg.from)}</button>
				{msg.style === 'return' ? '⇢' : '→'}
				<button class="link" onclick={() => onselect(msg.to)}>{title(msg.to)}</button>
			{/if}
		</p>
		{#if msg.rerouted && reroutedContainers.length && onexpandcontainers}
			<div class="collapse-banner">
				<div class="collapse-banner-info">Endpoint hidden inside collapsed container{reroutedContainers.length === 1 ? '' : 's'}</div>
				<button class="expand-btn" onclick={() => onexpandcontainers(reroutedContainers, msg.key)}>
					{reroutedContainers.length === 1 ? `▸ Expand ${title(reroutedContainers[0])}` : `▸ Expand containers (${reroutedContainers.length})`}
				</button>
			</div>
		{/if}

		{#if r.data}
			<h3>Data payload</h3>
			<pre class="payload"><code>{r.data}</code></pre>
		{/if}

		{#if enf}
			<h3>Enforcement</h3>
			<p><span class="swatch" style:background={enf.colour}></span><strong>{enf.label}</strong></p>
			{#if enf.description}<p class="small muted">{enf.description}</p>{/if}
		{/if}

		{#if msg.rel}
			<h3>Linked relationship</h3>
			<p class="small muted"><code>{msg.rel.id}</code> ({kind?.label ?? msg.rel.kind})</p>
		{:else if msg.from !== msg.to && msg.style !== 'return'}
			<p class="small muted">Unlinked sequence message (not bound to a model relationship).</p>
		{/if}

		{#if list(msg.message.details).length || list(msg.rel?.details).length}
			<h3>Details</h3>
			<ul>
				{#each [...list(msg.message.details), ...list(msg.rel?.details)] as d, i (i)}<li>{d}</li>{/each}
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

		{#if msg.rel?.divergence}
			<h3>Divergence</h3>
			<p>
				{typeof msg.rel.divergence === 'string'
					? msg.rel.divergence
					: `${msg.rel.divergence.id}${msg.rel.divergence.text ? ` — ${msg.rel.divergence.text}` : ''}`}
			</p>
		{/if}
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
	.payload {
		margin: 0;
		padding: 8px 10px;
		background: #f1f5f9;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		font-size: 12px;
		overflow-x: auto;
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
	.change.reused {
		color: #94a3b8;
	}
	.change.removed {
		text-decoration: line-through;
	}
	.route {
		margin: 6px 0 0;
		font-size: 13px;
	}
	.link {
		border: 0;
		background: none;
		padding: 0;
		font: inherit;
		color: #2563eb;
		cursor: pointer;
		text-decoration: underline;
	}
	.swatch {
		display: inline-block;
		width: 12px;
		height: 12px;
		border-radius: 2px;
		margin-right: 6px;
		vertical-align: -1px;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 12.5px;
	}
	td {
		padding: 3px 4px;
		border-bottom: 1px solid #f1f5f9;
	}
	tr.removed td {
		text-decoration: line-through;
		color: #94a3b8;
	}
	dl {
		margin: 0;
	}
	dt {
		font-weight: 600;
		font-size: 12px;
		color: #334155;
		margin-top: 6px;
	}
	dd {
		margin: 2px 0 0;
		color: #475569;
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
	.internal-list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.internal-card {
		border: 1px solid #e2e8f0;
		border-radius: 4px;
		padding: 8px 10px;
		background: #ffffff;
	}
	.internal-title {
		margin: 2px 0 2px;
		font-size: 13px;
	}
	.internal-route {
		margin: 2px 0 4px;
	}
	.small-payload {
		margin-top: 4px;
		padding: 5px 7px;
		font-size: 11px;
	}
</style>
