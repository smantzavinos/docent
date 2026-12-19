import { XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import { check } from '../api.js';
import type { Model } from '../model/types.js';
import { buildDiagram } from './diagram.js';
import { renderView } from './page.js';
import { buildScene } from './scene.js';
import { exportTour } from './tour-export.js';
import { classify, initialState, itemKeys } from '../viewer/state.js';

function makeRichModel(): Model {
	return {
		schemaVersion: 1,
		title: 'Lifting & Bundling',
		proposedPatterns: [
			{ id: 'worker/new-pat', family: 'api', label: 'New Worker', status: 'proposed' }
		],
		contracts: [
			{ id: 'write-contract', title: 'Write contract', clauses: { idempotency: 'keyed by requestId' } }
		],
		views: [{ id: 'eng', kind: 'engineering', title: 'Engineering' }],
		elements: [
			{ id: 'web', kind: 'container', title: 'Web', change: 'reused' },
			{ id: 'pageA', kind: 'component', parent: 'web', title: 'Page A', pattern: 'web/page', change: 'new' },
			{ id: 'pageB', kind: 'component', parent: 'web', title: 'Page B', pattern: 'web/page', change: 'modified' },
			{ id: 'api', kind: 'container', title: 'API', change: 'reused' },
			{ id: 'ep1', kind: 'component', parent: 'api', title: 'Endpoint 1', pattern: 'worker/new-pat', change: 'new' },
			{ id: 'ep2', kind: 'component', parent: 'api', title: 'Endpoint 2', bespoke: 'Custom codec', change: 'reused' },
			{ id: 'ep3', kind: 'component', parent: 'api', title: 'Endpoint 3', pattern: 'api/mutation', change: 'removed' },
			{ id: 'db', kind: 'store', title: 'Database', change: 'reused' },
			{ id: 'tbl1', kind: 'data', parent: 'db', title: 'Table 1', pattern: 'data/table', change: 'reused' },
			{ id: 'tbl2', kind: 'data', parent: 'db', title: 'Table 2', pattern: 'data/table', change: 'modified' },
			{ id: 'ext', kind: 'component', title: 'External Auth', pattern: 'api/read-query', change: 'reused' }
		],
		absences: [{ id: 'abs1', parent: 'api', text: 'No caching layer' }],
		relationships: [
			// Internal edge inside `web` (should be dropped when `web` is collapsed)
			{ id: 'web-internal', from: 'pageA', to: 'pageB', kind: 'calls', label: 'navigate', change: 'new' },
			// 3 parallel runtime edges web -> api (should bundle with count summary)
			{ id: 'c1', from: 'pageA', to: 'ep1', kind: 'calls', label: 'save draft', details: ['Persists draft state'], change: 'new' },
			{ id: 'c2', from: 'pageB', to: 'ep2', kind: 'calls', label: 'load state', change: 'reused' },
			{ id: 'c3', from: 'pageA', to: 'ep2', kind: 'subscribes', label: 'stream', change: 'new' },
			// Removed runtime edge web -> api (must stay separate from live bundle!)
			{ id: 'c-removed', from: 'pageB', to: 'ep3', kind: 'calls', label: 'legacy sync', change: 'removed' },
			// Data edges api -> db with DIFFERENT enforcement levels (must NOT merge!)
			{ id: 'd-plat-1', from: 'ep1', to: 'tbl1', kind: 'writes', label: 'insert row', enforcement: 'platform', contract: 'write-contract', change: 'new' },
			{ id: 'd-plat-2', from: 'ep2', to: 'tbl2', kind: 'writes', label: 'update row', enforcement: 'platform', change: 'modified' },
			{ id: 'd-app', from: 'ep1', to: 'tbl2', kind: 'writes', label: 'audit write', enforcement: 'our-code', divergence: 'D1', change: 'new' },
			{ id: 'd-read', from: 'ep2', to: 'tbl1', kind: 'reads', label: 'fetch', enforcement: 'platform', change: 'reused' },
			// Two direct untouched edges between uncollapsed `web` and `ext` (must NOT bundle when neither is collapsed)
			{ id: 'direct1', from: 'web', to: 'ext', kind: 'calls', label: 'verify token', change: 'reused' },
			{ id: 'direct2', from: 'web', to: 'ext', kind: 'calls', label: 'refresh token', change: 'reused' }
		],
		notes: [{ id: 'note-ep1', on: 'ep1', text: 'Critical hot path' }],
		tours: [
			{
				id: 'review',
				title: 'Review',
				steps: [
					{ id: 's1', view: 'eng', title: 'Overview', body: 'Folded containers.', collapsed: 'all' },
					{ id: 's2', view: 'eng', title: 'Drill into API', body: 'API auto-expands for ep1.', collapsed: 'all', focus: ['ep1'] }
				]
			}
		]
	};
}

describe('C4 collapsible containers, edge lifting, bundling & rendering', () => {
	it('hides descendants & absences, rolls up summaries, drops internal edges, and bundles parallel lifted edges preserving channels', () => {
		const res = check(makeRichModel());
		expect(res.ok).toBe(true);
		const scene = buildScene(res.model!, res.profile!, 'eng', { collapsed: ['web', 'api', 'db'] });

		// Descendants and absences inside collapsed containers are hidden
		expect(scene.nodes.has('web')).toBe(true);
		expect(scene.nodes.has('pageA')).toBe(false);
		expect(scene.nodes.has('ep1')).toBe(false);
		expect(scene.nodes.has('tbl1')).toBe(false);
		expect(scene.absences).toHaveLength(0);

		// Collapsed summaries roll up reused containers with changed children to MODIFIED (never NEW),
		// while preserving exact child counts & flags in collapsedSummary
		const webNode = scene.nodes.get('web')!;
		expect(webNode.collapsed).toBe(true);
		expect(webNode.collapsedSummary).toMatchObject({
			hiddenCount: 2,
			internalEdgeCount: 1,
			rolledUpChange: 'modified',
			rolledUpChangeStyle: 'modified',
			changeCounts: { new: 1, modified: 1, removed: 0, reused: 0 }
		});
		const apiNode = scene.nodes.get('api')!;
		expect(apiNode.collapsedSummary).toMatchObject({
			hiddenCount: 3,
			rolledUpChangeStyle: 'modified',
			hasProposed: true,
			hasBespoke: true
		});

		// Internal edge `web-internal` is dropped
		expect(scene.edges.find((e) => e.id === 'web-internal')).toBeUndefined();
		expect(scene.relToEdgeId.has('web-internal')).toBe(false);

		// 3 live runtime edges web -> api bundle together; removed edge stays separate
		const webToApi = scene.edges.filter((e) => e.from === 'web' && e.to === 'api');
		expect(webToApi).toHaveLength(2);
		const liveBundle = webToApi.find((e) => e.change !== 'removed')!;
		const removedEdge = webToApi.find((e) => e.change === 'removed')!;
		expect(liveBundle.label).toBe('2 calls, 1 subscription');
		expect(scene.edgeBundles.get(liveBundle.id)!.relationships.map((r) => r.id).sort()).toEqual(['c1', 'c2', 'c3']);
		expect(scene.relToEdgeId.get('c1')).toBe(liveBundle.id);
		expect(removedEdge.id).toBe('c-removed');
		expect(removedEdge.label).toBe('legacy sync');

		// Data edges api -> db preserve enforcement channel separation:
		// `d-plat-1` + `d-plat-2` + `d-read` (all platform) vs `d-app` (our-code)
		const apiToDb = scene.edges.filter((e) => e.from === 'api' && e.to === 'db');
		const platBundles = apiToDb.filter((e) => e.enforcement === 'platform');
		const appBundles = apiToDb.filter((e) => e.enforcement === 'our-code');
		expect(platBundles.length).toBeGreaterThanOrEqual(1);
		expect(appBundles).toHaveLength(1);
		expect(appBundles[0].id).toBe('d-app');
		expect(appBundles[0].divergence).toBe('D1');

		// Untouched direct edges between `web` and `ext` NEVER bundle (even though `web` is collapsed,
		// `direct1` and `direct2` were directly authored on `web -> ext`, not lifted!)
		const webToExt = scene.edges.filter((e) => e.from === 'web' && e.to === 'ext');
		expect(webToExt.map((e) => e.id).sort()).toEqual(['direct1', 'direct2']);

		// Target map maps hidden descendants and bundled relationships to their visible proxies
		expect(scene.targetMap.get('ep1')).toBe('api');
		expect(scene.targetMap.get('c2')).toBe(liveBundle.id);
	});

	it('renders valid deterministic SVG with ▸ N badge, rolled-up callouts, and expanded appendix details', async () => {
		const res = check(makeRichModel());
		const rendered = await renderView(res.model!, res.profile!, {
			view: 'eng',
			collapsed: ['web', 'api', 'db'],
			appendix: true
		});
		expect(XMLValidator.validate(rendered.svg)).toBe(true);
		expect(rendered.svg).not.toMatch(/NaN|undefined/);
		expect(rendered.svg).toContain('▸ 2');
		expect(rendered.svg).toContain('▸ 3');
		expect(rendered.svg).toContain('2 calls, 1 subscription');
		// Note on hidden `ep1` rolls up as callout disc onto collapsed `api`
		const apiItem = rendered.diagram.nodes.find((n) => n.id === 'api')!;
		expect(apiItem.collapsed).toBe(true);
		expect(apiItem.toggleRect).toBeDefined();
		// Appendix expands bundled relationship details and contracts
		expect(rendered.appendix).toContain('Persists draft state');
		expect(rendered.appendix).toContain('Write contract');
	});

	it('preserves onlyChanges, legend highlight, and spotlight semantics for collapsed containers and bundled edges', async () => {
		const res = check(makeRichModel());
		const diagram = await buildDiagram(res.model!, res.profile!, {
			view: 'eng',
			collapsed: ['web', 'api', 'db']
		});
		const keys = itemKeys(diagram);
		// `web` itself is `reused`, but its hidden children are `new`/`modified`
		expect(keys.get('web')?.has('change:new')).toBe(true);
		expect(keys.get('api')?.has('pattern:worker/new-pat')).toBe(true);
		expect(keys.get('api')?.has('pattern:bespoke')).toBe(true);

		// `onlyChanges` must NOT dim/hide `web` or `api` because they contain changed descendants
		const onlyChangesEm = classify(diagram, { ...initialState(), onlyChanges: true });
		expect(onlyChangesEm.get('web')).toBe('normal');
		expect(onlyChangesEm.get('api')).toBe('normal');
		expect(onlyChangesEm.get('ext')).toBe('hidden');

		// Highlighting a hidden child's pattern keeps its collapsed container highlighted while dimming others
		const patEm = classify(diagram, { ...initialState(), highlight: ['pattern:bespoke'] });
		expect(patEm.get('api')).toBe('normal');
		expect(patEm.get('ext')).toBe('dim');

		// Spotlighting a hidden child `ep1` keeps collapsed `api` lit while dimming unrelated items
		const spotEm = classify(diagram, { ...initialState(), spotlight: ['ep1'] });
		expect(spotEm.get('api')).toBe('normal');
		expect(spotEm.get('ext')).toBe('dim');
	});

	it('exports tour frames honoring declarative step collapse and auto-expanding focused descendants', async () => {
		const res = check(makeRichModel());
		const exported = await exportTour(res.model!, res.profile!, res.model!.tours![0]);
		const s1 = exported.steps.find((s) => s.id === 's1')!;
		const s2 = exported.steps.find((s) => s.id === 's2')!;
		expect(XMLValidator.validate(s1.svg)).toBe(true);
		expect(XMLValidator.validate(s2.svg)).toBe(true);
		// Step 1 has `api` collapsed (`▸ 3`), Step 2 auto-expands `api` so `Endpoint 1` is drawn
		expect(s1.svg).toContain('▸ 3');
		expect(s2.svg).toContain('Endpoint 1');
		expect(s2.svg).toContain('▸ 2'); // `web` stays collapsed in Step 2!
	});

	it('preserves a container’s own non-reused change state and rolls reused/dropped-child containers to MODIFIED (never NEW or DROPPED)', async () => {
		const m: Model = {
			schemaVersion: 1,
			title: 'Badge Rollup Rules',
			views: [{ id: 'eng', kind: 'engineering', title: 'Eng' }],
			elements: [
				// 1. Existing modified container with a new child -> MUST stay MODIFIED, NOT NEW
				{ id: 'cMod', kind: 'container', title: 'Mod Container', change: 'modified' },
				{ id: 'cModChild', kind: 'component', parent: 'cMod', title: 'Brand New', pattern: 'api/mutation', change: 'new' },
				// 2. Existing reused container with a new child -> rolls up to MODIFIED, NOT NEW
				{ id: 'cReusedNew', kind: 'container', title: 'Reused + New Child', change: 'reused' },
				{ id: 'cReusedNewChild', kind: 'component', parent: 'cReusedNew', title: 'Added Leaf', pattern: 'api/mutation', change: 'new' },
				// 3. Brand new container with reused child -> MUST keep its own NEW
				{ id: 'cNew', kind: 'container', title: 'New Container', change: 'new' },
				{ id: 'cNewChild', kind: 'component', parent: 'cNew', title: 'Reused Inside', pattern: 'api/read-query', change: 'reused' },
				// 4. Live reused container with a dropped (revision: removed) child -> rolls up to MODIFIED, NOT DROPPED / struck-through
				{ id: 'cLiveDropChild', kind: 'container', title: 'Live With Dropped Child', change: 'reused' },
				{ id: 'cDroppedLeaf', kind: 'component', parent: 'cLiveDropChild', title: 'Dropped Leaf', pattern: 'api/mutation', change: 'reused', revision: 'removed' },
				// 5. Dropped container itself -> renders as DROPPED
				{ id: 'cOwnDropped', kind: 'container', title: 'Dropped Container', change: 'reused', revision: 'removed' },
				{ id: 'cOwnDroppedLeaf', kind: 'component', parent: 'cOwnDropped', title: 'Inside Dropped', pattern: 'api/mutation', change: 'reused' }
			]
		};
		const res = check(m);
		expect(res.ok).toBe(true);
		const diagram = await buildDiagram(res.model!, res.profile!, {
			view: 'eng',
			collapsed: ['cMod', 'cReusedNew', 'cNew', 'cLiveDropChild', 'cOwnDropped']
		});

		const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
		expect(byId.get('cMod')!.collapsedSummary!.rolledUpChangeStyle).toBe('modified');
		expect(byId.get('cMod')!.svg).toContain('>MODIFIED<');
		expect(byId.get('cMod')!.svg).not.toContain('>NEW<');

		expect(byId.get('cReusedNew')!.collapsedSummary!.rolledUpChangeStyle).toBe('modified');
		expect(byId.get('cReusedNew')!.collapsedSummary!.changeCounts.new).toBe(1);
		expect(byId.get('cReusedNew')!.svg).toContain('>MODIFIED<');
		expect(byId.get('cReusedNew')!.svg).not.toContain('>NEW<');

		expect(byId.get('cNew')!.collapsedSummary!.rolledUpChangeStyle).toBe('new');
		expect(byId.get('cNew')!.svg).toContain('>NEW<');

		expect(byId.get('cLiveDropChild')!.collapsedSummary!.rolledUpChangeStyle).toBe('modified');
		expect(byId.get('cLiveDropChild')!.collapsedSummary!.hasDropped).toBe(true);
		expect(byId.get('cLiveDropChild')!.svg).toContain('>MODIFIED<');
		expect(byId.get('cLiveDropChild')!.svg).not.toContain('>DROPPED<');
		expect(byId.get('cLiveDropChild')!.svg).not.toContain('stroke="#dc2626"');
		expect(byId.get('cLiveDropChild')!.svg).not.toContain('stroke-dasharray="6 4"');
		expect(byId.get('cLiveDropChild')!.svg).toContain('dropped inside');

		expect(byId.get('cOwnDropped')!.svg).toContain('>DROPPED<');
		expect(byId.get('cOwnDropped')!.svg).toContain('stroke="#dc2626"');
		expect(byId.get('cOwnDropped')!.svg).toContain('stroke-dasharray="6 4"');
	});
});
