import {
	isDurable,
	mustBeAddressed,
	requirementAncestry,
	requirementChangeStyle,
	requirementParents,
	satisfiedBy,
	type RequirementChangeStyle
} from './requirements.js';
import type { Model, PlanTest, PlanTestLayer, PlanTestStep, Profile, Requirement } from './types.js';

export { requirementAncestry, requirementParents };

/**
 * Pure requirement traceability tree & test manifest helpers.
 *
 * Strictly process-agnostic: all category hierarchy (`allowedParents`), level order, and
 * testability (`verifiable`) rules come from `profile.requirements.categories`.
 */

/** Whether `plan.tests[].verifies` may trace directly to a requirement of this category. Default `true`. */
export function isCategoryVerifiable(
	category: string | undefined,
	profile?: Pick<Profile, 'requirements'>
): boolean {
	if (!category) return true;
	const def = profile?.requirements?.categories?.[category];
	return def?.verifiable !== false;
}

/** Ordering rank of a requirement category based on key order in `profile.requirements.categories`. */
export function requirementCategoryRank(
	category: string | undefined,
	profile?: Pick<Profile, 'requirements'>
): number {
	const cats = profile?.requirements?.categories;
	if (!category || !cats) return Number.MAX_SAFE_INTEGER;
	const idx = Object.keys(cats).indexOf(category);
	return idx >= 0 ? idx : Number.MAX_SAFE_INTEGER;
}

/** Map each in-model parent requirement ID to its in-model child requirement IDs (in model order). */
export function requirementChildrenMap(reqs: Requirement[]): Map<string, string[]> {
	const byId = new Set(reqs.map((r) => r.id));
	const out = new Map<string, string[]>();
	for (const r of reqs) {
		for (const p of requirementParents(r)) {
			if (!byId.has(p)) continue;
			const list = out.get(p);
			if (list) list.push(r.id);
			else out.set(p, [r.id]);
		}
	}
	return out;
}

/** Detect cycles in the requirement `parent`/`parents` graph. Returns IDs participating in any cycle. */
export function findRequirementCycles(reqs: Requirement[]): string[] {
	const byId = new Map(reqs.map((r) => [r.id, r]));
	const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
	const inCycle = new Set<string>();
	const stack: string[] = [];

	const dfs = (id: string) => {
		state.set(id, 1);
		stack.push(id);
		const r = byId.get(id);
		for (const p of r ? requirementParents(r) : []) {
			if (!byId.has(p)) continue;
			const st = state.get(p) ?? 0;
			if (st === 1) {
				const start = stack.indexOf(p);
				for (let i = Math.max(0, start); i < stack.length; i++) inCycle.add(stack[i]);
			} else if (st === 0) {
				dfs(p);
			}
		}
		stack.pop();
		state.set(id, 2);
	};

	for (const r of reqs) {
		if ((state.get(r.id) ?? 0) === 0) dfs(r.id);
	}
	return [...inCycle];
}

/** Normalize a `PlanTest.steps` entry (`string` or `{ action, expect }`) into `{ action, expect }`. */
export function normalizeTestStep(step: string | PlanTestStep): PlanTestStep {
	if (typeof step === 'string') return { action: step };
	return { action: step.action, ...(step.expect ? { expect: step.expect } : {}) };
}

/**
 * Determine whether an active requirement is verified either directly by a test in `plan.tests` or
 * transitively because every active in-model child requirement is verified.
 */
export function computeTransitivelyVerified(model: Pick<Model, 'requirements' | 'plan'>, profile?: Profile): Set<string> {
	const reqs = model.requirements ?? [];
	const byId = new Map(reqs.map((r) => [r.id, r]));
	const children = requirementChildrenMap(reqs);
	const direct = new Set((model.plan?.tests ?? []).flatMap((t) => t.verifies ?? []));
	const memo = new Map<string, boolean>();
	const visiting = new Set<string>();

	const isVerified = (id: string): boolean => {
		if (memo.has(id)) return memo.get(id)!;
		if (direct.has(id)) {
			memo.set(id, true);
			return true;
		}
		if (visiting.has(id)) return false;
		visiting.add(id);
		const kids = (children.get(id) ?? []).filter((cid) => {
			const child = byId.get(cid);
			return child && mustBeAddressed(child, profile);
		});
		const ok = kids.length > 0 && kids.every((cid) => isVerified(cid));
		visiting.delete(id);
		memo.set(id, ok);
		return ok;
	};

	const out = new Set<string>();
	for (const r of reqs) {
		if (isVerified(r.id)) out.add(r.id);
	}
	return out;
}

