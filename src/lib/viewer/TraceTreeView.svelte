<script lang="ts">
	import type { Comment, CommentTarget, Model, Profile } from '../model/types.js';
	import { openCommentCounts } from '../model/comments.js';
	import { detailLines } from '../model/requirements.js';
	import { buildRequirementTraceTree, normalizeTestStep, type TraceTreeNode } from '../model/trace.js';
	import CommentThread from './CommentThread.svelte';

	let {
		model,
		profile,
		comments = [],
		onselectitem,
		onopenplan,
		onaddcomment,
		oneditcomment,
		onreplycomment,
		onresolvecomment,
		onreopencomment,
		ondeletecomment
	}: {
		model: Model;
		profile: Profile;
		comments?: Comment[];
		onselectitem: (id: string) => void;
		onopenplan?: (selectId?: string) => void;
		onaddcomment: (target: CommentTarget, body: string, author?: string, targetLabel?: string) => void;
		oneditcomment?: (id: string, body: string) => void;
		onreplycomment: (id: string, body: string, author?: string) => void;
		onresolvecomment: (id: string, resolution?: string) => void;
		onreopencomment: (id: string) => void;
		ondeletecomment: (id: string) => void;
	} = $props();

	const tree = $derived(buildRequirementTraceTree(model, profile));
	const openCounts = $derived(openCommentCounts(comments));
	const elementById = $derived(new Map(model.elements.map((e) => [e.id, e])));
	const relById = $derived(new Map((model.relationships ?? []).map((r) => [r.id, r])));

	let viewMode: 'tree' | 'levels' = $state('tree');
	let filterMode: 'all' | 'changes' | 'gaps' = $state('all');
	let openCommentTarget: string | undefined = $state();
	let expandedTestIds: Record<string, boolean> = $state({});

	function matchesFilter(node: TraceTreeNode): boolean {
		if (filterMode === 'all') return true;
		if (filterMode === 'changes') {
			return node.changeStyle === 'new' || node.changeStyle === 'modified' || node.changeStyle === 'removed';
		}
		return (
			node.coverageStatus === 'missing-tests' ||
			node.coverageStatus === 'missing-design' ||
			node.coverageStatus === 'missing-both'
		);
	}

	/** Keep an ancestor visible in tree mode if any descendant matches the active filter. */
	const visibleIds = $derived.by(() => {
		if (filterMode === 'all') return new Set(tree.nodes.keys());
		const memo = new Map<string, boolean>();
		const visiting = new Set<string>();
		const check = (id: string): boolean => {
			if (memo.has(id)) return memo.get(id)!;
			if (visiting.has(id)) return false;
			visiting.add(id);
			const node = tree.nodes.get(id);
			if (!node) return false;
			const ok = matchesFilter(node) || node.children.some((cid) => check(cid));
			visiting.delete(id);
			memo.set(id, ok);
			return ok;
		};
		const out = new Set<string>();
		for (const id of tree.nodes.keys()) {
			if (check(id)) out.add(id);
		}
		return out;
	});

	interface TreeRow {
		key: string;
		node: TraceTreeNode;
		depth: number;
		viaParent?: string;
		duplicateRef: boolean;
	}

	const treeRows = $derived.by((): TreeRow[] => {
		const rows: TreeRow[] = [];
		const rendered = new Set<string>();
		const walk = (id: string, depth: number, viaParent: string | undefined, path: Set<string>) => {
			if (!visibleIds.has(id)) return;
			const node = tree.nodes.get(id);
			if (!node) return;
			const alreadyShown = rendered.has(id);
			rows.push({
				key: `${viaParent ?? 'root'}>${id}@${depth}`,
				node,
				depth,
				viaParent,
				duplicateRef: alreadyShown
			});
			if (alreadyShown || path.has(id)) return;
			rendered.add(id);
			const nextPath = new Set(path);
			nextPath.add(id);
			for (const cid of node.children) walk(cid, depth + 1, id, nextPath);
		};
		for (const rootId of tree.roots) walk(rootId, 0, undefined, new Set());
		for (const node of tree.ordered) {
			if (!rendered.has(node.requirement.id) && visibleIds.has(node.requirement.id)) {
				walk(node.requirement.id, 0, undefined, new Set());
			}
		}
		return rows;
	});

	const filteredLevels = $derived(
		tree.levels
			.map((lvl) => ({ ...lvl, nodes: lvl.nodes.filter((n) => matchesFilter(n)) }))
			.filter((lvl) => lvl.nodes.length > 0)
	);

	const labelOfDesign = (id: string) => {
		const el = elementById.get(id);
		if (el) return el.title;
		const rel = relById.get(id);
		if (rel) return rel.label ?? `${rel.from} → ${rel.to}`;
		return id;
	};

	const statusLabel = (s: TraceTreeNode['coverageStatus']) => {
		switch (s) {
			case 'covered':
				return 'Covered ✓';
			case 'ancestor':
				return 'Verified via children ✓';
			case 'missing-tests':
				return 'Missing tests';
			case 'missing-design':
				return 'Missing design';
			case 'missing-both':
				return 'Missing design & tests';
			case 'retired':
				return 'Retired';
			case 'framing':
				return 'Framing';
		}
	};

	const countOf = (id: string) => openCounts.get(`requirement:${id}`) ?? 0;

	function toggleComments(id: string) {
		const key = `requirement:${id}`;
		openCommentTarget = openCommentTarget === key ? undefined : key;
	}

	function toggleTestExpand(key: string) {
		expandedTestIds = { ...expandedTestIds, [key]: !expandedTestIds[key] };
	}
