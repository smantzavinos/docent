<script lang="ts">
	import type { Comment, CommentTarget, Model, PlanStep, PlanTestLayer, Profile } from '../model/types.js';
	import { computePlanWaves, planCoverage, testCoverage } from '../model/plan.js';
	import { normalizeTestStep, requirementAncestry } from '../model/trace.js';
	import { openCommentCounts } from '../model/comments.js';
	import CommentThread from './CommentThread.svelte';

	let {
		model,
		profile,
		comments = [],
		selectedId,
		onselectitem,
		onspotlightstep,
		onstartplantour,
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
		selectedId?: string;
		onselectitem: (id: string) => void;
		onspotlightstep: (step: PlanStep) => void;
		onstartplantour?: () => void;
		onaddcomment: (target: CommentTarget, body: string, author?: string, targetLabel?: string) => void;
		oneditcomment?: (id: string, body: string) => void;
		onreplycomment: (id: string, body: string, author?: string) => void;
		onresolvecomment: (id: string, resolution?: string) => void;
		onreopencomment: (id: string) => void;
		ondeletecomment: (id: string) => void;
	} = $props();

	const plan = $derived(model.plan);
	const waveResult = $derived(computePlanWaves(plan?.steps ?? []));
	const planCov = $derived(planCoverage(model, profile));
	const testCov = $derived(testCoverage(model, profile));
	const openCounts = $derived(openCommentCounts(comments));

	const elementById = $derived(new Map(model.elements.map((e) => [e.id, e])));
	const relById = $derived(new Map((model.relationships ?? []).map((r) => [r.id, r])));
	const contractById = $derived(new Map((model.contracts ?? []).map((c) => [c.id, c])));
	const reqById = $derived(new Map((model.requirements ?? []).map((r) => [r.id, r])));
	const artifactById = $derived(new Map((plan?.artifacts ?? []).map((a) => [a.id, a])));
	const testById = $derived(new Map((plan?.tests ?? []).map((t) => [t.id, t])));

	let testLayerFilter: 'all' | PlanTestLayer = $state('all');
	let openCommentTarget: string | undefined = $state();
	let activeStepId: string | undefined = $state();
	let copiedGateId: string | undefined = $state();

	const filteredTests = $derived(
		(plan?.tests ?? []).filter((t) => testLayerFilter === 'all' || t.layer === testLayerFilter)
	);

	const testLayers = $derived.by(() => {
		const present = new Set((plan?.tests ?? []).map((t) => t.layer));
		return (['e2e', 'integration', 'contract', 'unit', 'manual'] as PlanTestLayer[]).filter((l) => present.has(l));
	});

	const ancestryTip = (id: string) => {
		const chains = requirementAncestry(model, id).filter((c) => c.length > 1);
		return chains.length ? `Trace: ${chains.map((c) => c.join(' → ')).join(' | ')}` : labelOf(id);
	};

	const labelOf = (id: string) =>
		elementById.get(id)?.title ??
		relById.get(id)?.label ??
		contractById.get(id)?.title ??
		reqById.get(id)?.title ??
		artifactById.get(id)?.path ??
		testById.get(id)?.title ??
		id;

	const countOf = (key: string) => openCounts.get(key) ?? 0;

	function toggleComments(key: string) {
		openCommentTarget = openCommentTarget === key ? undefined : key;
	}

	function copyCommand(id: string, cmd: string) {
		if (typeof navigator !== 'undefined' && navigator.clipboard) {
			navigator.clipboard.writeText(cmd).then(() => {
				copiedGateId = id;
				setTimeout(() => {
					if (copiedGateId === id) copiedGateId = undefined;
				}, 1500);
			});
		}
	}

	const stepIsHighlighted = (stepId: string) => {
		if (!activeStepId) return false;
		if (activeStepId === stepId) return true;
		const active = plan?.steps?.find((s) => s.id === activeStepId);
		return active?.dependsOn?.includes(stepId) ?? false;
	};
</script>

