import { describe, expect, it } from 'vitest';
import { check } from '../api.js';
import { renderView } from '../render/page.js';
import { exportTour } from '../render/tour-export.js';
import { buildDiagram } from '../render/diagram.js';
import { classify } from '../viewer/state.js';
import { initialState } from '../viewer/state.js';
import { stepFilter } from '../viewer/tour.js';
import { clone, loadExample } from '../test/fixtures.js';
import { diffModels } from './diff.js';
import { differenceModel } from './diff-tour.js';
import {
	REQUIREMENTS_STEP_ID,
	buildRequirementsManifest,
	formatRequirementsManifestMarkdown,
	groupRequirements,
	groupRequirementsForReview,
	isDurable,
	isDurableMutation,
	requirementsMarkdown,
	reviewTours,
	satisfiedBy,
	unaddressedRequirements
} from './requirements.js';
import { stepNarration } from './tours.js';
import type { Model } from './types.js';

const base: Model = {
	schemaVersion: 1,
	title: 'Tiny',
	requirements: [
		{ id: 'R1', title: 'Save items', source: 'Owner' },
		{ id: 'R2', kind: 'constraint', origin: 'derived', title: 'One write path', details: 'From R1.' },
		{ id: 'R3', kind: 'out-of-scope', title: 'Deleting items' },
		{ id: 'R4', kind: 'assumption', title: 'Items are small' }
	],
	views: [
		{ id: 'eng', kind: 'engineering', title: 'Tiny', focus: ['Look here.'] },
		{ id: 'other', kind: 'engineering', title: 'Other' }
	],
	elements: [
		{ id: 'app', kind: 'container', title: 'App', change: 'modified' },
		{ id: 'svc', kind: 'component', parent: 'app', title: 'Service', change: 'new', pattern: 'api/mutation', satisfies: ['R1'] },
		{ id: 'tbl', kind: 'data', title: 'items', change: 'reused', pattern: 'data/table' }
	],
	relationships: [{ id: 'w', from: 'svc', to: 'tbl', kind: 'writes', enforcement: 'platform', change: 'new', satisfies: ['R2'] }],
	tours: [
		{
			id: 'review',
			title: 'Review',
			steps: [
				{ id: 'write', title: 'Write', view: 'other', path: ['w'], requirements: ['R1', 'R2'] },
				{ id: 'all', title: 'All', view: 'eng', focus: ['app'] }
			]
		}
	]
};

const said = (m: unknown, profile?: unknown) => check(m, profile).diagnostics.map((d) => `${d.severity} ${d.code}`);
const resolved = (m: Model = base) => {
	const res = check(m);
	expect(res.diagnostics).toEqual([]);
	return { model: res.model!, profile: res.profile! };
};

describe('requirements: validation', () => {
	it('a model with requirements that the tour meets is clean', () => {
		expect(said(base)).toEqual([]);
	});

	it('reports a tour with no requirements, unless the rule is off', () => {
		const m = clone(base);
		delete m.requirements;
		for (const s of m.tours![0].steps) delete s.requirements;
		for (const x of [...m.elements, ...m.relationships!]) delete x.satisfies;
		expect(said(m)).toEqual(['warning missing-requirements']);
		const off = { profileVersion: 0, id: 'p', title: 'P', extends: 'default', rules: { requirementCoverage: 'off' } };
		expect(said(m, off)).toEqual([]);
		// no tour: nothing to put them in front of
		delete m.tours;
		expect(said(m)).toEqual([]);
	});

	it('reports requirements and constraints no step meets, never out-of-scope items or assumptions', () => {
		const m = clone(base);
		m.tours![0].steps[0].requirements = ['R1'];
		const res = check(m);
		expect(res.diagnostics.map((d) => [d.code, d.at])).toEqual([['requirement-coverage', 'requirement:R2']]);
		const strict = { profileVersion: 0, id: 'p', title: 'P', extends: 'default', rules: { requirementCoverage: 'error' } };
		expect(said(m, strict)).toEqual(['error requirement-coverage']);
	});

	it('rejects unknown and duplicate ids and empty text', () => {
		const m = clone(base);
		m.requirements!.push({ id: 'R1', title: ' ' });
		m.elements[1].satisfies = ['R9'];
		m.relationships![0].satisfies = ['R1', 'R1'];
		expect(said(m).sort()).toEqual(['error duplicate-id', 'error duplicate-id', 'error empty-requirement', 'error unknown-ref']);
	});

	it('rejects a step naming an unknown or duplicate requirement, and a step using the reserved id', () => {
		const m = clone(base);
		m.tours![0].steps[1].requirements = ['R8', 'R1', 'R1'];
		m.tours![0].steps[1].id = REQUIREMENTS_STEP_ID;
		expect(said(m).sort()).toEqual(['error duplicate-id', 'error reserved-step-id', 'error unknown-ref']);
		// without requirements there is no generated step, so the id is free
		const free = clone(base);
		delete free.requirements;
		for (const s of free.tours![0].steps) delete s.requirements;
		for (const x of [...free.elements, ...free.relationships!]) delete x.satisfies;
		free.tours![0].steps[1].id = REQUIREMENTS_STEP_ID;
		expect(said(free)).toEqual(['warning missing-requirements']);
	});

	it('holds a requirement to its text budget', () => {
		const m = clone(base);
		m.requirements![0].title = 'x'.repeat(121);
		expect(said(m)).toEqual(['warning text-budget']);
		const wide = { profileVersion: 0, id: 'p', title: 'P', extends: 'default', rules: { requirementMaxChars: 200 } };
		expect(said(m, wide)).toEqual([]);
	});

	it('is not in the JSON schema for a generated step: an author cannot write one', () => {
		const m = clone(base);
		(m.tours![0].steps[0] as { generated?: string }).generated = 'requirements';
		expect(said(m)).toEqual(['error model-schema']);
	});
});

