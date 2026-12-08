import type { Model, PlanStep, Profile, Tour, TourStep, View } from './types.js';
import { viewMembers, viewRelationships } from './view.js';

/**
 * Dependency wave calculation, diagram spotlighting, and the auto-generated Plan Tour.
 *
 * Kept separate from `plan.ts` (validation/coverage) so `requirements.ts` and `tours.ts` can
 * synthesize and narrate the Plan Tour without introducing a circular module dependency.
 */

/** Reserved id of the tour docent synthesizes from `model.plan`. */
export const PLAN_TOUR_ID = 'plan';

/** Step id of the opening overview slide of the generated Plan Tour. */
export const PLAN_OVERVIEW_STEP_ID = 'overview';

/** Step id of the closing readiness/verification slide of the generated Plan Tour. */
export const PLAN_SHIP_STEP_ID = 'ship';

export interface PlanWave {
	/** 0-based topological wave index; steps in the same wave have no dependencies on each other and can run in parallel. */
	index: number;
	steps: PlanStep[];
}

export interface PlanWaveResult {
	waves: PlanWave[];
	/** Step ids involved in (or blocked by) a dependency cycle, empty when acyclic. */
	cycleIds: string[];
}

/**
 * Group plan steps into topological execution waves using Kahn's algorithm.
 * Steps in the same wave have all dependencies satisfied by earlier waves and can run in parallel.
 * Unknown dependencies are ignored here (reported separately by `validatePlan`).
 */
export function computePlanWaves(steps: PlanStep[]): PlanWaveResult {
	const byId = new Map(steps.map((s) => [s.id, s]));
	const order = new Map(steps.map((s, i) => [s.id, i]));
	const inDegree = new Map<string, number>();
	const dependents = new Map<string, string[]>();

	for (const s of steps) {
		inDegree.set(s.id, 0);
		dependents.set(s.id, []);
	}
	for (const s of steps) {
		const seen = new Set<string>();
		for (const dep of s.dependsOn ?? []) {
			if (!byId.has(dep) || seen.has(dep)) continue;
			seen.add(dep);
			inDegree.set(s.id, (inDegree.get(s.id) ?? 0) + 1);
			dependents.get(dep)!.push(s.id);
		}
	}

	const waves: PlanWave[] = [];
	const placed = new Set<string>();
	let ready = steps.filter((s) => (inDegree.get(s.id) ?? 0) === 0).map((s) => s.id);

	while (ready.length) {
		ready.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
		waves.push({ index: waves.length, steps: ready.map((id) => byId.get(id)!) });
		const next: string[] = [];
		for (const id of ready) {
			placed.add(id);
			for (const depOf of dependents.get(id) ?? []) {
				const deg = (inDegree.get(depOf) ?? 0) - 1;
				inDegree.set(depOf, deg);
				if (deg === 0) next.push(depOf);
			}
		}
		ready = next;
	}

	const cycleIds = steps.filter((s) => !placed.has(s.id)).map((s) => s.id);
	return { waves, cycleIds };
}

/** All diagram item ids (elements + relationships) spotlighted when visualizing a step on a C4 view. */
export function stepDiagramSpotlight(model: Pick<Model, 'relationships'>, step: PlanStep): string[] {
	const out = new Set<string>([...(step.elements ?? []), ...(step.relationships ?? [])]);
	const contractIds = new Set(step.contracts ?? []);
	if (contractIds.size) {
		for (const r of model.relationships ?? []) {
			if (r.contract && contractIds.has(r.contract)) out.add(r.id);
		}
	}
	return [...out];
}

