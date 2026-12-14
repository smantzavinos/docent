<script lang="ts">
	import type { Comment, CommentTarget, Model, Profile } from '../model/types.js';
	import {
		detailLines,
		durableBadgeLabel,
		groupRequirementsForReview,
		isDerived,
		isDurable,
		satisfiedBy
	} from '../model/requirements.js';
	import { openCommentCounts } from '../model/comments.js';
	import CommentThread from './CommentThread.svelte';

	/**
	 * The model's requirements, first in the side column (DECISIONS 85). A requirement that some
	 * element or connector `satisfies` is a button: it lights them on the diagram, like a key row.
	 */
	let {
		model,
		profile,
		comments = [],
		isOn,
		ontoggle,
		onaddcomment,
		oneditcomment,
		onreplycomment,
		onresolvecomment,
		onreopencomment,
		ondeletecomment
	}: {
		model: Model;
		profile?: Profile;
		comments?: Comment[];
		isOn: (id: string) => boolean;
		ontoggle: (id: string) => void;
		onaddcomment?: (target: CommentTarget, body: string, author?: string, targetLabel?: string) => void;
		oneditcomment?: (id: string, body: string) => void;
		onreplycomment?: (id: string, body: string, author?: string) => void;
		onresolvecomment?: (id: string, resolution?: string) => void;
		onreopencomment?: (id: string) => void;
		ondeletecomment?: (id: string) => void;
	} = $props();

	const groups = $derived(groupRequirementsForReview(model.requirements ?? [], profile));
	const by = $derived(satisfiedBy(model));
	const derivedCount = $derived((model.requirements ?? []).filter(isDerived).length);
	const durableCount = $derived((model.requirements ?? []).filter(isDurable).length);
	const commentCounts = $derived(openCommentCounts(comments));
	const canComment = $derived(!!(onaddcomment && onreplycomment && onresolvecomment && onreopencomment && ondeletecomment));
	let open = $state(true);
	let openCommentId: string | undefined = $state();
</script>

