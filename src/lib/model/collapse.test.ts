import { describe, expect, it } from 'vitest';
import { check } from '../api.js';
import {
	collapsibleContainers,
	resolveTourStepCollapsed,
	resolveViewCollapsed
} from './collapse.js';
import { diffModels } from './diff.js';
import { collapsibleSequenceContainers, resolveSequenceCollapsed } from './sequences.js';
import type { Model } from './types.js';

function makeModel(overrides: Partial<Model> = {}): Model {
	return {
		schemaVersion: 1,
		title: 'Collapsible Test',
		views: [
			{
				id: 'eng',
				kind: 'engineering',
				title: 'Engineering',
				collapsed: 'all'
			}
		],
		elements: [
			{ id: 'web', kind: 'container', title: 'Web App', change: 'reused' },
			{ id: 'ui', kind: 'component', parent: 'web', title: 'UI', pattern: 'web/page', change: 'new' },
			{ id: 'worker', kind: 'container', title: 'Worker', change: 'reused' },
			{ id: 'algo', kind: 'container', parent: 'worker', title: 'Algo', change: 'reused' },
			{ id: 'solver', kind: 'component', parent: 'algo', title: 'Solver', pattern: 'api/mutation', change: 'new' },
			{ id: 'queue', kind: 'component', parent: 'worker', title: 'Queue', pattern: 'api/read-query', change: 'reused' },
			{ id: 'db', kind: 'store', title: 'DB', change: 'reused' },
			{ id: 'tbl', kind: 'data', parent: 'db', title: 'Records', pattern: 'data/table', change: 'modified' },
			{ id: 'empty', kind: 'container', title: 'Empty', change: 'reused' }
		],
		relationships: [
			{ id: 'ui-queue', from: 'ui', to: 'queue', kind: 'calls', label: 'enqueue', change: 'new' },
			{ id: 'queue-solver', from: 'queue', to: 'solver', kind: 'calls', label: 'run', change: 'new' },
			{ id: 'solver-tbl', from: 'solver', to: 'tbl', kind: 'writes', label: 'persist', enforcement: 'platform', change: 'new' }
		],
		notes: [{ id: 'n1', on: 'solver', text: 'Uses bounded iterations' }],
		tours: [
			{
				id: 'review',
				title: 'Review',
				steps: [
					{ id: 'overview', view: 'eng', title: 'High level', body: 'All containers start collapsed.' },
					{ id: 'focus-solver', view: 'eng', title: 'Inside algo', body: 'Auto-expands worker and algo.', focus: ['solver'] },
					{
						id: 'pinned-collapsed',
						view: 'eng',
						title: 'Keep worker folded',
						body: 'Explicit array keeps worker collapsed even though path touches solver.',
						collapsed: ['worker'],
						path: ['ui-queue', 'solver-tbl']
					},
					{ id: 'note-step', view: 'eng', title: 'Note target', body: 'Auto-expands for note.', notes: ['n1'] },
					{ id: 'all-items', view: 'eng', title: 'Rest', body: 'Covers remaining.', focus: ['ui', 'tbl', 'ui-queue', 'queue-solver', 'solver-tbl'] }
				]
			}
		],
		sequences: [
			{
				id: 'flow',
				title: 'Main flow',
				collapsed: 'all',
				expanded: ['algo'],
				steps: [
					{ relationship: 'ui-queue', label: 'enqueue' },
					{ relationship: 'queue-solver', label: 'solve' },
					{ relationship: 'solver-tbl', label: 'save' }
				]
			}
		],
		...overrides
	};
}

describe('collapse resolution', () => {
	it('finds collapsible containers with view children and excludes leaves and empty containers', () => {
		const res = check(makeModel());
		expect(res.ok).toBe(true);
		const view = res.model!.views[0];
		const c = collapsibleContainers(res.model!, res.profile!, view);
		expect([...c].sort()).toEqual(['algo', 'db', 'web', 'worker']);
		expect(c.has('empty')).toBe(false);
		expect(c.has('ui')).toBe(false);
	});

	it('resolves view collapsed:all + expanded nested container (uncollapsing ancestors too)', () => {
		const m = makeModel({
			views: [{ id: 'eng', kind: 'engineering', title: 'Eng', collapsed: 'all', expanded: ['algo'] }]
		});
		const res = check(m);
		expect(res.ok).toBe(true);
		const collapsed = resolveViewCollapsed(res.model!, res.profile!, res.model!.views[0]);
		// Expanding `algo` also uncollapses its ancestor `worker` so `algo` is visible.
		expect([...collapsed].sort()).toEqual(['db', 'web']);
	});

	it('resolves tour step overrides and auto-expands ancestors of focus/select/path/notes unless pinned', () => {
		const res = check(makeModel());
		expect(res.ok).toBe(true);
		const view = res.model!.views[0];
		const steps = res.model!.tours![0].steps;

		// Step 0 inherits view default (`collapsed: 'all'`)
		expect([...resolveTourStepCollapsed(res.model!, res.profile!, view, steps[0])].sort()).toEqual([
			'algo',
			'db',
			'web',
			'worker'
		]);

		// Step 1 focuses `solver` -> auto-expands both `algo` and `worker`
		expect([...resolveTourStepCollapsed(res.model!, res.profile!, view, steps[1])].sort()).toEqual(['db', 'web']);

		// Step 2 explicitly pins `collapsed: ['worker']` -> `worker` stays collapsed while `web`/`db` are expanded
		expect([...resolveTourStepCollapsed(res.model!, res.profile!, view, steps[2])].sort()).toEqual(['worker']);

		// Step 3 references note `n1` on `solver` -> auto-expands `algo` and `worker`
		expect([...resolveTourStepCollapsed(res.model!, res.profile!, view, steps[3])].sort()).toEqual(['db', 'web']);
	});

	it('resolves collapsible sequence containers and sequence collapsed/expanded defaults', () => {
		const res = check(makeModel());
		expect(res.ok).toBe(true);
		const seq = res.model!.sequences![0];
		const c = collapsibleSequenceContainers(res.model!, res.profile!, seq);
		expect([...c].sort()).toEqual(['algo', 'db', 'web', 'worker']);
		// `expanded: ['algo']` uncollapses `algo` AND its ancestor `worker`
		const collapsed = resolveSequenceCollapsed(res.model!, res.profile!, seq);
		expect([...collapsed].sort()).toEqual(['db', 'web']);
	});
});

