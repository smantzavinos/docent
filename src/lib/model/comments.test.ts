import { describe, expect, it } from 'vitest';
import { check } from '../api.js';
import { clone } from '../test/fixtures.js';
import { diffModels, filterDiff } from './diff.js';
import {
	addComment,
	commentTargetKey,
	commentsForTarget,
	deleteComment,
	formatCommentsMarkdown,
	openCommentCounts,
	openComments,
	parseCommentTarget,
	reopenComment,
	replyToComment,
	resolveComment,
	resolveCommentTarget
} from './comments.js';
import type { Model } from './types.js';

const base: Model = {
	schemaVersion: 1,
	title: 'Commented model',
	requirements: [{ id: 'R1', title: 'Save items' }],
	views: [{ id: 'eng', kind: 'engineering', title: 'Engineering' }],
	elements: [
		{
			id: 'tbl',
			kind: 'data',
			title: 'items',
			change: 'new',
			pattern: 'data/table',
			fields: [{ id: 'ownerId', type: 'id' }]
		},
		{ id: 'svc', kind: 'component', title: 'Service', change: 'new', pattern: 'api/mutation' }
	],
	relationships: [{ id: 'w', from: 'svc', to: 'tbl', kind: 'writes', enforcement: 'platform', change: 'new', contract: 'save' }],
	contracts: [{ id: 'save', title: 'Save', change: 'new', clauses: { access: 'owner only' } }],
	sequences: [
		{
			id: 'save-flow',
			title: 'Save flow',
			steps: [{ id: 'm1', relationship: 'w', label: 'insert item' }]
		}
	],
	tours: [
		{
			id: 'review',
			title: 'Review',
			steps: [{ id: 's1', title: 'Save', view: 'eng', focus: ['tbl', 'svc'], path: ['w'], requirements: ['R1'] }]
		}
	],
	plan: {
		steps: [{ id: 'S1', title: 'Build table & service', elements: ['tbl', 'svc'], relationships: ['w'], contracts: ['save'], tests: ['T1'] }],
		tests: [{ id: 'T1', title: 'Saves item', layer: 'unit', verifies: ['R1'] }]
	}
};

describe('comments: parsing, targeting, CRUD and validation', () => {
	it('parses and serializes target keys cleanly', () => {
		expect(parseCommentTarget('model')).toEqual({ kind: 'model' });
		expect(parseCommentTarget('element:svc')).toEqual({ kind: 'element', id: 'svc' });
		expect(parseCommentTarget('element:tbl:field:ownerId')).toEqual({ kind: 'element', id: 'tbl', subId: 'field:ownerId' });
		expect(commentTargetKey({ kind: 'element', id: 'tbl', subId: 'field:ownerId' })).toBe('element:tbl:field:ownerId');
		expect('error' in parseCommentTarget('bogus:x')).toBe(true);
	});

	it('resolves targets across elements, fields, contracts, sequences, requirements and plan items', () => {
		expect(resolveCommentTarget(base, { kind: 'model' }).exists).toBe(true);
		expect(resolveCommentTarget(base, { kind: 'element', id: 'tbl', subId: 'field:ownerId' })).toMatchObject({ exists: true, tab: 'view', selectId: 'tbl' });
		expect(resolveCommentTarget(base, { kind: 'contract', id: 'save', clause: undefined, subId: 'access' } as never)).toMatchObject({ exists: true });
		expect(resolveCommentTarget(base, { kind: 'sequence', id: 'save-flow', subId: 'm1' })).toMatchObject({ exists: true, tab: 'sequence', sequenceId: 'save-flow' });
		expect(resolveCommentTarget(base, { kind: 'planStep', id: 'S1' })).toMatchObject({ exists: true, tab: 'plan', selectId: 'S1' });
		expect(resolveCommentTarget(base, { kind: 'test', id: 'T1' })).toMatchObject({ exists: true, tab: 'plan', selectId: 'T1' });
	});

	it('supports add, reply, resolve, reopen, delete and target counting', () => {
		const r1 = addComment(undefined, { target: { kind: 'element', id: 'tbl', subId: 'field:ownerId' }, targetLabel: 'items · ownerId', body: 'Should this be NOT NULL?', author: 'human', now: '2026-12-08T00:00:00Z' });
		expect(r1.created.id).toBe('c1');
		const r2 = addComment(r1.comments, { target: { kind: 'planStep', id: 'S1' }, body: 'Split table and service?', author: 'human', now: '2026-12-08T00:01:00Z' });
		expect(r2.created.id).toBe('c2');

		const counts = openCommentCounts(r2.comments);
		expect(counts.get('element:tbl:field:ownerId')).toBe(1);
		expect(counts.get('element:tbl')).toBe(1);
		expect(counts.get('planStep:S1')).toBe(1);

		let list = replyToComment(r2.comments, 'c1', { body: 'Yes, made NOT NULL.', author: 'agent', now: '2026-12-08T00:02:00Z' });
		list = resolveComment(list, 'c1', { resolution: 'Marked NOT NULL', by: 'agent', now: '2026-12-08T00:02:00Z' });
		expect(openComments(list).map((c) => c.id)).toEqual(['c2']);
		expect(commentsForTarget(list, { kind: 'planStep', id: 'S1' })).toHaveLength(1);

		list = reopenComment(list, 'c1');
		expect(openComments(list)).toHaveLength(2);
		list = deleteComment(list, 'c2');
		expect(list).toHaveLength(1);
	});

	it('open comments do not fail strict validation, orphaned open comments warn, resolved orphaned comments stay clean', () => {
		const m = clone(base);
		m.comments = [
			{ id: 'c1', target: { kind: 'element', id: 'svc' }, status: 'open', body: 'Check idempotency' },
			{ id: 'c2', target: { kind: 'element', id: 'deletedEl' }, targetLabel: 'Old helper', status: 'resolved', body: 'Remove this', resolution: 'Removed' }
		];
		expect(check(m).diagnostics).toEqual([]);

		m.comments.push({ id: 'c3', target: { kind: 'element', id: 'missingEl' }, status: 'open', body: 'Where did this go?' });
		expect(check(m).diagnostics.map((d) => `${d.severity} ${d.code}`)).toEqual(['warning orphaned-comment']);
	});

	it('comment edits never appear in structure diffs', () => {
		const m = clone(base);
		m.comments = [{ id: 'c1', target: { kind: 'element', id: 'svc' }, status: 'open', body: 'Review me' }];
		const d = diffModels(base, m);
		expect(filterDiff(d, ['structure', 'plan']).differences).toEqual([]);
		expect(filterDiff(d, ['comments']).differences).toHaveLength(1);
	});

	it('formats open comments as readable Markdown with target context', () => {
		const m = clone(base);
		m.comments = [{ id: 'c1', target: { kind: 'element', id: 'svc' }, status: 'open', author: 'human', body: 'Needs retry?' }];
		const md = formatCommentsMarkdown(m, m.comments);
		expect(md).toContain('## c1 · `element:svc` — Service');
		expect(md).toContain('Needs retry?');
	});
});
