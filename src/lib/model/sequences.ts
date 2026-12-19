import type {
	Element,
	Model,
	Profile,
	Relationship,
	Sequence,
	SequenceBlock,
	SequenceItem,
	SequenceMessage,
	SequenceNote,
	SequenceParticipantRef,
	Severity
} from './types.js';
import { elementAncestors, resolveCollapseSpec } from './collapse.js';

/**
 * Sequence diagram helpers and semantic validation.
 *
 * Messages may link to `model.relationships[]` via `relationship` so endpoints, enforcement,
 * contract and change state stay canonical. Unlinked cross-element, non-return messages trigger
 * a lint warning (`unlinked-sequence-message`).
 */

export interface SequenceDiagnostic {
	severity: 'error' | 'warning';
	code: string;
	message: string;
	at?: string;
}

export const isSequenceBlock = (item: SequenceItem): item is SequenceBlock =>
	item.type === 'alt' || item.type === 'opt' || item.type === 'loop' || item.type === 'par';

export const isSequenceNote = (item: SequenceItem): item is SequenceNote => item.type === 'note';

export const isSequenceMessage = (item: SequenceItem): item is SequenceMessage =>
	!isSequenceBlock(item) && !isSequenceNote(item);

export function participantId(p: SequenceParticipantRef): string {
	return typeof p === 'string' ? p : p.element;
}

export function participantLabel(p: SequenceParticipantRef, elements: Map<string, Element>): string {
	if (typeof p !== 'string' && p.label) return p.label;
	const id = participantId(p);
	return elements.get(id)?.title ?? id;
}

export interface ResolvedMessage {
	from: string;
	to: string;
	style: 'call' | 'async' | 'return';
	rel?: Relationship;
	label: string;
	data?: string;
	enforcement?: string;
	contract?: string;
	change?: string;
	kind?: string;
}

/**
 * Resolve a message's effective endpoints, style, label, enforcement, contract and change,
 * inheriting from the linked relationship when present. A `return` message flips `from`/`to`.
 */
export function resolveMessage(
	msg: SequenceMessage,
	rels: Map<string, Relationship>,
	profile: Profile
): ResolvedMessage | undefined {
	const style = msg.style ?? 'call';
	const rel = msg.relationship ? rels.get(msg.relationship) : undefined;
	const from = msg.from ?? (rel ? (style === 'return' ? rel.to : rel.from) : undefined);
	const to = msg.to ?? (rel ? (style === 'return' ? rel.from : rel.to) : undefined);
	if (!from || !to) return undefined;
	const kindDef = rel ? profile.relationshipKinds[rel.kind] : undefined;
	const fallbackLabel = style === 'return' ? 'returns' : rel?.label ?? kindDef?.label ?? rel?.kind ?? '';
	return {
		from,
		to,
		style,
		rel,
		label: msg.label ?? fallbackLabel,
		data: msg.data,
		enforcement: msg.enforcement ?? (style === 'return' ? undefined : rel?.enforcement),
		contract: msg.contract ?? rel?.contract,
		change: msg.change ?? rel?.change,
		kind: rel?.kind
	};
}

/** Walk every item in a sequence tree, depth-first. */
export function walkSequenceItems(items: SequenceItem[], visit: (item: SequenceItem) => void): void {
	for (const item of items) {
		visit(item);
		if (isSequenceBlock(item)) {
			walkSequenceItems(item.steps, visit);
			for (const br of item.branches ?? []) walkSequenceItems(br.steps, visit);
		}
	}
}

/**
 * Ordered list of participant element ids for a sequence.
 * Uses explicit `sequence.participants` first, then appends any additional participants referenced
 * by messages or notes in order of first appearance.
 */
export function resolveParticipants(
	sequence: Sequence,
	model: Model,
	profile: Profile
): { id: string; label: string; el: Element }[] {
	const elements = new Map(model.elements.map((e) => [e.id, e]));
	const rels = new Map((model.relationships ?? []).map((r) => [r.id, r]));
	const out: { id: string; label: string; el: Element }[] = [];
	const seen = new Set<string>();
	const add = (id: string, customLabel?: string) => {
		if (seen.has(id)) return;
		const el = elements.get(id);
		if (!el) return;
		seen.add(id);
		out.push({ id, label: customLabel ?? el.title, el });
	};
	for (const p of sequence.participants ?? []) {
		add(participantId(p), typeof p === 'string' ? undefined : p.label);
	}
	walkSequenceItems(sequence.steps, (item) => {
		if (isSequenceMessage(item)) {
			const r = resolveMessage(item, rels, profile);
			if (r) {
				add(r.from);
				add(r.to);
			}
		} else if (isSequenceNote(item) && item.on) {
			for (const id of Array.isArray(item.on) ? item.on : [item.on]) add(id);
		}
	});
	return out;
}

