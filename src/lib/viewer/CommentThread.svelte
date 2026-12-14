<script lang="ts">
	import type { Comment, CommentTarget } from '../model/types.js';
	import { commentsForTarget } from '../model/comments.js';

	let {
		target,
		targetLabel,
		comments = [],
		compact = false,
		defaultOpenComposer = false,
		onadd,
		onedit,
		onreply,
		onresolve,
		onreopen,
		ondelete
	}: {
		target: CommentTarget;
		targetLabel?: string;
		comments?: Comment[];
		compact?: boolean;
		defaultOpenComposer?: boolean;
		onadd: (target: CommentTarget, body: string, author?: string, targetLabel?: string) => void;
		onedit?: (id: string, body: string) => void;
		onreply: (id: string, body: string, author?: string) => void;
		onresolve: (id: string, resolution?: string) => void;
		onreopen: (id: string) => void;
		ondelete: (id: string) => void;
	} = $props();

	const AUTHOR_KEY = 'docent:comment-author';
	const readAuthor = () => {
		try {
			return (typeof localStorage !== 'undefined' && localStorage.getItem(AUTHOR_KEY)) || 'human';
		} catch {
			return 'human';
		}
	};
	const saveAuthor = (val: string) => {
		try {
			if (typeof localStorage !== 'undefined' && val.trim()) localStorage.setItem(AUTHOR_KEY, val.trim());
		} catch {
			/* ignore storage errors */
		}
	};

	const matching = $derived(commentsForTarget(comments, target));
	const openList = $derived(matching.filter((c) => c.status === 'open'));
	const resolvedList = $derived(matching.filter((c) => c.status === 'resolved'));

	let composerOpen = $state(false);
	let body = $state('');
	let author = $state(readAuthor());
	let editingId: string | undefined = $state();
	let editText = $state('');
	let replyingTo: string | undefined = $state();
	let replyText = $state('');
	let resolvingId: string | undefined = $state();
	let resolutionText = $state('');
	let showResolved = $state(false);

	$effect(() => {
		if (defaultOpenComposer) composerOpen = true;
	});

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

	function submitNew() {
		const trimmed = body.trim();
		if (!trimmed) return;
		saveAuthor(author);
		onadd(target, trimmed, author.trim() || 'human', targetLabel);
		body = '';
		composerOpen = false;
	}

	function submitReply(id: string) {
		const trimmed = replyText.trim();
		if (!trimmed) return;
		saveAuthor(author);
		onreply(id, trimmed, author.trim() || 'human');
		replyText = '';
		replyingTo = undefined;
	}

	function submitResolve(id: string) {
		onresolve(id, resolutionText.trim() || undefined);
		resolutionText = '';
		resolvingId = undefined;
	}

	function formatTime(iso?: string): string {
		if (!iso) return '';
		try {
			const d = new Date(iso);
			if (Number.isNaN(d.getTime())) return iso;
			return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
		} catch {
			return iso;
		}
	}
</script>

