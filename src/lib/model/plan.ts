import { isDurableMutation, mustBeAddressed } from './requirements.js';
import { computeTransitivelyVerified, isCategoryVerifiable, requirementChildrenMap } from './trace.js';
import {
	PLAN_OVERVIEW_STEP_ID,
	PLAN_SHIP_STEP_ID,
	PLAN_TOUR_ID,
	computePlanWaves,
	planOverviewMarkdown,
	planShipMarkdown,
	planStepBuildState,
	planStepMarkdown,
	planTour,
	stepDiagramSpotlight,
	testSpotlightIds,
	type PlanBuildState,
	type PlanWave,
	type PlanWaveResult
} from './plan-tour.js';
import type { ImplementationPlan, Model, PlanArtifact, PlanGate, PlanStep, PlanTest, Profile, Severity } from './types.js';
import type { Diagnostic } from './validate.js';

export {
	PLAN_OVERVIEW_STEP_ID,
	PLAN_SHIP_STEP_ID,
	PLAN_TOUR_ID,
	computePlanWaves,
	planOverviewMarkdown,
	planShipMarkdown,
	planStepBuildState,
	planStepMarkdown,
	planTour,
	stepDiagramSpotlight,
	testSpotlightIds,
	type PlanBuildState,
	type PlanWave,
	type PlanWaveResult
};

/** Plan steps that touch a given element, relationship, contract, artifact, requirement, or test id. */
export function stepsForItem(plan: ImplementationPlan | undefined, id: string): PlanStep[] {
	if (!plan?.steps?.length) return [];
	return plan.steps.filter(
		(s) =>
			s.elements?.includes(id) ||
			s.relationships?.includes(id) ||
			s.contracts?.includes(id) ||
			s.artifacts?.includes(id) ||
			s.requirements?.includes(id) ||
			s.tests?.includes(id)
	);
}

/** Tests that claim to verify a given requirement, scenario, contract, or element id. */
export function testsForTarget(plan: ImplementationPlan | undefined, id: string): PlanTest[] {
	if (!plan?.tests?.length) return [];
	return plan.tests.filter((t) => t.verifies?.includes(id));
}

export interface ApprovedChangeTarget {
	path: string;
	source: 'artifact' | 'requirement';
	id: string;
	change?: string;
	kind?: string;
}

/**
 * Union of all approved non-code file targets declared in the model:
 * `plan.artifacts[].path` plus `requirements[].target` for durable requirement mutations.
 * Useful for external process checks (e.g. `model-check`) without duplicating paths in two places.
 */
export function approvedChangeTargets(model: Model, profile?: Profile): ApprovedChangeTarget[] {
	const out: ApprovedChangeTarget[] = [];
	const seen = new Set<string>();
	for (const a of model.plan?.artifacts ?? []) {
		const key = `artifact:${a.path}:${a.id}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({ path: a.path, source: 'artifact', id: a.id, change: a.change, kind: a.kind });
	}
	for (const r of model.requirements ?? []) {
		if (!isDurableMutation(r, profile) || !r.target) continue;
		const key = `req:${r.target}:${r.id}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({ path: r.target, source: 'requirement', id: r.id, change: r.change, kind: r.category ?? 'requirement-doc' });
	}
	return out;
}

export interface PlanCoverageItem {
	kind: 'element' | 'relationship' | 'contract' | 'artifact' | 'requirement';
	id: string;
	label: string;
}

export interface PlanCoverageReport {
	expected: PlanCoverageItem[];
	covered: PlanCoverageItem[];
	uncovered: PlanCoverageItem[];
}

const isChangedStyle = (change: string | undefined, profile: Profile): boolean => {
	if (!change) return false;
	const style = profile.changeStates[change]?.style;
	return style === 'new' || style === 'modified' || style === 'removed';
};

/**
 * Coverage of changed items across `plan.steps[]`: every new/modified/removed non-library element,
 * relationship, contract, artifact, and mutated durable requirement should belong to at least one step.
 */
export function planCoverage(model: Model, profile: Profile): PlanCoverageReport {
	const steps = model.plan?.steps ?? [];
	const coveredEls = new Set(steps.flatMap((s) => s.elements ?? []));
	const coveredRels = new Set(steps.flatMap((s) => s.relationships ?? []));
	const coveredContracts = new Set(steps.flatMap((s) => s.contracts ?? []));
	const coveredArtifacts = new Set(steps.flatMap((s) => s.artifacts ?? []));
	const coveredReqs = new Set(steps.flatMap((s) => s.requirements ?? []));

	const expected: PlanCoverageItem[] = [];
	const covered: PlanCoverageItem[] = [];
	const uncovered: PlanCoverageItem[] = [];

	const checkItem = (item: PlanCoverageItem, isCovered: boolean) => {
		expected.push(item);
		if (isCovered) covered.push(item);
		else uncovered.push(item);
	};

	for (const e of model.elements) {
		if (profile.elementKinds[e.kind]?.role === 'library') continue;
		if (isChangedStyle(e.change, profile)) checkItem({ kind: 'element', id: e.id, label: e.title }, coveredEls.has(e.id));
	}
	for (const r of model.relationships ?? []) {
		if (isChangedStyle(r.change, profile)) checkItem({ kind: 'relationship', id: r.id, label: r.label ?? `${r.from} → ${r.to}` }, coveredRels.has(r.id));
	}
	for (const c of model.contracts ?? []) {
		if (isChangedStyle(c.change, profile)) checkItem({ kind: 'contract', id: c.id, label: c.title ?? c.id }, coveredContracts.has(c.id));
	}
	for (const a of model.plan?.artifacts ?? []) {
		checkItem({ kind: 'artifact', id: a.id, label: a.path }, coveredArtifacts.has(a.id));
	}
	for (const r of model.requirements ?? []) {
		if (isDurableMutation(r, profile)) checkItem({ kind: 'requirement', id: r.id, label: r.title }, coveredReqs.has(r.id));
	}

	return { expected, covered, uncovered };
}