/** Markdown narration for the opening overview step of a generated Plan Tour (used in static export). */
export function planOverviewMarkdown(model: Pick<Model, 'plan'>): string {
	const plan = model.plan;
	if (!plan) return '';
	const { waves } = computePlanWaves(plan.steps ?? []);
	const parts: string[] = [];
	if (plan.summary) parts.push(plan.summary);
	const counts = [
		`${plan.steps?.length ?? 0} step${(plan.steps?.length ?? 0) === 1 ? '' : 's'} in ${waves.length} wave${waves.length === 1 ? '' : 's'}`,
		plan.artifacts?.length ? `${plan.artifacts.length} artifact${plan.artifacts.length === 1 ? '' : 's'}` : '',
		plan.tests?.length ? `${plan.tests.length} test${plan.tests.length === 1 ? '' : 's'}` : '',
		plan.gates?.length ? `${plan.gates.length} gate${plan.gates.length === 1 ? '' : 's'}` : ''
	].filter(Boolean);
	if (counts.length) parts.push(`**Scope:** ${counts.join(' · ')}`);
	if (waves.length) {
		const waveLines = waves.map((w) => {
			const par = w.steps.length > 1 ? ' *(parallel)*' : '';
			return `- **Wave ${w.index + 1}**${par}: ${w.steps.map((s) => `\`${s.id}\` ${s.title}`).join(' · ')}`;
		});
		parts.push(`**Execution waves**\n\n${waveLines.join('\n')}`);
	}
	if (plan.gates?.length) {
		const gateLines = plan.gates.map((g) => `- **${g.label}** (${g.scope ?? 'plan'}): \`${g.command}\``);
		parts.push(`**Verification gates**\n\n${gateLines.join('\n')}`);
	}
	return parts.join('\n\n');
}

/** Markdown narration for one step of a generated Plan Tour (used in static export). */
export function planStepMarkdown(
	model: Pick<Model, 'plan' | 'requirements'>,
	step: Pick<TourStep, 'planStepId' | 'planWave' | 'planParallel' | 'body' | 'requirements'>
): string {
	const plan = model.plan;
	const ps = step.planStepId ? plan?.steps?.find((s) => s.id === step.planStepId) : undefined;
	if (!ps) return step.body ?? '';
	const parts: string[] = [];
	const meta: string[] = [];
	if (step.planWave) meta.push(`**Wave ${step.planWave}**${step.planParallel ? ' *(parallel)*' : ''}`);
	if (ps.dependsOn?.length) meta.push(`Depends on: ${ps.dependsOn.map((d) => `\`${d}\``).join(', ')}`);
	if (meta.length) parts.push(meta.join(' · '));
	if (ps.summary) parts.push(ps.summary);

	const artById = new Map((plan?.artifacts ?? []).map((a) => [a.id, a]));
	const arts = (ps.artifacts ?? []).map((id) => artById.get(id)).filter((a): a is NonNullable<typeof a> => !!a);
	if (arts.length) {
		parts.push(
			`**Artifacts**\n\n${arts.map((a) => `- \`${a.path}\`${a.kind ? ` *(${a.kind})*` : ''}${a.summary ? ` — ${a.summary}` : ''}`).join('\n')}`
		);
	}

	const testById = new Map((plan?.tests ?? []).map((t) => [t.id, t]));
	const tests = (ps.tests ?? []).map((id) => testById.get(id)).filter((t): t is NonNullable<typeof t> => !!t);
	if (tests.length) {
		parts.push(
			`**Tests**\n\n${tests.map((t) => `- **${t.id}** *(${t.layer})* ${t.title}${t.spec ? ` — \`${t.spec}\`` : ''}`).join('\n')}`
		);
	}

	if (ps.doneWhen?.length) {
		parts.push(`**Done when**\n\n${ps.doneWhen.map((d) => `- ${d}`).join('\n')}`);
	}

	if (ps.requirements?.length) {
		const reqById = new Map((model.requirements ?? []).map((r) => [r.id, r]));
		const met = ps.requirements.map((id) => reqById.get(id) ?? { id, title: '' });
		parts.push(`Meets: ${met.map((r) => `**${r.id}**${r.title ? ` ${r.title}` : ''}`).join(' · ')}`);
	}
	return parts.join('\n\n');
}