export type TraceCoverageStatus =
	| 'covered'
	| 'missing-tests'
	| 'missing-design'
	| 'missing-both'
	| 'ancestor'
	| 'retired'
	| 'framing';

export interface TraceTreeNode {
	requirement: Requirement;
	/** In-model parent requirement IDs. */
	parents: string[];
	/** Parent requirement IDs not present as entries in `model.requirements`. */
	externalParents: string[];
	/** In-model child requirement IDs. */
	children: string[];
	categoryLabel?: string;
	categoryRank: number;
	verifiable: boolean;
	changeStyle?: RequirementChangeStyle;
	/** Element and relationship IDs whose `satisfies` references this requirement. */
	satisfiedBy: string[];
	/** Plan step IDs touching this requirement. */
	planSteps: string[];
	/** Direct tests in `plan.tests` whose `verifies` references this requirement. */
	tests: PlanTest[];
	/** Whether verified directly or transitively via all active children. */
	verified: boolean;
	coverageStatus: TraceCoverageStatus;
}

export interface TraceLevelGroup {
	id: string;
	label: string;
	verifiable: boolean;
	nodes: TraceTreeNode[];
}

export interface RequirementTraceTree {
	roots: string[];
	nodes: Map<string, TraceTreeNode>;
	ordered: TraceTreeNode[];
	levels: TraceLevelGroup[];
	/** Tests in `plan.tests` that do not directly reference any requirement (e.g. scenario-only or element-only tests). */
	otherTests: PlanTest[];
	summary: {
		total: number;
		verifiableLeaves: number;
		covered: number;
		missingTests: number;
		missingDesign: number;
		retired: number;
		testsTotal: number;
	};
}