describe('collapse validation & diff semantics', () => {
	it('reports unknown-ref errors and collapse-not-collapsible / collapse-not-in-view warnings', () => {
		const badView = makeModel({
			views: [
				{
					id: 'eng',
					kind: 'engineering',
					title: 'Eng',
					exclude: ['empty'],
					collapsed: ['ghost', 'ui', 'empty'],
					expanded: ['also-missing']
				}
			]
		});
		const viewRes = check(badView);
		expect(viewRes.ok).toBe(false);
		const viewCodes = viewRes.diagnostics.map((d) => `${d.severity}:${d.code}:${d.at}`);
		expect(viewCodes).toContain('error:unknown-ref:view:eng');
		expect(viewCodes).toContain('warning:collapse-not-collapsible:view:eng');
		expect(viewCodes).toContain('warning:collapse-not-in-view:view:eng');

		const badTourAndSeq = makeModel({
			views: [{ id: 'eng', kind: 'engineering', title: 'Eng', exclude: ['empty'] }],
			tours: [
				{
					id: 'review',
					title: 'Review',
					steps: [
						{
							id: 's1',
							view: 'eng',
							title: 'Step',
							body: 'Body',
							collapsed: ['step-ghost', 'empty'],
							expanded: ['ui']
						}
					]
				}
			],
			sequences: [
				{
					id: 'flow',
					title: 'Flow',
					collapsed: ['seq-ghost', 'ui'],
					steps: [{ relationship: 'ui-queue' }]
				}
			]
		});
		const tsRes = check(badTourAndSeq);
		expect(tsRes.ok).toBe(false);
		const tsCodes = tsRes.diagnostics.map((d) => `${d.severity}:${d.code}:${d.at}`);
		expect(tsCodes).toContain('error:unknown-ref:tour:review/s1');
		expect(tsCodes).toContain('error:tour-not-in-view:tour:review/s1');
		expect(tsCodes).toContain('warning:collapse-not-collapsible:tour:review/s1');
		expect(tsCodes).toContain('error:unknown-ref:sequence:flow');
		expect(tsCodes).toContain('warning:collapse-not-collapsible:sequence:flow');
	});

	it('keeps tour-coverage validating underlying model items even when view is collapsed:all', () => {
		const m = makeModel({
			tours: [
				{
					id: 'review',
					title: 'Review',
					steps: [{ id: 's1', view: 'eng', title: 'Only overview', body: 'Nothing focused.' }]
				}
			]
		});
		const res = check(m);
		expect(res.ok).toBe(true);
		const covMsgs = res.diagnostics.filter((d) => d.code === 'tour-coverage').map((d) => d.message);
		expect(covMsgs.some((msg) => msg.includes('(ui)'))).toBe(true);
		expect(covMsgs.some((msg) => msg.includes('(solver)'))).toBe(true);
	});

	it('classifies collapsed/expanded changes on views, tours, and sequences strictly as presentation in diffModels', () => {
		const before = makeModel();
		const after = structuredClone(before);
		after.views[0].collapsed = ['worker'];
		after.views[0].expanded = ['web'];
		after.tours![0].steps[0].collapsed = ['db'];
		after.sequences![0].collapsed = ['web'];
		after.sequences![0].expanded = undefined;

		const diff = diffModels(before, after);
		expect(diff.differences.length).toBeGreaterThanOrEqual(3);
		expect(diff.differences.every((d) => d.aspects.length === 1 && d.aspects[0] === 'presentation')).toBe(true);
		expect(diff.differences.some((d) => d.aspects.includes('structure'))).toBe(false);
	});
});