export interface TestCoverageReport {
	expected: { kind: 'requirement' | 'scenario'; id: string; label: string }[];
	covered: { kind: 'requirement' | 'scenario'; id: string; label: string }[];
	uncovered: { kind: 'requirement' | 'scenario'; id: string; label: string }[];
}

/**
 * Verification coverage across `plan.tests[]`: every addressed leaf verifiable requirement/constraint
 * and every scenario should be listed in at least one test's `verifies`. Decomposed ancestor
 * requirements are covered transitively once every active child requirement is verified.
 */
export function testCoverage(model: Model, profile: Profile): TestCoverageReport {
	const directVerified = new Set((model.plan?.tests ?? []).flatMap((t) => t.verifies ?? []));
	const transitiveVerified = computeTransitivelyVerified(model, profile);
	const childrenMap = requirementChildrenMap(model.requirements ?? []);
	const expected: TestCoverageReport['expected'] = [];
	const covered: TestCoverageReport['covered'] = [];
	const uncovered: TestCoverageReport['uncovered'] = [];

	const add = (item: { kind: 'requirement' | 'scenario'; id: string; label: string }, isCovered: boolean) => {
		expected.push(item);
		if (isCovered) covered.push(item);
		else uncovered.push(item);
	};

	for (const r of model.requirements ?? []) {
		if (!mustBeAddressed(r, profile)) continue;
		const kids = childrenMap.get(r.id) ?? [];
		// Decomposed ancestors (including non-verifiable intermediate layers like FR -> DR) are covered transitively
		if (kids.length > 0) {
			if (transitiveVerified.has(r.id)) continue;
			// If a non-verifiable ancestor has children, coverage gaps will be reported on its uncovered leaf children
			if (!isCategoryVerifiable(r.category, profile)) continue;
			continue;
		}
		add({ kind: 'requirement', id: r.id, label: r.title }, transitiveVerified.has(r.id));
	}
	for (const s of model.scenarios ?? []) {
		add({ kind: 'scenario', id: s.id, label: s.title }, directVerified.has(s.id));
	}
	return { expected, covered, uncovered };
}

