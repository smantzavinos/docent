import { isSequenceMessage, walkSequenceItems } from './sequences.js';
import type { Comment, CommentReply, CommentTarget, CommentTargetKind, Model } from './types.js';
import type { Diagnostic } from './validate.js';

/**
 * Inline review comments anchored to any object in a docent model.
 *
 * Stored top-level in `model.comments[]` so an AI or human can inspect all open feedback in one
 * place, comments survive when targeted elements are refactored/deleted, and comment edits never
 * pollute `structure` diffs.
 */

export const COMMENT_TARGET_KINDS: CommentTargetKind[] = [
	'model',
	'requirement',
	'scenario',
	'view',
	'element',
	'relationship',
	'contract',
	'sequence',
	'tour',
	'planStep',
	'test',
	'artifact',
	'gate',
	'note'
];

const KIND_SET = new Set<string>(COMMENT_TARGET_KINDS);

/** Stable string key for matching and indexing comment targets. */
export function commentTargetKey(t: CommentTarget): string {
	if (t.kind === 'model') return 'model';
	return t.subId ? `${t.kind}:${t.id ?? ''}:${t.subId}` : `${t.kind}:${t.id ?? ''}`;
}

/** Parse a compact CLI target string: `model`, `element:guard`, `element:leads:field:ownerId`, `tour:review:write-path`. */
export function parseCommentTarget(raw: string): CommentTarget | { error: string } {
	const s = raw.trim();
	if (!s) return { error: 'target cannot be empty' };
	if (s === 'model') return { kind: 'model' };
	const first = s.indexOf(':');
	if (first < 0) return { error: `expected "<kind>:<id>[:<subId>]" or "model", got "${raw}"` };
	const kind = s.slice(0, first);
	if (!KIND_SET.has(kind) || kind === 'model') {
		return { error: `unknown target kind "${kind}" (expected one of: ${COMMENT_TARGET_KINDS.join(', ')})` };
	}
	const rest = s.slice(first + 1);
	if (!rest) return { error: `target kind "${kind}" requires an id` };
	const second = rest.indexOf(':');
	if (second < 0) return { kind: kind as CommentTargetKind, id: rest };
	const id = rest.slice(0, second);
	const subId = rest.slice(second + 1);
	if (!id || !subId) return { error: `malformed target "${raw}"` };
	return { kind: kind as CommentTargetKind, id, subId };
}

export interface ResolvedCommentTarget {
	exists: boolean;
	kind: CommentTargetKind;
	label: string;
	summary?: string;
	/** Viewer navigation hint. */
	tab?: 'view' | 'sequence' | 'plan';
	viewId?: string;
	sequenceId?: string;
	selectId?: string;
	tourId?: string;
	tourStepId?: string;
}

const firstViewForElement = (model: Model, id: string): string | undefined => {
	const el = model.elements.find((e) => e.id === id);
	if (el?.views?.length) return el.views[0];
	const byInclude = model.views.find((v) => v.include?.includes(id));
	return byInclude?.id ?? model.views[0]?.id;
};