<div class="thread" class:compact>
	<div class="thread-head">
		<span class="heading">
			Comments
			{#if openList.length}<span class="pill open">{openList.length} open</span>{/if}
			{#if resolvedList.length}<span class="pill resolved">{resolvedList.length} resolved</span>{/if}
		</span>
		<button class="add-btn" onclick={() => (composerOpen = !composerOpen)}>
			{composerOpen ? 'Cancel' : '+ Comment'}
		</button>
	</div>

	{#if composerOpen}
		<div class="composer">
			<textarea
				rows={compact ? 2 : 3}
				placeholder="Add a review comment…"
				bind:value={body}
				onkeydown={(e) => {
					if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
						e.preventDefault();
						submitNew();
					}
				}}
			></textarea>
			<div class="composer-bar">
				<input class="author-in" type="text" placeholder="Author" aria-label="Comment author" bind:value={author} />
				<button class="primary" onclick={submitNew} disabled={!body.trim()}>Post</button>
			</div>
		</div>
	{/if}

	{#each openList as c (c.id)}
		<article class="card open">
			<div class="meta">
				<code class="cid">{c.id}</code>
				<span class="who">{c.author ?? 'reviewer'}</span>
				{#if c.createdAt}<span class="time">{formatTime(c.createdAt)}</span>{/if}
			</div>
			{#if editingId === c.id}
				<div class="inline-form">
					<textarea
						rows={compact ? 2 : 3}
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
						<li>
							<strong>{r.author ?? 'reply'}</strong>
							{#if r.createdAt}<span class="time">{formatTime(r.createdAt)}</span>{/if}: {r.body}
						</li>
					{/each}
				</ul>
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
					<button onclick={() => { replyingTo = c.id; resolvingId = undefined; editingId = undefined; replyText = ''; }}>Reply</button>
					<button onclick={() => { resolvingId = c.id; replyingTo = undefined; editingId = undefined; resolutionText = ''; }}>Resolve</button>
					<button class="danger" onclick={() => ondelete(c.id)} title="Delete comment">Delete</button>
				</div>
			{/if}
		</article>
	{/each}

	{#if resolvedList.length}
		<button class="resolved-toggle" onclick={() => (showResolved = !showResolved)}>
			{showResolved ? '▾' : '▸'} {resolvedList.length} resolved comment{resolvedList.length === 1 ? '' : 's'}
		</button>
		{#if showResolved}
			{#each resolvedList as c (c.id)}
				<article class="card resolved">
					<div class="meta">
						<code class="cid">{c.id}</code>
						<span class="who">{c.author ?? 'reviewer'}</span>
						<span class="pill resolved">resolved</span>
					</div>
					{#if editingId === c.id}
						<div class="inline-form">
							<textarea
								rows={compact ? 2 : 3}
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
					{#if c.resolution}
						<p class="resolution"><strong>Resolution:</strong> {c.resolution}</p>
					{/if}
					{#if editingId !== c.id}
						<div class="actions">
							{#if onedit}
								<button onclick={() => startEdit(c)}>Edit</button>
							{/if}
							<button onclick={() => onreopen(c.id)}>Reopen</button>
							<button class="danger" onclick={() => ondelete(c.id)}>Delete</button>
						</div>
					{/if}
				</article>
			{/each}
		{/if}
	{/if}
</div>

<style>
	.thread {
		margin-top: 14px;
		padding-top: 12px;
		border-top: 1px solid #e2e8f0;
		font-size: 12.5px;
	}
	.thread.compact {
		margin-top: 6px;
		padding-top: 6px;
	}
	.thread-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 8px;
	}
	.heading {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #475569;
	}
	.pill {
		font-size: 10px;
		font-weight: 700;
		padding: 1px 6px;
		border-radius: 999px;
		text-transform: uppercase;
		letter-spacing: 0.04em;
	}
	.pill.open {
		background: #fef3c7;
		color: #92400e;
		border: 1px solid #f59e0b;
	}
	.pill.resolved {
		background: #ecfdf5;
		color: #065f46;
		border: 1px solid #a7f3d0;
	}
	.add-btn {
		font: inherit;
		font-size: 11.5px;
		padding: 2px 8px;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		background: #fff;
		color: #0f172a;
		cursor: pointer;
	}
	.add-btn:hover {
		background: #f8fafc;
	}
	.composer,
	.inline-form {
		margin-bottom: 8px;
		display: flex;
		flex-direction: column;
		gap: 6px;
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
		background: #fff;
		color: #0f172a;
		resize: vertical;
	}
	.composer-bar {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.author-in {
		max-width: 120px;
		font-size: 11.5px !important;
		padding: 4px 6px !important;
	}
	.card {
		border: 1px solid #e2e8f0;
		border-left: 3px solid #f59e0b;
		border-radius: 4px;
		padding: 8px 10px;
		margin-bottom: 8px;
		background: #fffbeb;
	}
	.card.resolved {
		border-left-color: #10b981;
		background: #f8fafc;
		opacity: 0.9;
	}
	.meta {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 11px;
		color: #64748b;
		margin-bottom: 4px;
	}
	.cid {
		font-weight: 700;
		color: #0f172a;
	}
	.who {
		font-weight: 600;
		color: #334155;
	}
	.time {
		margin-left: auto;
		font-size: 10.5px;
		color: #94a3b8;
	}
	.body {
		margin: 0 0 6px;
		white-space: pre-wrap;
		line-height: 1.45;
		color: #0f172a;
	}
	.replies {
		list-style: none;
		margin: 4px 0 6px;
		padding: 6px 0 0 8px;
		border-left: 2px solid #cbd5e1;
		font-size: 12px;
		color: #334155;
	}
	.replies li {
		margin: 3px 0;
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
	.actions button,
	.composer-bar button {
		font: inherit;
		font-size: 11.5px;
		padding: 2px 8px;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		background: #fff;
		color: #334155;
		cursor: pointer;
	}
	.actions button:hover,
	.composer-bar button:hover {
		background: #f1f5f9;
	}
	button.primary {
		background: #2563eb;
		border-color: #2563eb;
		color: #fff;
		font-weight: 600;
	}
	button.primary:disabled {
		opacity: 0.5;
		cursor: default;
	}
	button.danger {
		color: #b91c1c;
	}
	.resolved-toggle {
		font: inherit;
		font-size: 11.5px;
		border: 0;
		background: none;
		color: #64748b;
		cursor: pointer;
		padding: 2px 0;
		margin-bottom: 6px;
	}
</style>