/** Default C4 view id to animate a sequence onto: `sequence.view`, else first engineering view, else first view. */
export function sequenceTargetView(model: Model, sequence: Sequence): string | undefined {
	if (sequence.view && model.views.some((v) => v.id === sequence.view)) return sequence.view;
	return model.views.find((v) => v.kind === 'engineering')?.id ?? model.views[0]?.id;
}

/** Container element ids that are strict ancestors of at least one participant in `sequence`. */
export function collapsibleSequenceContainers(
	model: Model,
	profile: Profile,
	sequence: Sequence
): Set<string> {
	const byId = new Map(model.elements.map((e) => [e.id, e]));
	const participants = resolveParticipants(sequence, model, profile);
	const out = new Set<string>();
	for (const p of participants) {
		for (const anc of elementAncestors(p.id, byId)) {
			const ancEl = byId.get(anc);
			if (ancEl && profile.elementKinds[ancEl.kind]?.role !== 'library') out.add(anc);
		}
	}
	return out;
}

/** Default collapsed container ids for a sequence diagram. */
export function resolveSequenceCollapsed(
	model: Model,
	profile: Profile,
	sequence: Sequence,
	collapsible?: ReadonlySet<string>
): Set<string> {
	const c = collapsible ?? collapsibleSequenceContainers(model, profile, sequence);
	const byId = new Map(model.elements.map((e) => [e.id, e]));
	return resolveCollapseSpec(sequence.collapsed, sequence.expanded, c, byId);
}

