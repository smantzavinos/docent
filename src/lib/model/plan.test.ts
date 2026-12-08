import { describe, expect, it } from 'vitest';
import { check } from '../api.js';
import { exportTour } from '../render/tour-export.js';
import { clone } from '../test/fixtures.js';
import { diffModels, filterDiff } from './diff.js';
import {
	PLAN_OVERVIEW_STEP_ID,
	PLAN_SHIP_STEP_ID,
	PLAN_TOUR_ID,
	approvedChangeTargets,
	computePlanWaves,
	planCoverage,
	planStepBuildState,
	planTour,
	stepDiagramSpotlight,
	stepsForItem,
	testCoverage,
	testSpotlightIds,
	testsForTarget
} from './plan.js';
import { reviewTours } from './requirements.js';
import { stepNarration } from './tours.js';
import type { Model } from './types.js';

const base: Model = {
	schemaVersion: 1,
	title: 'Wiring plan',
	requirements: [
		{ id: 'FR-1', persistence: 'durable', change: 'reused', category: 'functional', title: 'Draft versions update pins' },
		{ id: 'FR-2', persistence: 'durable', change: 'new', category: 'functional', target: 'docs/requirements/uc-04.md', title: 'Released versions reject pin writes' },
		{ id: 'R-out', persistence: 'plan', kind: 'out-of-scope', title: 'CLI migration' }
	],
	scenarios: [{ id: 'SC1', title: 'Owner moves draft pin' }],
	views: [{ id: 'eng', kind: 'engineering', title: 'Engineering' }],
	elements: [
		{ id: 'app', kind: 'container', title: 'App', change: 'modified' },
		{ id: 'tbl', kind: 'data', parent: 'app', title: 'pins', change: 'new', pattern: 'data/table' },
		{ id: 'guard', kind: 'component', parent: 'app', title: 'Guard', change: 'new', pattern: 'api/mutation', satisfies: ['FR-1', 'FR-2'] },
		{ id: 'ui', kind: 'component', parent: 'app', title: 'UI', change: 'modified', pattern: 'web/form-action' }
	],
	relationships: [
		{ id: 'call', from: 'ui', to: 'guard', kind: 'calls', change: 'new', contract: 'pinContract' },
		{ id: 'write', from: 'guard', to: 'tbl', kind: 'writes', enforcement: 'platform', change: 'new' }
	],
	contracts: [{ id: 'pinContract', title: 'Pin write', change: 'new', clauses: { access: 'owner' } }],
	tours: [
		{
			id: 'review',
			title: 'Review',
			steps: [
				{ id: 's1', title: 'Overview', view: 'eng', focus: ['app', 'tbl', 'guard', 'ui'], path: ['call', 'write'], requirements: ['FR-1', 'FR-2'], scenarios: ['SC1'] }
			]
		}
	],
	plan: {
		summary: 'Schema first, then API and UI in parallel, then E2E & requirement doc update.',
		artifacts: [{ id: 'art-mig', path: 'migrations/004_pins.sql', kind: 'migration', change: 'new', summary: 'Create pins table' }],
		tests: [
			{ id: 'T1', title: 'Guard rejects released version writes', layer: 'unit', spec: 'src/guard.test.ts', change: 'new', verifies: ['FR-2', 'pinContract'], asserts: ['Rejects released'] },
			{ id: 'T2', title: 'Owner updates draft pin end to end', layer: 'e2e', spec: 'e2e/uc04.spec.ts', change: 'modified', verifies: ['FR-1', 'SC1'], asserts: ['Pin moves'] }
		],
		steps: [
			{ id: 'S1', title: 'Schema & migration', elements: ['app', 'tbl'], artifacts: ['art-mig'], doneWhen: ['Migration applies cleanly'] },
			{ id: 'S2', title: 'Guarded mutation', dependsOn: ['S1'], elements: ['guard'], relationships: ['write'], contracts: ['pinContract'], tests: ['T1'] },
			{ id: 'S3', title: 'Picker UI', dependsOn: ['S1'], elements: ['ui'], relationships: ['call'] },
			{ id: 'S4', title: 'E2E & canonical requirement doc', dependsOn: ['S2', 'S3'], requirements: ['FR-2'], tests: ['T2'] }
		],
		gates: [
			{ id: 'G1', label: 'Unit tests', command: 'pnpm test', scope: 'step' },
			{ id: 'G2', label: 'E2E workflow', command: 'pnpm test:e2e uc04', scope: 'plan' }
		]
	}
};

const codes = (m: Model) => check(m).diagnostics.map((d) => `${d.severity} ${d.code}`);

