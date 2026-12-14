<script lang="ts">
	import type { Comment, CommentTarget, Model } from '../model/types.js';
	import {
		commentTargetKey,
		formatCommentsMarkdown,
		openComments,
		resolveCommentTarget,
		resolvedComments
	} from '../model/comments.js';

	let {
		model,
		comments = [],
		liveWriteBack = false,
		saveState = 'idle',
		saveError = '',
		pendingCount = 0,
		onretry,
		onnavigate,
		onadd,
		onedit,
		onreply,
		onresolve,
		onreopen,
		ondelete,
		ondownload,
		onclose
	}: {
		model: Model;
		comments?: Comment[];
		liveWriteBack?: boolean;
		saveState?: 'idle' | 'saving' | 'saved' | 'error';
		saveError?: string;
		pendingCount?: number;
		onretry?: () => void;
		onnavigate: (target: CommentTarget) => void;
		onadd: (target: CommentTarget, body: string, author?: string, targetLabel?: string) => void;
		onedit?: (id: string, body: string) => void;
		onreply: (id: string, body: string, author?: string) => void;
		onresolve: (id: string, resolution?: string) => void;
		onreopen: (id: string) => void;
		ondelete: (id: string) => void;
		ondownload: () => void;
		onclose: () => void;
	} = $props();

	let filterStatus: 'open' | 'resolved' | 'all' = $state('open');
	let composerOpen = $state(false);
	let newBody = $state('');
	let copied = $state(false);
	let editingId: string | undefined = $state();
	let editText = $state('');
	let replyingTo: string | undefined = $state();
	let replyText = $state('');
	let resolvingId: string | undefined = $state();
	let resolutionText = $state('');

	const open = $derived(openComments(comments));
	const resolved = $derived(resolvedComments(comments));
	const visible = $derived(filterStatus === 'open' ? open : filterStatus === 'resolved' ? resolved : comments);

	function copyOpenMarkdown() {
		const md = formatCommentsMarkdown(model, open);
		if (typeof navigator !== 'undefined' && navigator.clipboard) {
			navigator.clipboard.writeText(md).then(() => {
				copied = true;
				setTimeout(() => (copied = false), 1800);
			});
		}
	}

	function submitModelComment() {
		const trimmed = newBody.trim();
		if (!trimmed) return;
		onadd({ kind: 'model' }, trimmed, undefined, model.title);
		newBody = '';
		composerOpen = false;
		filterStatus = 'open';
	}

	function startEdit(c: Comment) {
		editingId = c.id;
		editText = c.body;
		replyingTo = undefined;
		resolvingId = undefined;
	}

	function cancelEdit() {
		editingId = undefined;
		editText = '';
	}

	function submitEdit(id: string) {
		const trimmed = editText.trim();
		if (!trimmed || !onedit) return;
		onedit(id, trimmed);
		editingId = undefined;
		editText = '';
	}

	function submitReply(id: string) {
		const trimmed = replyText.trim();
		if (!trimmed) return;
		onreply(id, trimmed);
		replyText = '';
		replyingTo = undefined;
	}

	function submitResolve(id: string) {
		onresolve(id, resolutionText.trim() || undefined);
		resolutionText = '';
		resolvingId = undefined;
	}
</script>

