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
		<span aria-hidden="true">{open ? '▾' : '▸'}</span>
		<h3>Requirements</h3>
		<span class="count">
			{model.requirements?.length ?? 0}{#if durableCount}, {durableCount} durable{/if}{#if derivedCount}, {derivedCount} derived{/if}
		</span>
	</button>
	{#if open}
		<div class="list">
			{#each groups as grp (grp.id)}
				<h4>{grp.label}</h4>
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
										<span class="rid">{r.id}</span>
										<span class="rt">
											{r.title}{#if dBadge}<em class="tag durable">{dBadge}</em>{/if}{#if isDerived(r)}<em class="tag">derived · confirm</em>{/if}<span class="met">→ {n}</span>
											{#if r.target}<small class="meta target">Target: <code>{r.target}</code></small>{/if}
											{#if r.source}<small class="meta">Source: {r.source}</small>{/if}
										</span>
									</button>
								{:else}
									<div class="req">
										<span class="rid">{r.id}</span>
										<span class="rt">
											{r.title}{#if dBadge}<em class="tag durable">{dBadge}</em>{/if}{#if isDerived(r)}<em class="tag">derived · confirm</em>{/if}
											{#if r.target}<small class="meta target">Target: <code>{r.target}</code></small>{/if}
											{#if r.source}<small class="meta">Source: {r.source}</small>{/if}
										</span>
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
	.tag.durable {
		border-color: #1d4ed8;
		color: #1d4ed8;
		background: #eff6ff;
	}
	.row-wrap {
		display: flex;
		align-items: flex-start;
		gap: 2px;
	}
	.cmt-btn {
		flex: none;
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
		margin: 2px 0 8px 6px;
		padding: 4px 8px;
		background: #fff;
		border: 1px solid #e2e8f0;
		border-radius: 4px;
	}
	.meta.target code {
		font-size: 10.5px;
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
