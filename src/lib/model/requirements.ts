import { PLAN_TOUR_ID, planTour } from './plan-tour.js';
import type { Model, Profile, Requirement, RequirementKind, RequirementPersistence, Tour, TourStep } from './types.js';

/**
 * Requirements: the basis of the design, reviewed before it (DECISIONS 82–87).
 *
 * A model lists what the design was asked to do and the decisions it was handed, distinguishing
 * ephemeral plan framing (`persistence: "plan"`, default) from canonical durable requirements
 * (`persistence: "durable"`, referenced unchanged or proposed as new/modified/removed edits to the
 * repository's canonical requirements store).
 */

/** The id of the generated first step. Authors cannot use it in a model that has requirements. */
export const REQUIREMENTS_STEP_ID = 'requirements';

export const REQUIREMENT_KINDS: Record<RequirementKind, { label: string; plural: string }> = {
	requirement: { label: 'Requirement', plural: 'Requirements' },
	constraint: { label: 'Constraint', plural: 'Constraints (decisions given to the design)' },
	'out-of-scope': { label: 'Out of scope', plural: 'Out of scope' },
	assumption: { label: 'Assumption', plural: 'Assumptions' }
};

/** Kinds in the order they are listed. */
export const REQUIREMENT_KIND_ORDER: RequirementKind[] = ['requirement', 'constraint', 'out-of-scope', 'assumption'];

export const requirementKind = (r: Pick<Requirement, 'kind'>): RequirementKind => r.kind ?? 'requirement';
export const isDerived = (r: Pick<Requirement, 'origin'>): boolean => r.origin === 'derived';
export const requirementPersistence = (r: Pick<Requirement, 'persistence'>): RequirementPersistence => r.persistence ?? 'plan';
export const isDurable = (r: Pick<Requirement, 'persistence'>): boolean => requirementPersistence(r) === 'durable';

export type RequirementChangeStyle = 'new' | 'modified' | 'reused' | 'removed';

/** Resolve a requirement's change style through the profile (falls back to built-in names). */
export function requirementChangeStyle(r: Pick<Requirement, 'change'>, profile?: Pick<Profile, 'changeStates'>): RequirementChangeStyle | undefined {
	if (!r.change) return undefined;
	const fromProfile = profile?.changeStates?.[r.change]?.style;
	if (fromProfile) return fromProfile;
	if (r.change === 'new' || r.change === 'modified' || r.change === 'reused' || r.change === 'removed') return r.change;
	return undefined;
}

/** True when a durable requirement proposes a canonical store mutation (new, modified, or retired/removed). */
export function isDurableMutation(r: Pick<Requirement, 'persistence' | 'change'>, profile?: Pick<Profile, 'changeStates'>): boolean {
	if (!isDurable(r)) return false;
	const st = requirementChangeStyle(r, profile);
	return st === 'new' || st === 'modified' || st === 'removed';
}

export const durableRequirements = (reqs: Requirement[]): Requirement[] => reqs.filter(isDurable);
export const planRequirements = (reqs: Requirement[]): Requirement[] => reqs.filter((r) => !isDurable(r));
export const durableMutations = (reqs: Requirement[], profile?: Pick<Profile, 'changeStates'>): Requirement[] =>
	reqs.filter((r) => isDurableMutation(r, profile));

/** Requirements that a tour step and tests should show being met: active requirements and constraints (never out-of-scope, assumptions, or retired durable requirements). */
export function mustBeAddressed(r: Pick<Requirement, 'kind' | 'persistence' | 'change'>, profile?: Pick<Profile, 'changeStates'>): boolean {
	if (isDurable(r) && requirementChangeStyle(r, profile) === 'removed') return false;
	return ['requirement', 'constraint'].includes(requirementKind(r));
}

/** The model's requirements grouped by kind, in listing order (empty groups left out). */
export function groupRequirements(reqs: Requirement[]): { kind: RequirementKind; label: string; items: Requirement[] }[] {
	return REQUIREMENT_KIND_ORDER.map((kind) => ({ kind, label: REQUIREMENT_KINDS[kind].plural, items: reqs.filter((r) => requirementKind(r) === kind) })).filter(
		(g) => g.items.length
	);
}

