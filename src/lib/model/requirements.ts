import type { Model, Requirement, RequirementKind, Tour, TourStep } from './types.js';

/**
 * Requirements: the basis of the design, reviewed before it (DECISIONS 82–87).
 *
 * A model lists what the design was asked to do and the decisions it was handed. docent shows them
 * first everywhere a reviewer starts: the static page draws them above the review focus, the viewer
 * lists them above the review focus, and every tour of the model begins with a step that only
 * lists them (`requirementsStep`), so they are confirmed before any step of the design.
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

/** Requirements that a tour step must show being met: requirements and constraints. */
export const mustBeAddressed = (r: Pick<Requirement, 'kind'>): boolean => ['requirement', 'constraint'].includes(requirementKind(r));

/** The model's requirements grouped by kind, in listing order (empty groups left out). */
export function groupRequirements(reqs: Requirement[]): { kind: RequirementKind; label: string; items: Requirement[] }[] {
	return REQUIREMENT_KIND_ORDER.map((kind) => ({ kind, label: REQUIREMENT_KINDS[kind].plural, items: reqs.filter((r) => requirementKind(r) === kind) })).filter(
		(g) => g.items.length
	);
}

export const detailLines = (r: Pick<Requirement, 'details'>): string[] => (Array.isArray(r.details) ? r.details : r.details ? [r.details] : []);

/** One requirement as a markdown line: `**R1** title · *Constraint* · *derived: confirm* · source`. */
export function requirementLine(r: Requirement, options: { showKind?: boolean } = {}): string {
	const kind = requirementKind(r);
	const showKind = options.showKind ?? true;
	const tags = [showKind && kind !== 'requirement' ? `*${REQUIREMENT_KINDS[kind].label}*` : '', isDerived(r) ? '*derived: confirm*' : '', r.source ? `source: ${r.source}` : ''].filter(Boolean);
	return `**${r.id}** ${r.title}${tags.length ? ` · ${tags.join(' · ')}` : ''}`;
}

/** The narration of the generated step, without the list itself. */
export function requirementsIntro(reqs: Requirement[]): string {
	const derived = reqs.filter(isDerived).length;
	return derived ? `**${derived} ${derived === 1 ? 'is' : 'are'} derived**: inferred by the author, not stated by whoever asked for the change. Confirm ${derived === 1 ? 'it' : 'them'}.` : '';
}

/** The generated step's narration with the list, grouped by kind (markdown). */
export function requirementsMarkdown(reqs: Requirement[]): string {
	const parts = [requirementsIntro(reqs)].filter(Boolean);
	for (const g of groupRequirements(reqs)) parts.push(`**${g.label}**\n\n${g.items.map((r) => `- ${requirementLine(r, { showKind: false })}`).join('\n')}`);
	return parts.join('\n\n');
}

/**
 * The step docent puts first in a tour: the requirements alone, over the view the tour starts in,
 * with nothing lit or dimmed. Its narration is the intro; viewers draw the list from the model.
 */
export function requirementsStep(model: Pick<Model, 'requirements' | 'views'>, tour: Tour): TourStep {
	return {
		id: REQUIREMENTS_STEP_ID,
		title: 'Requirements',
		body: requirementsIntro(model.requirements ?? []) || undefined,
		view: tour.steps[0]?.view ?? model.views[0]?.id ?? '',
		dimOthers: false,
		generated: 'requirements'
	};
}

/**
 * The tours as a reviewer walks them: when the model has requirements, each tour starts with the
 * generated requirements step. Authored tours are never changed in place; validation and coverage
 * read `model.tours`, everything that shows a tour reads this.
 */
export function reviewTours(model: Pick<Model, 'requirements' | 'views' | 'tours'>): Tour[] {
	const tours = model.tours ?? [];
	if (!model.requirements?.length) return tours;
	return tours.map((t) => (t.steps[0]?.generated === 'requirements' ? t : { ...t, steps: [requirementsStep(model, t), ...t.steps] }));
}

/** The requirements a step shows being met, in the order it names them. */
export function stepRequirements(model: Pick<Model, 'requirements'>, step: Pick<TourStep, 'requirements'>): Requirement[] {
	const byId = new Map((model.requirements ?? []).map((r) => [r.id, r]));
	return (step.requirements ?? []).map((id) => byId.get(id) ?? { id, title: '' });
}

/** Requirements and constraints that no step of any tour names. */
export function unaddressedRequirements(model: Pick<Model, 'requirements' | 'tours'>): Requirement[] {
	const named = new Set((model.tours ?? []).flatMap((t) => t.steps.flatMap((s) => s.requirements ?? [])));
	return (model.requirements ?? []).filter((r) => mustBeAddressed(r) && !named.has(r.id));
}

/** Elements and relationships that say they satisfy a requirement, by requirement id. */
export function satisfiedBy(model: Pick<Model, 'elements' | 'relationships'>): Map<string, string[]> {
	const out = new Map<string, string[]>();
	for (const x of [...model.elements, ...(model.relationships ?? [])]) for (const r of x.satisfies ?? []) out.set(r, [...(out.get(r) ?? []), x.id]);
	return out;
}