describe('requirements: the generated first step', () => {
	it('every tour starts with the requirements, over the view the tour starts in', () => {
		const [t] = reviewTours(base);
		expect(t.steps.map((s) => s.id)).toEqual([REQUIREMENTS_STEP_ID, 'write', 'all']);
		expect(t.steps[0]).toMatchObject({ view: 'other', generated: 'requirements', dimOthers: false });
		// the authored tour is left alone, and expanding twice adds nothing
		expect(base.tours![0].steps).toHaveLength(2);
		expect(reviewTours({ ...base, tours: [t] })[0].steps).toHaveLength(3);
	});

	it('adds nothing to the tours of a model without requirements', () => {
		const m = clone(base);
		delete m.requirements;
		expect(reviewTours(m)).toBe(m.tours);
	});

	it('narrates the list grouped by kind without repeating kind tags, and asks for derived ones to be confirmed', () => {
		const md = stepNarration(base, reviewTours(base)[0].steps[0])!;
		expect(md).toContain('**1 is derived**');
		expect(groupRequirements(base.requirements!).map((g) => g.kind)).toEqual(['requirement', 'constraint', 'out-of-scope', 'assumption']);
		expect(md).toContain('- **R1** Save items · source: Owner');
		expect(md).toContain('- **R2** One write path · *derived: confirm*');
		expect(md).not.toContain('*Constraint*');
		expect(md.indexOf('R1')).toBeLessThan(md.indexOf('R2'));
		expect(requirementsMarkdown(base.requirements!)).toBe(md);
	});

	it('lists what an authored step meets under its narration', () => {
		const md = stepNarration(base, { ...base.tours![0].steps[0], body: 'Writes.', scenarios: undefined });
		expect(md).toBe('Writes.\n\nMeets: **R1** Save items · **R2** One write path');
	});

	it('knows what meets each requirement, and what no step meets', () => {
		expect([...satisfiedBy(base)]).toEqual([
			['R1', ['svc']],
			['R2', ['w']]
		]);
		expect(unaddressedRequirements({ ...base, tours: [] }).map((r) => r.id)).toEqual(['R1', 'R2']);
	});
});