export interface ReviewRequirementGroup {
	id: string;
	label: string;
	section: 'durable-changes' | 'durable-existing' | 'plan';
	items: Requirement[];
}

/**
 * Group requirements for reviewer display. When no durable requirements are present, this matches
 * `groupRequirements` (by kind). When durable requirements exist, canonical mutations appear first,
 * followed by existing durable references, followed by plan-scoped framing grouped by kind.
 */
export function groupRequirementsForReview(reqs: Requirement[], profile?: Pick<Profile, 'changeStates'>): ReviewRequirementGroup[] {
	const hasDurable = reqs.some(isDurable);
	if (!hasDurable) {
		return groupRequirements(reqs).map((g) => ({ id: `plan:${g.kind}`, label: g.label, section: 'plan', items: g.items }));
	}
	const out: ReviewRequirementGroup[] = [];
	const mutations = reqs.filter((r) => isDurableMutation(r, profile));
	const existing = reqs.filter((r) => isDurable(r) && !isDurableMutation(r, profile));
	const local = reqs.filter((r) => !isDurable(r));
	if (mutations.length) out.push({ id: 'durable-changes', label: 'Canonical requirement changes (to persist)', section: 'durable-changes', items: mutations });
	if (existing.length) out.push({ id: 'durable-existing', label: 'Existing durable requirements', section: 'durable-existing', items: existing });
	for (const g of groupRequirements(local)) {
		out.push({ id: `plan:${g.kind}`, label: `Plan · ${g.label}`, section: 'plan', items: g.items });
	}
	return out;
}

export const detailLines = (r: Pick<Requirement, 'details'>): string[] => (Array.isArray(r.details) ? r.details : r.details ? [r.details] : []);

export function durableBadgeLabel(r: Pick<Requirement, 'persistence' | 'change'>, profile?: Pick<Profile, 'changeStates'>): string | undefined {
	if (!isDurable(r)) return undefined;
	const st = requirementChangeStyle(r, profile);
	if (st === 'new') return 'durable · new';
	if (st === 'modified') return 'durable · modified';
	if (st === 'removed') return 'durable · retired';
	return 'durable · existing';
}

/** Deduplicated upward parent IDs declared on a requirement (`parent` and/or `parents`). */
export function requirementParents(r: Pick<Requirement, 'parent' | 'parents'>): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const add = (id: string | undefined) => {
		const trimmed = id?.trim();
		if (!trimmed || seen.has(trimmed)) return;
		seen.add(trimmed);
		out.push(trimmed);
	};
	add(r.parent);
	for (const p of r.parents ?? []) add(p);
	return out;
}

/**
 * Resolve all upward trace chains for a requirement ID, starting with `id` and walking parents up to
 * top-level roots (or external parent IDs not in the model). Cycle-safe.
 */
export function requirementAncestry(model: Pick<Model, 'requirements'>, id: string): string[][] {
	const byId = new Map((model.requirements ?? []).map((r) => [r.id, r]));
	if (!byId.has(id)) return [];

	const walk = (cur: string, visited: Set<string>): string[][] => {
		const req = byId.get(cur);
		if (!req) return [[cur]];
		const parents = requirementParents(req).filter((p) => !visited.has(p));
		if (!parents.length) return [[cur]];
		const chains: string[][] = [];
		for (const p of parents) {
			if (!byId.has(p)) {
				chains.push([cur, p]);
				continue;
			}
			const next = new Set(visited);
			next.add(p);
			for (const tail of walk(p, next)) chains.push([cur, ...tail]);
		}
		return chains;
	};

	return walk(id, new Set([id]));
}

/** One requirement as a markdown line: `**R1** title · *Constraint* · *derived: confirm* · source`. */
export function requirementLine(r: Requirement, options: { showKind?: boolean; profile?: Pick<Profile, 'changeStates'> } = {}): string {
	const kind = requirementKind(r);
	const showKind = options.showKind ?? true;
	const badge = durableBadgeLabel(r, options.profile);
	const parents = requirementParents(r);
	const tags = [
		showKind && kind !== 'requirement' ? `*${REQUIREMENT_KINDS[kind].label}*` : '',
		badge ? `*${badge}*` : '',
		r.category ? `category: ${r.category}` : '',
		parents.length ? `${parents.length === 1 ? 'parent' : 'parents'}: ${parents.join(', ')}` : '',
		r.target ? `target: \`${r.target}\`` : '',
		isDerived(r) ? '*derived: confirm*' : '',
		r.source ? `source: ${r.source}` : ''
	].filter(Boolean);
	return `**${r.id}** ${r.title}${tags.length ? ` · ${tags.join(' · ')}` : ''}`;
}

