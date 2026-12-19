import { XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import { check } from '../api.js';
import type { Model } from '../model/types.js';
import { loadExample } from '../test/fixtures.js';
import { buildSequenceDiagram, renderSequence } from './sequence.js';

describe('sequence renderer', () => {
	it('renders well-formed, deterministic SVG for all sequences in versioned-wiring', () => {
		const { model, profile } = loadExample('versioned-wiring');
		const res = check(model, profile);
		expect(res.ok).toBe(true);
		expect(res.diagnostics).toEqual([]);
		expect(res.model!.sequences?.length).toBeGreaterThanOrEqual(2);

		for (const seq of res.model!.sequences!) {
			const a = renderSequence(res.model!, res.profile!, { sequence: seq.id, appendix: true });
			const b = renderSequence(res.model!, res.profile!, { sequence: seq.id, appendix: true });
			expect(XMLValidator.validate(a.svg)).toBe(true);
			expect(a.svg).toBe(b.svg);
			expect(a.svg).not.toMatch(/NaN|undefined/);
			expect(a.svg).toContain('SEQUENCE VIEW');
			expect(a.width).toBeGreaterThan(400);
			expect(a.height).toBeGreaterThan(200);
			expect(a.appendix).toContain(`# ${seq.title} — appendix`);
		}
	});

	it('groups contiguous participants by parent container and renders blocks, self-calls, data pills and contracts', () => {
		const { model, profile } = loadExample('versioned-wiring');
		const res = check(model, profile);
		const d = buildSequenceDiagram(res.model!, res.profile!, { sequence: 'write-pin' });

		// 3 container groups: web (route, frame, picker), api (guard), db (pins, contractVersions)
		expect(d.groups.map((g) => g.parentId)).toEqual(['web', 'api', 'db']);
		expect(d.participants.map((p) => p.id)).toEqual(['route', 'frame', 'picker', 'guard', 'pins', 'contractVersions']);
		expect(d.blocks).toHaveLength(1);
		expect(d.blocks[0].block.type).toBe('alt');
		expect(d.blocks[0].branchHeaders).toHaveLength(2);
		expect(d.notes).toHaveLength(1);
		expect(d.messages.length).toBe(8);
		expect(d.activations.length).toBeGreaterThan(0);
		expect(d.contractTags.get('setPin')).toBe('C1');
		// alt branch messages carry exact branchPath for playback sync and branch dimming
		const draftMsgs = d.messages.filter((m) => m.branchPath.some((b) => b.blockKey === 'branch-lifecycle' && b.branchIndex === 0));
		const releasedMsgs = d.messages.filter((m) => m.branchPath.some((b) => b.blockKey === 'branch-lifecycle' && b.branchIndex === 1));
		expect(draftMsgs).toHaveLength(3);
		expect(releasedMsgs).toHaveLength(1);
		// data payload pills use monospace typography and container lanes extend down the lifeline
		const rendered = renderSequence(res.model!, res.profile!, { sequence: 'write-pin' });
		expect(rendered.svg).toContain('ui-monospace');
		expect(rendered.svg).toContain('data-activation=');
		expect(d.groups[0].rect.height).toBeGreaterThan(200);
		// participant headers do not overlap horizontally
		for (let i = 1; i < d.participants.length; i++) {
			const prev = d.participants[i - 1].headerRect;
			const cur = d.participants[i].headerRect;
			expect(cur.x).toBeGreaterThan(prev.x + prev.width);
		}
		// messages advance monotonically top-to-bottom
		for (let i = 1; i < d.messages.length; i++) {
			expect(d.messages[i].y).toBeGreaterThan(d.messages[i - 1].y);
		}
	});

	it('handles opt, loop, par blocks, async messages and explicit unlinked messages', () => {
		const model: Model = {
			schemaVersion: 1,
			title: 'Blocks',
			views: [{ id: 'eng', kind: 'engineering', title: 'Eng' }],
			elements: [
				{ id: 'a', kind: 'component', title: 'Alpha', pattern: 'web/page', change: 'new' },
				{ id: 'b', kind: 'component', title: 'Beta', pattern: 'api/mutation', change: 'new' },
				{ id: 'c', kind: 'data', title: 'Store', pattern: 'data/table', change: 'reused' }
			],
			relationships: [
				{ id: 'ab', from: 'a', to: 'b', kind: 'calls', change: 'new' },
				{ id: 'bc', from: 'b', to: 'c', kind: 'writes', enforcement: 'platform', change: 'new' }
			],
			sequences: [
				{
					id: 'all-blocks',
					title: 'All control blocks',
					steps: [
						{ relationship: 'ab', style: 'async', label: 'dispatch', data: '{ id }' },
						{
							type: 'loop',
							label: 'each item',
							steps: [
								{
									type: 'par',
									label: 'fan-out',
									steps: [{ relationship: 'bc', label: 'write primary', data: 'row' }],
									branches: [{ label: 'audit', steps: [{ from: 'b', to: 'b', label: 'log audit' }] }]
								}
							]
						},
						{
							type: 'opt',
							label: 'has callback',
							steps: [{ relationship: 'ab', style: 'return', label: 'ack' }]
						}
					]
				}
			]
		};
		const res = check(model);
		expect(res.ok).toBe(true);
		const rendered = renderSequence(res.model!, res.profile!, { sequence: 'all-blocks' });
		expect(XMLValidator.validate(rendered.svg)).toBe(true);
		expect(rendered.diagram.blocks.map((b) => b.block.type)).toEqual(['par', 'loop', 'opt']);
		expect(rendered.svg).toContain('LOOP');
		expect(rendered.svg).toContain('PAR');
		expect(rendered.svg).toContain('OPT');
	});

	it('collapses container lifelines, hides internal messages with summary pills, and re-routes cross-boundary messages', () => {
		const { model, profile } = loadExample('versioned-wiring');
		const res = check(model, profile);
		expect(res.ok).toBe(true);

		// Collapse `web` (route, frame, picker -> 1 lifeline) and `db` (pins, contractVersions -> 1 lifeline)
		const rendered = renderSequence(res.model!, res.profile!, {
			sequence: 'write-pin',
			collapsed: ['web', 'db'],
			appendix: true
		});
		expect(XMLValidator.validate(rendered.svg)).toBe(true);
		expect(rendered.svg).not.toMatch(/NaN|undefined/);

		const d = rendered.diagram;
		// 6 raw participants collapse to 3: web (collapsed 3), guard (expanded inside api), db (collapsed 2)
		expect(d.participants.map((p) => p.id)).toEqual(['web', 'guard', 'db']);
		const webP = d.participants.find((p) => p.id === 'web')!;
		expect(webP.collapsed).toBe(true);
		expect(webP.hiddenParticipants?.map((x) => x.id)).toEqual(['route', 'frame', 'picker']);
		expect(webP.toggleRect).toBeDefined();
		expect(rendered.svg).toContain('▸ 3');
		expect(rendered.svg).toContain('▸ 2');

		// Expanded `api` group band stays collapsible with toggleRect
		expect(d.groups.map((g) => g.parentId)).toEqual(['api']);
		expect(d.groups[0].collapsible).toBe(true);
		expect(d.groups[0].toggleRect).toBeDefined();

		// 2 internal web messages (route->frame, frame->picker) + 1 internal db message inside alt (pins->contractVersions)
		expect(d.internalSummaries).toHaveLength(2);
		expect(d.internalSummaries[0].containerId).toBe('web');
		expect(d.internalSummaries[0].messages).toHaveLength(2);
		expect(d.internalSummaries[1].containerId).toBe('db');
		expect(d.internalSummaries[1].messages).toHaveLength(1);
		expect(rendered.svg).toContain('··· 2 internal steps ···');
		expect(rendered.svg).toContain('··· 1 internal step ···');

		// Cross-boundary message picker -> guard is re-routed to web -> guard, preserving originalFrom/To!
		const reroutedCall = d.messages.find((m) => m.originalFrom === 'picker' && m.originalTo === 'guard')!;
		expect(reroutedCall).toBeDefined();
		expect(reroutedCall.from).toBe('web');
		expect(reroutedCall.to).toBe('guard');
		expect(reroutedCall.rerouted).toBe(true);

		// Appendix still reports true underlying element titles
		expect(rendered.appendix).toContain('Version picker');
	});

	it('honors declarative sequence.collapsed and multi-level nested container lifelines', () => {
		const model: Model = {
			schemaVersion: 1,
			title: 'Nested Seq',
			views: [{ id: 'eng', kind: 'engineering', title: 'Eng' }],
			elements: [
				{ id: 'browser', kind: 'container', title: 'Browser', change: 'reused' },
				{ id: 'btn', kind: 'component', parent: 'browser', title: 'Button', pattern: 'web/page', change: 'new' },
				{ id: 'worker', kind: 'container', title: 'Worker', change: 'reused' },
				{ id: 'algo', kind: 'container', parent: 'worker', title: 'Algo', change: 'reused' },
				{ id: 'a1', kind: 'component', parent: 'algo', title: 'Stage 1', pattern: 'api/mutation', change: 'new' },
				{ id: 'a2', kind: 'component', parent: 'algo', title: 'Stage 2', pattern: 'api/mutation', change: 'new' }
			],
			relationships: [
				{ id: 'r1', from: 'btn', to: 'a1', kind: 'calls', label: 'start', change: 'new' },
				{ id: 'r2', from: 'a1', to: 'a2', kind: 'calls', label: 'step', change: 'new' }
			],
			sequences: [
				{
					id: 'nested',
					title: 'Nested collapse',
					collapsed: 'all',
					steps: [
						{ relationship: 'r1', label: 'start' },
						{ relationship: 'r2', label: 'step' },
						{ type: 'note', on: 'a2', text: 'Nested note' }
					]
				}
			]
		};
		const res = check(model);
		expect(res.ok).toBe(true);

		// Default honors `collapsed: 'all'`: 3 raw participants collapse to 2 outer containers (`browser`, `worker`)
		const allCollapsed = buildSequenceDiagram(res.model!, res.profile!, { sequence: 'nested' });
		expect(allCollapsed.participants.map((p) => p.id)).toEqual(['browser', 'worker']);
		expect(allCollapsed.internalSummaries).toHaveLength(1);
		expect(allCollapsed.internalSummaries[0].containerId).toBe('worker');
		expect(allCollapsed.notes).toHaveLength(1);

		// Expanding `worker` while keeping `algo` collapsed shows `algo` inside `worker` group band!
		const partial = buildSequenceDiagram(res.model!, res.profile!, {
			sequence: 'nested',
			collapsed: ['browser', 'algo']
		});
		expect(partial.participants.map((p) => p.id)).toEqual(['browser', 'algo']);
		expect(partial.groups.map((g) => g.parentId)).toEqual(['worker']);

		// Expanding all shows nested 2-row group bands (`worker` outer + `algo` inner)
		const expanded = buildSequenceDiagram(res.model!, res.profile!, { sequence: 'nested', collapsed: [] });
		expect(expanded.participants.map((p) => p.id)).toEqual(['btn', 'a1', 'a2']);
		expect(expanded.groups.map((g) => g.parentId)).toEqual(['browser', 'worker', 'algo']);
	});

	it('preserves container own change badge and rolls reused containers with changed children to MODIFIED in sequences', () => {
		const model: Model = {
			schemaVersion: 1,
			title: 'Seq Badge Rollup',
			views: [{ id: 'eng', kind: 'engineering', title: 'Eng' }],
			elements: [
				{ id: 'cMod', kind: 'container', title: 'Modified Container', change: 'modified' },
				{ id: 'mNew', kind: 'component', parent: 'cMod', title: 'New Child', pattern: 'web/page', change: 'new' },
				{ id: 'cReused', kind: 'container', title: 'Reused Container', change: 'reused' },
				{ id: 'rNew', kind: 'component', parent: 'cReused', title: 'Added Child', pattern: 'api/mutation', change: 'new' },
				{ id: 'cNew', kind: 'container', title: 'New Container', change: 'new' },
				{ id: 'nReused', kind: 'component', parent: 'cNew', title: 'Reused Child', pattern: 'api/read-query', change: 'reused' },
				{ id: 'cDropChild', kind: 'container', title: 'Live Container', change: 'reused' },
				{ id: 'dLeaf', kind: 'component', parent: 'cDropChild', title: 'Dropped Child', pattern: 'api/mutation', change: 'reused', revision: 'removed' }
			],
			relationships: [
				{ id: 'e1', from: 'mNew', to: 'rNew', kind: 'calls', label: 'call 1', change: 'new' },
				{ id: 'e2', from: 'rNew', to: 'nReused', kind: 'calls', label: 'call 2', change: 'new' },
				{ id: 'e3', from: 'nReused', to: 'dLeaf', kind: 'calls', label: 'call 3', change: 'reused' }
			],
			sequences: [
				{
					id: 's',
					title: 'Rollup flow',
					collapsed: 'all',
					steps: [{ relationship: 'e1' }, { relationship: 'e2' }, { relationship: 'e3' }]
				}
			]
		};
		const res = check(model);
		expect(res.ok).toBe(true);
		const d = buildSequenceDiagram(res.model!, res.profile!, { sequence: 's' });
		const byId = new Map(d.participants.map((p) => [p.id, p]));

		expect(byId.get('cMod')!.headerSvg).toContain('>MODIFIED<');
		expect(byId.get('cMod')!.headerSvg).not.toContain('>NEW<');

		expect(byId.get('cReused')!.headerSvg).toContain('>MODIFIED<');
		expect(byId.get('cReused')!.headerSvg).not.toContain('>NEW<');

		expect(byId.get('cNew')!.headerSvg).toContain('>NEW<');

		expect(byId.get('cDropChild')!.headerSvg).toContain('>MODIFIED<');
		expect(byId.get('cDropChild')!.headerSvg).not.toContain('>DROPPED<');
	});
});