{#if plan}
	<div class="plan-page">
		<div class="plan-inner">
			<header class="plan-head">
				<div class="plan-head-row">
					<div>
						<span class="eyebrow">Implementation Plan</span>
						<h1>{model.title}</h1>
					</div>
					<div class="plan-head-actions">
						{#if onstartplantour && plan.steps?.length}
							<button type="button" class="walk-tour-btn" onclick={onstartplantour} title="Step through this implementation plan on the C4 diagram">
								▶ Walk plan tour
							</button>
						{/if}
						<button
							class="comment-chip"
							class:has-open={countOf('model:plan') > 0}
							onclick={() => toggleComments('model:plan')}
						>
							💬 {countOf('model:plan') > 0 ? `${countOf('model:plan')} open` : 'Comment on plan'}
						</button>
					</div>
				</div>
				{#if plan.summary}
					<p class="summary">{plan.summary}</p>
				{/if}

				<div class="stats">
					<span class="stat"><strong>{plan.steps?.length ?? 0}</strong> steps</span>
					<span class="stat"><strong>{waveResult.waves.length}</strong> wave{waveResult.waves.length === 1 ? '' : 's'}</span>
					<span class="stat"><strong>{plan.artifacts?.length ?? 0}</strong> artifacts</span>
					<span class="stat"><strong>{plan.tests?.length ?? 0}</strong> tests</span>
					<span class="stat"><strong>{plan.gates?.length ?? 0}</strong> gates</span>
					{#if planCov.expected.length}
						<span class="stat" class:warn={planCov.uncovered.length > 0}>
							Plan coverage: <strong>{planCov.covered.length}/{planCov.expected.length}</strong>
						</span>
					{/if}
					{#if testCov.expected.length}
						<span class="stat" class:warn={testCov.uncovered.length > 0}>
							Test coverage: <strong>{testCov.covered.length}/{testCov.expected.length}</strong>
						</span>
					{/if}
				</div>

				{#if openCommentTarget === 'model:plan'}
					<CommentThread
						target={{ kind: 'model', subId: 'plan' }}
						targetLabel="Implementation plan"
						{comments}
						defaultOpenComposer={countOf('model:plan') === 0}
						onadd={onaddcomment}
						onedit={oneditcomment}
						onreply={onreplycomment}
						onresolve={onresolvecomment}
						onreopen={onreopencomment}
						ondelete={ondeletecomment}
					/>
				{/if}
			</header>

			{#if waveResult.waves.length}
				<section class="section">
					<h2>Execution Order & Parallel Waves</h2>
					<div class="waves">
						{#each waveResult.waves as wave (wave.index)}
							<div class="wave">
								<div class="wave-head">
									<span class="wave-num">Wave {wave.index + 1}</span>
									{#if wave.steps.length > 1}
										<span class="parallel-badge">parallel · {wave.steps.length} steps</span>
									{/if}
								</div>
								<div class="wave-grid">
									{#each wave.steps as step (step.id)}
										{@const cKey = `planStep:${step.id}`}
										{@const cCount = countOf(cKey)}
										{@const hasDiagramTargets = (step.elements?.length ?? 0) + (step.relationships?.length ?? 0) > 0}
										<article
											class="step-card"
											class:selected={selectedId === step.id || activeStepId === step.id}
											class:related={stepIsHighlighted(step.id)}
											onmouseenter={() => (activeStepId = step.id)}
											onmouseleave={() => (activeStepId = undefined)}
										>
											<div class="step-top">
												<span class="step-id">{step.id}</span>
												<h3>{step.title}</h3>
												<div class="step-acts">
													{#if hasDiagramTargets}
														<button class="mini-btn" onclick={() => onspotlightstep(step)} title="Highlight this step on the C4 diagram">
															Spotlight
														</button>
													{/if}
													<button
														class="comment-chip"
														class:has-open={cCount > 0}
														onclick={() => toggleComments(cKey)}
														title="Comments on this step"
													>
														💬{cCount > 0 ? ` ${cCount}` : ''}
													</button>
												</div>
											</div>

											{#if step.dependsOn?.length}
												<div class="deps">
													<span class="meta-label">Depends on:</span>
													{#each step.dependsOn as dep (dep)}
														<span class="dep-pill">{dep}</span>
													{/each}
												</div>
											{/if}

											{#if step.summary}
												<p class="step-summary">{step.summary}</p>
											{/if}

											<div class="chips">
												{#each step.elements ?? [] as eid (eid)}
													<button class="chip el" onclick={() => onselectitem(eid)} title={`Inspect element ${eid}`}>
														{labelOf(eid)}
													</button>
												{/each}
												{#each step.relationships ?? [] as rid (rid)}
													<button class="chip rel" onclick={() => onselectitem(rid)} title={`Inspect connector ${rid}`}>
														→ {labelOf(rid)}
													</button>
												{/each}
												{#each step.contracts ?? [] as cid (cid)}
													<span class="chip contract">Contract: {labelOf(cid)}</span>
												{/each}
												{#each step.artifacts ?? [] as aid (aid)}
													<span class="chip artifact">File: {labelOf(aid)}</span>
												{/each}
												{#each step.requirements ?? [] as rqid (rqid)}
													<span class="chip req">{rqid}</span>
												{/each}
												{#each step.tests ?? [] as tid (tid)}
													<span class="chip test">Test: {tid}</span>
												{/each}
											</div>

											{#if step.doneWhen?.length}
												<div class="done-when">
													<span class="meta-label">Done when</span>
													<ul>
														{#each step.doneWhen as dw, i (i)}<li>{dw}</li>{/each}
													</ul>
												</div>
											{/if}

											{#if openCommentTarget === cKey || cCount > 0}
												<CommentThread
													target={{ kind: 'planStep', id: step.id }}
													targetLabel={`${step.id} · ${step.title}`}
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
										</article>
									{/each}
								</div>
							</div>
						{/each}
					</div>
				</section>
			{/if}

			{#if plan.artifacts?.length}
				<section class="section">
					<h2>Non-diagram Files & Artifacts</h2>
					<div class="cards-stack">
						{#each plan.artifacts as art (art.id)}
							{@const cKey = `artifact:${art.id}`}
							{@const cCount = countOf(cKey)}
							<article class="row-card" class:selected={selectedId === art.id}>
								<div class="row-head">
									<code class="path">{art.path}</code>
									{#if art.kind}<span class="badge">{art.kind}</span>{/if}
									{#if art.change}<span class="badge change {art.change}">{art.change}</span>{/if}
									<span class="muted id-tag">{art.id}</span>
									<button class="comment-chip" class:has-open={cCount > 0} onclick={() => toggleComments(cKey)}>
										💬{cCount > 0 ? ` ${cCount}` : ''}
									</button>
								</div>
								{#if art.summary}<p class="row-desc">{art.summary}</p>{/if}
								{#if openCommentTarget === cKey || cCount > 0}
									<CommentThread
										target={{ kind: 'artifact', id: art.id }}
										targetLabel={art.path}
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
							</article>
						{/each}
					</div>
				</section>
			{/if}

			{#if plan.tests?.length}
				<section class="section">
					<div class="sec-head">
						<h2>Verification & Tests</h2>
						{#if testLayers.length > 1}
							<div class="layer-tabs">
								<button class:active={testLayerFilter === 'all'} onclick={() => (testLayerFilter = 'all')}>All ({plan.tests.length})</button>
								{#each testLayers as layer (layer)}
									<button class:active={testLayerFilter === layer} onclick={() => (testLayerFilter = layer)}>
										{layer}
									</button>
								{/each}
							</div>
						{/if}
					</div>
					<div class="cards-stack">
						{#each filteredTests as t (t.id)}
							{@const cKey = `test:${t.id}`}
							{@const cCount = countOf(cKey)}
							{@const normalizedSteps = (t.steps ?? []).map(normalizeTestStep)}
							<article class="row-card" class:selected={selectedId === t.id}>
								<div class="row-head">
									<span class="step-id">{t.id}</span>
									{#if t.layer}<span class="badge layer {t.layer}">{t.layer}</span>{/if}
									{#if t.testCaseId}<span class="badge tc">{t.testCaseId}</span>{/if}
									{#if t.change}<span class="badge change {t.change}">{t.change}</span>{/if}
									<strong>{t.title}</strong>
									{#if t.spec}<code class="spec">{t.spec}</code>{/if}
									<button class="comment-chip" class:has-open={cCount > 0} onclick={() => toggleComments(cKey)}>
										💬{cCount > 0 ? ` ${cCount}` : ''}
									</button>
								</div>
								{#if t.testNames?.length}
									<div class="chips compact-chips">
										<span class="meta-label">Tests:</span>
										{#each t.testNames as tn (tn)}
											<code class="test-name-chip">{tn}</code>
										{/each}
									</div>
								{/if}
								{#if t.verifies?.length}
									<div class="chips compact-chips">
										<span class="meta-label">Verifies:</span>
										{#each t.verifies as vid (vid)}
											<span class="chip req" title={ancestryTip(vid)}>{vid}</span>
										{/each}
									</div>
								{/if}
								{#if t.preconditions?.length}
									<div class="test-block">
										<span class="meta-label">Preconditions</span>
										<ul class="preconds">
											{#each t.preconditions as p, i (i)}<li>{p}</li>{/each}
										</ul>
									</div>
								{/if}
								{#if normalizedSteps.length}
									<div class="test-block">
										<span class="meta-label">Test script</span>
										<ol class="test-script">
											{#each normalizedSteps as st, i (i)}
												<li>
													<span class="ts-action">{st.action}</span>
													{#if st.expect}
														<span class="ts-expect">↳ <strong>Expect:</strong> {st.expect}</span>
													{/if}
												</li>
											{/each}
										</ol>
									</div>
								{/if}
								{#if t.asserts?.length}
									<div class="test-block">
										<span class="meta-label">Asserts</span>
										<ul class="asserts">
											{#each t.asserts as a, i (i)}<li>{a}</li>{/each}
										</ul>
									</div>
								{/if}
								{#if t.evidence?.length}
									<div class="chips compact-chips">
										<span class="meta-label">Evidence:</span>
										{#each t.evidence as ev, i (i)}
											<span class="chip evidence">📎 {ev}</span>
										{/each}
									</div>
								{/if}
								{#if openCommentTarget === cKey || cCount > 0}
									<CommentThread
										target={{ kind: 'test', id: t.id }}
										targetLabel={`${t.id} · ${t.title}`}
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
							</article>
						{/each}
					</div>
				</section>
			{/if}

			{#if plan.gates?.length}
				<section class="section">
					<h2>Quality Gates</h2>
					<div class="cards-stack">
						{#each plan.gates as gate (gate.id)}
							{@const cKey = `gate:${gate.id}`}
							{@const cCount = countOf(cKey)}
							<article class="row-card" class:selected={selectedId === gate.id}>
								<div class="row-head">
									<strong>{gate.label}</strong>
									<span class="badge">{gate.scope ?? 'plan'}</span>
									{#if gate.when}<span class="muted">{gate.when}</span>{/if}
									<button class="mini-btn ml-auto" onclick={() => copyCommand(gate.id, gate.command)}>
										{copiedGateId === gate.id ? 'Copied' : 'Copy'}
									</button>
									<button class="comment-chip" class:has-open={cCount > 0} onclick={() => toggleComments(cKey)}>
										💬{cCount > 0 ? ` ${cCount}` : ''}
									</button>
								</div>
								<pre class="cmd"><code>{gate.command}</code></pre>
								{#if openCommentTarget === cKey || cCount > 0}
									<CommentThread
										target={{ kind: 'gate', id: gate.id }}
										targetLabel={gate.label}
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
							</article>
						{/each}
					</div>
				</section>
			{/if}
		</div>
	</div>
{/if}

<style>
	.plan-page {
		height: 100%;
		overflow-y: auto;
		background: #f8fafc;
		color: #0f172a;
	}
	.plan-inner {
		max-width: 1040px;
		margin: 0 auto;
		padding: 24px 28px 64px;
	}
	.plan-head {
		background: #fff;
		border: 1px solid #e2e8f0;
		border-left: 4px solid #0f172a;
		border-radius: 6px;
		padding: 18px 20px;
		margin-bottom: 24px;
	}
	.plan-head-row {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}
	.plan-head-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.walk-tour-btn {
		padding: 6px 12px;
		border-radius: 5px;
		border: 1px solid #0f766e;
		background: #0f766e;
		color: #fff;
		font: inherit;
		font-size: 12.5px;
		font-weight: 600;
		cursor: pointer;
	}
	.walk-tour-btn:hover {
		background: #115e59;
	}
	.eyebrow {
		font-size: 10.5px;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: #475569;
	}
	h1 {
		margin: 2px 0 6px;
		font-size: 22px;
	}
	.summary {
		margin: 4px 0 12px;
		color: #334155;
		line-height: 1.5;
		font-size: 14px;
	}
	.stats {
		display: flex;
		gap: 10px;
		flex-wrap: wrap;
		font-size: 12px;
		color: #475569;
	}
	.stat {
		padding: 3px 9px;
		border-radius: 999px;
		background: #f1f5f9;
		border: 1px solid #e2e8f0;
	}
	.stat.warn {
		background: #fffbeb;
		border-color: #fcd34d;
		color: #92400e;
	}
	.section {
		margin-bottom: 28px;
	}
	.sec-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 10px;
		flex-wrap: wrap;
	}
	h2 {
		margin: 0 0 12px;
		font-size: 13px;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #475569;
	}
	.sec-head h2 {
		margin: 0;
	}
	.waves {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	.wave {
		background: #fff;
		border: 1px solid #e2e8f0;
		border-radius: 6px;
		padding: 14px 16px;
	}
	.wave-head {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 10px;
	}
	.wave-num {
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #0f172a;
	}
	.parallel-badge {
		font-size: 10.5px;
		font-weight: 600;
		padding: 1px 7px;
		border-radius: 999px;
		background: #ecfeff;
		border: 1px solid #a5f3fc;
		color: #0e7490;
	}
	.wave-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
		gap: 12px;
	}
	.step-card {
		border: 1px solid #cbd5e1;
		border-radius: 6px;
		padding: 12px 14px;
		background: #fff;
		transition: border-color 120ms ease, box-shadow 120ms ease;
	}
	.step-card.related {
		border-color: #93c5fd;
		background: #f8fbff;
	}
	.step-card.selected {
		border-color: #2563eb;
		box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.15);
	}
	.step-top {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 6px;
	}
	.step-id {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 11px;
		font-weight: 700;
		padding: 1px 6px;
		border-radius: 4px;
		background: #0f172a;
		color: #fff;
		flex: none;
	}
	.step-top h3 {
		margin: 0;
		font-size: 14.5px;
		flex: 1;
	}
	.step-acts {
		display: flex;
		align-items: center;
		gap: 5px;
		flex: none;
	}
	.deps {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-wrap: wrap;
		margin-bottom: 6px;
		font-size: 11.5px;
	}
	.meta-label {
		font-size: 10.5px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: #64748b;
	}
	.dep-pill {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 11px;
		padding: 0 6px;
		border-radius: 3px;
		background: #f1f5f9;
		border: 1px solid #cbd5e1;
	}
	.step-summary {
		margin: 0 0 8px;
		font-size: 13px;
		color: #334155;
		line-height: 1.45;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
		margin-bottom: 8px;
		align-items: center;
	}
	.compact-chips {
		margin: 6px 0 4px;
	}
	.chip {
		font-size: 11.5px;
		padding: 2px 7px;
		border-radius: 4px;
		border: 1px solid #cbd5e1;
		background: #f8fafc;
		color: #0f172a;
	}
	button.chip {
		font: inherit;
		font-size: 11.5px;
		cursor: pointer;
	}
	button.chip:hover {
		background: #eff6ff;
		border-color: #60a5fa;
		color: #1d4ed8;
	}
	.chip.el {
		border-color: #93c5fd;
		background: #eff6ff;
		color: #1e40af;
	}
	.chip.rel {
		border-color: #cbd5e1;
		background: #f8fafc;
	}
	.chip.req {
		border-color: #fcd34d;
		background: #fffbeb;
		color: #92400e;
		font-weight: 600;
	}
	.chip.test {
		border-color: #86efac;
		background: #f0fdf4;
		color: #166534;
	}
	.chip.artifact {
		border-color: #d8b4fe;
		background: #faf5ff;
		color: #6b21a8;
	}
	.done-when {
		margin-top: 6px;
		padding-top: 6px;
		border-top: 1px dashed #e2e8f0;
		font-size: 12px;
	}
	.done-when ul,
	.asserts {
		margin: 4px 0 0;
		padding-left: 18px;
		color: #334155;
	}
	.cards-stack {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.row-card {
		background: #fff;
		border: 1px solid #e2e8f0;
		border-radius: 6px;
		padding: 10px 14px;
		font-size: 13px;
	}
	.row-card.selected {
		border-color: #2563eb;
		box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.15);
	}
	.row-head {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}
	.path,
	.spec {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 12px;
		background: #f1f5f9;
		padding: 1px 6px;
		border-radius: 3px;
	}
	.badge {
		font-size: 10.5px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		padding: 1px 6px;
		border-radius: 3px;
		background: #f1f5f9;
		color: #475569;
		border: 1px solid #cbd5e1;
	}
	.badge.change.new {
		background: #ecfdf5;
		color: #065f46;
		border-color: #a7f3d0;
	}
	.badge.change.modified {
		background: #fffbeb;
		color: #92400e;
		border-color: #fcd34d;
	}
	.badge.change.removed {
		background: #fef2f2;
		color: #991b1b;
		border-color: #fecaca;
	}
	.badge.layer.unit {
		background: #eff6ff;
		color: #1d4ed8;
		border-color: #bfdbfe;
	}
	.badge.layer.integration {
		background: #f0fdfa;
		color: #0f766e;
		border-color: #99f6e4;
	}
	.badge.layer.contract {
		background: #fef3c7;
		color: #92400e;
		border-color: #fde68a;
	}
	.badge.layer.e2e {
		background: #faf5ff;
		color: #7e22ce;
		border-color: #e9d5ff;
	}
	.badge.tc {
		background: #eef2ff;
		color: #3730a3;
		border-color: #c7d2fe;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
	}
	.test-name-chip {
		background: #f1f5f9;
		border: 1px solid #e2e8f0;
		border-radius: 4px;
		padding: 1px 6px;
		font-size: 11px;
		color: #334155;
	}
	.test-block {
		margin-top: 8px;
	}
	.preconds,
	.test-script {
		margin: 4px 0 0;
		padding-left: 20px;
		font-size: 12.5px;
		color: #334155;
	}
	.test-script {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.test-script li {
		background: #f8fafc;
		border: 1px solid #e2e8f0;
		border-radius: 5px;
		padding: 6px 10px;
		list-style-position: inside;
	}
	.ts-action {
		font-weight: 500;
		color: #0f172a;
	}
	.ts-expect {
		display: block;
		margin-top: 3px;
		padding-left: 12px;
		color: #065f46;
		font-size: 12px;
	}
	.chip.evidence {
		background: #ecfeff;
		border-color: #a5f3fc;
		color: #155e75;
	}
	.row-desc {
		margin: 6px 0 0;
		color: #475569;
		font-size: 12.5px;
	}
	.id-tag {
		font-size: 11px;
		margin-left: auto;
	}
	.muted {
		color: #64748b;
	}
	.cmd {
		margin: 8px 0 0;
		padding: 8px 10px;
		background: #0f172a;
		color: #e2e8f0;
		border-radius: 4px;
		font-size: 12px;
		overflow-x: auto;
	}
	.mini-btn,
	.comment-chip {
		font: inherit;
		font-size: 11.5px;
		padding: 2px 7px;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		background: #fff;
		color: #334155;
		cursor: pointer;
	}
	.mini-btn:hover,
	.comment-chip:hover {
		background: #f1f5f9;
	}
	.comment-chip.has-open {
		background: #fef3c7;
		border-color: #f59e0b;
		color: #92400e;
		font-weight: 700;
	}
	.ml-auto {
		margin-left: auto;
	}
	.layer-tabs {
		display: flex;
		gap: 4px;
	}
	.layer-tabs button {
		font: inherit;
		font-size: 11.5px;
		padding: 2px 8px;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		background: #fff;
		color: #334155;
		cursor: pointer;
	}
	.layer-tabs button.active {
		background: #0f172a;
		border-color: #0f172a;
		color: #fff;
	}
</style>