/** Resolve a comment target against the current model for validation, CLI context, and viewer navigation. */
export function resolveCommentTarget(model: Model, target: CommentTarget): ResolvedCommentTarget {
	const { kind, id, subId } = target;
	if (kind === 'model') {
		return { exists: true, kind, label: model.title, summary: model.summary, tab: 'view', viewId: model.views[0]?.id };
	}
	if (!id) return { exists: false, kind, label: `${kind}:(missing id)` };

	switch (kind) {
		case 'requirement': {
			const r = (model.requirements ?? []).find((x) => x.id === id);
			return r
				? { exists: true, kind, label: `${r.id}: ${r.title}`, summary: typeof r.details === 'string' ? r.details : r.details?.join(' '), tab: 'view', viewId: model.views[0]?.id }
				: { exists: false, kind, label: `requirement ${id}` };
		}
		case 'scenario': {
			const s = (model.scenarios ?? []).find((x) => x.id === id);
			return s
				? { exists: true, kind, label: `${s.id}: ${s.title}`, tab: 'view', viewId: model.views[0]?.id }
				: { exists: false, kind, label: `scenario ${id}` };
		}
		case 'view': {
			const v = model.views.find((x) => x.id === id);
			return v
				? { exists: true, kind, label: v.title, summary: v.subtitle, tab: 'view', viewId: v.id }
				: { exists: false, kind, label: `view ${id}` };
		}
		case 'element': {
			const e = model.elements.find((x) => x.id === id);
			if (!e) return { exists: false, kind, label: `element ${id}` };
			const viewId = firstViewForElement(model, e.id);
			if (!subId) return { exists: true, kind, label: e.title, summary: e.subtitle, tab: 'view', viewId, selectId: e.id };
			if (subId.startsWith('field:')) {
				const fid = subId.slice(6);
				const f = (e.fields ?? []).find((x) => x.id === fid);
				return f
					? { exists: true, kind, label: `${e.title} · field ${f.title ?? f.id}`, tab: 'view', viewId, selectId: e.id }
					: { exists: false, kind, label: `${e.title} · field ${fid}` };
			}
			if (subId.startsWith('part:')) {
				const pid = subId.slice(5);
				const p = (e.parts ?? []).find((x) => (x.id ?? x.title) === pid);
				return p
					? { exists: true, kind, label: `${e.title} · part ${p.title}`, tab: 'view', viewId, selectId: e.id }
					: { exists: false, kind, label: `${e.title} · part ${pid}` };
			}
			if (subId.startsWith('tie:')) {
				const tid = subId.slice(4);
				const t = (e.ties ?? []).find((x) => (x.id ?? [...x.fields].sort().join('~')) === tid);
				return t
					? { exists: true, kind, label: `${e.title} · tie ${t.label ?? t.fields.join(' ↔ ')}`, tab: 'view', viewId, selectId: e.id }
					: { exists: false, kind, label: `${e.title} · tie ${tid}` };
			}
			return { exists: true, kind, label: `${e.title} · ${subId}`, tab: 'view', viewId, selectId: e.id };
		}
		case 'relationship': {
			const r = (model.relationships ?? []).find((x) => x.id === id);
			if (!r) return { exists: false, kind, label: `relationship ${id}` };
			const viewId = r.views?.[0] ?? firstViewForElement(model, r.from);
			return { exists: true, kind, label: r.label ?? `${r.from} → ${r.to}`, summary: `${r.kind} (${r.from} → ${r.to})`, tab: 'view', viewId, selectId: r.id };
		}
		case 'contract': {
			const c = (model.contracts ?? []).find((x) => x.id === id);
			if (!c) return { exists: false, kind, label: `contract ${id}` };
			const rel = (model.relationships ?? []).find((r) => r.contract === c.id);
			const viewId = rel ? (rel.views?.[0] ?? firstViewForElement(model, rel.from)) : model.views[0]?.id;
			if (!subId) return { exists: true, kind, label: c.title ?? c.id, tab: 'view', viewId, selectId: rel?.id };
			const clause = c.clauses[subId];
			return clause !== undefined
				? { exists: true, kind, label: `${c.title ?? c.id} · ${subId}`, summary: clause, tab: 'view', viewId, selectId: rel?.id }
				: { exists: false, kind, label: `${c.title ?? c.id} · ${subId}` };
		}
		case 'sequence': {
			const seq = (model.sequences ?? []).find((x) => x.id === id);
			if (!seq) return { exists: false, kind, label: `sequence ${id}` };
			if (!subId) return { exists: true, kind, label: seq.title, summary: seq.subtitle, tab: 'sequence', sequenceId: seq.id };
			let foundLabel: string | undefined;
			let msgIndex = 0;
			walkSequenceItems(seq.steps, (item) => {
				if (!isSequenceMessage(item)) {
					if (item.id && item.id === subId) foundLabel = item.type === 'note' ? item.text : item.label;
					return;
				}
				msgIndex++;
				const key = item.id ?? `m${msgIndex}`;
				if (key === subId || String(msgIndex) === subId) {
					foundLabel = item.label ?? item.relationship ?? `step ${msgIndex}`;
				}
			});
			return foundLabel !== undefined
				? { exists: true, kind, label: `${seq.title} · ${foundLabel}`, tab: 'sequence', sequenceId: seq.id, selectId: subId }
				: { exists: false, kind, label: `${seq.title} · ${subId}` };
		}
		case 'tour': {
			const t = (model.tours ?? []).find((x) => x.id === id);
			if (!t) {
				if (id === 'plan' && model.plan?.steps?.length) {
					if (!subId) return { exists: true, kind, label: 'Implementation plan', tab: 'view', tourId: 'plan' };
					if (subId === 'overview') {
						return { exists: true, kind, label: 'Implementation plan · Plan overview', tab: 'view', tourId: 'plan', tourStepId: 'overview' };
					}
					if (subId === 'ship') {
						return { exists: true, kind, label: 'Implementation plan · Ship & verify', tab: 'view', tourId: 'plan', tourStepId: 'ship' };
					}
					const ps = model.plan.steps.find((s) => s.id === subId);
					if (ps) {
						return {
							exists: true,
							kind,
							label: `Implementation plan · ${ps.id}: ${ps.title}`,
							summary: ps.summary,
							tab: 'view',
							tourId: 'plan',
							tourStepId: ps.id
						};
					}
					return { exists: false, kind, label: `Implementation plan · ${subId}` };
				}
				return { exists: false, kind, label: `tour ${id}` };
			}
			if (!subId) return { exists: true, kind, label: t.title, tab: 'view', tourId: t.id };
			if (subId === 'requirements' && model.requirements?.length) {
				return { exists: true, kind, label: `${t.title} · Requirements`, tab: 'view', tourId: t.id, tourStepId: subId };
			}
			const step = t.steps.find((s) => s.id === subId);
			return step
				? { exists: true, kind, label: `${t.title} · ${step.title}`, summary: step.body, tab: 'view', viewId: step.view, tourId: t.id, tourStepId: step.id }
				: { exists: false, kind, label: `${t.title} · ${subId}` };
		}
		case 'planStep': {
			const s = (model.plan?.steps ?? []).find((x) => x.id === id);
			return s
				? { exists: true, kind, label: `${s.id}: ${s.title}`, summary: s.summary, tab: 'plan', selectId: s.id }
				: { exists: false, kind, label: `plan step ${id}` };
		}
		case 'test': {
			const t = (model.plan?.tests ?? []).find((x) => x.id === id);
			return t
				? { exists: true, kind, label: `${t.id}: ${t.title}`, summary: t.spec, tab: 'plan', selectId: t.id }
				: { exists: false, kind, label: `test ${id}` };
		}
		case 'artifact': {
			const a = (model.plan?.artifacts ?? []).find((x) => x.id === id);
			return a
				? { exists: true, kind, label: a.path, summary: a.summary, tab: 'plan', selectId: a.id }
				: { exists: false, kind, label: `artifact ${id}` };
		}
		case 'gate': {
			const g = (model.plan?.gates ?? []).find((x) => x.id === id);
			return g
				? { exists: true, kind, label: g.label, summary: g.command, tab: 'plan', selectId: g.id }
				: { exists: false, kind, label: `gate ${id}` };
		}
		case 'note': {
			const n = (model.notes ?? []).find((x, i) => (x.id ?? `note:${i + 1}`) === id);
			return n
				? { exists: true, kind, label: n.title ?? n.text.slice(0, 48), summary: n.text, tab: 'view', viewId: n.views?.[0] ?? model.views[0]?.id }
				: { exists: false, kind, label: `note ${id}` };
		}
	}
}