describe('plan: validation and waves', () => {
	it('validates a complete self-contained design + implementation plan cleanly', () => {
		expect(codes(base)).toEqual([]);
	});

	it('groups independent steps into parallel topological waves', () => {
		const { waves, cycleIds } = computePlanWaves(base.plan!.steps!);
		expect(cycleIds).toEqual([]);
		expect(waves.map((w) => w.steps.map((s) => s.id))).toEqual([['S1'], ['S2', 'S3'], ['S4']]);
	});

	it('detects dependency cycles and self-dependencies', () => {
		const m = clone(base);
		m.plan!.steps![0].dependsOn = ['S4'];
		expect(codes(m)).toContain('error plan-cycle');

		const selfDep = clone(base);
		selfDep.plan!.steps![0].dependsOn = ['S1'];
		expect(codes(selfDep)).toContain('error plan-cycle');
	});

	it('rejects unknown references across steps and tests', () => {
		const m = clone(base);
		m.plan!.steps![0].elements!.push('ghost');
		m.plan!.steps![0].dependsOn = ['S99'];
		m.plan!.tests![0].verifies!.push('NOPE');
		const diags = codes(m);
		expect(diags.filter((c) => c === 'error unknown-ref')).toHaveLength(3);
	});

	it('reports plan-coverage warnings for changed items not assigned to any step', () => {
		const m = clone(base);
		m.plan!.steps![2].elements = [];
		const res = check(m);
		expect(res.diagnostics.map((d) => `${d.code}:${d.at}`)).toEqual(['plan-coverage:element:ui']);
		expect(planCoverage(res.model!, res.profile!).uncovered.map((x) => x.id)).toEqual(['ui']);
	});

	it('reports test-coverage warnings for unverified requirements and scenarios', () => {
		const m = clone(base);
		m.plan!.tests![1].verifies = ['FR-1'];
		const res = check(m);
		expect(res.diagnostics.map((d) => `${d.code}:${d.at}`)).toEqual(['test-coverage:scenario:SC1']);
		expect(testCoverage(res.model!, res.profile!).uncovered.map((x) => x.id)).toEqual(['SC1']);
	});

	it('computes diagram spotlight, reverse lookups, and approved non-code file targets', () => {
		const res = check(base);
		expect(stepDiagramSpotlight(res.model!, res.model!.plan!.steps![1]).sort()).toEqual(['call', 'guard', 'write']);
		expect(stepsForItem(res.model!.plan, 'guard').map((s) => s.id)).toEqual(['S2']);
		expect(testsForTarget(res.model!.plan, 'FR-2').map((t) => t.id)).toEqual(['T1']);
		expect(approvedChangeTargets(res.model!, res.profile!)).toEqual([
			{ path: 'migrations/004_pins.sql', source: 'artifact', id: 'art-mig', change: 'new', kind: 'migration' },
			{ path: 'docs/requirements/uc-04.md', source: 'requirement', id: 'FR-2', change: 'new', kind: 'functional' }
		]);
	});

	it('adding a plan to an agreed design produces zero structure diffs', () => {
		const stage1 = clone(base);
		delete stage1.plan;
		const full = diffModels(stage1, base);
		expect(filterDiff(full, ['structure']).differences).toEqual([]);
		expect(filterDiff(full, ['plan']).differences.length).toBeGreaterThan(0);
	});

	it('auto-generates a separate Plan Tour in wave order alongside the Design Tour', async () => {
		const res = check(base);
		const model = res.model!;
		const profile = res.profile!;

		const pt = planTour(model, profile)!;
		expect(pt.id).toBe(PLAN_TOUR_ID);
		expect(pt.generated).toBe('plan');
		expect(pt.steps.map((s) => s.id)).toEqual([PLAN_OVERVIEW_STEP_ID, 'S1', 'S2', 'S3', 'S4', PLAN_SHIP_STEP_ID]);
		expect(pt.steps[0].dimOthers).toBe(false);
		expect(pt.steps[1].planWave).toBe(1);
		expect(pt.steps[1].planParallel).toBe(false);
		expect(pt.steps[2].planWave).toBe(2);
		expect(pt.steps[2].planParallel).toBe(true);
		expect(pt.steps[3].planWave).toBe(2);
		expect(pt.steps[3].planParallel).toBe(true);
		expect(pt.steps[4].planWave).toBe(3);
		expect(pt.steps[4].planParallel).toBe(false);
		expect(pt.steps[5].generated).toBe('plan-ship');
		expect(pt.steps[5].dimOthers).toBe(false);
		expect(pt.steps[2].focus?.slice().sort()).toEqual(['call', 'guard', 'write']);

		// Cumulative build state distinguishes earlier waves, active step, parallel siblings, and ship slide
		const s2Build = planStepBuildState(model, pt.steps[2]);
		expect([...s2Build.currentIds].sort()).toEqual(['call', 'guard', 'write']);
		expect(s2Build.priorByItem.get('tbl')).toBe('S1');
		expect(s2Build.parallelByItem.get('ui')).toBe('S3');
		expect(s2Build.allBuilt).toBe(false);
		const shipBuild = planStepBuildState(model, pt.steps[5]);
		expect(shipBuild.allBuilt).toBe(true);
		expect(shipBuild.priorByItem.get('tbl')).toBe('S1');
		expect(shipBuild.priorByItem.get('guard')).toBe('S2');
		expect(shipBuild.priorByItem.get('ui')).toBe('S3');

		// Hover-to-highlight for tests resolves satisfied elements and verified contracts
		expect(testSpotlightIds(model, 'T1').sort()).toEqual(['call', 'guard']);

		// reviewTours exposes both the Design tour and the auto-generated Plan tour without mutating model.tours
		const all = reviewTours(model, profile);
		expect(all.map((t) => t.id)).toEqual(['review', PLAN_TOUR_ID]);
		expect(all[0].steps[0].generated).toBe('requirements');
		expect(all[1].steps[0].generated).toBe('plan-overview');

		// Static narration & exportTour render overview, steps, and Ship & verify cleanly
		const ovMd = stepNarration(model, pt.steps[0])!;
		expect(ovMd).toContain('Wave 2');
		expect(ovMd).toContain('*(parallel)*');
		const s2Md = stepNarration(model, pt.steps[2])!;
		expect(s2Md).toContain('Depends on: `S1`');
		expect(s2Md).toContain('**T1** *(unit)*');
		const shipMd = stepNarration(model, pt.steps[5])!;
		expect(shipMd).toContain('docs/requirements/uc-04.md');
		expect(shipMd).toContain('pnpm test:e2e uc04');
		const exported = await exportTour(model, profile, pt);
		expect(exported.steps).toHaveLength(6);
		expect(exported.markdown).toContain('#tour=plan&step=S2');
		expect(exported.markdown).toContain('#tour=plan&step=ship');
	});
});