/** Build the complete requirement-to-design-to-test traceability tree for UI, CLI, and validation. */
export function buildRequirementTraceTree(model: Model, profile?: Profile): RequirementTraceTree {
	const reqs = model.requirements ?? [];
	const byId = new Set(reqs.map((r) => r.id));
	const childrenMap = requirementChildrenMap(reqs);
	const satMap = satisfiedBy(model);
	const verifiedSet = computeTransitivelyVerified(model, profile);

	const stepsByReq = new Map<string, string[]>();
	for (const s of model.plan?.steps ?? []) {
		for (const rid of s.requirements ?? []) stepsByReq.set(rid, [...(stepsByReq.get(rid) ?? []), s.id]);
	}

	const testsByReq = new Map<string, PlanTest[]>();
	const otherTests: PlanTest[] = [];
	for (const t of model.plan?.tests ?? []) {
		let matchedReq = false;
		for (const ref of t.verifies ?? []) {
			if (byId.has(ref)) {
				matchedReq = true;
				testsByReq.set(ref, [...(testsByReq.get(ref) ?? []), t]);
			}
		}
		if (!matchedReq) otherTests.push(t);
	}

	const nodes = new Map<string, TraceTreeNode>();
	const roots: string[] = [];

	for (const r of reqs) {
		const allParents = requirementParents(r);
		const parents = allParents.filter((p) => byId.has(p));
		const externalParents = allParents.filter((p) => !byId.has(p));
		const children = childrenMap.get(r.id) ?? [];
		const changeStyle = requirementChangeStyle(r, profile);
		const catDef = r.category ? profile?.requirements?.categories?.[r.category] : undefined;
		const verifiable = isCategoryVerifiable(r.category, profile);
		const sat = satMap.get(r.id) ?? [];
		const tests = testsByReq.get(r.id) ?? [];
		const verified = verifiedSet.has(r.id);

		let coverageStatus: TraceCoverageStatus;
		if (isDurable(r) && changeStyle === 'removed') {
			coverageStatus = 'retired';
		} else if (!mustBeAddressed(r, profile)) {
			coverageStatus = 'framing';
		} else if (children.length > 0) {
			coverageStatus = verified ? 'ancestor' : 'missing-tests';
		} else if (!verifiable) {
			// Leaf non-verifiable requirement (e.g. an FR with no child DRs yet)
			coverageStatus = 'missing-design';
		} else {
			const hasTests = tests.length > 0;
			const hasDesign = sat.length > 0;
			if (hasTests && hasDesign) coverageStatus = 'covered';
			else if (!hasTests && !hasDesign) coverageStatus = 'missing-both';
			else if (!hasTests) coverageStatus = 'missing-tests';
			else coverageStatus = 'missing-design';
		}

		const node: TraceTreeNode = {
			requirement: r,
			parents,
			externalParents,
			children,
			categoryLabel: catDef?.label,
			categoryRank: requirementCategoryRank(r.category, profile),
			verifiable,
			changeStyle,
			satisfiedBy: sat,
			planSteps: stepsByReq.get(r.id) ?? [],
			tests,
			verified,
			coverageStatus
		};
		nodes.set(r.id, node);
		if (parents.length === 0) roots.push(r.id);
	}

	// Order roots by category rank, preserving model order within rank
	roots.sort((a, b) => (nodes.get(a)!.categoryRank - nodes.get(b)!.categoryRank));

	// Topological/DFS display order
	const ordered: TraceTreeNode[] = [];
	const visited = new Set<string>();
	const visit = (id: string) => {
		if (visited.has(id)) return;
		visited.add(id);
		const node = nodes.get(id);
		if (!node) return;
		ordered.push(node);
		for (const cid of node.children) visit(cid);
	};
	for (const rootId of roots) visit(rootId);
	for (const r of reqs) visit(r.id); // cycles / disconnected fallback

	// Group by category levels (using profile category order first, then uncategorized)
	const levelMap = new Map<string, TraceLevelGroup>();
	for (const [catId, def] of Object.entries(profile?.requirements?.categories ?? {})) {
		levelMap.set(catId, { id: catId, label: def.label, verifiable: def.verifiable !== false, nodes: [] });
	}
	for (const node of ordered) {
		const catId = node.requirement.category ?? '_uncategorized';
		let grp = levelMap.get(catId);
		if (!grp) {
			grp = {
				id: catId,
				label: node.categoryLabel ?? (catId === '_uncategorized' ? 'Requirements' : catId),
				verifiable: node.verifiable,
				nodes: []
			};
			levelMap.set(catId, grp);
		}
		grp.nodes.push(node);
	}
	const levels = [...levelMap.values()].filter((g) => g.nodes.length > 0);

	let verifiableLeaves = 0;
	let covered = 0;
	let missingTests = 0;
	let missingDesign = 0;
	let retired = 0;
	for (const n of nodes.values()) {
		if (n.coverageStatus === 'retired') {
			retired++;
			continue;
		}
		if (n.children.length === 0 && mustBeAddressed(n.requirement, profile) && n.verifiable) {
			verifiableLeaves++;
			if (n.coverageStatus === 'covered') covered++;
			if (n.coverageStatus === 'missing-tests' || n.coverageStatus === 'missing-both') missingTests++;
			if (n.coverageStatus === 'missing-design' || n.coverageStatus === 'missing-both') missingDesign++;
		}
	}

	return {
		roots,
		nodes,
		ordered,
		levels,
		otherTests,
		summary: {
			total: reqs.length,
			verifiableLeaves,
			covered,
			missingTests,
			missingDesign,
			retired,
			testsTotal: model.plan?.tests?.length ?? 0
		}
	};
}

export interface TestVerifiedTarget {
	id: string;
	kind: 'requirement' | 'scenario' | 'contract' | 'element' | 'relationship' | 'unknown';
	label: string;
	category?: string;
	/** Upward ancestry chains for requirement targets (e.g. `[['DR-1', 'FR-1', 'UC-1', 'UN-1']]`). */
	ancestry?: string[][];
}

export interface TestManifestEntry {
	test: PlanTest;
	layer: PlanTestLayer | 'unspecified';
	changeStyle?: RequirementChangeStyle;
	planSteps: string[];
	steps: PlanTestStep[];
	verifies: TestVerifiedTarget[];
}