/**
 * Validate `model.comments[]`.
 * Open comments never fail strict validation on their own, except when malformed (duplicate id,
 * empty body) or pointing to a nonexistent target (`orphaned-comment` warning). Resolved comments
 * whose target was removed are allowed so review history survives refactoring.
 */
export function validateComments(model: Model): Diagnostic[] {
	const comments = model.comments ?? [];
	if (!comments.length) return [];
	const out: Diagnostic[] = [];
	const ids = new Set<string>();

	for (const c of comments) {
		const at = `comment:${c.id}`;
		if (ids.has(c.id)) out.push({ severity: 'error', code: 'duplicate-id', message: `comment id "${c.id}" is not unique`, at });
		ids.add(c.id);
		if (!c.body.trim()) out.push({ severity: 'error', code: 'empty-comment', message: `comment "${c.id}" has an empty body`, at });
		if (c.target.kind !== 'model' && !c.target.id) {
			out.push({ severity: 'error', code: 'missing-comment-target', message: `comment "${c.id}" targets "${c.target.kind}" without an id`, at });
			continue;
		}
		for (const r of c.replies ?? []) {
			if (!r.body.trim()) out.push({ severity: 'error', code: 'empty-comment', message: `comment "${c.id}" has a reply with an empty body`, at });
		}
		if (c.status === 'open') {
			const resolved = resolveCommentTarget(model, c.target);
			if (!resolved.exists) {
				out.push({
					severity: 'warning',
					code: 'orphaned-comment',
					message: `open comment "${c.id}" points at missing target "${commentTargetKey(c.target)}"`,
					at
				});
			}
		}
	}
	return out;
}

