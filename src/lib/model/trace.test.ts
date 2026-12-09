import { describe, expect, it } from 'vitest';
import { defaultProfile } from '../profile/default.js';
import { resolveProfile } from '../profile/resolve.js';
import { diffModels } from './diff.js';
import { testCoverage } from './plan.js';
import { requirementAncestry, requirementParents, unaddressedRequirements } from './requirements.js';
import {
	buildRequirementTraceTree,
	buildTestManifest,
	findRequirementCycles,
	formatTestManifestMarkdown,
	isCategoryVerifiable,
	normalizeTestStep
} from './trace.js';
import type { Model, Profile } from './types.js';
import { validateModel, validateModelSchema, validateProfileSchema } from './validate.js';

const traceProfile: Profile = resolveProfile({
	profileVersion: 0,
	id: 'trace-test',
	title: 'Trace test profile',
	extends: 'default',
	requirements: {
		categories: {
			un: { label: 'User Need', idPattern: '^UN-[A-Z0-9-]+$', allowedParents: [], verifiable: true },
			uc: { label: 'Use Case', idPattern: '^UC-[A-Z0-9-]+$', allowedParents: ['un'], verifiable: true },
			fr: { label: 'Functional Requirement', idPattern: '^FR-[A-Z0-9-]+$', allowedParents: ['uc'], verifiable: false },
			dr: { label: 'Design Requirement', idPattern: '^DR-[A-Z0-9-]+$', allowedParents: ['fr'], verifiable: true }
		},
		store: { kind: 'markdown', location: 'docs/requirements/' }
	}
});

function baseHierarchyModel(): Model {
	return {
		schemaVersion: 1,
		title: 'Hierarchical trace sample',
		views: [{ id: 'eng', kind: 'engineering', title: 'Engineering' }],
		elements: [
			{
				id: 'api',
				kind: 'component',
				title: 'Import API',
				change: 'new',
				bespoke: 'sample',
				satisfies: ['DR-FAST-HEADER', 'DR-CLEANUP']
			}
		],
		scenarios: [{ id: 'sc1', title: 'Abandon staged upload cleanly' }],
		requirements: [
			{
				id: 'UN-SPEED',
				title: 'Review files quickly',
				persistence: 'durable',
				change: 'reused',
				category: 'un'
			},
			{
				id: 'UC-STAGE',
				title: 'Stage files before committing',
				persistence: 'durable',
				change: 'reused',
				category: 'uc',
				parent: 'UN-SPEED'
			},
			{
				id: 'UC-CANCEL',
				title: 'Cancel staging cleanly',
				persistence: 'durable',
				change: 'reused',
				category: 'uc',
				parent: 'UN-SPEED'
			},
			{
				id: 'FR-STAGE-LIFE',
				title: 'Isolate and discard staged files before commit',
				persistence: 'durable',
				change: 'new',
				category: 'fr',
				parents: ['UC-STAGE', 'UC-CANCEL'],
				target: 'docs/requirements/staging.md'
			},
			{
				id: 'DR-FAST-HEADER',
				title: 'Classify files via 64 KiB header read',
				persistence: 'durable',
				change: 'new',
				category: 'dr',
				parent: 'FR-STAGE-LIFE',
				target: 'docs/requirements/staging.md'
			},
			{
				id: 'DR-CLEANUP',
				title: 'Delete staging directory on cancel',
				persistence: 'durable',
				change: 'new',
				category: 'dr',
				parent: 'FR-STAGE-LIFE',
				target: 'docs/requirements/staging.md'
			}
		],
		tours: [
			{
				id: 'review',
				title: 'Design tour',
				steps: [
					{
						id: 's1',
						title: 'API design',
						view: 'eng',
						focus: ['api'],
						scenarios: ['sc1'],
						requirements: ['DR-FAST-HEADER', 'DR-CLEANUP']
					}
				]
			}
		],
		plan: {
			steps: [
				{
					id: 'S1',
					title: 'Implement staging API',
					elements: ['api'],
					requirements: ['FR-STAGE-LIFE', 'DR-FAST-HEADER', 'DR-CLEANUP'],
					tests: ['T-UNIT', 'T-E2E']
				}
			],
			tests: [
				{
					id: 'T-UNIT',
					title: 'Header parser classifies files within 64 KiB',
					layer: 'unit',
					change: 'new',
					spec: 'src/header.test.ts',
					testNames: ['classifies_64k_header', 'falls_back_on_missing_tag'],
					verifies: ['DR-FAST-HEADER'],
					asserts: ['Reads at most 64 KiB for standard headers']
				},
				{
					id: 'T-E2E',
					title: 'Abandon staged import leaves list empty',
					layer: 'e2e',
					change: 'new',
					testCaseId: 'TC-001',
					spec: 'e2e/abandon-import.spec.ts',
					testNames: ['abandon-staged-import'],
					verifies: ['DR-CLEANUP', 'sc1'],
					preconditions: ['Empty workspace open', 'Sample fixture file available'],
					steps: [
						{ action: 'Select sample file in upload dialog', expect: 'Import button becomes enabled' },
						{ action: 'Close dialog without clicking Import', expect: 'DELETE staging returns 200 and list stays empty' }
					],
					evidence: ['Playwright pass log', 'E2E .webm video']
				}
			]
		}
	};
}