/** The narration of the generated step, without the list itself. */
export function requirementsIntro(reqs: Requirement[], profile?: Pick<Profile, 'changeStates'>): string {
	const parts: string[] = [];
	const derived = reqs.filter(isDerived).length;
	if (derived) {
		parts.push(`**${derived} ${derived === 1 ? 'is' : 'are'} derived**: inferred by the author, not stated by whoever asked for the change. Confirm ${derived === 1 ? 'it' : 'them'}.`);
	}
	const muts = durableMutations(reqs, profile).length;
	if (muts) {
		parts.push(`**${muts} canonical requirement ${muts === 1 ? 'change' : 'changes'}** will be persisted to the repository's requirements store when this plan is implemented.`);
	}
	return parts.join(' ');
}

/** The generated step's narration with the list, grouped by persistence/kind (markdown). */
export function requirementsMarkdown(reqs: Requirement[], profile?: Pick<Profile, 'changeStates'>): string {
	const parts = [requirementsIntro(reqs, profile)].filter(Boolean);
	for (const g of groupRequirementsForReview(reqs, profile)) {
		parts.push(`**${g.label}**\n\n${g.items.map((r) => `- ${requirementLine(r, { showKind: g.section !== 'plan', profile })}`).join('\n')}`);
	}
	return parts.join('\n\n');
}

/**
 * The step docent puts first in a tour: the requirements alone, over the view the tour starts in,
 * with nothing lit or dimmed. Its narration is the intro; viewers draw the list from the model.
 */
export function requirementsStep(model: Pick<Model, 'requirements' | 'views'>, tour: Tour, profile?: Pick<Profile, 'changeStates'>): TourStep {
	return {
		id: REQUIREMENTS_STEP_ID,
		title: 'Requirements',
		body: requirementsIntro(model.requirements ?? [], profile) || undefined,
		view: tour.steps[0]?.view ?? model.views[0]?.id ?? '',
		dimOthers: false,
		generated: 'requirements'
	};
}

/**
 * Whether docent prepends the generated requirements step for an authored tour when `model.requirements`
 * is non-empty: honors explicit `tour.includeRequirementsStep`; otherwise defaults to `true` for the
 * first/single tour and any non-focused tour, and `false` for additional `scope: "focused"` tours.
 */
export function tourIncludesRequirementsStep(tour: Tour, index = 0): boolean {
	if (tour.includeRequirementsStep !== undefined) return tour.includeRequirementsStep;
	return index === 0 || tour.scope !== 'focused';
}

/**
 * The tours as a reviewer walks them: when the model has requirements, each qualifying authored tour
 * starts with the generated requirements step; when the model has `plan.steps`, an auto-generated
 * `plan` tour is appended so design and implementation can be walked separately. Authored tours are
 * never changed in place; validation and design `tour-coverage` read `model.tours`, everything that
 * shows or exports a tour reads this.
 */
export function reviewTours(
	model: Pick<Model, 'requirements' | 'views' | 'tours'> & Partial<Pick<Model, 'elements' | 'relationships' | 'plan'>>,
	profile?: Profile | Pick<Profile, 'changeStates'>
): Tour[] {
	const authored = model.tours ?? [];
	const withReqs = model.requirements?.length
		? authored.map((t, i) =>
				!tourIncludesRequirementsStep(t, i) || t.steps[0]?.generated === 'requirements'
					? t
					: { ...t, steps: [requirementsStep(model, t, profile), ...t.steps] }
			)
		: authored;
	if (!model.plan?.steps?.length || withReqs.some((t) => t.id === PLAN_TOUR_ID)) return withReqs;
	const pt = planTour({ views: model.views, elements: model.elements ?? [], relationships: model.relationships, plan: model.plan }, profile);
	return pt ? [...withReqs, pt] : withReqs;
}

