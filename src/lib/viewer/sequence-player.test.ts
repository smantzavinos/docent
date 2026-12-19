import { describe, expect, it } from 'vitest';
import { check } from '../api.js';
import type { Model } from '../model/types.js';
import { buildDiagram } from '../render/diagram.js';
import { buildSequenceDiagram } from '../render/sequence.js';
import { loadExample } from '../test/fixtures.js';
import {
	clampFrame,
	compilePlayback,
	flowSpotlight,
	frameDurationMs,
	initialFlowState,
	nextSpeed,
	visitedEdgeBadges
} from './sequence-player.js';

describe('sequence-player', () => {
	it('compiles versioned-wiring write-pin onto engineering view with alt branch switching and reversed return edge', async () => {
		const { model, profile } = loadExample('versioned-wiring');
		const res = check(model, profile);
		const diagram = await buildDiagram(res.model!, res.profile!, { view: 'engineering' });
		const seq = res.model!.sequences!.find((s) => s.id === 'write-pin')!;

		// Default branch 0 (draft): 3 initial + 1 self-call + 3 draft steps + 1 note = 8 frames
		const draft = compilePlayback(res.model!, res.profile!, seq, diagram, {});
		expect(draft.altGroups).toHaveLength(1);
		expect(draft.altGroups[0].options).toEqual(['serviceVersion is draft', 'serviceVersion is released']);
		expect(draft.altGroups[0].selected).toBe(0);
		expect(draft.frames).toHaveLength(8);

		// Self-call on guard uses a synthetic self-loop
		const selfFrame = draft.frames[3];
		expect(selfFrame.hops[0].isSelf).toBe(true);
		expect(selfFrame.hops[0].fromId).toBe('guard');
		expect(selfFrame.hops[0].points.length).toBeGreaterThanOrEqual(4);

		// Return message reverses the pickerWrite polyline
		const returnFrame = draft.frames[6];
		const pickerWriteEdge = diagram.edges.find((e) => e.id === 'pickerWrite')!;
		expect(returnFrame.hops[0].edgeId).toBe('pickerWrite');
		expect(returnFrame.hops[0].synthetic).toBe(false);
		expect(returnFrame.hops[0].points[0]).toEqual(pickerWriteEdge.points[pickerWriteEdge.points.length - 1]);
		expect(returnFrame.hops[0].points[returnFrame.hops[0].points.length - 1]).toEqual(pickerWriteEdge.points[0]);

		// Branch 1 (released): 3 initial + 1 self-call + 1 reject return + 1 note = 6 frames
		const released = compilePlayback(res.model!, res.profile!, seq, diagram, { 'branch-lifecycle': 1 });
		expect(released.altGroups[0].selected).toBe(1);
		expect(released.frames).toHaveLength(6);
		expect(released.frames[4].hops[0].resolved.label).toBe('reject (frozen)');

		// Full flow bounds are computed for calm initial camera framing
		expect(draft.bounds).toBeDefined();
		expect(draft.bounds!.width).toBeGreaterThan(200);

		// Message keys align 1-to-1 with SequenceDiagram across BOTH alt branches (for click-to-seek)
		const seqDiag = buildSequenceDiagram(res.model!, res.profile!, { sequence: 'write-pin' });
		const rejectMsg = seqDiag.messages.find((m) => m.resolved.label === 'reject (frozen)')!;
		expect(released.frameByMessageKey.get(rejectMsg.key)).toBe(4);
		const returnMsg = seqDiag.messages.find((m) => m.resolved.label === 'pin updated')!;
		expect(draft.frameByMessageKey.get(returnMsg.key)).toBe(6);

		// Visited step badges stack repeated traversals on the same edge (pickerWrite: steps 3 & 7)
		const badges = visitedEdgeBadges(draft, 6);
		expect(badges.find((b) => b.edgeId === 'pickerWrite')?.steps).toEqual([3, 7]);

		// Spotlight accumulates visited nodes/edges up to current frame
		const spot = flowSpotlight(draft, 2);
		expect(spot).toContain('route');
		expect(spot).toContain('picker');
		expect(spot).toContain('guard');
		expect(spot).toContain('pickerWrite');
	});

	it('rolls component messages up to container frames, synthesizes arcs, handles off-view participants and par blocks', async () => {
		const model: Model = {
			schemaVersion: 1,
			title: 'Projection',
			views: [
				{
					id: 'containers',
					kind: 'engineering',
					title: 'Container view',
					exclude: ['ui', 'svc', 'tbl', 'user']
				}
			],
			elements: [
				{ id: 'user', kind: 'person', title: 'Operator', change: 'reused' },
				{ id: 'web', kind: 'container', title: 'Web', change: 'modified' },
				{ id: 'api', kind: 'container', title: 'API', change: 'modified' },
				{ id: 'db', kind: 'store', title: 'DB', change: 'modified' },
				{ id: 'ui', kind: 'component', parent: 'web', title: 'UI', pattern: 'web/page', change: 'new' },
				{ id: 'svc', kind: 'component', parent: 'api', title: 'Service', pattern: 'api/mutation', change: 'new' },
				{ id: 'tbl', kind: 'data', parent: 'db', title: 'Table', pattern: 'data/table', change: 'new' }
			],
			relationships: [
				{ id: 'u2ui', from: 'user', to: 'ui', kind: 'calls', change: 'new' },
				{ id: 'ui2svc', from: 'ui', to: 'svc', kind: 'calls', change: 'new' },
				{ id: 'svc2tbl', from: 'svc', to: 'tbl', kind: 'writes', enforcement: 'platform', change: 'new' }
			],
			sequences: [
				{
					id: 'proj',
					title: 'Projection test',
					steps: [
						{ relationship: 'u2ui', label: 'click save' },
						{
							type: 'par',
							label: 'concurrent work',
							steps: [{ relationship: 'ui2svc', label: 'call api' }],
							branches: [{ label: 'persist', steps: [{ relationship: 'svc2tbl', label: 'write row' }] }]
						}
					]
				}
			]
		};
		const res = check(model);
		expect(res.ok).toBe(true);
		const diagram = await buildDiagram(res.model!, res.profile!, { view: 'containers' });
		const compiled = compilePlayback(res.model!, res.profile!, res.model!.sequences![0], diagram);

		// Frame 0: off-view `user` -> rolled-up `web`
		const f0 = compiled.frames[0];
		expect(f0.hops[0].fromId).toBeUndefined();
		expect(f0.hops[0].toId).toBe('web');
		expect(f0.hops[0].toRolledUp).toBe(true);
		expect(f0.hops[0].offView).toMatchObject({ side: 'from', elementId: 'user', label: 'Operator' });
		expect(f0.hops[0].points).toHaveLength(2);

		// Frame 1: `par` combines both concurrent hops, rolled up to containers with synthetic curved arcs
		const f1 = compiled.frames[1];
		expect(f1.hops).toHaveLength(2);
		expect(f1.hops[0]).toMatchObject({ fromId: 'web', toId: 'api', fromRolledUp: true, toRolledUp: true, synthetic: true });
		expect(f1.hops[1]).toMatchObject({ fromId: 'api', toId: 'db', fromRolledUp: true, toRolledUp: true, synthetic: true });
		expect(f1.hops[0].points.length).toBeGreaterThan(2);
	});

	it('manages flow state helpers cleanly', () => {
		const s = initialFlowState('write-pin');
		expect(s).toMatchObject({ sequenceId: 'write-pin', frameIndex: 0, playing: false, speed: 1, followCamera: true });
		expect(clampFrame(-3, 5)).toBe(0);
		expect(clampFrame(10, 5)).toBe(4);
		expect(clampFrame(2, 0)).toBe(0);
		expect(nextSpeed(1)).toBe(1.5);
		expect(nextSpeed(3)).toBe(0.2);
		expect(nextSpeed(0.2)).toBe(0.35);
		expect(frameDurationMs(0.2)).toBeGreaterThan(frameDurationMs(0.5));
		expect(frameDurationMs(2)).toBeLessThan(frameDurationMs(1));
	});

	it('animates cross-boundary hops along lifted/bundled container edges and marks internal hops as internalCollapsed', async () => {
		const { model, profile } = loadExample('versioned-wiring');
		const res = check(model, profile);
		expect(res.ok).toBe(true);
		const seq = res.model!.sequences!.find((s) => s.id === 'write-pin')!;

		// Collapse `web`, `api`, and `db` on the engineering view
		const diagram = await buildDiagram(res.model!, res.profile!, {
			view: 'engineering',
			collapsed: ['web', 'api', 'db']
		});
		const compiled = compilePlayback(res.model!, res.profile!, seq, diagram, {});

		// Frame 0 (`route -> frame`) and Frame 1 (`frame -> picker`) are internal inside collapsed `web`!
		expect(compiled.frames[0].hops[0]).toMatchObject({
			fromId: 'web',
			toId: 'web',
			isSelf: true,
			internalCollapsed: true
		});
		expect(compiled.frames[0].hops[0].points).toEqual([]);
		expect(compiled.frames[1].hops[0].internalCollapsed).toBe(true);

		// Frame 2 (`picker -> guard`, linked to `pickerWrite`) traverses the lifted edge `web -> api` (NOT synthetic!)
		const crossCall = compiled.frames[2].hops[0];
		expect(crossCall.fromId).toBe('web');
		expect(crossCall.toId).toBe('api');
		expect(crossCall.synthetic).toBe(false);
		expect(crossCall.edgeId).toBe(diagram.scene.relToEdgeId.get('pickerWrite'));
		expect(crossCall.points.length).toBeGreaterThanOrEqual(2);

		// Frame 6 (return `guard -> picker`) reverses along that exact lifted edge!
		const crossReturn = compiled.frames[6].hops[0];
		expect(crossReturn.fromId).toBe('api');
		expect(crossReturn.toId).toBe('web');
		expect(crossReturn.synthetic).toBe(false);
		expect(crossReturn.edgeId).toBe(crossCall.edgeId);
		expect(crossReturn.points[0]).toEqual(crossCall.points[crossCall.points.length - 1]);
		expect(crossReturn.points[crossReturn.points.length - 1]).toEqual(crossCall.points[0]);
	});
});