/** Markdown narration for the closing Ship & verify slide of a generated Plan Tour (used in static export). */
export function planShipMarkdown(model: Pick<Model, 'plan' | 'requirements' | 'comments'>): string {
	const plan = model.plan;
	if (!plan) return '';
	const parts: string[] = [];
	const openCount = (model.comments ?? []).filter((c) => c.status === 'open').length;
	parts.push(
		`**Readiness:** ${plan.steps?.length ?? 0} implementation step${(plan.steps?.length ?? 0) === 1 ? '' : 's'} · ${plan.tests?.length ?? 0} test${(plan.tests?.length ?? 0) === 1 ? '' : 's'} · ${openCount === 0 ? '0 open comments' : `${openCount} open comment${openCount === 1 ? '' : 's'}`}`
	);

	const durableMut = (model.requirements ?? []).filter(
		(r) => (r.persistence ?? 'plan') === 'durable' && r.change && r.change !== 'reused'
	);
	if (durableMut.length) {
		const byTarget = new Map<string, string[]>();
		for (const r of durableMut) {
			const key = r.target ?? '(no target specified)';
			byTarget.set(key, [...(byTarget.get(key) ?? []), r.id]);
		}
		const lines = [...byTarget.entries()].map(([target, ids]) => `- \`${target}\`: ${ids.map((id) => `**${id}**`).join(', ')}`);
		parts.push(`**Canonical requirements to persist**\n\n${lines.join('\n')}`);
	}

	const planGates = (plan.gates ?? []).filter((g) => g.scope !== 'step');
	if (planGates.length) {
		const lines = planGates.map((g) => `- **${g.label}**${g.when ? ` *(${g.when})*` : ''}: \`${g.command}\``);
		parts.push(`**Final verification gates**\n\n${lines.join('\n')}`);
	}
	return parts.join('\n\n');
}

export interface PlanBuildState {
	/** Diagram element & relationship ids built in the active step. */
	currentIds: Set<string>;
	/** Active step id (e.g. "S2"), omitted on overview/ship slides. */
	currentStepId?: string;
	/** Map from diagram id → step id of an earlier wave that already built it. */
	priorByItem: Map<string, string>;
	/** Map from diagram id → step id of a parallel sibling step in the same wave. */
	parallelByItem: Map<string, string>;
	/** True on the closing Ship & verify slide where every step is marked built. */
	allBuilt: boolean;
}

/**
 * Compute cumulative build-up state for a generated Plan Tour step: which diagram items were built
 * in earlier waves (`priorByItem`), which are being built now (`currentIds`), and which belong to
 * parallel sibling steps in the same wave (`parallelByItem`).
 */
export function planStepBuildState(
	model: Pick<Model, 'relationships' | 'plan'>,
	step: Pick<TourStep, 'generated' | 'planStepId'>
): PlanBuildState {
	const currentIds = new Set<string>();
	const priorByItem = new Map<string, string>();
	const parallelByItem = new Map<string, string>();
	const steps = model.plan?.steps ?? [];
	if (!steps.length) return { currentIds, priorByItem, parallelByItem, allBuilt: false };

	const { waves } = computePlanWaves(steps);

	if (step.generated === 'plan-ship') {
		for (const w of waves) {
			for (const s of w.steps) {
				for (const id of stepDiagramSpotlight(model, s)) {
					if (!priorByItem.has(id)) priorByItem.set(id, s.id);
				}
			}
		}
		return { currentIds, priorByItem, parallelByItem, allBuilt: true };
	}

	if (step.generated !== 'plan-step' || !step.planStepId) {
		return { currentIds, priorByItem, parallelByItem, allBuilt: false };
	}

	const activeWaveIdx = waves.findIndex((w) => w.steps.some((s) => s.id === step.planStepId));
	const activeStep = steps.find((s) => s.id === step.planStepId);
	if (activeStep) {
		for (const id of stepDiagramSpotlight(model, activeStep)) currentIds.add(id);
	}

	if (activeWaveIdx >= 0) {
		for (let i = 0; i < activeWaveIdx; i++) {
			for (const s of waves[i].steps) {
				for (const id of stepDiagramSpotlight(model, s)) {
					if (!currentIds.has(id) && !priorByItem.has(id)) priorByItem.set(id, s.id);
				}
			}
		}
		for (const s of waves[activeWaveIdx].steps) {
			if (s.id === step.planStepId) continue;
			for (const id of stepDiagramSpotlight(model, s)) {
				if (!currentIds.has(id) && !parallelByItem.has(id)) parallelByItem.set(id, s.id);
			}
		}
	}

	return { currentIds, currentStepId: step.planStepId, priorByItem, parallelByItem, allBuilt: false };
}

/**
 * All diagram element & relationship ids verified by a given `PlanTest`: direct element/relationship
 * refs, relationships carrying a verified contract, and items whose `satisfies` meets a verified
 * requirement. Used for hover-to-highlight in the Plan Tour.
 */