/** The requirements a step shows being met, in the order it names them. */
export function stepRequirements(model: Pick<Model, 'requirements'>, step: Pick<TourStep, 'requirements'>): Requirement[] {
	const byId = new Map((model.requirements ?? []).map((r) => [r.id, r]));
	return (step.requirements ?? []).map((id) => byId.get(id) ?? { id, title: '' });
}

/**
 * Requirements and constraints that no step of any tour names.
 * An ancestor requirement that decomposes into in-model child requirements is satisfied
 * transitively once every active child requirement is addressed.
 */
export function unaddressedRequirements(model: Pick<Model, 'requirements' | 'tours'>, profile?: Pick<Profile, 'changeStates'>): Requirement[] {
	const reqs = model.requirements ?? [];
	const byId = new Map(reqs.map((r) => [r.id, r]));
	const children = new Map<string, string[]>();
	for (const r of reqs) {
		for (const p of requirementParents(r)) {
			if (!byId.has(p)) continue;
			const list = children.get(p);
			if (list) list.push(r.id);
			else children.set(p, [r.id]);
		}
	}
	const named = new Set((model.tours ?? []).flatMap((t) => t.steps.flatMap((s) => s.requirements ?? [])));
	const memo = new Map<string, boolean>();
	const visiting = new Set<string>();
	const isAddressed = (id: string): boolean => {
		if (memo.has(id)) return memo.get(id)!;
		if (named.has(id)) {
			memo.set(id, true);
			return true;
		}
		if (visiting.has(id)) return false;
		visiting.add(id);
		const activeKids = (children.get(id) ?? []).filter((cid) => {
			const c = byId.get(cid);
			return c && mustBeAddressed(c, profile);
		});
		const ok = activeKids.length > 0 && activeKids.every((cid) => isAddressed(cid));
		visiting.delete(id);
		memo.set(id, ok);
		return ok;
	};
	return reqs.filter((r) => mustBeAddressed(r, profile) && !isAddressed(r.id));
}

/** Elements and relationships that say they satisfy a requirement, by requirement id. */
export function satisfiedBy(model: Pick<Model, 'elements' | 'relationships'>): Map<string, string[]> {
	const out = new Map<string, string[]>();
	for (const x of [...model.elements, ...(model.relationships ?? [])]) for (const r of x.satisfies ?? []) out.set(r, [...(out.get(r) ?? []), x.id]);
	return out;
}

export interface RequirementTraceEntry {
	requirement: Requirement;
	persistence: RequirementPersistence;
	changeStyle?: RequirementChangeStyle;
	parents: string[];
	ancestry: string[][];
	satisfiedBy: string[];
	planSteps: string[];
	tests: string[];
}

export interface RequirementsManifest {
	store?: Profile['requirements'] extends infer R ? (R extends { store?: infer S } ? S : undefined) : undefined;
	durableChanges: RequirementTraceEntry[];
	durableByTarget: { target: string; items: RequirementTraceEntry[] }[];
	durableReferenced: RequirementTraceEntry[];
	planScoped: RequirementTraceEntry[];
}

/**
 * Structured manifest of all requirements in a model: canonical mutations (grouped by target),
 * existing durable references, plan-local requirements, and traceability links to design/steps/tests.
 */