<section class="reqs" aria-label="Requirements">
	<button class="head" onclick={() => (open = !open)} aria-expanded={open}>
		<span class="head-title">
			<span aria-hidden="true">{open ? '▾' : '▸'}</span>
			<h3>Requirements</h3>
		</span>
		<span class="counts">
			<span class="pill total">{model.requirements?.length ?? 0}</span>
			{#if durableCount}<span class="pill durable">{durableCount} durable</span>{/if}
			{#if derivedCount}<span class="pill derived">{derivedCount} derived</span>{/if}
		</span>
	</button>
	{#if open}
		<div class="list">
			{#each groups as grp (grp.id)}
				<h4 class="grp-head">
					<span>{grp.label}</span>
					<span class="grp-count">{grp.items.length}</span>
				</h4>
				<ul>
					{#each grp.items as r (r.id)}
						{@const n = by.get(r.id)?.length ?? 0}
						{@const details = detailLines(r)}
						{@const dBadge = durableBadgeLabel(r, profile)}
						{@const cCount = commentCounts.get(`requirement:${r.id}`) ?? 0}
						<li class:derived={isDerived(r)}>
							<div class="row-wrap">
								{#if n}
									<button class="req" class:on={isOn(r.id)} onclick={() => ontoggle(r.id)} title={`Highlight the ${n} item${n === 1 ? '' : 's'} that meet it`}>
										<span class="req-top">
											<span class="rid">{r.id}</span>
											{#if dBadge}<em class="tag durable">{dBadge}</em>{/if}
											{#if isDerived(r)}<em class="tag">derived · confirm</em>{/if}
											<span class="met">→ {n}</span>
										</span>
										<span class="rt">{r.title}</span>
										{#if r.target}<small class="meta target" title={r.target}>Target: <code>{r.target}</code></small>{/if}
										{#if r.source}<small class="meta">Source: {r.source}</small>{/if}
									</button>
								{:else}
									<div class="req">
										<span class="req-top">
											<span class="rid">{r.id}</span>
											{#if dBadge}<em class="tag durable">{dBadge}</em>{/if}
											{#if isDerived(r)}<em class="tag">derived · confirm</em>{/if}
										</span>
										<span class="rt">{r.title}</span>
										{#if r.target}<small class="meta target" title={r.target}>Target: <code>{r.target}</code></small>{/if}
										{#if r.source}<small class="meta">Source: {r.source}</small>{/if}
									</div>
								{/if}
								{#if canComment}
									<button
										class="cmt-btn"
										class:has-open={cCount > 0}
										title="Comment on this requirement"
										onclick={() => (openCommentId = openCommentId === r.id ? undefined : r.id)}
									>
										💬{#if cCount > 0}<span>{cCount}</span>{/if}
									</button>
								{/if}
							</div>
							{#if details.length}
								<details class="more">
									<summary>Details</summary>
									{#each details as line, i (i)}<p>{line}</p>{/each}
								</details>
							{/if}
							{#if canComment && openCommentId === r.id}
								<div class="req-comments">
									<CommentThread
										target={{ kind: 'requirement', id: r.id }}
										targetLabel={`${r.id} · ${r.title}`}
										{comments}
										compact={true}
										defaultOpenComposer={cCount === 0}
										onadd={onaddcomment!}
										onedit={oneditcomment}
										onreply={onreplycomment!}
										onresolve={onresolvecomment!}
										onreopen={onreopencomment!}
										ondelete={ondeletecomment!}
									/>
								</div>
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
		margin: 10px 10px 0;
		padding: 8px 10px;
		border-left: 3px solid #b45309;
		border-radius: 0 4px 4px 0;
		background: #fffdf7;
		font-size: 12.5px;
		min-width: 0;
	}
	.head {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 8px;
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
	.head-title {
		display: inline-flex;
		align-items: baseline;
		gap: 5px;
	}
	h3 {
		margin: 0;
		font-size: 10.5px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #b45309;
	}
	.counts {
		display: inline-flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px;
		margin-left: auto;
	}
	.pill {
		display: inline-flex;
		align-items: center;
		padding: 0 5px;
		border-radius: 999px;
		font-size: 10.5px;
		font-weight: 600;
		line-height: 1.5;
		white-space: nowrap;
	}
	.pill.total {
		background: #fef3c7;
		color: #92400e;
	}
	.pill.durable {
		background: #eff6ff;
		color: #1d4ed8;
	}
	.pill.derived {
		background: #fffbeb;
		color: #b45309;
		border: 1px solid #f59e0b;
	}
	.list {
		min-width: 0;
	}
	.grp-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 6px;
		margin: 10px 0 4px;
		padding-bottom: 3px;
		border-bottom: 1px solid #f3e8c8;
		font-size: 10px;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: #64748b;
	}
	.grp-head:first-child {
		margin-top: 6px;
	}
	.grp-count {
		flex: none;
		font-weight: 700;
		color: #94a3b8;
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	li + li {
		margin-top: 4px;
		padding-top: 4px;
		border-top: 1px solid #f5ebd1;
	}
	.row-wrap {
		display: flex;
		align-items: flex-start;
		gap: 2px;
		min-width: 0;
	}
	.req {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 3px;
		box-sizing: border-box;
		padding: 4px 5px;
		border: 1px solid transparent;
		border-radius: 4px;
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
	.req-top {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 3px 6px;
		min-width: 0;
	}
	.rid {
		font-size: 11.5px;
		font-weight: 700;
		color: #92400e;
		overflow-wrap: anywhere;
		line-height: 1.3;
	}
	.rt {
		display: block;
		min-width: 0;
		overflow-wrap: break-word;
	}
	.tag {
		display: inline-block;
		padding: 0 5px;
		border: 1px solid #b45309;
		border-radius: 2px;
		color: #b45309;
		font-size: 9.5px;
		font-style: normal;
		font-weight: 700;
		letter-spacing: 0.04em;
		text-transform: uppercase;
		line-height: 1.45;
		background: #fffbeb;
		white-space: nowrap;
	}
	.tag.durable {
		border-color: #93c5fd;
		color: #1d4ed8;
		background: #eff6ff;
	}
	.met {
		margin-left: auto;
		color: #64748b;
		font-size: 11px;
		font-weight: 600;
		white-space: nowrap;
	}
	.cmt-btn {
		flex: none;
		margin-top: 2px;
		border: 1px solid transparent;
		background: none;
		border-radius: 3px;
		padding: 2px 4px;
		font-size: 11px;
		color: #94a3b8;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}
	.cmt-btn:hover {
		background: #fef3c7;
		color: #92400e;
	}
	.cmt-btn.has-open {
		color: #92400e;
		background: #fef3c7;
		border-color: #f59e0b;
		font-weight: 700;
	}
	.req-comments {
		margin: 4px 0 6px;
		padding: 4px 8px;
		background: #fff;
		border: 1px solid #e2e8f0;
		border-radius: 4px;
	}
	.meta {
		display: block;
		min-width: 0;
		color: #64748b;
		font-size: 11px;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}
	.meta.target code {
		font-size: 10.5px;
		overflow-wrap: anywhere;
	}
	.more {
		margin: 2px 5px 4px;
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
		overflow-wrap: break-word;
	}
</style>