export const openComments = (comments: Comment[] | undefined): Comment[] => (comments ?? []).filter((c) => c.status === 'open');
export const resolvedComments = (comments: Comment[] | undefined): Comment[] => (comments ?? []).filter((c) => c.status === 'resolved');

export function commentsForTarget(comments: Comment[] | undefined, target: CommentTarget): Comment[] {
	const key = commentTargetKey(target);
	return (comments ?? []).filter((c) => commentTargetKey(c.target) === key);
}

/** Count open comments per target key (plus parent key without subId so element badges include member comments). */
export function openCommentCounts(comments: Comment[] | undefined): Map<string, number> {
	const out = new Map<string, number>();
	for (const c of comments ?? []) {
		if (c.status !== 'open') continue;
		const full = commentTargetKey(c.target);
		out.set(full, (out.get(full) ?? 0) + 1);
		if (c.target.subId && c.target.id) {
			const parent = `${c.target.kind}:${c.target.id}`;
			out.set(parent, (out.get(parent) ?? 0) + 1);
		}
	}
	return out;
}

/** Generate the next short sequential comment id (`c1`, `c2`, …). */
export function nextCommentId(comments: Comment[] | undefined): string {
	let max = 0;
	for (const c of comments ?? []) {
		const m = /^c(\d+)$/.exec(c.id);
		if (m) max = Math.max(max, Number(m[1]));
	}
	return `c${max + 1}`;
}

export function addComment(
	comments: Comment[] | undefined,
	input: { target: CommentTarget; targetLabel?: string; body: string; author?: string; now?: string }
): { comments: Comment[]; created: Comment } {
	const list = [...(comments ?? [])];
	const created: Comment = {
		id: nextCommentId(list),
		target: input.target,
		...(input.targetLabel ? { targetLabel: input.targetLabel } : {}),
		status: 'open',
		body: input.body.trim(),
		...(input.author ? { author: input.author } : {}),
		createdAt: input.now ?? new Date().toISOString()
	};
	list.push(created);
	return { comments: list, created };
}

export function editComment(comments: Comment[] | undefined, id: string, body: string): Comment[] {
	const trimmed = body.trim();
	if (!trimmed) return [...(comments ?? [])];
	return (comments ?? []).map((c) => (c.id === id ? { ...c, body: trimmed } : c));
}

export function replyToComment(
	comments: Comment[] | undefined,
	id: string,
	input: { body: string; author?: string; now?: string }
): Comment[] {
	return (comments ?? []).map((c) => {
		if (c.id !== id) return c;
		const reply: CommentReply = {
			...(input.author ? { author: input.author } : {}),
			createdAt: input.now ?? new Date().toISOString(),
			body: input.body.trim()
		};
		return { ...c, replies: [...(c.replies ?? []), reply] };
	});
}