<aside class="drawer" aria-label="Review comments">
	<header class="drawer-head">
		<div>
			<h2>Review comments</h2>
			<p class="status">
				{#if liveWriteBack}
					{#if saveState === 'saving'}
						Saving to model JSON…
					{:else if saveState === 'error' || pendingCount > 0}
						<span class="err">
							{pendingCount > 0
								? `${pendingCount} unsaved change${pendingCount === 1 ? '' : 's'} backed up locally`
								: 'Save failed'}
							{#if saveError}: {saveError}{/if}
						</span>
						{#if onretry}
							<button class="retry-btn" onclick={onretry}>Retry save</button>
						{/if}
					{:else}
						Auto-saves to <code>model.docent.json</code>
					{/if}
				{:else}
					Local draft — download JSON or copy Markdown to share
				{/if}
			</p>
		</div>
		<button class="close" onclick={onclose} aria-label="Close comments">×</button>
	</header>

	<div class="toolbar">
		<div class="seg" role="tablist" aria-label="Filter comments">
			<button role="tab" aria-selected={filterStatus === 'open'} class:active={filterStatus === 'open'} onclick={() => (filterStatus = 'open')}>
				Open ({open.length})
			</button>
			<button role="tab" aria-selected={filterStatus === 'resolved'} class:active={filterStatus === 'resolved'} onclick={() => (filterStatus = 'resolved')}>
				Resolved ({resolved.length})
			</button>
			<button role="tab" aria-selected={filterStatus === 'all'} class:active={filterStatus === 'all'} onclick={() => (filterStatus = 'all')}>
				All ({comments.length})
			</button>
		</div>
		<div class="tool-actions">
			<button onclick={() => (composerOpen = !composerOpen)}>{composerOpen ? 'Cancel' : '+ Model comment'}</button>
			<button onclick={copyOpenMarkdown} disabled={!open.length} title="Copy open comments as Markdown for AI review">
				{copied ? 'Copied!' : 'Copy open (MD)'}
			</button>
			<button onclick={ondownload} title="Download model JSON including comments">Download JSON</button>
		</div>
	</div>

	{#if composerOpen}
		<div class="composer">
			<textarea
				rows="3"
				placeholder="Comment on the overall model or plan…"
				bind:value={newBody}
				onkeydown={(e) => {
					if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
						e.preventDefault();
						submitModelComment();
					}
				}}
			></textarea>
			<div class="actions">
				<button class="primary" onclick={submitModelComment} disabled={!newBody.trim()}>Post comment</button>
			</div>
		</div>
	{/if}

	<div class="list">
		{#if !visible.length}
			<p class="empty">
				{#if filterStatus === 'open'}
					No open comments. Click any element, connector, requirement, tour step, sequence step, or plan item to add one.
				{:else}
					No {filterStatus === 'resolved' ? 'resolved ' : ''}comments yet.
				{/if}
			</p>
		{:else}
			{#each visible as c (c.id)}
				{@const res = resolveCommentTarget(model, c.target)}
				{@const targetKey = commentTargetKey(c.target)}
				<article class="card" class:resolved={c.status === 'resolved'}>
					<div class="card-top">
						<code class="cid">{c.id}</code>
						<button class="target-btn" onclick={() => onnavigate(c.target)} title={`Jump to ${targetKey}`}>
							<span class="tkey">{targetKey}</span>
							<span class="tlabel">{res.exists ? res.label : (c.targetLabel ?? res.label)}</span>
							{#if !res.exists}<span class="orphan">deleted</span>{/if}
						</button>
					</div>
					{#if editingId === c.id}
						<div class="inline-form">
							<textarea
								rows="3"
								aria-label="Edit comment"
								bind:value={editText}
								onkeydown={(e) => {
									if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
										e.preventDefault();
										submitEdit(c.id);
									} else if (e.key === 'Escape') {
										e.preventDefault();
										e.stopPropagation();
										cancelEdit();
									}
								}}
							></textarea>
							<div class="actions">
								<button class="primary" onclick={() => submitEdit(c.id)} disabled={!editText.trim()}>Save</button>
								<button onclick={cancelEdit}>Cancel</button>
							</div>
						</div>
					{:else}
						<p class="body">{c.body}</p>
					{/if}
					{#if c.replies?.length}
						<ul class="replies">
							{#each c.replies as r, i (i)}
								<li><strong>{r.author ?? 'reply'}</strong>: {r.body}</li>
							{/each}
						</ul>
					{/if}
					{#if c.status === 'resolved' && c.resolution}
						<p class="resolution"><strong>Resolution:</strong> {c.resolution}</p>
					{/if}

					{#if editingId === c.id}
						<!-- Edit controls rendered inline above -->
					{:else if replyingTo === c.id}
						<div class="inline-form">
							<textarea
								rows="2"
								placeholder="Write a reply…"
								bind:value={replyText}
								onkeydown={(e) => {
									if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
										e.preventDefault();
										submitReply(c.id);
									}
								}}
							></textarea>
							<div class="actions">
								<button class="primary" onclick={() => submitReply(c.id)} disabled={!replyText.trim()}>Reply</button>
								<button onclick={() => { replyingTo = undefined; replyText = ''; }}>Cancel</button>
							</div>
						</div>
					{:else if resolvingId === c.id}
						<div class="inline-form">
							<input
								type="text"
								placeholder="Resolution note (optional)…"
								bind:value={resolutionText}
								onkeydown={(e) => {
									if (e.key === 'Enter') {
										e.preventDefault();
										submitResolve(c.id);
									}
								}}
							/>
							<div class="actions">
								<button class="primary" onclick={() => submitResolve(c.id)}>Mark resolved</button>
								<button onclick={() => { resolvingId = undefined; resolutionText = ''; }}>Cancel</button>
							</div>
						</div>
					{:else}
						<div class="actions">
							{#if onedit}
								<button onclick={() => startEdit(c)}>Edit</button>
							{/if}
							{#if c.status === 'open'}
								<button onclick={() => { replyingTo = c.id; resolvingId = undefined; editingId = undefined; replyText = ''; }}>Reply</button>
								<button onclick={() => { resolvingId = c.id; replyingTo = undefined; editingId = undefined; resolutionText = ''; }}>Resolve</button>
							{:else}
								<button onclick={() => onreopen(c.id)}>Reopen</button>
							{/if}
							<button class="danger" onclick={() => ondelete(c.id)}>Delete</button>
						</div>
					{/if}
				</article>
			{/each}
		{/if}
	</div>
</aside>

<style>
	.drawer {
		display: flex;
		flex-direction: column;
		height: 100%;
		padding: 14px 16px 20px;
		box-sizing: border-box;
		font-size: 13px;
		color: #0f172a;
	}
	.drawer-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 10px;
	}
	h2 {
		margin: 0;
		font-size: 16px;
	}
	.status {
		margin: 2px 0 0;
		font-size: 11.5px;
		color: #64748b;
	}
	.err {
		color: #b91c1c;
		font-weight: 600;
	}
	.retry-btn {
		margin-left: 6px;
		font: inherit;
		font-size: 11px;
		padding: 1px 6px;
		border: 1px solid #b91c1c;
		border-radius: 3px;
		background: #fef2f2;
		color: #991b1b;
		cursor: pointer;
	}
	.retry-btn:hover {
		background: #fee2e2;
	}
	.close {
		border: 0;
		background: none;
		font-size: 22px;
		cursor: pointer;
		color: #64748b;
		padding: 0 4px;
		line-height: 1;
	}
	.toolbar {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin-bottom: 10px;
		padding-bottom: 10px;
		border-bottom: 1px solid #e2e8f0;
	}
	.seg {
		display: flex;
	}
	.seg button {
		flex: 1;
		font: inherit;
		font-size: 12px;
		padding: 4px 8px;
		border: 1px solid #cbd5e1;
		background: #fff;
		color: #334155;
		cursor: pointer;
		margin-left: -1px;
	}
	.seg button:first-child {
		border-radius: 4px 0 0 4px;
		margin-left: 0;
	}
	.seg button:last-child {
		border-radius: 0 4px 4px 0;
	}
	.seg button.active {
		background: #0f172a;
		border-color: #0f172a;
		color: #fff;
		font-weight: 600;
	}
	.tool-actions {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	.tool-actions button,
	.actions button {
		font: inherit;
		font-size: 11.5px;
		padding: 3px 8px;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		background: #fff;
		color: #334155;
		cursor: pointer;
	}
	.tool-actions button:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.composer,
	.inline-form {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-bottom: 10px;
	}
	textarea,
	input[type='text'] {
		width: 100%;
		box-sizing: border-box;
		font: inherit;
		font-size: 12.5px;
		padding: 6px 8px;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		color: #0f172a;
		background: #fff;
	}
	.list {
		flex: 1;
		overflow-y: auto;
	}
	.empty {
		color: #64748b;
		font-size: 12.5px;
		line-height: 1.5;
	}
	.card {
		border: 1px solid #e2e8f0;
		border-left: 3px solid #f59e0b;
		border-radius: 4px;
		padding: 9px 10px;
		margin-bottom: 10px;
		background: #fffdf7;
	}
	.card.resolved {
		border-left-color: #10b981;
		background: #f8fafc;
	}
	.card-top {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-bottom: 5px;
		flex-wrap: wrap;
	}
	.cid {
		font-weight: 700;
		font-size: 11.5px;
	}
	.target-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		border: 1px solid #cbd5e1;
		background: #fff;
		border-radius: 4px;
		padding: 2px 7px;
		font: inherit;
		font-size: 11.5px;
		color: #1d4ed8;
		cursor: pointer;
		max-width: 100%;
	}
	.target-btn:hover {
		background: #eff6ff;
		border-color: #93c5fd;
	}
	.tkey {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 10.5px;
		color: #64748b;
	}
	.tlabel {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.orphan {
		font-size: 10px;
		text-transform: uppercase;
		padding: 0 4px;
		border-radius: 2px;
		background: #fee2e2;
		color: #991b1b;
	}
	.body {
		margin: 0 0 6px;
		white-space: pre-wrap;
		line-height: 1.45;
	}
	.replies {
		list-style: none;
		margin: 4px 0 6px;
		padding: 4px 0 0 8px;
		border-left: 2px solid #cbd5e1;
		font-size: 12px;
		color: #334155;
	}
	.resolution {
		margin: 4px 0 6px;
		font-size: 12px;
		color: #065f46;
	}
	.actions {
		display: flex;
		gap: 6px;
		flex-wrap: wrap;
	}
	button.primary {
		background: #2563eb;
		border-color: #2563eb;
		color: #fff;
		font-weight: 600;
	}
	button.danger {
		color: #b91c1c;
	}
</style>
