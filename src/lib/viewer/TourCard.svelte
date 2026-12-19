<script lang="ts">
	import type { Comment, CommentTarget, ImplementationPlan, Model, Profile, Requirement, Scenario, Tour } from '../model/types.js';
	import { buildRequirementsManifest, detailLines, durableBadgeLabel, groupRequirementsForReview, isDerived } from '../model/requirements.js';
	import {
		computePlanWaves,
		planArtifactById,
		planCoverage,
		planStepById,
		planTestById,
		stepDiagramSpotlight,
		testCoverage,
		testSpotlightIds
	} from '../model/plan.js';
	import { commentTargetKey, openCommentCounts, openComments } from '../model/comments.js';
	import { normalizeTestStep } from '../model/trace.js';
	import type { DiagramNote } from '../render/diagram.js';
	import CommentThread from './CommentThread.svelte';
	import PlanMiniDag from './PlanMiniDag.svelte';
	import { narrationHtml } from './tour.js';

	let {
		tour,
		allTours = [],
		index,
		exploring,
		notes,
		scenarios = [],
		requirements = [],
		model,
		plan,
		profile,
		comments = [],
		planCumulative = true,
		planShowParallel = true,
		satisfiedCounts,
		isReqOn,
		ontogglereq,
		onswitchtour,
		onopenplan,
		onopencomments,
		ontogglecumulative,
		ontoggleparallel,
		onhoverids,
		onaddcomment,
		oneditcomment,
		onreplycomment,
		onresolvecomment,
		onreopencomment,
		ondeletecomment,
		floating = false,
		onprev,
		onnext,
		ongoto,
		onresume,
		onexit,
		oncollapse,
		onhide
	}: {
		tour: Tour;
		allTours?: Tour[];
		index: number;
		exploring: boolean;
		/** Notes of the current view the step spotlights. */
		notes: DiagramNote[];
		/** Scenarios the current step walks. */
		scenarios?: Scenario[];
		/** The requirements the current step meets; on the generated requirements step, all of them. */
		requirements?: Requirement[];
		/** Full model, used by Plan Tour mini-DAG, hover-to-highlight, and Ship & verify readiness. */
		model?: Model;
		/** Implementation plan, when walking a generated plan tour. */
		plan?: ImplementationPlan;
		profile?: Profile;
		comments?: Comment[];
		planCumulative?: boolean;
		planShowParallel?: boolean;
		/** Number of items satisfying each requirement id, so requirements can toggle highlighting. */
		satisfiedCounts?: Map<string, number>;
		isReqOn?: (id: string) => boolean;
		ontogglereq?: (id: string) => void;
		onswitchtour?: (tourId: string) => void;
		onopenplan?: (stepId?: string) => void;
		onopencomments?: () => void;
		ontogglecumulative?: (next: boolean) => void;
		ontoggleparallel?: (next: boolean) => void;
		onhoverids?: (ids: string[] | undefined) => void;
		onaddcomment?: (target: CommentTarget, body: string, author?: string, targetLabel?: string) => void;
		oneditcomment?: (id: string, body: string) => void;
		onreplycomment?: (id: string, body: string, author?: string) => void;
		onresolvecomment?: (id: string, resolution?: string) => void;
		onreopencomment?: (id: string) => void;
		ondeletecomment?: (id: string) => void;
		/** Over the diagram (the compact layout) rather than in a column of its own. */
		floating?: boolean;
		onprev: () => void;
		onnext: () => void;
		ongoto: (i: number) => void;
		onresume: () => void;
		onexit: () => void;
		/** Given with `floating`: the card can be collapsed to a bar, or hidden until called back. */
		oncollapse?: () => void;
		onhide?: () => void;
	} = $props();

	const step = $derived(tour.steps[index]);
	const total = $derived(tour.steps.length);
	const isPlanTour = $derived(tour.generated === 'plan');
	const planStep = $derived(step?.planStepId ? planStepById(plan, step.planStepId) : undefined);
	const planWaves = $derived(plan?.steps?.length ? computePlanWaves(plan.steps).waves : []);
	const stepArtifacts = $derived(
		(planStep?.artifacts ?? [])
			.map((id) => planArtifactById(plan, id))
			.filter((a): a is NonNullable<typeof a> => !!a)
	);
	const stepTests = $derived(
		(planStep?.tests ?? [])
			.map((id) => planTestById(plan, id))
			.filter((t): t is NonNullable<typeof t> => !!t)
	);
	const stepGates = $derived((plan?.gates ?? []).filter((g) => g.scope === 'step'));
	const planGates = $derived((plan?.gates ?? []).filter((g) => g.scope !== 'step'));
	const parallelSiblings = $derived.by(() => {
		if (!planStep) return [];
		const wave = planWaves.find((w) => w.steps.some((s) => s.id === planStep.id));
		return wave ? wave.steps.filter((s) => s.id !== planStep.id) : [];
	});
	const shipReadiness = $derived.by(() => {
		if (step?.generated !== 'plan-ship' || !model || !profile) return undefined;
		return {
			planCov: planCoverage(model, profile),
			testCov: testCoverage(model, profile),
			manifest: buildRequirementsManifest(model, profile),
			openCount: openComments(comments).length
		};
	});
	let listOpen = $state(false);
	let copiedGateId: string | undefined = $state();
	let expandAllReqDetails = $state(false);
	const hasReqDetails = $derived(requirements.some((r) => detailLines(r).length > 0));
	const canComment = $derived(!!(onaddcomment && onreplycomment && onresolvecomment && onreopencomment && ondeletecomment));
	const openCounts = $derived(openCommentCounts(comments));

	function commentInfoForStep(s: Tour['steps'][number]): { target: CommentTarget; label: string } {
		if (isPlanTour && s.generated === 'plan-step' && s.planStepId) {
			const ps = planStepById(plan, s.planStepId);
			return {
				target: { kind: 'planStep', id: s.planStepId },
				label: ps ? `${ps.id}: ${ps.title}` : s.title
			};
		}
		if (isPlanTour && s.generated === 'plan-overview') {
			return { target: { kind: 'model', subId: 'plan' }, label: 'Implementation Plan' };
		}
		return {
			target: { kind: 'tour', id: tour.id, subId: s.id },
			label: `${tour.title} · ${s.title}`
		};
	}

	function stepOpenCommentCount(s: Tour['steps'][number]): number {
		return openCounts.get(commentTargetKey(commentInfoForStep(s).target)) ?? 0;
	}

	const stepComment = $derived(commentInfoForStep(step));

	function tourTabLabel(t: Tour): string {
		if (t.generated === 'plan') return 'Plan tour';
		if (t.id === 'review' && allTours.some((x) => x.generated === 'plan')) return 'Design tour';
		return t.title;
	}

	function tourOptionLabel(t: Tour): string {
		const base = tourTabLabel(t);
		const tag = t.audience ? ` [${t.audience}]` : '';
		return `${base}${tag} (${t.steps.length})`;
	}

	const designTours = $derived(allTours.filter((t) => t.generated !== 'plan'));
	const planTours = $derived(allTours.filter((t) => t.generated === 'plan'));

	function jumpToPlanStep(stepId: string) {
		onhoverids?.(undefined);
		const idx = tour.steps.findIndex((s) => s.id === stepId);
		if (idx >= 0) ongoto(idx);
	}

	function hoverStep(stepId: string | undefined) {
		if (!onhoverids || !model || !stepId) return onhoverids?.(undefined);
		const ps = planStepById(plan, stepId);
		if (!ps) return onhoverids(undefined);
		const ids = stepDiagramSpotlight(model, ps);
		onhoverids(ids.length ? ids : undefined);
	}

	function hoverTest(testId: string | undefined) {
		if (!onhoverids || !model || !testId) return onhoverids?.(undefined);
		const ids = testSpotlightIds(model, testId);
		onhoverids(ids.length ? ids : undefined);
	}

	function copyGate(id: string, command: string) {
		if (typeof navigator !== 'undefined' && navigator.clipboard) {
			navigator.clipboard.writeText(command).then(() => {
				copiedGateId = id;
				setTimeout(() => {
					if (copiedGateId === id) copiedGateId = undefined;
				}, 1400);
			});
		}
	}