describe('requirement hierarchy, trace tree, and rich test manifest', () => {
	it('validates schema for profile categories (allowedParents/verifiable), multi-parent requirements, and rich PlanTest fields', () => {
		expect(
			validateProfileSchema({
				profileVersion: 0,
				id: 'p',
				title: 'P',
				requirements: {
					categories: {
						un: { label: 'User Need', allowedParents: [], verifiable: true },
						fr: { label: 'Functional', allowedParents: ['un'], verifiable: false }
					}
				},
				rules: { requirementHierarchy: 'warning', illegalTestTrace: 'error' }
			})
		).toEqual([]);

		const model = baseHierarchyModel();
		expect(validateModelSchema(model)).toEqual([]);
		expect(validateModel(model, traceProfile)).toEqual([]);
	});

	it('resolves multi-parent chains and detects requirement cycles', () => {
		const model = baseHierarchyModel();
		expect(requirementParents({ parent: 'A', parents: ['B', 'A', 'C'] })).toEqual(['A', 'B', 'C']);

		const chains = requirementAncestry(model, 'DR-CLEANUP');
		expect(chains).toEqual([
			['DR-CLEANUP', 'FR-STAGE-LIFE', 'UC-STAGE', 'UN-SPEED'],
			['DR-CLEANUP', 'FR-STAGE-LIFE', 'UC-CANCEL', 'UN-SPEED']
		]);

		expect(
			findRequirementCycles([
				{ id: 'A', title: 'A', parent: 'B' },
				{ id: 'B', title: 'B', parent: 'A' }
			]).sort()
		).toEqual(['A', 'B']);
	});

	it('enforces requirement-cycle, requirement-hierarchy, and illegal-test-trace rules', () => {
		const illegal = baseHierarchyModel();
		illegal.plan!.tests![0].verifies = ['FR-STAGE-LIFE'];
		const diags = validateModel(illegal, traceProfile);
		expect(diags.some((d) => d.code === 'illegal-test-trace' && d.severity === 'error')).toBe(true);

		const badHierarchy = baseHierarchyModel();
		badHierarchy.requirements!.find((r) => r.id === 'DR-CLEANUP')!.parent = 'UN-SPEED';
		const hDiags = validateModel(badHierarchy, traceProfile);
		expect(hDiags.some((d) => d.code === 'requirement-hierarchy')).toBe(true);

		const cyclic = baseHierarchyModel();
		cyclic.requirements!.find((r) => r.id === 'UN-SPEED')!.parent = 'DR-CLEANUP';
		const cDiags = validateModel(cyclic, traceProfile);
		expect(cDiags.some((d) => d.code === 'requirement-cycle' && d.severity === 'error')).toBe(true);
	});

	it('covers decomposed ancestors transitively for both tour coverage and testCoverage', () => {
		const model = baseHierarchyModel();
		expect(unaddressedRequirements(model, traceProfile)).toEqual([]);
		const cov = testCoverage(model, traceProfile);
		expect(cov.uncovered).toEqual([]);
		expect(cov.expected.map((x) => x.id)).toEqual(['DR-FAST-HEADER', 'DR-CLEANUP', 'sc1']);
	});

	it('builds the full Trace Tree with coverage status and levels', () => {
		const model = baseHierarchyModel();
		const tree = buildRequirementTraceTree(model, traceProfile);
		expect(tree.roots).toEqual(['UN-SPEED']);
		expect(tree.levels.map((l) => l.id)).toEqual(['un', 'uc', 'fr', 'dr']);
		expect(tree.summary.verifiableLeaves).toBe(2);
		expect(tree.summary.covered).toBe(2);
		expect(tree.summary.missingTests).toBe(0);
		expect(tree.nodes.get('FR-STAGE-LIFE')?.parents).toEqual(['UC-STAGE', 'UC-CANCEL']);
		expect(tree.nodes.get('DR-CLEANUP')?.tests.map((t) => t.id)).toEqual(['T-E2E']);
		expect(isCategoryVerifiable('fr', traceProfile)).toBe(false);
		expect(isCategoryVerifiable('dr', traceProfile)).toBe(true);
	});

	it('builds a structured test manifest with normalized E2E scripts, ancestry, and markdown formatting', () => {
		const model = baseHierarchyModel();
		const manifest = buildTestManifest(model, traceProfile);
		expect(manifest.summary.total).toBe(2);
		expect(manifest.summary.withScripts).toBe(1);
		expect(manifest.summary.withEvidence).toBe(1);
		expect(manifest.uncoveredRequirements).toEqual([]);
		const e2e = manifest.tests.find((t) => t.test.id === 'T-E2E')!;
		expect(e2e.steps).toHaveLength(2);
		expect(e2e.verifies[0].ancestry).toEqual([
			['DR-CLEANUP', 'FR-STAGE-LIFE', 'UC-STAGE', 'UN-SPEED'],
			['DR-CLEANUP', 'FR-STAGE-LIFE', 'UC-CANCEL', 'UN-SPEED']
		]);

		const md = formatTestManifestMarkdown(manifest);
		expect(md).toContain('## End-to-End (E2E)');
		expect(md).toContain('`TC-001`');
		expect(md).toContain('Select sample file in upload dialog');
		expect(md).toContain('DR-CLEANUP → FR-STAGE-LIFE → UC-STAGE → UN-SPEED');
		expect(md).toContain('E2E .webm video');

		const filtered = buildTestManifest(model, traceProfile, { layer: 'unit' });
		expect(filtered.tests.map((t) => t.test.id)).toEqual(['T-UNIT']);
		expect(normalizeTestStep('Click Save')).toEqual({ action: 'Click Save' });
	});

	it('isolates PlanTest script/evidence edits in the plan diff aspect and requirement.parents in structure', () => {
		const a = baseHierarchyModel();
		const b = structuredClone(a);
		b.plan!.tests![1].steps!.push({ action: 'Reload page', expect: 'List remains empty' });
		b.plan!.tests![1].evidence!.push('Screenshot');
		const d = diffModels(a, b);
		expect(d.counts.structure).toBe(0);
		expect(d.counts.plan).toBeGreaterThan(0);

		const c = structuredClone(a);
		c.requirements!.find((r) => r.id === 'FR-STAGE-LIFE')!.parents = ['UC-STAGE'];
		const d2 = diffModels(a, c);
		expect(d2.counts.structure).toBeGreaterThan(0);
		expect(defaultProfile.profileVersion).toBe(0);
	});
});