export function testSpotlightIds(model: Pick<Model, 'elements' | 'relationships' | 'plan'>, testId: string): string[] {
	const test = model.plan?.tests?.find((t) => t.id === testId);
	if (!test?.verifies?.length) return [];
	const refs = new Set(test.verifies);
	const out = new Set<string>();
	for (const e of model.elements) {
		if (refs.has(e.id) || (e.satisfies ?? []).some((r) => refs.has(r))) out.add(e.id);
	}
	for (const r of model.relationships ?? []) {
		if (refs.has(r.id) || (r.contract && refs.has(r.contract)) || (r.satisfies ?? []).some((req) => refs.has(req))) {
			out.add(r.id);
		}
	}
	return [...out];
}

function isFullProfile(profile: unknown): profile is Profile {
	return !!profile && typeof profile === 'object' && 'elementKinds' in profile && 'viewKinds' in profile;
}

/**
 * Synthesize a guided tour from `model.plan` that walks the implementation in topological wave
 * order, spotlighting each step's elements, relationships, and contracts on the best C4 view.
 */
export function planTour(
	model: Pick<Model, 'views' | 'elements' | 'relationships' | 'plan'>,
	profile?: Profile | Pick<Profile, 'changeStates'>
): Tour | undefined {
	const plan = model.plan;
	if (!plan?.steps?.length || !model.views.length) return undefined;

	const defaultView: View = model.views.find((v) => v.kind === 'engineering') ?? model.views[0];
	const fullProfile = isFullProfile(profile) ? profile : undefined;

	const viewSets = fullProfile
		? model.views.map((v) => {
				const members = viewMembers(model as Model, fullProfile, v);
				const rels = viewRelationships(model as Model, v, members);
				return { view: v, members, rels };
			})
		: undefined;

	const pickView = (spotlight: string[]): { view: View; focus: string[] } => {
		if (!spotlight.length || !viewSets) {
			return { view: defaultView, focus: spotlight };
		}
		let best = viewSets.find((vs) => vs.view.id === defaultView.id) ?? viewSets[0];
		let bestVisible = spotlight.filter((id) => best.members.has(id) || best.rels.has(id));
		for (const vs of viewSets) {
			const vis = spotlight.filter((id) => vs.members.has(id) || vs.rels.has(id));
			const betterCount = vis.length > bestVisible.length;
			const tiedPreferEng = vis.length === bestVisible.length && vis.length > 0 && vs.view.kind === 'engineering' && best.view.kind !== 'engineering';
			if (betterCount || tiedPreferEng) {
				best = vs;
				bestVisible = vis;
			}
		}
		return { view: best.view, focus: bestVisible };
	};

	const { waves, cycleIds } = computePlanWaves(plan.steps);
	const ordered: { step: PlanStep; wave?: number; parallel?: boolean }[] = [];
	for (const w of waves) {
		for (const step of w.steps) {
			ordered.push({ step, wave: w.index + 1, parallel: w.steps.length > 1 });
		}
	}
	if (cycleIds.length) {
		const byId = new Map(plan.steps.map((s) => [s.id, s]));
		for (const id of cycleIds) {
			const s = byId.get(id);
			if (s) ordered.push({ step: s });
		}
	}

	const steps: TourStep[] = [
		{
			id: PLAN_OVERVIEW_STEP_ID,
			title: 'Implementation plan overview',
			body: plan.summary,
			view: defaultView.id,
			dimOthers: false,
			generated: 'plan-overview'
		}
	];

	for (const { step, wave, parallel } of ordered) {
		const spotlight = stepDiagramSpotlight(model, step);
		const { view, focus } = pickView(spotlight);
		steps.push({
			id: step.id,
			title: `${step.id} — ${step.title}`,
			body: step.summary,
			view: view.id,
			focus: focus.length ? focus : undefined,
			dimOthers: focus.length > 0,
			requirements: step.requirements?.length ? step.requirements : undefined,
			generated: 'plan-step',
			planStepId: step.id,
			planWave: wave,
			planParallel: parallel
		});
	}

	steps.push({
		id: PLAN_SHIP_STEP_ID,
		title: 'Ship & verify',
		body: 'All implementation waves are in place. Check plan coverage, test coverage, canonical requirement updates, final gates, and any open review comments before merging.',
		view: defaultView.id,
		dimOthers: false,
		generated: 'plan-ship'
	});

	return {
		id: PLAN_TOUR_ID,
		title: 'Implementation plan',
		summary: plan.summary ?? `${plan.steps.length} implementation step${plan.steps.length === 1 ? '' : 's'} in ${waves.length} wave${waves.length === 1 ? '' : 's'}`,
		steps,
		generated: 'plan'
	};
}