export function buildRequirementsManifest(model: Model, profile?: Profile): RequirementsManifest {
	const reqs = model.requirements ?? [];
	const sat = satisfiedBy(model);
	const stepsByReq = new Map<string, string[]>();
	for (const s of model.plan?.steps ?? []) {
		for (const rid of s.requirements ?? []) stepsByReq.set(rid, [...(stepsByReq.get(rid) ?? []), s.id]);
	}
	const testsByReq = new Map<string, string[]>();
	for (const t of model.plan?.tests ?? []) {
		for (const rid of t.verifies ?? []) testsByReq.set(rid, [...(testsByReq.get(rid) ?? []), t.id]);
	}

	const entries: RequirementTraceEntry[] = reqs.map((r) => ({
		requirement: r,
		persistence: requirementPersistence(r),
		changeStyle: requirementChangeStyle(r, profile),
		parents: requirementParents(r),
		ancestry: requirementAncestry(model, r.id),
		satisfiedBy: sat.get(r.id) ?? [],
		planSteps: stepsByReq.get(r.id) ?? [],
		tests: testsByReq.get(r.id) ?? []
	}));

	const durableChanges = entries.filter((e) => isDurableMutation(e.requirement, profile));
	const durableReferenced = entries.filter((e) => e.persistence === 'durable' && !isDurableMutation(e.requirement, profile));
	const planScoped = entries.filter((e) => e.persistence === 'plan');

	const byTarget = new Map<string, RequirementTraceEntry[]>();
	for (const e of durableChanges) {
		const key = e.requirement.target ?? '(no target specified)';
		byTarget.set(key, [...(byTarget.get(key) ?? []), e]);
	}

	return {
		store: profile?.requirements?.store,
		durableChanges,
		durableByTarget: [...byTarget.entries()].map(([target, items]) => ({ target, items })),
		durableReferenced,
		planScoped
	};
}

/** Render a requirements manifest as clean Markdown for CLI output or process hooks. */
export function formatRequirementsManifestMarkdown(
	manifest: RequirementsManifest,
	options: { filter?: 'all' | 'durable' | 'plan' | 'changes'; profile?: Pick<Profile, 'changeStates'> } = {}
): string {
	const filter = options.filter ?? 'all';
	const lines: string[] = [];
	if (manifest.store && filter !== 'plan') {
		const parts = [manifest.store.kind, manifest.store.location && `\`${manifest.store.location}\``, manifest.store.docs && `docs: \`${manifest.store.docs}\``].filter(Boolean);
		if (parts.length) lines.push(`> **Canonical store:** ${parts.join(' · ')}`);
		if (manifest.store.applyHint) lines.push(`> ${manifest.store.applyHint}`);
		lines.push('');
	}

	const traceSuffix = (e: RequirementTraceEntry) => {
		const bits: string[] = [];
		const deepChains = e.ancestry.filter((c) => c.length > 1);
		if (deepChains.length) bits.push(`trace: ${deepChains.map((c) => c.join(' → ')).join('; ')}`);
		if (e.satisfiedBy.length) bits.push(`design: ${e.satisfiedBy.map((x) => `\`${x}\``).join(', ')}`);
		if (e.planSteps.length) bits.push(`steps: ${e.planSteps.map((x) => `\`${x}\``).join(', ')}`);
		if (e.tests.length) bits.push(`tests: ${e.tests.map((x) => `\`${x}\``).join(', ')}`);
		return bits.length ? ` _(${bits.join(' · ')})_` : '';
	};

	if (filter === 'all' || filter === 'durable' || filter === 'changes') {
		lines.push('## Canonical requirement changes (to persist)');
		lines.push('');
		if (!manifest.durableChanges.length) {
			lines.push('_None._');
			lines.push('');
		} else {
			for (const grp of manifest.durableByTarget) {
				lines.push(`### \`${grp.target}\``);
				for (const e of grp.items) {
					lines.push(`- ${requirementLine(e.requirement, { profile: options.profile })}${traceSuffix(e)}`);
					for (const d of detailLines(e.requirement)) lines.push(`  - ${d}`);
				}
				lines.push('');
			}
		}
	}

	if (filter === 'all' || filter === 'durable') {
		lines.push('## Existing durable requirements (referenced)');
		lines.push('');
		if (!manifest.durableReferenced.length) {
			lines.push('_None._');
			lines.push('');
		} else {
			for (const e of manifest.durableReferenced) {
				lines.push(`- ${requirementLine(e.requirement, { profile: options.profile })}${traceSuffix(e)}`);
			}
			lines.push('');
		}
	}

	if (filter === 'all' || filter === 'plan') {
		lines.push('## Plan-scoped requirements & framing');
		lines.push('');
		if (!manifest.planScoped.length) {
			lines.push('_None._');
			lines.push('');
		} else {
			for (const e of manifest.planScoped) {
				lines.push(`- ${requirementLine(e.requirement, { profile: options.profile })}${traceSuffix(e)}`);
			}
			lines.push('');
		}
	}

	return lines.join('\n').trimEnd() + '\n';
}