describe('requirements: shown first', () => {
	it('the static page draws them above the review focus, and the appendix lists them first', async () => {
		const { model, profile } = resolved();
		const res = await renderView(model, profile, { view: 'eng', appendix: true });
		const reqY = res.svg.indexOf('>REQUIREMENTS<');
		expect(reqY).toBeGreaterThan(0);
		expect(reqY).toBeLessThan(res.svg.indexOf('REVIEW FOCUS'));
		expect(res.svg).toContain('DERIVED · CONFIRM');
		expect(res.appendix!.indexOf('## Requirements')).toBeLessThan(res.appendix!.indexOf('## Notes') === -1 ? Infinity : res.appendix!.indexOf('## Notes'));
		expect(res.appendix).toContain('- **R2** One write path — *derived: confirm*');
		expect(res.appendix).toContain('  - Met by: Service');
		// a connector without a label is named by its two ends
		expect(res.appendix).toContain('  - Met by: Service → items');
		const without = await renderView({ ...model, requirements: undefined }, profile, { view: 'eng' });
		expect(without.svg).not.toContain('REQUIREMENTS');
		expect(without.height).toBeLessThan(res.height);
	});

	it('the exported tour starts with them: a page with the card, and the list in tour.md', async () => {
		const { model, profile } = resolved();
		const ex = await exportTour(model, profile, reviewTours(model)[0]);
		expect(ex.steps.map((s) => s.file)).toEqual(['01-requirements.svg', '02-write.svg', '03-all.svg']);
		expect(ex.steps[0].svg).toContain('>REQUIREMENTS<');
		expect(ex.steps[1].svg).not.toContain('>REQUIREMENTS<');
		expect(ex.markdown).toContain('## 1. Requirements\n');
		expect(ex.markdown).toContain('**Out of scope**\n\n- **R3** Deleting items');
		expect(ex.markdown).toContain('Meets: **R1** Save items');
		// slideshow header carries the intro without duplicating the full card drawn in 01-requirements.svg
		expect(ex.html).toContain('<strong>1 is derived</strong>');
		expect(ex.html).not.toContain('<li><strong>R1</strong>');
	});

	it('a requirement lights what satisfies it in the viewer', async () => {
		const { model, profile } = resolved();
		const d = await buildDiagram(model, profile, { view: 'eng' });
		const em = classify(d, { ...initialState(), highlight: ['requirement:R2'] });
		expect([em.get('w'), em.get('svc'), em.get('tbl')]).toEqual(['normal', 'normal', 'normal']);
		const r1 = classify(d, { ...initialState(), highlight: ['requirement:R1'] });
		expect([r1.get('svc'), r1.get('w')]).toEqual(['normal', 'dim']);
		// the generated step dims nothing
		expect(stepFilter(model, profile, reviewTours(model)[0].steps[0]).dimOthers).toBe(false);
	});
});

describe('requirements: comparing versions', () => {
	it('rewording a requirement is structure; its source and details are text', () => {
		const after = clone(base);
		after.requirements![0].title = 'Save items twice';
		after.requirements![0].source = 'Someone else';
		const [d] = diffModels(base, after).differences;
		expect(d).toMatchObject({ kind: 'requirement', id: 'R1', aspects: ['structure', 'text'] });
		const sat = clone(base);
		sat.elements[1].satisfies = [];
		expect(diffModels(base, sat).differences[0].fields![0]).toMatchObject({ path: ['satisfies'], aspect: 'structure' });
	});

	it('the review model keeps the requirements and walks a differing one first', () => {
		const { profile } = resolved();
		const after = clone(base);
		after.elements[2].title = 'items, renamed';
		after.requirements![1].title = 'Two write paths';
		const review = differenceModel(base, after, profile, diffModels(base, after));
		expect(review.requirements).toEqual(after.requirements);
		const steps = reviewTours(review)[0].steps;
		expect(steps.map((s) => s.id)).toEqual([REQUIREMENTS_STEP_ID, 'overview', 'requirement:R2', 'element:tbl']);
		// spotlights a relationship that satisfies the requirement
		expect(steps[2]).toMatchObject({ id: 'requirement:R2', focus: ['w'] });
		// and spotlights an element that satisfies the requirement
		const r1 = clone(base);
		r1.requirements![0].kind = 'constraint';
		const walked = reviewTours(differenceModel(base, r1, profile, diffModels(base, r1)))[0].steps;
		expect(walked[2]).toMatchObject({ id: 'requirement:R1', focus: ['svc'] });
	});

	it('keeps dropped elements and relationships when the requirement they satisfied is also removed', () => {
		const { profile } = resolved();
		const after = clone(base);
		after.requirements = after.requirements!.filter((r) => r.id !== 'R1' && r.id !== 'R2');
		after.elements = after.elements.filter((e) => e.id !== 'svc');
		after.relationships = [];
		after.tours = [];
		const review = differenceModel(base, after, profile, diffModels(base, after));
		const ghostEl = review.elements.find((e) => e.id === 'svc');
		const ghostRel = review.relationships?.find((r) => r.id === 'w');
		expect(ghostEl?.revision).toBe('removed');
		expect(ghostEl?.satisfies).toBeUndefined();
		expect(ghostRel?.revision).toBe('removed');
		expect(ghostRel?.satisfies).toBeUndefined();
		expect(check(review, profile).ok).toBe(true);
	});
});