/** Validate all sequences in a model: references, consistency with linked relationships, and lint rules. */
export function validateSequences(model: Model, profile: Profile): SequenceDiagnostic[] {
	const sequences = model.sequences ?? [];
	if (!sequences.length) return [];
	const out: SequenceDiagnostic[] = [];
	const rules = profile.rules ?? {};
	const err = (code: string, message: string, at: string) => out.push({ severity: 'error', code, message, at });
	const lint = (rule: Severity | undefined, code: string, message: string, at: string) => {
		if (rule === 'off') return;
		out.push({ severity: rule === 'error' ? 'error' : 'warning', code, message, at });
	};

	const elements = new Map(model.elements.map((e) => [e.id, e]));
	const rels = new Map((model.relationships ?? []).map((r) => [r.id, r]));
	const contracts = new Set((model.contracts ?? []).map((c) => c.id));
	const viewIds = new Set(model.views.map((v) => v.id));
	const isLibrary = (id: string) => {
		const el = elements.get(id);
		return !!el && profile.elementKinds[el.kind]?.role === 'library';
	};

	const seqIds = new Set<string>();
	const checkElementRef = (id: string, what: string, at: string) => {
		if (!elements.has(id)) err('unknown-ref', `${what} "${id}" does not exist`, at);
		else if (isLibrary(id)) err('library-endpoint', `${what} "${id}" is a library; libraries cannot be sequence participants`, at);
	};

	for (const seq of sequences) {
		const sat = `sequence:${seq.id}`;
		if (seqIds.has(seq.id)) err('duplicate-id', `sequence id "${seq.id}" is not unique`, sat);
		seqIds.add(seq.id);
		if (seq.view && !viewIds.has(seq.view)) err('unknown-view', `view "${seq.view}" does not exist`, sat);

		const tMax = rules.titleMaxChars ?? 40;
		const sMax = rules.subtitleMaxChars ?? 64;
		const lMax = rules.labelMaxChars ?? 40;
		if (seq.title.includes('\n') || seq.subtitle?.includes('\n'))
			lint(rules.textBudget, 'text-budget', `sequence title/subtitle has line breaks`, sat);
		if (seq.subtitle && seq.subtitle.length > sMax)
			lint(rules.textBudget, 'text-budget', `sequence subtitle is ${seq.subtitle.length} chars (budget ${sMax})`, sat);
		if (seq.title.length > tMax + 20)
			lint(rules.textBudget, 'text-budget', `sequence title is ${seq.title.length} chars (keep titles concise)`, sat);

		const seenParticipants = new Set<string>();
		for (const p of seq.participants ?? []) {
			const id = participantId(p);
			checkElementRef(id, 'participant', sat);
			if (seenParticipants.has(id)) err('duplicate-id', `participant "${id}" is listed more than once`, sat);
			seenParticipants.add(id);
		}

		const itemIds = new Set<string>();
		const checkItems = (items: SequenceItem[], path: string) => {
			items.forEach((item, i) => {
				const at = item.id ? `${sat}/${item.id}` : `${path}[${i}]`;
				if (item.id) {
					if (itemIds.has(item.id)) err('duplicate-id', `step id "${item.id}" is not unique in sequence "${seq.id}"`, at);
					itemIds.add(item.id);
				}

				if (isSequenceBlock(item)) {
					if ((item.type === 'opt' || item.type === 'loop') && item.branches?.length) {
						err('invalid-sequence-block', `"${item.type}" block cannot have additional branches (only "alt" and "par" take branches)`, at);
					}
					checkItems(item.steps, `${at}.steps`);
					(item.branches ?? []).forEach((br, bi) => checkItems(br.steps, `${at}.branches[${bi}]`));
					return;
				}

				if (isSequenceNote(item)) {
					if (item.on) {
						const targets = Array.isArray(item.on) ? item.on : [item.on];
						for (const tid of targets) checkElementRef(tid, 'note target', at);
					}
					return;
				}

				// SequenceMessage
				const style = item.style ?? 'call';
				const rel = item.relationship ? rels.get(item.relationship) : undefined;
				if (item.relationship && !rel) {
					err('unknown-ref', `relationship "${item.relationship}" does not exist`, at);
				}
				if (item.from) checkElementRef(item.from, 'from', at);
				if (item.to) checkElementRef(item.to, 'to', at);
				if (!item.relationship && (!item.from || !item.to)) {
					err('incomplete-sequence-message', `sequence message must specify either "relationship" or both "from" and "to"`, at);
				}
				if (rel) {
					const expectedFrom = style === 'return' ? rel.to : rel.from;
					const expectedTo = style === 'return' ? rel.from : rel.to;
					if (item.from && item.from !== expectedFrom) {
						err('sequence-relationship-mismatch', `from "${item.from}" does not match linked relationship "${rel.id}" (expected "${expectedFrom}")`, at);
					}
					if (item.to && item.to !== expectedTo) {
						err('sequence-relationship-mismatch', `to "${item.to}" does not match linked relationship "${rel.id}" (expected "${expectedTo}")`, at);
					}
				}
				if (item.enforcement !== undefined && !profile.enforcement[item.enforcement]) {
					err('unknown-enforcement', `enforcement "${item.enforcement}" is not in the profile`, at);
				}
				if (item.change !== undefined && !profile.changeStates[item.change]) {
					err('unknown-change-state', `change state "${item.change}" is not in the profile`, at);
				}
				if (item.contract !== undefined && !contracts.has(item.contract)) {
					err('unknown-contract', `contract "${item.contract}" does not exist`, at);
				}
				if (item.label) {
					if (item.label.length > lMax)
						lint(rules.textBudget, 'text-budget', `message label is ${item.label.length} chars (budget ${lMax}); move extra detail to "data" or "details"`, at);
					if (item.label.includes('\n'))
						lint(rules.textBudget, 'text-budget', `message label has line breaks; keep it to one short line`, at);
				}

				// Consistency lint: warn when a cross-element, non-return message has no linked relationship.
				const from = item.from ?? (rel ? (style === 'return' ? rel.to : rel.from) : undefined);
				const to = item.to ?? (rel ? (style === 'return' ? rel.from : rel.to) : undefined);
				if (!item.relationship && style !== 'return' && from && to && from !== to && elements.has(from) && elements.has(to)) {
					lint(
						rules.unlinkedSequenceMessage,
						'unlinked-sequence-message',
						`message ${from} → ${to} does not link to a model relationship (add "relationship" to keep structure and flow in sync)`,
						at
					);
				}
			});
		};
		checkItems(seq.steps, `${sat}.steps`);

		const seqCollapsible = collapsibleSequenceContainers(model, profile, seq);
		const checkSeqCollapse = (ref: string, field: 'collapsed' | 'expanded') => {
			if (!elements.has(ref)) {
				err('unknown-ref', `sequence "${seq.id}" ${field} references unknown element "${ref}"`, sat);
			} else if (!seqCollapsible.has(ref)) {
				lint('warning', 'collapse-not-collapsible', `sequence "${seq.id}" ${field} lists "${ref}", which has no child participants in this sequence`, sat);
			}
		};
		if (Array.isArray(seq.collapsed)) for (const ref of seq.collapsed) checkSeqCollapse(ref, 'collapsed');
		for (const ref of seq.expanded ?? []) checkSeqCollapse(ref, 'expanded');
	}

	return out;
}