export function resolveComment(
	comments: Comment[] | undefined,
	id: string,
	input: { resolution?: string; by?: string; now?: string } = {}
): Comment[] {
	return (comments ?? []).map((c) => {
		if (c.id !== id) return c;
		return {
			...c,
			status: 'resolved' as const,
			resolvedAt: input.now ?? new Date().toISOString(),
			...(input.by ? { resolvedBy: input.by } : {}),
			...(input.resolution?.trim() ? { resolution: input.resolution.trim() } : {})
		};
	});
}

export function reopenComment(comments: Comment[] | undefined, id: string): Comment[] {
	return (comments ?? []).map((c) => {
		if (c.id !== id) return c;
		const next: Comment = { ...c, status: 'open' };
		delete next.resolvedAt;
		delete next.resolvedBy;
		delete next.resolution;
		return next;
	});
}

export function deleteComment(comments: Comment[] | undefined, id: string): Comment[] {
	return (comments ?? []).filter((c) => c.id !== id);
}

export type CommentOp =
	| { type: 'add'; localId?: string; target: CommentTarget; targetLabel?: string; body: string; author?: string; now?: string }
	| { type: 'edit'; id: string; body: string }
	| { type: 'reply'; id: string; body: string; author?: string; now?: string }
	| { type: 'resolve'; id: string; resolution?: string; by?: string; now?: string }
	| { type: 'reopen'; id: string }
	| { type: 'delete'; id: string };

export function isCommentOp(value: unknown): value is CommentOp {
	if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
	const v = value as Record<string, unknown>;
	switch (v.type) {
		case 'add': {
			if (typeof v.body !== 'string' || !v.body.trim()) return false;
			if (!v.target || typeof v.target !== 'object' || Array.isArray(v.target)) return false;
			const t = v.target as Record<string, unknown>;
			if (typeof t.kind !== 'string' || !(COMMENT_TARGET_KINDS as readonly string[]).includes(t.kind)) return false;
			if (t.id !== undefined && typeof t.id !== 'string') return false;
			if (t.subId !== undefined && typeof t.subId !== 'string') return false;
			if (v.localId !== undefined && typeof v.localId !== 'string') return false;
			if (v.targetLabel !== undefined && typeof v.targetLabel !== 'string') return false;
			if (v.author !== undefined && typeof v.author !== 'string') return false;
			if (v.now !== undefined && typeof v.now !== 'string') return false;
			return true;
		}
		case 'edit':
			return typeof v.id === 'string' && v.id.length > 0 && typeof v.body === 'string' && v.body.trim().length > 0;
		case 'reply':
			return (
				typeof v.id === 'string' &&
				v.id.length > 0 &&
				typeof v.body === 'string' &&
				v.body.trim().length > 0 &&
				(v.author === undefined || typeof v.author === 'string') &&
				(v.now === undefined || typeof v.now === 'string')
			);
		case 'resolve':
			return (
				typeof v.id === 'string' &&
				v.id.length > 0 &&
				(v.resolution === undefined || typeof v.resolution === 'string') &&
				(v.by === undefined || typeof v.by === 'string') &&
				(v.now === undefined || typeof v.now === 'string')
			);
		case 'reopen':
		case 'delete':
			return typeof v.id === 'string' && v.id.length > 0;
		default:
			return false;
	}
}

export function applyCommentOp(
	comments: Comment[] | undefined,
	op: CommentOp
): { comments: Comment[]; createdId?: string } {
	switch (op.type) {
		case 'add': {
			const { comments: next, created } = addComment(comments, {
				target: op.target,
				targetLabel: op.targetLabel,
				body: op.body,
				author: op.author,
				now: op.now
			});
			return { comments: next, createdId: created.id };
		}
		case 'edit':
			return { comments: editComment(comments, op.id, op.body) };
		case 'reply':
			return { comments: replyToComment(comments, op.id, { body: op.body, author: op.author, now: op.now }) };
		case 'resolve':
			return { comments: resolveComment(comments, op.id, { resolution: op.resolution, by: op.by, now: op.now }) };
		case 'reopen':
			return { comments: reopenComment(comments, op.id) };
		case 'delete':
			return { comments: deleteComment(comments, op.id) };
	}
}