describe('requirements: plan-local vs durable & profile hooks', () => {
	const reqProfile = {
		profileVersion: 0 as const,
		id: 'with-reqs',
		title: 'With requirements store',
		extends: 'default',
		requirements: {
			store: { kind: 'sequence-docs', location: 'docs/requirements/', docs: 'docs/requirements/README.md' },
			categories: {
				functional: { label: 'Functional', idPattern: '^FR-[0-9]+(\\.[0-9]+)?$' },
				'non-functional': { label: 'Non-functional', idPattern: '^NFR-[0-9]+$' }
			}
		}
	};

	it('separates durable mutations, existing durable references, and plan framing', () => {
		const m = clone(base);
		m.requirements = [
			{ id: 'FR-1', persistence: 'durable', change: 'reused', category: 'functional', title: 'Save items', source: 'Canonical' },
			{ id: 'FR-2', persistence: 'durable', change: 'new', category: 'functional', parent: 'UC-1', target: 'docs/requirements/sequences/UC-01.md', title: 'Single guarded write path' },
			{ id: 'FR-3', persistence: 'durable', change: 'removed', category: 'functional', target: 'docs/requirements/sequences/UC-01.md', title: 'Legacy direct write' },
			{ id: 'R3', persistence: 'plan', kind: 'out-of-scope', title: 'Deleting items' }
		];
		m.elements[1].satisfies = ['FR-1'];
		m.relationships![0].satisfies = ['FR-2'];
		m.tours![0].steps[0].requirements = ['FR-1', 'FR-2'];

		const res = check(m, reqProfile);
		// Retired durable requirement FR-3 does not require a tour step showing it met
		expect(res.diagnostics).toEqual([]);
		expect(isDurable(m.requirements[0])).toBe(true);
		expect(isDurableMutation(m.requirements[0], res.profile)).toBe(false);
		expect(isDurableMutation(m.requirements[1], res.profile)).toBe(true);
		expect(isDurable(m.requirements[3])).toBe(false);

		const groups = groupRequirementsForReview(m.requirements, res.profile);
		expect(groups.map((g) => g.section)).toEqual(['durable-changes', 'durable-existing', 'plan']);
		expect(groups[0].items.map((r) => r.id)).toEqual(['FR-2', 'FR-3']);

		const manifest = buildRequirementsManifest(res.model!, res.profile!);
		expect(manifest.durableByTarget).toHaveLength(1);
		expect(manifest.durableByTarget[0].target).toBe('docs/requirements/sequences/UC-01.md');
		const md = formatRequirementsManifestMarkdown(manifest, { profile: res.profile });
		expect(md).toContain('Canonical requirement changes (to persist)');
		expect(md).toContain('docs/requirements/sequences/UC-01.md');
		expect(md).toContain('FR-1');
		expect(md).toContain('R3');
	});

	it('warns on missing target for durable mutations and mismatched idPattern', () => {
		const m = clone(base);
		m.requirements = [
			{ id: 'BAD-1', persistence: 'durable', change: 'new', category: 'functional', title: 'Missing target and wrong prefix' }
		];
		m.elements[1].satisfies = ['BAD-1'];
		m.relationships![0].satisfies = [];
		m.tours![0].steps[0].requirements = ['BAD-1'];
		const res = check(m, reqProfile);
		expect(res.diagnostics.map((d) => `${d.severity} ${d.code}`).sort()).toEqual([
			'warning durable-requirement-target',
			'warning requirement-id-pattern'
		]);
	});

	it('rejects unknown requirement category when profile defines categories', () => {
		const m = clone(base);
		m.requirements = [{ id: 'FR-1', persistence: 'durable', change: 'reused', category: 'unknown-cat', title: 'Save items' }];
		m.elements[1].satisfies = ['FR-1'];
		m.relationships![0].satisfies = [];
		m.tours![0].steps[0].requirements = ['FR-1'];
		expect(said(m, reqProfile)).toContain('error unknown-requirement-category');
	});
});

describe('requirements: examples', () => {
	for (const name of ['paged-reads', 'versioned-wiring'])
		it(`${name} lists requirements, and its tour meets each requirement and constraint`, () => {
			const { model } = loadExample(name) as { model: Model };
			expect(model.requirements?.length).toBeGreaterThan(0);
			expect(unaddressedRequirements(model)).toEqual([]);
		});
});