</script>

<section class="tour" class:floating class:plan-tour={isPlanTour} aria-label="Guided tour" aria-live="polite">
	<div class="sticky-head">
		<div class="top">
			{#if oncollapse}
				<button class="label fold" onclick={oncollapse} aria-label="Collapse the step card" title={tour.title}>
					<span class="chev" aria-hidden="true">▾</span> {isPlanTour ? 'PLAN TOUR' : 'TOUR'} · {tour.title}
				</button>
				<span class="acts">
					{#if onhide}<button class="text" onclick={onhide}>Hide</button>{/if}
					<button class="text" onclick={onexit} aria-label="Exit tour">Exit</button>
				</span>
			{:else}
				<span class="label">
					{isPlanTour ? 'PLAN TOUR' : 'TOUR'} · {tour.title}
					{#if tour.audience}<span class="aud-pill">{tour.audience}</span>{/if}
				</span>
				<button class="x" onclick={onexit} aria-label="Exit tour" title="Exit tour (Esc)">×</button>
			{/if}
		</div>
		{#if allTours.length === 2 && onswitchtour}
			<div class="tour-switcher" role="tablist" aria-label="Switch tour">
				{#each allTours as t (t.id)}
					<button
						type="button"
						role="tab"
						aria-selected={t.id === tour.id}
						class="switch-btn"
						class:on={t.id === tour.id}
						class:plan={t.generated === 'plan'}
						onclick={() => {
							if (t.id !== tour.id) onswitchtour(t.id);
						}}
					>{tourTabLabel(t)}</button>
				{/each}
			</div>
		{:else if allTours.length > 2 && onswitchtour}
			<div class="tour-select-wrap">
				<select
					class="tour-select"
					aria-label="Switch tour"
					value={tour.id}
					onchange={(e) => {
						const nextId = e.currentTarget.value;
						if (nextId && nextId !== tour.id) onswitchtour(nextId);
					}}
				>
					{#if designTours.length && planTours.length}
						<optgroup label="Design tours">
							{#each designTours as t (t.id)}
								<option value={t.id}>{tourOptionLabel(t)}</option>
							{/each}
						</optgroup>
						<optgroup label="Plan tour">
							{#each planTours as t (t.id)}
								<option value={t.id}>{tourOptionLabel(t)}</option>
							{/each}
						</optgroup>
					{:else}
						{#each allTours as t (t.id)}
							<option value={t.id}>{tourOptionLabel(t)}</option>
						{/each}
					{/if}
				</select>
			</div>
		{/if}
		<div class="nav">
			<button onclick={onprev} disabled={index === 0} aria-label="Previous step">← Prev</button>
			<div class="nav-mid">
				<span class="nav-count">{index + 1} / {total}</span>
				{#if !isPlanTour || !model}
					<div class="dots" aria-hidden="true">
						{#each tour.steps as s, i (s.id)}
							{@const cCount = stepOpenCommentCount(s)}
							<button
								class="dot"
								class:on={i === index}
								class:done={i < index}
								class:has-comments={cCount > 0}
								onclick={() => ongoto(i)}
								title={cCount > 0 ? `${s.title} (${cCount} open comment${cCount === 1 ? '' : 's'})` : s.title}
								tabindex="-1"
							></button>
						{/each}
					</div>
				{/if}
			</div>
			<button class="primary" onclick={onnext} disabled={index === total - 1} aria-label="Next step">Next →</button>
		</div>
		{#if isPlanTour && model}
			<PlanMiniDag {tour} {model} {comments} {index} {ongoto} onhoverstep={hoverStep} />
		{/if}
	</div>
	{#if step.planWave}
		<div class="count">
			<span class="wave-pill" class:parallel={step.planParallel}>
				Wave {step.planWave}{#if step.planParallel} · parallel{/if}
			</span>
		</div>
	{/if}
	<h2>{step.title}</h2>
	<div class="body">{@html narrationHtml(step.body)}</div>

	{#if step.generated === 'plan-overview' && plan}
		<div class="plan-card-section">
			<div class="plan-stats">
				<span><strong>{plan.steps?.length ?? 0}</strong> steps</span>
				<span><strong>{planWaves.length}</strong> wave{planWaves.length === 1 ? '' : 's'}</span>
				{#if plan.artifacts?.length}<span><strong>{plan.artifacts.length}</strong> artifacts</span>{/if}
				{#if plan.tests?.length}<span><strong>{plan.tests.length}</strong> tests</span>{/if}
				{#if plan.gates?.length}<span><strong>{plan.gates.length}</strong> gates</span>{/if}
			</div>
			{#if planWaves.length}
				<h3>Execution waves</h3>
				<ol class="wave-overview">
					{#each planWaves as w (w.index)}
						<li>
							<span class="w-lbl">Wave {w.index + 1}{#if w.steps.length > 1} <em>(parallel)</em>{/if}</span>
							<div class="w-chips">
								{#each w.steps as ps (ps.id)}
									<button
										type="button"
										class="step-chip"
										onclick={() => jumpToPlanStep(ps.id)}
										onpointerenter={() => hoverStep(ps.id)}
										onpointerleave={() => hoverStep(undefined)}
									>
										<strong>{ps.id}</strong> {ps.title}
									</button>
								{/each}
							</div>
						</li>
					{/each}
				</ol>
			{/if}
			{#if plan.gates?.length}
				<h3>Verification gates</h3>
				<ul class="plan-gates">
					{#each plan.gates as g (g.id)}
						<li>
							<span class="g-lbl">{g.label}</span>
							<span class="g-scope">{g.scope ?? 'plan'}</span>
							<code>{g.command}</code>
						</li>
					{/each}
				</ul>
			{/if}
			{#if onopenplan}
				<button type="button" class="open-plan-btn" onclick={() => onopenplan()}>Open full Plan tab →</button>
			{/if}
		</div>
	{:else if step.generated === 'plan-step' && planStep}
		<div class="plan-card-section">
			{#if ontogglecumulative || (parallelSiblings.length && ontoggleparallel)}
				<div class="canvas-modes">
					{#if ontogglecumulative}
						<label class="mode-toggle" title="Show earlier waves already built in soft green">
							<input type="checkbox" checked={planCumulative} onchange={(e) => ontogglecumulative(e.currentTarget.checked)} />
							<span class="swatch built"></span> Cumulative
						</label>
					{/if}
					{#if parallelSiblings.length && ontoggleparallel}
						<label class="mode-toggle" title="Outline parallel sibling steps in the same wave">
							<input type="checkbox" checked={planShowParallel} onchange={(e) => ontoggleparallel(e.currentTarget.checked)} />
							<span class="swatch parallel"></span> Parallel ({parallelSiblings.map((s) => s.id).join(', ')})
						</label>
					{/if}
				</div>
			{/if}
			{#if planStep.dependsOn?.length}
				<div class="deps-row">
					<span class="deps-lbl">Depends on:</span>
					{#each planStep.dependsOn as depId (depId)}
						<button
							type="button"
							class="dep-chip"
							title="Click to jump · hover to highlight on diagram"
							onclick={() => jumpToPlanStep(depId)}
							onpointerenter={() => hoverStep(depId)}
							onpointerleave={() => hoverStep(undefined)}
						>← {depId}</button>
					{/each}
				</div>
			{/if}
			{#if stepArtifacts.length}
				<h3>Artifacts</h3>
				<ul class="plan-sublist">
					{#each stepArtifacts as a (a.id)}
						<li>
							<code>{a.path}</code>
							{#if a.kind}<span class="pill-kind">{a.kind}</span>{/if}
							{#if a.summary}<small>{a.summary}</small>{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if stepTests.length}
				<h3>Tests <span class="hint-sub">(hover to highlight)</span></h3>
				<ul class="plan-sublist">
					{#each stepTests as t (t.id)}
						{@const normalizedSteps = (t.steps ?? []).map(normalizeTestStep)}
						<li
							class="hoverable"
							title="Hover to highlight verified elements & contracts on the diagram"
							onpointerenter={() => hoverTest(t.id)}
							onpointerleave={() => hoverTest(undefined)}
						>
							<span class="pill-layer {t.layer}">{t.layer}</span>
							<strong>{t.id}</strong>{#if t.testCaseId} <small class="tc-pill">{t.testCaseId}</small>{/if} {t.title}
							{#if t.spec}<small><code>{t.spec}</code></small>{/if}
							{#if normalizedSteps.length || t.preconditions?.length || t.evidence?.length}
								<details class="tour-script">
									<summary>
										Script{#if normalizedSteps.length} ({normalizedSteps.length} step{normalizedSteps.length === 1 ? '' : 's'}){/if}{#if t.evidence?.length} · {t.evidence.length} evidence{/if}
									</summary>
									{#if t.preconditions?.length}
										<div class="ts-pre"><strong>Pre:</strong> {t.preconditions.join('; ')}</div>
									{/if}
									{#if normalizedSteps.length}
										<ol class="ts-ol">
											{#each normalizedSteps as st, i (i)}
												<li>
													{st.action}{#if st.expect} <span class="ts-exp">→ {st.expect}</span>{/if}
												</li>
											{/each}
										</ol>
									{/if}
									{#if t.evidence?.length}
										<div class="ts-ev">📎 {t.evidence.join(' · ')}</div>
									{/if}
								</details>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if planStep.doneWhen?.length}
				<h3>Done when</h3>
				<ul class="done-list">
					{#each planStep.doneWhen as d, i (i)}<li>{d}</li>{/each}
				</ul>
			{/if}
			{#if stepGates.length}
				<h3>Step gate{stepGates.length === 1 ? '' : 's'}</h3>
				<ul class="plan-gates">
					{#each stepGates as g (g.id)}
						<li>
							<div class="gate-head">
								<span><span class="g-lbl">{g.label}</span><span class="g-scope">step</span></span>
								<button type="button" class="copy-btn" onclick={() => copyGate(g.id, g.command)}>
									{copiedGateId === g.id ? 'Copied' : 'Copy'}
								</button>
							</div>
							<code>{g.command}</code>
						</li>
					{/each}
				</ul>
			{/if}
			{#if onopenplan}
				<button type="button" class="open-plan-btn" onclick={() => onopenplan(planStep.id)}>Inspect {planStep.id} in Plan tab →</button>
			{/if}
		</div>
	{:else if step.generated === 'plan-ship' && plan}
		<div class="plan-card-section">
			{#if shipReadiness}
				<div class="readiness-grid">
					<div class="ready-tile" class:ok={shipReadiness.planCov.uncovered.length === 0} class:warn={shipReadiness.planCov.uncovered.length > 0}>
						<span class="rt-lbl">Plan coverage</span>
						<strong>{shipReadiness.planCov.covered.length}/{shipReadiness.planCov.expected.length}</strong>
					</div>
					<div class="ready-tile" class:ok={shipReadiness.testCov.uncovered.length === 0} class:warn={shipReadiness.testCov.uncovered.length > 0}>
						<span class="rt-lbl">Test coverage</span>
						<strong>{shipReadiness.testCov.covered.length}/{shipReadiness.testCov.expected.length}</strong>
					</div>
					<button
						type="button"
						class="ready-tile clickable"
						class:ok={shipReadiness.openCount === 0}
						class:warn={shipReadiness.openCount > 0}
						onclick={() => onopencomments?.()}
						title="Open review comments drawer"
					>
						<span class="rt-lbl">Open comments</span>
						<strong>{shipReadiness.openCount === 0 ? '0 ✓' : shipReadiness.openCount}</strong>
					</button>
				</div>

				{#if shipReadiness.manifest.durableByTarget.length}
					<h3>Canonical requirements to persist</h3>
					<ul class="plan-sublist">
						{#each shipReadiness.manifest.durableByTarget as grp (grp.target)}
							<li>
								<code>{grp.target}</code>
								<small>{grp.items.map((e) => e.requirement.id).join(', ')}</small>
							</li>
						{/each}
					</ul>
				{/if}
			{/if}

			{#if planGates.length}
				<h3>Pre-merge gates</h3>
				<ul class="plan-gates">
					{#each planGates as g (g.id)}
						<li>
							<div class="gate-head">
								<span><span class="g-lbl">{g.label}</span><span class="g-scope">{g.scope ?? 'plan'}</span></span>
								<button type="button" class="copy-btn" onclick={() => copyGate(g.id, g.command)}>
									{copiedGateId === g.id ? 'Copied' : 'Copy'}
								</button>
							</div>
							<code>{g.command}</code>
						</li>
					{/each}
				</ul>
			{/if}

			<div class="ship-actions">
				{#if shipReadiness && shipReadiness.openCount > 0 && onopencomments}
					<button type="button" class="review-open-btn" onclick={onopencomments}>
						💬 Review {shipReadiness.openCount} open comment{shipReadiness.openCount === 1 ? '' : 's'} →
					</button>
				{/if}
				{#if onopenplan}
					<button type="button" class="open-plan-btn" onclick={() => onopenplan()}>Open full Plan tab →</button>
				{/if}
			</div>
		</div>
	{/if}

	{#if step.generated === 'requirements'}
		<div class="reqlist" aria-label="Requirements">
			{#if hasReqDetails}
				<div class="reqlist-bar">
					<button class="req-expand-all" onclick={() => (expandAllReqDetails = !expandAllReqDetails)}>
						{expandAllReqDetails ? 'Collapse details' : 'Expand all details'}
					</button>
				</div>
			{/if}
			{#each groupRequirementsForReview(requirements, profile) as grp (grp.id)}
				<h3 class="req-grp">
					<span>{grp.label}</span>
					<span class="req-grp-count">{grp.items.length}</span>
				</h3>
				<ul>
					{#each grp.items as r (r.id)}
						{@const n = satisfiedCounts?.get(r.id) ?? 0}
						{@const details = detailLines(r)}
						{@const dBadge = durableBadgeLabel(r, profile)}
						<li class:derived={isDerived(r)}>
							{#if n && ontogglereq}
								<button class="req-btn" class:on={isReqOn?.(r.id)} onclick={() => ontogglereq(r.id)} title={`Highlight the ${n} item${n === 1 ? '' : 's'} that meet it`}>
									<span class="req-top">
										<span class="rid">{r.id}</span>
										{#if dBadge}<em class="tag durable">{dBadge}</em>{/if}
										{#if isDerived(r)}<em class="tag">derived · confirm</em>{/if}
										<span class="met">→ {n}</span>
									</span>
									<span class="rt">{r.title}</span>
									{#if r.target}<small class="meta" title={r.target}>Target: <code>{r.target}</code></small>{/if}
									{#if r.source}<small class="meta">Source: {r.source}</small>{/if}
								</button>
							{:else}
								<div class="req-row">
									<span class="req-top">
										<span class="rid">{r.id}</span>
										{#if dBadge}<em class="tag durable">{dBadge}</em>{/if}
										{#if isDerived(r)}<em class="tag">derived · confirm</em>{/if}
									</span>
									<span class="rt">{r.title}</span>
									{#if r.target}<small class="meta" title={r.target}>Target: <code>{r.target}</code></small>{/if}
									{#if r.source}<small class="meta">Source: {r.source}</small>{/if}
								</div>
							{/if}
							{#if details.length}
								<details class="req-more" open={expandAllReqDetails}>
									<summary>Details</summary>
									{#each details as line, i (i)}<p>{line}</p>{/each}
								</details>
							{/if}
						</li>
					{/each}
				</ul>
			{/each}
		</div>
	{:else if requirements.length}
		<ul class="meets" aria-label="Requirements this step meets">
			{#each requirements as r (r.id)}
				{@const n = satisfiedCounts?.get(r.id) ?? 0}
				<li>
					{#if n && ontogglereq}
						<button class="req-btn" class:on={isReqOn?.(r.id)} onclick={() => ontogglereq(r.id)} title={`Highlight the ${n} item${n === 1 ? '' : 's'} that meet it`}>
							<span class="req-top">
								<span class="rid">{r.id}</span>
								<span class="met">→ {n}</span>
							</span>
							<span class="rt">{r.title}</span>
						</button>
					{:else}
						<div class="req-row">
							<span class="req-top"><span class="rid">{r.id}</span></span>
							<span class="rt">{r.title}</span>
						</div>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}

	{#if scenarios.length}
		<ul class="scenarios" aria-label="Scenarios this step walks">
			{#each scenarios as s (s.id)}<li><span class="sid">{s.id}</span> {s.title}</li>{/each}
		</ul>
	{/if}

	{#each notes as n (n.num)}
		<div class="note {n.note.kind ?? 'note'}">
			<span class="disc">{n.num}</span>
			<strong>{(n.note.kind ?? 'note').toUpperCase()}{n.note.title ? ` — ${n.note.title}` : ''}</strong>
			<p>{n.note.text}</p>
		</div>
	{/each}

	{#if canComment}
		<div class="tour-comments">
			{#key commentTargetKey(stepComment.target)}
				<CommentThread
					{comments}
					target={stepComment.target}
					targetLabel={stepComment.label}
					compact={true}
					onadd={onaddcomment!}
					onedit={oneditcomment}
					onreply={onreplycomment!}
					onresolve={onresolvecomment!}
					onreopen={onreopencomment!}
					ondelete={ondeletecomment!}
				/>
			{/key}
		</div>
	{/if}

	{#if exploring}
		<button class="resume" onclick={onresume}>↺ Back to this step</button>
	{/if}

	<button class="list-toggle" onclick={() => (listOpen = !listOpen)} aria-expanded={listOpen}>{listOpen ? '▾' : '▸'} All steps</button>
	{#if listOpen}
		<ol class="steps">
			{#each tour.steps as s, i (s.id)}
				{@const cCount = stepOpenCommentCount(s)}
				<li>
					<button class:on={i === index} onclick={() => ongoto(i)}>
						<span class="step-label">{i + 1}. {s.title}</span>
						{#if cCount > 0}<span class="step-cmt-badge" title={`${cCount} open comment${cCount === 1 ? '' : 's'}`}>💬 {cCount}</span>{/if}
					</button>
				</li>
			{/each}
		</ol>
	{/if}
	{#if !floating}<p class="keys">← / → step · Esc exits</p>{/if}
</section>

<style>
	.tour {
		padding: 0 16px 18px;
		font-size: 13.5px;
		line-height: 1.5;
		color: #0f172a;
		border-left: 4px solid #2563eb;
		background: #f8fbff;
		border-bottom: 1px solid #e2e8f0;
		box-sizing: border-box;
	}
	.sticky-head {
		position: sticky;
		top: 0;
		z-index: 2;
		margin: 0 -16px 10px;
		padding: 12px 16px 10px;
		background: inherit;
		border-bottom: 1px solid #e2e8f0;
	}
	.sticky-head .nav {
		margin-top: 8px;
	}
	.nav-mid {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		min-width: 0;
	}
	.nav-count {
		font-size: 11.5px;
		font-weight: 700;
		color: #475569;
		line-height: 1;
	}
	.top {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.label {
		font-size: 10.5px;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: #2563eb;
		text-transform: uppercase;
	}
	.x {
		border: 0;
		background: none;
		font-size: 20px;
		cursor: pointer;
		color: #64748b;
		padding: 0 4px;
	}
	/* Floating (the compact layout): the header stays in reach while the card scrolls. */
	.tour.floating {
		border-left: 0;
		border-top: 4px solid #2563eb;
		border-bottom: 0;
	}
	.floating .top {
		position: sticky;
		top: 0;
		z-index: 1;
		/* up to the card's top edge, and across its full width */
		margin: -14px -16px 0;
		padding: 10px 8px 8px 16px;
		background: #f8fbff;
		border-bottom: 1px solid #e2e8f0;
	}
	/* The step navigation is pinned the same way, at the other edge: long narration or notes do not put Next below the fold. */
	.floating .nav {
		position: sticky;
		bottom: 0;
		z-index: 1;
		margin: 0 -16px -18px;
		padding: 6px 16px 10px;
		background: #f8fbff;
		border-top: 1px solid #e2e8f0;
	}
	.floating .list-toggle {
		margin-top: 16px;
	}
	.fold {
		border: 0;
		background: none;
		padding: 0;
		max-width: 62%;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		text-align: left;
	}
	.chev {
		margin-right: 2px;
	}
	.acts {
		flex: none;
		display: flex;
		gap: 2px;
	}
	.text {
		border: 0;
		background: none;
		color: #1d4ed8;
		font-weight: 600;
	}
	/* A finger, not a cursor: the controls are taller, and a second tap is not a double-tap zoom. */
	.floating .fold,
	.floating .text,
	.floating .resume,
	.floating .list-toggle,
	.floating .nav > button,
	.floating .steps button {
		min-height: 40px;
		touch-action: manipulation;
	}
	.floating .dot {
		position: relative;
		width: 12px;
		height: 12px;
	}
	.floating .dot::after {
		content: '';
		position: absolute;
		inset: -9px;
	}
	.count {
		margin-top: 6px;
		font-size: 12px;
		font-weight: 700;
		color: #475569;
	}
	h2 {
		margin: 2px 0 6px;
		font-size: 19px;
		line-height: 1.3;
	}
	.body :global(p) {
		margin: 0 0 8px;
	}
	.body :global(ul) {
		margin: 0 0 8px;
		padding-left: 18px;
	}
	.body :global(code) {
		font-size: 12px;
		background: #e2e8f0;
		padding: 0 4px;
		border-radius: 3px;
	}
	.scenarios {
		list-style: none;
		margin: 8px 0;
		padding: 6px 10px;
		border-left: 3px solid #2563eb;
		background: #eff6ff;
		font-size: 12.5px;
	}
	.meets {
		list-style: none;
		margin: 8px 0;
		padding: 6px 10px;
		border-left: 3px solid #b45309;
		background: #fffbeb;
		font-size: 12.5px;
	}
	.meets::before {
		content: 'Meets';
		display: block;
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: #b45309;
	}
	.reqlist {
		margin: 8px 0;
		padding: 6px 10px 8px;
		border-left: 3px solid #b45309;
		border-radius: 0 4px 4px 0;
		background: #fffdf7;
		font-size: 12.5px;
		min-width: 0;
	}
	.reqlist-bar {
		display: flex;
		justify-content: flex-end;
		margin-bottom: 2px;
	}
	.req-expand-all {
		border: 0;
		background: none;
		padding: 1px 4px;
		font: inherit;
		font-size: 11px;
		color: #92400e;
		cursor: pointer;
		border-radius: 3px;
	}
	.req-expand-all:hover {
		background: #fef3c7;
	}
	.req-grp {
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
	.req-grp:first-of-type {
		margin-top: 4px;
	}
	.req-grp-count {
		flex: none;
		font-weight: 700;
		color: #94a3b8;
	}
	.reqlist ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.reqlist li {
		padding: 1px 0;
	}
	.reqlist li + li,
	.meets li + li {
		margin-top: 4px;
		padding-top: 4px;
		border-top: 1px solid #f5ebd1;
	}
	.req-row,
	.req-btn {
		display: flex;
		flex-direction: column;
		gap: 3px;
		box-sizing: border-box;
		width: 100%;
		min-width: 0;
		padding: 4px 5px;
		border: 1px solid transparent;
		border-radius: 4px;
		background: none;
		text-align: left;
		font: inherit;
		color: inherit;
		line-height: 1.4;
	}
	.req-btn {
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
	.req-top {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 3px 6px;
		min-width: 0;
	}
	.rt {
		display: block;
		min-width: 0;
		overflow-wrap: break-word;
	}
	.reqlist small.meta {
		display: block;
		min-width: 0;
		color: #64748b;
		font-size: 11px;
		line-height: 1.35;
		overflow-wrap: anywhere;
	}
	.reqlist small.meta code {
		font-size: 10.5px;
		overflow-wrap: anywhere;
	}
	.req-more {
		margin: 2px 5px 4px;
		font-size: 11.5px;
		color: #475569;
	}
	.req-more summary {
		cursor: pointer;
		color: #92400e;
		font-size: 11px;
		touch-action: manipulation;
	}
	.req-more p {
		margin: 3px 0 0;
		line-height: 1.4;
		overflow-wrap: break-word;
	}
	.met {
		margin-left: auto;
		color: #64748b;
		font-size: 11px;
		font-weight: 600;
		white-space: nowrap;
	}
	.rid {
		font-size: 11.5px;
		font-weight: 700;
		color: #92400e;
		overflow-wrap: anywhere;
		line-height: 1.3;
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
	.sid {
		font-weight: 700;
		color: #1d4ed8;
		margin-right: 4px;
	}
	.note {
		border: 1px solid #e2e8f0;
		background: #fff;
		padding: 6px 10px;
		margin: 8px 0;
		font-size: 12.5px;
	}
	.note.risk {
		border: 1.5px solid #334155;
	}
	.note p {
		margin: 3px 0 0;
		color: #334155;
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
	button {
		font: inherit;
		font-size: 12.5px;
		padding: 5px 10px;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		background: #fff;
		color: #0f172a;
		cursor: pointer;
	}
	button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.primary {
		background: #2563eb;
		border-color: #2563eb;
		color: #fff;
	}
	.resume {
		width: 100%;
		margin: 6px 0 2px;
		border-color: #2563eb;
		color: #1d4ed8;
	}
	.nav {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 12px;
	}
	.dots {
		flex: 1;
		display: flex;
		justify-content: center;
		flex-wrap: wrap;
		gap: 4px;
	}
	.dot {
		width: 8px;
		height: 8px;
		padding: 0;
		border-radius: 50%;
		border: 0;
		background: #cbd5e1;
	}
	.dot.done {
		background: #93c5fd;
	}
	.dot.on {
		background: #2563eb;
	}
	.dot.has-comments {
		box-shadow: 0 0 0 2px #f59e0b;
	}
	.list-toggle {
		margin-top: 12px;
		border: 0;
		background: none;
		padding: 0;
		color: #475569;
	}
	.steps {
		list-style: none;
		padding: 0;
		margin: 6px 0 0;
	}
	.steps button {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
		width: 100%;
		text-align: left;
		border: 0;
		background: none;
		padding: 3px 6px;
		color: #334155;
	}
	.step-label {
		min-width: 0;
	}
	.step-cmt-badge {
		flex: none;
		padding: 0 5px;
		border-radius: 999px;
		background: #fef3c7;
		border: 1px solid #f59e0b;
		color: #92400e;
		font-size: 10.5px;
		font-weight: 700;
		white-space: nowrap;
	}
	.steps button.on {
		background: #dbeafe;
		color: #0f172a;
		font-weight: 600;
	}
	.keys {
		margin: 10px 0 0;
		font-size: 11.5px;
		color: #94a3b8;
	}
	.tag.durable {
		border-color: #93c5fd;
		color: #1d4ed8;
		background: #eff6ff;
	}
	.tour.plan-tour {
		border-left-color: #0f766e;
		background: #f0fdfa;
	}
	.tour.plan-tour .label {
		color: #0f766e;
	}
	.tour.plan-tour .primary {
		background: #0f766e;
		border-color: #0f766e;
	}
	.tour.plan-tour .dot.done {
		background: #99f6e4;
	}
	.tour.plan-tour .dot.on {
		background: #0f766e;
	}
	.tour.plan-tour .resume {
		border-color: #0f766e;
		color: #0f766e;
	}
	.tour.plan-tour .steps button.on {
		background: #ccfbf1;
	}
	.tour-switcher {
		display: flex;
		gap: 4px;
		margin: 8px 0 4px;
		padding: 3px;
		border-radius: 6px;
		background: rgba(15, 23, 42, 0.05);
	}
	.switch-btn {
		flex: 1;
		border: 0;
		background: transparent;
		padding: 4px 8px;
		border-radius: 4px;
		font-size: 11.5px;
		font-weight: 600;
		color: #475569;
	}
	.switch-btn:hover {
		color: #0f172a;
	}
	.switch-btn.on {
		background: #fff;
		color: #1d4ed8;
		box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
	}
	.switch-btn.on.plan {
		color: #0f766e;
	}
	.aud-pill {
		display: inline-block;
		margin-left: 6px;
		padding: 1px 6px;
		border-radius: 999px;
		background: #eff6ff;
		border: 1px solid #bfdbfe;
		color: #1d4ed8;
		font-size: 9.5px;
		font-weight: 700;
		letter-spacing: 0.03em;
		text-transform: none;
		vertical-align: middle;
	}
	.tour-select-wrap {
		margin: 8px 0 4px;
	}
	.tour-select {
		width: 100%;
		font: inherit;
		font-size: 12px;
		font-weight: 600;
		color: #0f172a;
		background: #fff;
		border: 1px solid #cbd5e1;
		border-radius: 6px;
		padding: 5px 8px;
		cursor: pointer;
	}
	.tour-select:hover {
		border-color: #93c5fd;
	}
	.tour-select:focus {
		outline: 2px solid #93c5fd;
		outline-offset: 1px;
	}
	.count {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.wave-pill {
		font-size: 10.5px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		padding: 1px 7px;
		border-radius: 999px;
		background: #ccfbf1;
		color: #115e59;
	}
	.wave-pill.parallel {
		background: #e0e7ff;
		color: #3730a3;
	}
	.plan-card-section {
		margin: 10px 0 6px;
	}
	.plan-card-section h3 {
		margin: 10px 0 4px;
		font-size: 10.5px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: #475569;
	}
	.plan-stats {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		font-size: 11.5px;
		color: #334155;
	}
	.plan-stats span {
		background: #fff;
		border: 1px solid #cbd5e1;
		border-radius: 4px;
		padding: 2px 7px;
	}
	.wave-overview {
		list-style: none;
		padding: 0;
		margin: 4px 0 0;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.wave-overview li {
		background: #fff;
		border: 1px solid #cbd5e1;
		border-radius: 5px;
		padding: 6px 8px;
	}
	.w-lbl {
		display: block;
		font-size: 11px;
		font-weight: 700;
		color: #0f766e;
		margin-bottom: 4px;
	}
	.w-lbl em {
		font-style: normal;
		color: #4338ca;
		font-weight: 600;
	}
	.w-chips {
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.step-chip {
		text-align: left;
		padding: 3px 6px;
		font-size: 12px;
		border: 1px solid #e2e8f0;
		background: #f8fafc;
	}
	.step-chip:hover {
		border-color: #0f766e;
		background: #f0fdfa;
	}
	.plan-gates,
	.plan-sublist {
		list-style: none;
		padding: 0;
		margin: 4px 0 0;
		display: flex;
		flex-direction: column;
		gap: 5px;
		font-size: 12px;
	}
	.plan-gates li,
	.plan-sublist li {
		background: #fff;
		border: 1px solid #e2e8f0;
		border-radius: 4px;
		padding: 5px 8px;
	}
	.plan-gates code {
		display: block;
		margin-top: 3px;
		font-size: 11px;
		color: #0f172a;
		background: #f1f5f9;
		padding: 2px 5px;
		border-radius: 3px;
		word-break: break-all;
	}
	.g-lbl {
		font-weight: 600;
		margin-right: 6px;
	}
	.g-scope,
	.pill-kind,
	.pill-layer {
		display: inline-block;
		font-size: 10px;
		font-weight: 700;
		text-transform: uppercase;
		padding: 0 5px;
		border-radius: 3px;
		background: #e2e8f0;
		color: #334155;
		margin-right: 4px;
	}
	.pill-layer.unit {
		background: #dbeafe;
		color: #1e40af;
	}
	.pill-layer.integration {
		background: #ede9fe;
		color: #5b21b6;
	}
	.pill-layer.e2e {
		background: #dcfce7;
		color: #166534;
	}
	.pill-layer.manual {
		background: #fef3c7;
		color: #92400e;
	}
	.plan-sublist small {
		display: block;
		color: #64748b;
		margin-top: 2px;
	}
	.deps-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 5px;
		margin-bottom: 6px;
	}
	.deps-lbl {
		font-size: 11.5px;
		color: #64748b;
		font-weight: 600;
	}
	.dep-chip {
		padding: 2px 7px;
		font-size: 11.5px;
		font-weight: 600;
		border-color: #99f6e4;
		background: #fff;
		color: #0f766e;
	}
	.dep-chip:hover {
		background: #ccfbf1;
	}
	.done-list {
		margin: 4px 0 0;
		padding-left: 18px;
		font-size: 12px;
		color: #334155;
	}
	.done-list li {
		margin: 2px 0;
	}
	.open-plan-btn {
		margin-top: 8px;
		width: 100%;
		border-color: #99f6e4;
		color: #0f766e;
		font-weight: 600;
	}
	.open-plan-btn:hover {
		background: #ccfbf1;
	}
	.tour-comments {
		margin-top: 10px;
	}
	.nav-spacer {
		flex: 1;
	}
	.canvas-modes {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		padding: 6px 8px;
		margin-bottom: 8px;
		border-radius: 5px;
		background: #ffffff;
		border: 1px solid #cbd5e1;
		font-size: 11.5px;
		color: #334155;
	}
	.mode-toggle {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		cursor: pointer;
		font-weight: 600;
	}
	.swatch {
		display: inline-block;
		width: 10px;
		height: 10px;
		border-radius: 3px;
	}
	.swatch.built {
		background: #ecfdf5;
		border: 1.5px solid #10b981;
	}
	.swatch.parallel {
		background: #eef2ff;
		border: 1.5px dashed #6366f1;
	}
	.hint-sub {
		font-weight: 500;
		text-transform: none;
		letter-spacing: 0;
		color: #94a3b8;
	}
	.plan-sublist li.hoverable {
		cursor: default;
		transition: border-color 120ms ease, background 120ms ease;
	}
	.plan-sublist li.hoverable:hover {
		border-color: #2563eb;
		background: #eff6ff;
	}
	.gate-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6px;
	}
	.copy-btn {
		padding: 1px 7px;
		font-size: 11px;
		color: #475569;
	}
	.readiness-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 6px;
		margin-bottom: 8px;
	}
	.ready-tile {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 2px;
		padding: 7px 6px;
		border-radius: 6px;
		border: 1px solid #cbd5e1;
		background: #ffffff;
		text-align: center;
	}
	.ready-tile.ok {
		border-color: #6ee7b7;
		background: #ecfdf5;
		color: #065f46;
	}
	.ready-tile.warn {
		border-color: #fcd34d;
		background: #fffbeb;
		color: #92400e;
	}
	.ready-tile.clickable {
		cursor: pointer;
	}
	.rt-lbl {
		font-size: 10px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		opacity: 0.85;
	}
	.ready-tile strong {
		font-size: 14px;
	}
	.ship-actions {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: 8px;
	}
	.review-open-btn {
		width: 100%;
		border-color: #f59e0b;
		background: #fffbeb;
		color: #92400e;
		font-weight: 600;
	}
	.review-open-btn:hover {
		background: #fef3c7;
	}
	.tc-pill {
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 10.5px;
		background: #eef2ff;
		color: #3730a3;
		padding: 1px 5px;
		border-radius: 4px;
	}
	.tour-script {
		margin-top: 5px;
		padding: 6px 8px;
		background: #f8fafc;
		border: 1px solid #e2e8f0;
		border-radius: 5px;
		font-size: 11.5px;
	}
	.tour-script summary {
		cursor: pointer;
		font-weight: 600;
		color: #334155;
	}
	.ts-pre {
		margin-top: 4px;
		color: #475569;
	}
	.ts-ol {
		margin: 4px 0 0;
		padding-left: 18px;
		display: flex;
		flex-direction: column;
		gap: 3px;
	}
	.ts-exp {
		color: #065f46;
	}
	.ts-ev {
		margin-top: 5px;
		color: #155e75;
		font-size: 11px;
	}
</style>