export function remapCommentOpIds(ops: CommentOp[], idMap: Record<string, string>): CommentOp[] {
	if (!Object.keys(idMap).length) return ops;
	return ops.map((op) => {
		if (op.type === 'add') return op;
		const mapped = idMap[op.id];
		return mapped && mapped !== op.id ? { ...op, id: mapped } : op;
	});
}

/**
 * Apply an ordered batch of comment operations against the latest comments array.
 * If an `add` op carried an optimistic `localId` and receives a different server id
 * (because another tab wrote a comment first), subsequent ops referencing `localId`
 * are transparently remapped to the new server id.
 */
export function applyCommentOps(
	comments: Comment[] | undefined,
	ops: CommentOp[]
): { comments: Comment[]; idMap: Record<string, string> } {
	let list = [...(comments ?? [])];
	const idMap: Record<string, string> = {};
	for (const rawOp of ops) {
		const op: CommentOp =
			rawOp.type !== 'add' && idMap[rawOp.id] ? { ...rawOp, id: idMap[rawOp.id] } : rawOp;
		const res = applyCommentOp(list, op);
		list = res.comments;
		if (op.type === 'add' && op.localId && res.createdId && op.localId !== res.createdId) {
			idMap[op.localId] = res.createdId;
		}
	}
	return { comments: list, idMap };
}

/**
 * Append a comment op to an offline/pending queue. Ops before `lockedPrefix` are already
 * in flight to the server and are never mutated; editable/deletable pending `add` ops after
 * `lockedPrefix` are folded cleanly so deleting an unsaved comment leaves nothing queued.
 */
export function enqueueCommentOp(queue: CommentOp[], op: CommentOp, lockedPrefix = 0): CommentOp[] {
	const locked = queue.slice(0, lockedPrefix);
	const tail = queue.slice(lockedPrefix);
	if (op.type === 'edit') {
		const idx = tail.findIndex((q) => q.type === 'add' && q.localId === op.id);
		if (idx >= 0) {
			const target = tail[idx] as Extract<CommentOp, { type: 'add' }>;
			const nextTail = [...tail];
			nextTail[idx] = { ...target, body: op.body.trim() };
			return [...locked, ...nextTail];
		}
	}
	if (op.type === 'delete') {
		const hasPendingAdd = tail.some((q) => q.type === 'add' && q.localId === op.id);
		if (hasPendingAdd) {
			const nextTail = tail.filter((q) => (q.type === 'add' ? q.localId !== op.id : q.id !== op.id));
			return [...locked, ...nextTail];
		}
	}
	return [...locked, ...tail, op];
}

/** Format comments with resolved target context as clean Markdown (for CLI review or pasting to an AI). */
export function formatCommentsMarkdown(model: Model, comments: Comment[]): string {
	if (!comments.length) return '_No matching comments._\n';
	const lines: string[] = [];
	lines.push(`# Review Comments — ${model.title}`);
	lines.push('');
	for (const c of comments) {
		const res = resolveCommentTarget(model, c.target);
		const targetKey = commentTargetKey(c.target);
		const label = res.exists ? res.label : (c.targetLabel ?? res.label);
		const meta = [c.status.toUpperCase(), c.author && `by ${c.author}`, c.createdAt].filter(Boolean).join(' · ');
		lines.push(`## ${c.id} · \`${targetKey}\` — ${label}`);
		lines.push(`_${meta}_${!res.exists ? ' · **(target no longer in model)**' : ''}`);
		if (res.exists && res.summary) lines.push(`> Context: ${res.summary}`);
		lines.push('');
		lines.push(c.body);
		if (c.replies?.length) {
			lines.push('');
			for (const r of c.replies) {
				const who = r.author ?? 'reply';
				lines.push(`- **${who}**${r.createdAt ? ` (${r.createdAt})` : ''}: ${r.body}`);
			}
		}
		if (c.status === 'resolved' && c.resolution) {
			lines.push('');
			lines.push(`**Resolution:** ${c.resolution}`);
		}
		lines.push('');
	}
	return lines.join('\n').trimEnd() + '\n';
}