export interface TestManifest {
	summary: {
		total: number;
		byLayer: Record<string, number>;
		byChange: Record<string, number>;
		withScripts: number;
		withEvidence: number;
	};
	tests: TestManifestEntry[];
	uncoveredRequirements: { id: string; title: string; category?: string }[];
	uncoveredScenarios: { id: string; title: string }[];
}

export const TEST_LAYER_ORDER: Array<PlanTestLayer | 'unspecified'> = ['e2e', 'integration', 'contract', 'unit', 'manual', 'unspecified'];

export const TEST_LAYER_LABELS: Record<PlanTestLayer | 'unspecified', string> = {
	e2e: 'End-to-End (E2E)',
	integration: 'Integration',
	contract: 'Contract',
	unit: 'Unit',
	manual: 'Manual',
	unspecified: 'Other'
};

/** Build a structured verification manifest of `plan.tests[]` with resolved ancestry and coverage gaps. */
export function buildTestManifest(
	model: Model,
	profile?: Profile,
	filter: { layer?: PlanTestLayer; change?: string } = {}
): TestManifest {
	const reqById = new Map((model.requirements ?? []).map((r) => [r.id, r]));
	const scenById = new Map((model.scenarios ?? []).map((s) => [s.id, s]));
	const contractById = new Map((model.contracts ?? []).map((c) => [c.id, c]));
	const elById = new Map(model.elements.map((e) => [e.id, e]));
	const relById = new Map((model.relationships ?? []).map((r) => [r.id, r]));

	const stepsByTest = new Map<string, string[]>();
	for (const s of model.plan?.steps ?? []) {
		for (const tid of s.tests ?? []) stepsByTest.set(tid, [...(stepsByTest.get(tid) ?? []), s.id]);
	}

	const rawTests = (model.plan?.tests ?? []).filter((t) => {
		if (filter.layer && t.layer !== filter.layer) return false;
		if (filter.change) {
			const st = requirementChangeStyle({ change: t.change }, profile) ?? t.change;
			if (t.change !== filter.change && st !== filter.change) return false;
		}
		return true;
	});

	const byLayer: Record<string, number> = {};
	const byChange: Record<string, number> = {};
	let withScripts = 0;
	let withEvidence = 0;

	const tests: TestManifestEntry[] = rawTests.map((t) => {
		const layer: PlanTestLayer | 'unspecified' = t.layer ?? 'unspecified';
		const changeStyle = requirementChangeStyle({ change: t.change }, profile);
		const normalizedSteps = (t.steps ?? []).map(normalizeTestStep);
		byLayer[layer] = (byLayer[layer] ?? 0) + 1;
		const changeKey = changeStyle ?? t.change ?? 'unspecified';
		byChange[changeKey] = (byChange[changeKey] ?? 0) + 1;
		if (normalizedSteps.length) withScripts++;
		if (t.evidence?.length) withEvidence++;

		const verifies: TestVerifiedTarget[] = (t.verifies ?? []).map((ref) => {
			const r = reqById.get(ref);
			if (r) {
				return {
					id: ref,
					kind: 'requirement',
					label: r.title,
					category: r.category,
					ancestry: requirementAncestry(model, ref)
				};
			}
			const s = scenById.get(ref);
			if (s) return { id: ref, kind: 'scenario', label: s.title };
			const c = contractById.get(ref);
			if (c) return { id: ref, kind: 'contract', label: c.title ?? c.id };
			const e = elById.get(ref);
			if (e) return { id: ref, kind: 'element', label: e.title };
			const rel = relById.get(ref);
			if (rel) return { id: ref, kind: 'relationship', label: rel.label ?? `${rel.from} → ${rel.to}` };
			return { id: ref, kind: 'unknown', label: ref };
		});

		return {
			test: t,
			layer,
			changeStyle,
			planSteps: stepsByTest.get(t.id) ?? [],
			steps: normalizedSteps,
			verifies
		};
	});

	const verifiedSet = computeTransitivelyVerified(model, profile);
	const childrenMap = requirementChildrenMap(model.requirements ?? []);
	const directVerified = new Set((model.plan?.tests ?? []).flatMap((t) => t.verifies ?? []));

	const uncoveredRequirements: TestManifest['uncoveredRequirements'] = [];
	for (const r of model.requirements ?? []) {
		if (!mustBeAddressed(r, profile)) continue;
		const kids = childrenMap.get(r.id) ?? [];
		if (kids.length > 0 && verifiedSet.has(r.id)) continue;
		if (!isCategoryVerifiable(r.category, profile) && kids.length > 0) continue;
		if (!verifiedSet.has(r.id)) uncoveredRequirements.push({ id: r.id, title: r.title, category: r.category });
	}

	const uncoveredScenarios = (model.scenarios ?? [])
		.filter((s) => !directVerified.has(s.id))
		.map((s) => ({ id: s.id, title: s.title }));

	return {
		summary: {
			total: tests.length,
			byLayer,
			byChange,
			withScripts,
			withEvidence
		},
		tests,
		uncoveredRequirements,
		uncoveredScenarios
	};
}

