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
			if (!t) return { exists: false, kind, label: `tour ${id}` };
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