</script>

{#snippet nodeCard(node: TraceTreeNode, rowKey: string, duplicateRef: boolean)}
	{@const r = node.requirement}
	{@const cKey = `requirement:${r.id}`}
	{@const cCount = countOf(r.id)}
	{@const details = detailLines(r)}
	<article class="node-card status-{node.coverageStatus}" class:duplicate={duplicateRef}>
		<div class="node-head">
			<div class="node-title-row">
				{#if r.category}
					<span class="cat-badge" class:non-verifiable={!node.verifiable} title={node.categoryLabel ?? r.category}>
						{r.category.toUpperCase()}
					</span>
				{/if}
				<span class="req-id">{r.id}</span>
				{#if r.change}
					<span class="change-pill {node.changeStyle ?? r.change}">{r.change}</span>
				{/if}
				{#if !node.verifiable}
					<span class="non-ver-pill" title="Profile marks this category non-verifiable: tests must trace to child verifiable requirements">
						decompose
					</span>
				{/if}
				<h3>{r.title}</h3>
			</div>
			<div class="node-acts">
				<span class="status-pill {node.coverageStatus}">{statusLabel(node.coverageStatus)}</span>
				<button
					class="comment-chip"
					class:has-open={cCount > 0}
					onclick={() => toggleComments(r.id)}
					title="Comments on this requirement"
				>
					💬{cCount > 0 ? ` ${cCount}` : ''}
				</button>
			</div>
		</div>

		{#if duplicateRef}
			<p class="dup-note">Shared multi-parent requirement — children &amp; tests shown under primary parent above.</p>
		{:else}
			{#if node.parents.length > 1 || node.externalParents.length > 0 || r.target || r.source}
				<div class="meta-line">
					{#if node.parents.length > 1}
						<span class="meta-item">
							<strong>Parents:</strong>
							{#each node.parents as pid (pid)}<code class="meta-code">{pid}</code>{/each}
						</span>
					{/if}
					{#if node.externalParents.length > 0}
						<span class="meta-item">
							<strong>External parent:</strong>
							{#each node.externalParents as pid (pid)}<code class="meta-code">{pid}</code>{/each}
						</span>
					{/if}
					{#if r.target}
						<span class="meta-item"><strong>Store:</strong> <code class="meta-code">{r.target}</code></span>
					{/if}
					{#if r.source}
						<span class="meta-item"><strong>Source:</strong> {r.source}</span>
					{/if}
				</div>
			{/if}

			{#if details.length}
				<ul class="details-list">
					{#each details as line, i (i)}<li>{line}</li>{/each}
				</ul>
			{/if}

			{#if node.satisfiedBy.length || node.planSteps.length || node.tests.length}
				<div class="trace-links">
					{#if node.satisfiedBy.length}
						<div class="link-group">
							<span class="grp-label">Design</span>
							{#each node.satisfiedBy as sid (sid)}
								<button class="chip el" onclick={() => onselectitem(sid)} title={`Inspect ${sid} on diagram`}>
									{labelOfDesign(sid)}
								</button>
							{/each}
						</div>
					{/if}
					{#if node.planSteps.length}
						<div class="link-group">
							<span class="grp-label">Plan</span>
							{#each node.planSteps as psid (psid)}
								{#if onopenplan}
									<button class="chip step" onclick={() => onopenplan(psid)} title={`Open step ${psid} in Plan tab`}>
										{psid}
									</button>
								{:else}
									<span class="chip step">{psid}</span>
								{/if}
							{/each}
						</div>
					{/if}
					{#if node.tests.length}
						<div class="link-group tests-group">
							<span class="grp-label">Tests</span>
							{#each node.tests as t (t.id)}
								{@const tKey = `${rowKey}:${t.id}`}
								{@const hasScript = !!(t.steps?.length || t.preconditions?.length || t.asserts?.length || t.evidence?.length)}
								<div class="test-pill-wrap">
									<button
										class="chip test layer-{t.layer ?? 'unit'}"
										onclick={() => (hasScript ? toggleTestExpand(tKey) : onopenplan?.(t.id))}
										title={hasScript ? 'Click to preview test script & evidence' : `Inspect ${t.id} in Plan tab`}
									>
										<span class="layer-tag">{t.layer ?? 'test'}</span>
										<strong>{t.id}</strong>
										{#if t.testCaseId}<span class="tc-tag">{t.testCaseId}</span>{/if}
										<span>{t.title}</span>
										{#if hasScript}<span class="exp-arrow">{expandedTestIds[tKey] ? '▾' : '▸'}</span>{/if}
									</button>
									{#if expandedTestIds[tKey]}
										<div class="inline-script">
											<div class="is-head">
												{#if t.spec}<code>{t.spec}</code>{/if}
												{#if t.testNames?.length}
													<span class="is-names">
														{#each t.testNames as tn (tn)}<code>{tn}</code>{/each}
													</span>
												{/if}
												{#if onopenplan}
													<button class="mini-link" onclick={() => onopenplan(t.id)}>Open in Plan →</button>
												{/if}
											</div>
											{#if t.preconditions?.length}
												<div class="is-sec">
													<strong>Preconditions:</strong>
													<ul>{#each t.preconditions as p, i (i)}<li>{p}</li>{/each}</ul>
												</div>
											{/if}
											{#if t.steps?.length}
												<div class="is-sec">
													<strong>Steps:</strong>
													<ol>
														{#each t.steps.map(normalizeTestStep) as st, i (i)}
															<li>
																<span class="st-act">{st.action}</span>
																{#if st.expect}<span class="st-exp">→ <em>Expect:</em> {st.expect}</span>{/if}
															</li>
														{/each}
													</ol>
												</div>
											{/if}
											{#if t.asserts?.length}
												<div class="is-sec">
													<strong>Asserts:</strong>
													<ul>{#each t.asserts as a, i (i)}<li>{a}</li>{/each}</ul>
												</div>
											{/if}
											{#if t.evidence?.length}
												<div class="is-evidence">
													<strong>Evidence:</strong>
													{#each t.evidence as ev, i (i)}<span class="ev-chip">📎 {ev}</span>{/each}
												</div>
											{/if}
										</div>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
				</div>
			{/if}

			{#if openCommentTarget === cKey || cCount > 0}
				<CommentThread
					target={{ kind: 'requirement', id: r.id }}
					targetLabel={`${r.id} · ${r.title}`}
					{comments}
					compact={true}
					defaultOpenComposer={openCommentTarget === cKey && cCount === 0}
					onadd={onaddcomment}
					onedit={oneditcomment}
					onreply={onreplycomment}
					onresolve={onresolvecomment}
					onreopen={onreopencomment}
					ondelete={ondeletecomment}
				/>
			{/if}
		{/if}
	</article>
{/snippet}

<div class="trace-view">
	{#if !tree.ordered.length}
		<div class="empty">
			<h2>No requirements in this model</h2>
			<p>Add a top-level <code>requirements</code> array to inspect end-to-end traceability.</p>
		</div>
	{:else}
		<header class="trace-header">
			<div class="header-main">
				<div>
					<h1>Requirement Traceability</h1>
					<p class="subtitle">End-to-end trace from top-level requirements through design elements, execution steps, and verification scripts.</p>
				</div>
				<div class="controls">
					<div class="seg" role="tablist" aria-label="Trace layout">
						<button role="tab" aria-selected={viewMode === 'tree'} class:active={viewMode === 'tree'} onclick={() => (viewMode = 'tree')}>
							Tree
						</button>
						<button role="tab" aria-selected={viewMode === 'levels'} class:active={viewMode === 'levels'} onclick={() => (viewMode = 'levels')}>
							By Level
						</button>
					</div>
					<div class="seg" role="group" aria-label="Filter requirements">
						<button class:active={filterMode === 'all'} onclick={() => (filterMode = 'all')}>All ({tree.summary.total})</button>
						<button class:active={filterMode === 'changes'} onclick={() => (filterMode = 'changes')}>Changes</button>
						<button class:active={filterMode === 'gaps'} onclick={() => (filterMode = 'gaps')}>
							Gaps ({tree.summary.missingTests + tree.summary.missingDesign})
						</button>
					</div>
				</div>
			</div>

			<div class="stats-bar">
				<div class="stat">
					<span class="stat-val">{tree.summary.total}</span>
					<span class="stat-label">Requirements</span>
				</div>
				<div class="stat" class:ok={tree.summary.verifiableLeaves > 0 && tree.summary.covered === tree.summary.verifiableLeaves} class:warn={tree.summary.missingTests > 0 || tree.summary.missingDesign > 0}>
					<span class="stat-val">{tree.summary.covered}/{tree.summary.verifiableLeaves}</span>
					<span class="stat-label">Verifiable Leaves Covered</span>
				</div>
				{#if tree.summary.missingTests > 0}
					<div class="stat warn">
						<span class="stat-val">{tree.summary.missingTests}</span>
						<span class="stat-label">Missing Tests</span>
					</div>
				{/if}
				{#if tree.summary.missingDesign > 0}
					<div class="stat warn">
						<span class="stat-val">{tree.summary.missingDesign}</span>
						<span class="stat-label">Missing Design</span>
					</div>
				{/if}
				<div class="stat">
					<span class="stat-val">{tree.summary.testsTotal}</span>
					<span class="stat-label">Planned Tests</span>
				</div>
			</div>
		</header>

		<div class="trace-body">
			{#if viewMode === 'tree'}
				{#if !treeRows.length}
					<p class="no-match">No requirements match the current filter.</p>
				{:else}
					<div class="tree-list">
						{#each treeRows as row (row.key)}
							<div class="tree-row" style={`--depth: ${Math.min(row.depth, 6)}`}>
								{#if row.depth > 0}
									<span class="branch-guide" aria-hidden="true"></span>
								{/if}
								{@render nodeCard(row.node, row.key, row.duplicateRef)}
							</div>
						{/each}
					</div>
				{/if}
			{:else}
				{#if !filteredLevels.length}
					<p class="no-match">No requirements match the current filter.</p>
				{:else}
					<div class="levels-stack">
						{#each filteredLevels as lvl (lvl.id)}
							<section class="level-section">
								<div class="level-head">
									<h2>{lvl.label}</h2>
									<span class="level-count">{lvl.nodes.length}</span>
									{#if !lvl.verifiable}
										<span class="non-ver-pill">Decomposes into child verifiable requirements</span>
									{/if}
								</div>
								<div class="level-cards">
									{#each lvl.nodes as node (node.requirement.id)}
										{@render nodeCard(node, `lvl:${lvl.id}:${node.requirement.id}`, false)}
									{/each}
								</div>
							</section>
						{/each}
					</div>
				{/if}
			{/if}

			{#if tree.otherTests.length && filterMode === 'all'}
				<section class="other-tests">
					<h2>Additional Planned Tests (Scenario / Component)</h2>
					<div class="other-list">
						{#each tree.otherTests as t (t.id)}
							<div class="other-row">
								<span class="layer-tag">{t.layer ?? 'test'}</span>
								<strong>{t.id}</strong>
								<span>{t.title}</span>
								{#if t.spec}<code>{t.spec}</code>{/if}
								{#if onopenplan}
									<button class="mini-link" onclick={() => onopenplan(t.id)}>Inspect →</button>
								{/if}
							</div>
						{/each}
					</div>
				</section>
			{/if}
		</div>
	{/if}
</div>

<style>
	.trace-view {
		height: 100%;
		overflow: auto;
		background: #f8fafc;
		color: #0f172a;
		padding: 20px 24px 48px;
		box-sizing: border-box;
	}
	.empty {
		max-width: 520px;
		margin: 60px auto;
		text-align: center;
		color: #475569;
	}
	.trace-header {
		max-width: 1120px;
		margin: 0 auto 20px;
		background: #ffffff;
		border: 1px solid #e2e8f0;
		border-radius: 10px;
		padding: 16px 20px;
	}
	.header-main {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 16px;
		flex-wrap: wrap;
	}
	.trace-header h1 {
		margin: 0 0 4px;
		font-size: 18px;
		font-weight: 700;
	}
	.subtitle {
		margin: 0;
		font-size: 13px;
		color: #475569;
	}
	.controls {
		display: flex;
		gap: 10px;
		flex-wrap: wrap;
	}
	.seg {
		display: inline-flex;
		border: 1px solid #cbd5e1;
		border-radius: 7px;
		overflow: hidden;
		background: #f8fafc;
	}
	.seg button {
		border: 0;
		background: transparent;
		padding: 5px 10px;
		font-size: 12px;
		font-weight: 600;
		color: #334155;
		cursor: pointer;
	}
	.seg button + button {
		border-left: 1px solid #cbd5e1;
	}
	.seg button.active {
		background: #0f172a;
		color: #ffffff;
	}
	.stats-bar {
		display: flex;
		gap: 12px;
		flex-wrap: wrap;
		margin-top: 14px;
		padding-top: 12px;
		border-top: 1px solid #f1f5f9;
	}
	.stat {
		display: flex;
		align-items: baseline;
		gap: 6px;
		padding: 4px 10px;
		border-radius: 6px;
		background: #f1f5f9;
		font-size: 12px;
	}
	.stat.ok {
		background: #ecfdf5;
		color: #065f46;
	}
	.stat.warn {
		background: #fef3c7;
		color: #92400e;
	}
	.stat-val {
		font-weight: 700;
		font-size: 14px;
	}
	.trace-body {
		max-width: 1120px;
		margin: 0 auto;
	}
	.no-match {
		text-align: center;
		padding: 32px;
		color: #64748b;
	}
	.tree-list {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.tree-row {
		position: relative;
		padding-left: calc(var(--depth, 0) * 26px);
	}
	.branch-guide {
		position: absolute;
		left: calc(var(--depth, 1) * 26px - 14px);
		top: -10px;
		bottom: 50%;
		width: 12px;
		border-left: 2px solid #cbd5e1;
		border-bottom: 2px solid #cbd5e1;
		border-bottom-left-radius: 6px;
	}
	.node-card {
		background: #ffffff;
		border: 1px solid #e2e8f0;
		border-left: 4px solid #94a3b8;
		border-radius: 8px;
		padding: 12px 14px;
	}
	.node-card.status-covered,
	.node-card.status-ancestor {
		border-left-color: #10b981;
	}
	.node-card.status-missing-tests,
	.node-card.status-missing-design,
	.node-card.status-missing-both {
		border-left-color: #f59e0b;
	}
	.node-card.status-retired {
		border-left-color: #ef4444;
		opacity: 0.85;
	}
	.node-card.duplicate {
		background: #f8fafc;
		border-style: dashed;
	}
	.node-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 10px;
		flex-wrap: wrap;
	}
	.node-title-row {
		display: flex;
		align-items: center;
		gap: 7px;
		flex-wrap: wrap;
		flex: 1;
		min-width: 240px;
	}
	.node-title-row h3 {
		margin: 0;
		font-size: 14px;
		font-weight: 600;
		color: #0f172a;
	}
	.cat-badge {
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.04em;
		padding: 2px 6px;
		border-radius: 4px;
		background: #e0e7ff;
		color: #3730a3;
	}
	.cat-badge.non-verifiable {
		background: #f1f5f9;
		color: #475569;
	}
	.req-id {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 12px;
		font-weight: 700;
		color: #0f172a;
	}
	.change-pill {
		font-size: 10px;
		font-weight: 700;
		text-transform: uppercase;
		padding: 1px 6px;
		border-radius: 999px;
		background: #e2e8f0;
		color: #334155;
	}
	.change-pill.new {
		background: #dcfce7;
		color: #166534;
	}
	.change-pill.modified {
		background: #fef3c7;
		color: #92400e;
	}
	.change-pill.removed {
		background: #fee2e2;
		color: #991b1b;
	}
	.non-ver-pill {
		font-size: 10px;
		font-weight: 600;
		padding: 1px 6px;
		border-radius: 4px;
		background: #f1f5f9;
		color: #64748b;
		border: 1px dashed #cbd5e1;
	}
	.node-acts {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.status-pill {
		font-size: 11px;
		font-weight: 600;
		padding: 2px 8px;
		border-radius: 999px;
		background: #f1f5f9;
		color: #475569;
	}
	.status-pill.covered,
	.status-pill.ancestor {
		background: #ecfdf5;
		color: #065f46;
	}
	.status-pill.missing-tests,
	.status-pill.missing-design,
	.status-pill.missing-both {
		background: #fef3c7;
		color: #92400e;
	}
	.status-pill.retired {
		background: #fee2e2;
		color: #991b1b;
	}
	.comment-chip {
		border: 1px solid #e2e8f0;
		background: #f8fafc;
		border-radius: 6px;
		padding: 2px 7px;
		font-size: 11px;
		cursor: pointer;
	}
	.comment-chip.has-open {
		background: #eff6ff;
		border-color: #93c5fd;
		color: #1d4ed8;
		font-weight: 600;
	}
	.dup-note {
		margin: 6px 0 0;
		font-size: 12px;
		font-style: italic;
		color: #64748b;
	}
	.meta-line {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-top: 6px;
		font-size: 11.5px;
		color: #475569;
	}
	.meta-code {
		background: #f1f5f9;
		padding: 1px 5px;
		border-radius: 4px;
		font-size: 11px;
		margin-left: 3px;
	}
	.details-list {
		margin: 6px 0 0;
		padding-left: 18px;
		font-size: 12.5px;
		color: #334155;
	}
	.trace-links {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: 10px;
		padding-top: 8px;
		border-top: 1px solid #f1f5f9;
	}
	.link-group {
		display: flex;
		align-items: flex-start;
		gap: 6px;
		flex-wrap: wrap;
	}
	.tests-group {
		flex-direction: column;
		align-items: stretch;
	}
	.grp-label {
		font-size: 11px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #64748b;
		padding-top: 3px;
		min-width: 48px;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		border: 1px solid #cbd5e1;
		background: #f8fafc;
		color: #0f172a;
		border-radius: 6px;
		padding: 3px 8px;
		font-size: 12px;
		cursor: pointer;
	}
	.chip.el:hover,
	.chip.step:hover,
	.chip.test:hover {
		border-color: #2563eb;
		background: #eff6ff;
	}
	.chip.step {
		background: #eef2ff;
		border-color: #c7d2fe;
		color: #3730a3;
		font-weight: 600;
	}
	.chip.test {
		text-align: left;
		width: fit-content;
		max-width: 100%;
		flex-wrap: wrap;
	}
	.layer-tag {
		font-size: 10px;
		font-weight: 700;
		text-transform: uppercase;
		padding: 1px 5px;
		border-radius: 4px;
		background: #e2e8f0;
		color: #334155;
	}
	.chip.layer-e2e .layer-tag {
		background: #dbeafe;
		color: #1e40af;
	}
	.chip.layer-unit .layer-tag {
		background: #dcfce7;
		color: #166534;
	}
	.chip.layer-integration .layer-tag,
	.chip.layer-contract .layer-tag {
		background: #f3e8ff;
		color: #6b21a8;
	}
	.tc-tag {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 11px;
		color: #475569;
	}
	.exp-arrow {
		color: #64748b;
		font-size: 11px;
	}
	.test-pill-wrap {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.inline-script {
		background: #f8fafc;
		border: 1px solid #e2e8f0;
		border-radius: 6px;
		padding: 10px 12px;
		font-size: 12px;
		margin-left: 8px;
	}
	.is-head {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		margin-bottom: 6px;
	}
	.is-head code {
		background: #e2e8f0;
		padding: 1px 6px;
		border-radius: 4px;
		font-size: 11px;
	}
	.is-names {
		display: inline-flex;
		gap: 4px;
		flex-wrap: wrap;
	}
	.mini-link {
		margin-left: auto;
		border: 0;
		background: transparent;
		color: #2563eb;
		font-size: 11.5px;
		font-weight: 600;
		cursor: pointer;
	}
	.is-sec {
		margin-top: 6px;
	}
	.is-sec ul,
	.is-sec ol {
		margin: 4px 0 0;
		padding-left: 20px;
	}
	.is-sec li {
		margin-bottom: 3px;
	}
	.st-exp {
		display: block;
		color: #065f46;
		font-size: 11.5px;
		margin-top: 1px;
	}
	.is-evidence {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
		margin-top: 8px;
	}
	.ev-chip {
		background: #ecfeff;
		border: 1px solid #a5f3fc;
		color: #155e75;
		padding: 1px 7px;
		border-radius: 999px;
		font-size: 11px;
	}
	.levels-stack {
		display: flex;
		flex-direction: column;
		gap: 18px;
	}
	.level-section {
		background: #ffffff;
		border: 1px solid #e2e8f0;
		border-radius: 10px;
		padding: 14px 16px;
	}
	.level-head {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 10px;
	}
	.level-head h2 {
		margin: 0;
		font-size: 15px;
	}
	.level-count {
		font-size: 11px;
		font-weight: 700;
		background: #f1f5f9;
		color: #475569;
		padding: 1px 7px;
		border-radius: 999px;
	}
	.level-cards {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.other-tests {
		margin-top: 24px;
		background: #ffffff;
		border: 1px solid #e2e8f0;
		border-radius: 10px;
		padding: 14px 16px;
	}
	.other-tests h2 {
		margin: 0 0 10px;
		font-size: 14px;
	}
	.other-list {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.other-row {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		font-size: 12.5px;
		padding: 6px 8px;
		background: #f8fafc;
		border-radius: 6px;
	}
	.other-row code {
		font-size: 11px;
		background: #e2e8f0;
		padding: 1px 5px;
		border-radius: 4px;
	}
</style>