/** Render a test manifest as clean, PR-ready Markdown (including E2E test scripts and ancestry). */
export function formatTestManifestMarkdown(manifest: TestManifest): string {
	const lines: string[] = [];
	lines.push('# Planned Tests & Verification Manifest');
	lines.push('');
	const layerParts = TEST_LAYER_ORDER.filter((l) => manifest.summary.byLayer[l]).map(
		(l) => `${manifest.summary.byLayer[l]} ${l}`
	);
	lines.push(
		`> **Total:** ${manifest.summary.total} test(s)${layerParts.length ? ` (${layerParts.join(', ')})` : ''} · **With scripts:** ${manifest.summary.withScripts} · **With evidence:** ${manifest.summary.withEvidence}`
	);
	lines.push('');

	if (!manifest.tests.length) {
		lines.push('_No matching planned tests._');
		return lines.join('\n') + '\n';
	}

	for (const layer of TEST_LAYER_ORDER) {
		const group = manifest.tests.filter((e) => e.layer === layer);
		if (!group.length) continue;
		lines.push(`## ${TEST_LAYER_LABELS[layer]}`);
		lines.push('');
		for (const entry of group) {
			const t = entry.test;
			const meta = [
				t.testCaseId ? `\`${t.testCaseId}\`` : '',
				t.change ? `*${t.change}*` : '',
				t.spec ? `\`${t.spec}\`` : ''
			].filter(Boolean);
			lines.push(`### ${t.id} — ${t.title}${meta.length ? ` (${meta.join(' · ')})` : ''}`);
			if (t.testNames?.length) {
				lines.push(`- **Test names:** ${t.testNames.map((n) => `\`${n}\``).join(', ')}`);
			}
			if (entry.verifies.length) {
				const traceBits = entry.verifies.map((v) => {
					if (v.ancestry?.length && v.ancestry[0].length > 1) {
						return `\`${v.id}\` (${v.ancestry.map((c) => c.join(' → ')).join('; ')})`;
					}
					return `\`${v.id}\``;
				});
				lines.push(`- **Verifies:** ${traceBits.join(', ')}`);
			}
			if (entry.planSteps.length) {
				lines.push(`- **Plan steps:** ${entry.planSteps.map((s) => `\`${s}\``).join(', ')}`);
			}
			if (t.preconditions?.length) {
				lines.push('- **Preconditions:**');
				for (const p of t.preconditions) lines.push(`  - ${p}`);
			}
			if (entry.steps.length) {
				lines.push('- **Test script:**');
				entry.steps.forEach((st, i) => {
					lines.push(`  ${i + 1}. ${st.action}${st.expect ? ` → *Expect:* ${st.expect}` : ''}`);
				});
			}
			if (t.asserts?.length) {
				lines.push('- **Asserts:**');
				for (const a of t.asserts) lines.push(`  - ${a}`);
			}
			if (t.evidence?.length) {
				lines.push(`- **Evidence:** ${t.evidence.join(', ')}`);
			}
			lines.push('');
		}
	}

	if (manifest.uncoveredRequirements.length || manifest.uncoveredScenarios.length) {
		lines.push('## Uncovered Verification Gaps');
		lines.push('');
		for (const r of manifest.uncoveredRequirements) {
			lines.push(`- Requirement \`${r.id}\`: ${r.title}`);
		}
		for (const s of manifest.uncoveredScenarios) {
			lines.push(`- Scenario \`${s.id}\`: ${s.title}`);
		}
		lines.push('');
	}

	return lines.join('\n').trimEnd() + '\n';
}