/** Validate `model.plan`: IDs, references, DAG acyclicity, and plan/test coverage lints. */
export function validatePlan(model: Model, profile: Profile): Diagnostic[] {
	const plan = model.plan;
	if (!plan) return [];
	const out: Diagnostic[] = [];
	const rules = profile.rules ?? {};
	const err = (code: string, message: string, at?: string) => out.push({ severity: 'error', code, message, at });
	const lint = (rule: Severity | undefined, code: string, message: string, at?: string) => {
		if (rule === 'off') return;
		out.push({ severity: rule === 'error' ? 'error' : 'warning', code, message, at });
	};

	const elements = new Set(model.elements.map((e) => e.id));
	const relationships = new Set((model.relationships ?? []).map((r) => r.id));
	const contracts = new Set((model.contracts ?? []).map((c) => c.id));
	const requirements = new Set((model.requirements ?? []).map((r) => r.id));
	const scenarios = new Set((model.scenarios ?? []).map((s) => s.id));

	const checkUnique = <T extends { id: string }>(items: T[] | undefined, what: string, prefix: string): Set<string> => {
		const ids = new Set<string>();
		for (const item of items ?? []) {
			if (ids.has(item.id)) err('duplicate-id', `${what} id "${item.id}" is not unique`, `${prefix}:${item.id}`);
			ids.add(item.id);
		}
		return ids;
	};

	const stepIds = checkUnique(plan.steps, 'plan step', 'planStep');
	const artifactIds = checkUnique(plan.artifacts, 'plan artifact', 'artifact');
	const testIds = checkUnique(plan.tests, 'plan test', 'test');
	checkUnique(plan.gates, 'plan gate', 'gate');

	const checkChange = (change: string | undefined, at: string) => {
		if (change !== undefined && !profile.changeStates[change]) {
			err('unknown-change-state', `change state "${change}" is not in the profile`, at);
		}
	};

	for (const a of plan.artifacts ?? []) {
		const at = `artifact:${a.id}`;
		if (!a.path.trim()) err('empty-path', `artifact "${a.id}" has an empty path`, at);
		checkChange(a.change, at);
	}

	const reqById = new Map((model.requirements ?? []).map((r) => [r.id, r]));
	const verifiableCats = Object.entries(profile.requirements?.categories ?? {})
		.filter(([, def]) => def.verifiable !== false)
		.map(([id]) => id);

	for (const t of plan.tests ?? []) {
		const at = `test:${t.id}`;
		if (!t.title.trim()) err('empty-test', `test "${t.id}" has no title`, at);
		checkChange(t.change, at);
		for (let i = 0; i < (t.steps ?? []).length; i++) {
			const st = t.steps![i];
			const action = typeof st === 'string' ? st : st.action;
			if (!action.trim()) err('empty-test-step', `test "${t.id}" step ${i + 1} has an empty action`, at);
		}
		const seen = new Set<string>();
		for (const ref of t.verifies ?? []) {
			if (seen.has(ref)) err('duplicate-id', `test "${t.id}" lists "${ref}" twice in verifies`, at);
			seen.add(ref);
			if (!requirements.has(ref) && !scenarios.has(ref) && !contracts.has(ref) && !elements.has(ref) && !relationships.has(ref)) {
				err('unknown-ref', `test "${t.id}" verifies unknown id "${ref}"`, at);
				continue;
			}
			const req = reqById.get(ref);
			if (req && !isCategoryVerifiable(req.category, profile)) {
				const hint = verifiableCats.length ? ` (trace to ${verifiableCats.join(', ')} instead)` : '';
				lint(
					rules.illegalTestTrace ?? 'error',
					'illegal-test-trace',
					`test "${t.id}" cannot trace directly to "${req.id}" because category "${req.category}" is marked non-verifiable in the profile${hint}`,
					at
				);
			}
		}
	}

	for (const g of plan.gates ?? []) {
		const at = `gate:${g.id}`;
		if (!g.label.trim()) err('empty-gate', `gate "${g.id}" has no label`, at);
		if (!g.command.trim()) err('empty-gate', `gate "${g.id}" has no command`, at);
	}

	for (const s of plan.steps ?? []) {
		const at = `planStep:${s.id}`;
		if (!s.title.trim()) err('empty-step', `plan step "${s.id}" has no title`, at);
		const checkList = (refs: string[] | undefined, valid: Set<string>, kind: string) => {
			const seen = new Set<string>();
			for (const ref of refs ?? []) {
				if (seen.has(ref)) err('duplicate-id', `plan step "${s.id}" lists ${kind} "${ref}" twice`, at);
				seen.add(ref);
				if (!valid.has(ref)) err('unknown-ref', `plan step "${s.id}" references unknown ${kind} "${ref}"`, at);
			}
		};
		for (const dep of s.dependsOn ?? []) {
			if (dep === s.id) err('plan-cycle', `plan step "${s.id}" depends on itself`, at);
		}
		checkList(s.dependsOn, stepIds, 'plan step');
		checkList(s.elements, elements, 'element');
		checkList(s.relationships, relationships, 'relationship');
		checkList(s.contracts, contracts, 'contract');
		checkList(s.artifacts, artifactIds, 'artifact');
		checkList(s.requirements, requirements, 'requirement');
		checkList(s.tests, testIds, 'test');
	}

	if (plan.steps?.length) {
		const { cycleIds } = computePlanWaves(plan.steps);
		if (cycleIds.length) {
			err('plan-cycle', `plan step dependencies contain a cycle involving: ${cycleIds.join(', ')}`, `planStep:${cycleIds[0]}`);
		}
	}

	if (!out.some((d) => d.severity === 'error')) {
		if (plan.steps?.length) {
			const cov = planCoverage(model, profile);
			for (const item of cov.uncovered) {
				lint(
					rules.planCoverage,
					'plan-coverage',
					`changed ${item.kind} "${item.label}" (${item.id}) is not assigned to any implementation step in plan.steps`,
					`${item.kind}:${item.id}`
				);
			}
		}
		if (plan.tests !== undefined || plan.steps?.length) {
			const tcov = testCoverage(model, profile);
			for (const item of tcov.uncovered) {
				lint(
					rules.testCoverage,
					'test-coverage',
					`${item.kind} "${item.label}" (${item.id}) is not verified by any test in plan.tests`,
					`${item.kind}:${item.id}`
				);
			}
		}
	}

	return out;
}

export const planArtifactById = (plan: ImplementationPlan | undefined, id: string): PlanArtifact | undefined => plan?.artifacts?.find((a) => a.id === id);
export const planTestById = (plan: ImplementationPlan | undefined, id: string): PlanTest | undefined => plan?.tests?.find((t) => t.id === id);
export const planGateById = (plan: ImplementationPlan | undefined, id: string): PlanGate | undefined => plan?.gates?.find((g) => g.id === id);
export const planStepById = (plan: ImplementationPlan | undefined, id: string): PlanStep | undefined => plan?.steps?.find((s) => s.id === id);
