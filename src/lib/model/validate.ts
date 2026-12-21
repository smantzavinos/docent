import { viewMembers } from './view.js';
import { collapsibleContainers } from './collapse.js';
import { validateTours } from './tours.js';
import { validateSequences } from './sequences.js';
import { isDurable, isDurableMutation, requirementChangeStyle, requirementParents } from './requirements.js';
import { findRequirementCycles } from './trace.js';
import { validatePlan } from './plan.js';
import { validateComments } from './comments.js';
import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import type { Divergence, Element, Model, Part, Profile, ProfileInput, Severity, View } from './types.js';
import { modelSchema, profileSchema } from './schema.js';
import { parseCodeRef } from '../code/reference.js';
import { resolveProfile } from '../profile/resolve.js';
import { partKey, tieKey } from './diff.js';

export interface Diagnostic {
	severity: 'error' | 'warning';
	code: string;
	message: string;
	/** JSON path or model id the diagnostic is about. */
	at?: string;
}

let ajv: Ajv | null = null;
let modelValidator: ValidateFunction | null = null;
let profileValidator: ValidateFunction | null = null;

function validators() {
	if (!ajv) {
		ajv = new Ajv({ allErrors: true, strict: false });
		modelValidator = ajv.compile(modelSchema);
		profileValidator = ajv.compile(profileSchema);
	}
	return { model: modelValidator!, profile: profileValidator! };
}

function schemaDiagnostics(errors: ErrorObject[] | null | undefined, what: string): Diagnostic[] {
	return (errors ?? [])
		.filter((e) => e.keyword !== 'anyOf' && e.keyword !== 'if')
		.map((e) => ({
			severity: 'error' as const,
			code: `${what}-schema`,
			message:
				e.keyword === 'additionalProperties'
					? `unknown property "${(e.params as { additionalProperty: string }).additionalProperty}"`
					: (e.message ?? 'invalid'),
			at: e.instancePath || '/'
		}));
}

/** Layer 1: JSON Schema. */
export function validateModelSchema(json: unknown): Diagnostic[] {
	const v = validators().model;
	return v(json) ? [] : schemaDiagnostics(v.errors, 'model');
}

export function validateProfileSchema(json: unknown): Diagnostic[] {
	const v = validators().profile;
	return v(json) ? [] : schemaDiagnostics(v.errors, 'profile');
}

/**
 * Semantics of a profile as written: the code references of its patterns, and, in the profile it
 * resolves to, that every pattern's family is there (replacing a catalog can leave one behind).
 */
export function validateProfile(profile: ProfileInput): Diagnostic[] {
	const out: Diagnostic[] = [];
	for (const [id, p] of Object.entries(profile.patterns ?? {})) out.push(...codeRefDiagnostics(p.code, `profile:pattern:${id}`));
	const resolved = resolveProfile(profile);
	for (const [id, p] of Object.entries(resolved.patterns))
		if (!resolved.patternFamilies[p.family]) out.push({ severity: 'error', code: 'unknown-pattern-family', message: `pattern family "${p.family}" is not in the profile`, at: `profile:pattern:${id}` });
	return out;
}

function codeRefDiagnostics(refs: string[] | undefined, at: string): Diagnostic[] {
	const out: Diagnostic[] = [];
	const err = (message: string) => out.push({ severity: 'error', code: 'invalid-code-ref', message, at });
	for (const raw of refs ?? []) {
		const ref = parseCodeRef(raw);
		if ('error' in ref) err(`code reference "${raw}" ${ref.error} (write path, path#Name or path#Outer.Inner)`);
	}
	if (new Set(refs).size !== (refs ?? []).length) err(`the same code reference is listed twice`);
	return out;
}

/** Whether an element or part says what it follows: a pattern, deliberately none, or bespoke. */
const statesPattern = (x: Pick<Part, 'pattern' | 'bespoke'>): boolean => x.pattern !== undefined || x.bespoke !== undefined;

export function divergenceId(d: Divergence | undefined): string | undefined {
	if (!d) return undefined;
	return typeof d === 'string' ? d : d.id;
}

/** Layer 2: semantics (references, tree, profile vocabulary) plus notation lint. */
export function validateModel(model: Model, profile: Profile): Diagnostic[] {
	const out: Diagnostic[] = [];
	const rules = profile.rules ?? {};
	const err = (code: string, message: string, at?: string) => out.push({ severity: 'error', code, message, at });
	const lint = (rule: Severity | undefined, code: string, message: string, at?: string) => {
		if (rule === 'off') return;
		out.push({ severity: rule === 'error' ? 'error' : 'warning', code, message, at });
	};

	// ---- unique ids -------------------------------------------------------------
	const ids = new Map<string, string>();
	const claim = (id: string | undefined, what: string) => {
		if (!id) return;
		const prev = ids.get(id);
		if (prev) err('duplicate-id', `id "${id}" is used by both a ${prev} and a ${what}`, id);
		else ids.set(id, what);
	};
	model.elements.forEach((e) => claim(e.id, 'element'));
	(model.relationships ?? []).forEach((r) => claim(r.id, 'relationship'));
	(model.contracts ?? []).forEach((c) => claim(c.id, 'contract'));
	(model.absences ?? []).forEach((a) => claim(a.id, 'absence'));
	(model.notes ?? []).forEach((n) => claim(n.id, 'note'));
	const viewIds = new Set<string>();
	for (const v of model.views) {
		if (viewIds.has(v.id)) err('duplicate-id', `view id "${v.id}" is not unique`, `view:${v.id}`);
		viewIds.add(v.id);
	}

	const elements = new Map(model.elements.map((e) => [e.id, e]));
	const relationships = new Map((model.relationships ?? []).map((r) => [r.id, r]));
	const contracts = new Set((model.contracts ?? []).map((c) => c.id));
	const patternIds = new Set([
		...Object.keys(profile.patterns),
		...(model.proposedPatterns ?? []).map((p) => p.id)
	]);
	for (const p of model.proposedPatterns ?? []) {
		if (profile.patterns[p.id]) err('proposed-pattern-exists', `proposed pattern "${p.id}" is already in the profile catalog`, p.id);
		if (!profile.patternFamilies[p.family]) err('unknown-pattern-family', `pattern family "${p.family}" is not in the profile`, p.id);
		out.push(...codeRefDiagnostics(p.code, p.id));
	}
	const scenarioIds = new Set<string>();
	for (const s of model.scenarios ?? []) {
		if (scenarioIds.has(s.id)) err('duplicate-id', `scenario id "${s.id}" is not unique`, `scenario:${s.id}`);
		scenarioIds.add(s.id);
	}
	const requirementIds = new Set<string>();
	const reqMax = rules.requirementMaxChars ?? 120;
	const reqConfig = profile.requirements;
	for (const r of model.requirements ?? []) {
		const at = `requirement:${r.id}`;
		if (requirementIds.has(r.id)) err('duplicate-id', `requirement id "${r.id}" is not unique`, at);
		requirementIds.add(r.id);
		if (!r.title.trim()) err('empty-requirement', `requirement "${r.id}" has no text`, at);
		if (r.title.length > reqMax) lint(rules.textBudget, 'text-budget', `requirement is ${r.title.length} chars (budget ${reqMax}); put the rest in details`, at);
		if (r.change !== undefined && !profile.changeStates[r.change]) err('unknown-change-state', `change state "${r.change}" is not in the profile`, at);
		if (isDurable(r)) {
			if (reqConfig?.categories && r.category && !reqConfig.categories[r.category]) {
				err('unknown-requirement-category', `requirement category "${r.category}" is not in the profile`, at);
			}
			const idPattern = r.category ? reqConfig?.categories?.[r.category]?.idPattern : undefined;
			if (idPattern) {
				try {
					const re = new RegExp(idPattern);
					const checkId = r.externalId ?? r.id;
					if (!re.test(checkId)) {
						lint(
							rules.requirementIdPattern,
							'requirement-id-pattern',
							`requirement "${checkId}" does not match ${r.category} pattern ${idPattern}`,
							at
						);
					}
				} catch {
					/* invalid regex in profile is ignored here */
				}
			}
			if (isDurableMutation(r, profile) && reqConfig?.store && !r.target?.trim()) {
				lint(
					rules.durableRequirementTarget,
					'durable-requirement-target',
					`durable requirement "${r.id}" (${r.change}) has no target path/location for the canonical store`,
					at
				);
			}
		}
	}
	const reqById = new Map((model.requirements ?? []).map((r) => [r.id, r]));
	const reqCycles = findRequirementCycles(model.requirements ?? []);
	if (reqCycles.length) {
		err('requirement-cycle', `requirement parent links contain a cycle involving: ${reqCycles.join(', ')}`, `requirement:${reqCycles[0]}`);
	}
	if (reqConfig?.categories) {
		for (const r of model.requirements ?? []) {
			const at = `requirement:${r.id}`;
			if (!r.category) continue;
			const catDef = reqConfig.categories[r.category];
			if (!catDef || catDef.allowedParents === undefined) continue;
			const parents = requirementParents(r);
			const style = requirementChangeStyle(r, profile);
			if (catDef.allowedParents.length === 0) {
				if (parents.length > 0) {
					lint(
						rules.requirementHierarchy,
						'requirement-hierarchy',
						`root category "${r.category}" requirement "${r.id}" should not declare parent(s): ${parents.join(', ')}`,
						at
					);
				}
				continue;
			}
			if (parents.length === 0 && style !== 'reused') {
				lint(
					rules.requirementHierarchy,
					'requirement-hierarchy',
					`requirement "${r.id}" (${r.category}) has no parent; expected a parent in: ${catDef.allowedParents.join(', ')}`,
					at
				);
			}
			for (const pid of parents) {
				const parentReq = reqById.get(pid);
				if (!parentReq || !parentReq.category) continue;
				if (!catDef.allowedParents.includes(parentReq.category)) {
					lint(
						rules.requirementHierarchy,
						'requirement-hierarchy',
						`requirement "${r.id}" (${r.category}) traces to "${pid}" (${parentReq.category}), but allowed parents for "${r.category}" are: ${catDef.allowedParents.join(', ')}`,
						at
					);
				}
			}
		}
	}
	const checkSatisfies = (ids: string[] | undefined, at: string) => {
		for (const r of ids ?? []) if (!requirementIds.has(r)) err('unknown-ref', `requirement "${r}" is not in the model's requirements`, at);
		if (new Set(ids).size !== (ids ?? []).length) err('duplicate-id', `the same requirement is listed twice in "satisfies"`, at);
	};
	model.elements.forEach((e) => checkSatisfies(e.satisfies, e.id));
	(model.relationships ?? []).forEach((r) => checkSatisfies(r.satisfies, r.id));

	const checkChange = (value: string | undefined, at: string) => {
		if (value !== undefined && !profile.changeStates[value]) err('unknown-change-state', `change state "${value}" is not in the profile`, at);
	};
	const checkEnforcement = (value: string | undefined, at: string) => {
		if (value !== undefined && !profile.enforcement[value]) err('unknown-enforcement', `enforcement "${value}" is not in the profile`, at);
	};
	const checkPattern = (value: string | null | undefined, at: string) => {
		if (value && !patternIds.has(value)) err('unknown-pattern', `pattern "${value}" is neither in the profile catalog nor in proposedPatterns`, at);
	};
	const checkCode = (refs: string[] | undefined, at: string) => out.push(...codeRefDiagnostics(refs, at));
	// bespoke stands in place of a pattern: it is one of the states, never a second one
	const checkBespoke = (x: Pick<Part, 'pattern' | 'patternFit' | 'bespoke'>, what: string, at: string) => {
		if (x.bespoke === undefined) return;
		if (!x.bespoke.trim()) err('bespoke-without-reason', `${what} is bespoke but gives no reason`, at);
		if (x.pattern !== undefined) err('bespoke-with-pattern', `${what} is bespoke and also states ${x.pattern === null ? 'no pattern' : `pattern "${x.pattern}"`}; state one`, at);
		if (x.patternFit !== undefined) err('bespoke-with-pattern', `${what} is bespoke and also states a pattern fit; a fit belongs to a pattern`, at);
	};
	const checkViews = (views: string[] | undefined, at: string) => {
		for (const v of views ?? []) if (!viewIds.has(v)) err('unknown-view', `view "${v}" does not exist`, at);
	};

	// ---- elements ---------------------------------------------------------------
	for (const e of model.elements) {
		const kind = profile.elementKinds[e.kind];
		if (!kind) err('unknown-element-kind', `element kind "${e.kind}" is not in the profile`, e.id);
		if (e.parent !== undefined) {
			const parent = elements.get(e.parent);
			if (!parent) err('unknown-parent', `parent "${e.parent}" does not exist`, e.id);
			else if (kind?.parents && !kind.parents.includes(parent.kind))
				err('invalid-parent-kind', `a ${e.kind} cannot sit inside a ${parent.kind} (allowed: ${kind.parents.join(', ')})`, e.id);
			if (parent && profile.elementKinds[parent.kind]?.role === 'library')
				err('invalid-parent-kind', `a library cannot contain elements`, e.id);
		}
		checkChange(e.change, e.id);
		if (e.lifecycle !== undefined && !profile.lifecycle[e.lifecycle]) err('unknown-lifecycle', `lifecycle "${e.lifecycle}" is not in the profile`, e.id);
		if (e.area !== undefined && !profile.areas[e.area]) err('unknown-area', `area "${e.area}" is not in the profile`, e.id);
		checkPattern(e.pattern, e.id);
		checkBespoke(e, 'element', e.id);
		(e.patterns ?? []).forEach((p) => checkPattern(p, e.id));
		for (const lib of e.libraries ?? []) {
			const l = elements.get(lib);
			if (!l) err('unknown-library', `library "${lib}" does not exist`, e.id);
			else if (profile.elementKinds[l.kind]?.role !== 'library') err('not-a-library', `"${lib}" is a ${l.kind}, not a library`, e.id);
		}
		const fieldIds = new Set((e.fields ?? []).map((f) => f.id));
		// members are matched by name when two versions of a model are compared, so a name is used once
		const once = (what: string, names: string[]) => {
			for (const n of new Set(names.filter((x, i) => names.indexOf(x) !== i))) err('duplicate-id', `${what} "${n}" appears more than once in "${e.id}"`, e.id);
		};
		once('field', (e.fields ?? []).map((f) => f.id));
		once('index', (e.indexes ?? []).map((i) => i.id));
		once('tie', (e.ties ?? []).map(tieKey));
		once('part', (e.parts ?? []).map(partKey));
		for (const f of e.fields ?? []) checkChange(f.change, `${e.id}.${f.id}`);
		for (const ix of e.indexes ?? []) {
			checkChange(ix.change, `${e.id}#${ix.id}`);
		}
		for (const t of e.ties ?? []) {
			for (const f of t.fields) if (!fieldIds.has(f)) err('unknown-field', `tie field "${f}" is not a field of "${e.id}"`, e.id);
			checkEnforcement(t.enforcement, e.id);
			checkChange(t.change, e.id);
			if (!t.enforcement) lint(rules.missingEnforcement, 'missing-enforcement', `tie ${t.fields.join(' ↔ ')} does not state its enforcement`, e.id);
		}
		for (const p of e.parts ?? []) {
			checkPattern(p.pattern, e.id);
			checkBespoke(p, `part "${p.title}"`, e.id);
			checkChange(p.change, e.id);
			checkCode(p.code, e.id);
		}
		checkCode(e.code, e.id);
		for (const ref of e.implementedBy ?? []) if (!elements.has(ref)) err('unknown-ref', `implementedBy "${ref}" does not exist`, e.id);
		checkViews(e.views, e.id);
		if (e.change === undefined && kind?.role !== 'library')
			lint(rules.missingChange, 'missing-change', `element has no change state (drawn as reused)`, e.id);
		const style = e.change ? profile.changeStates[e.change]?.style : undefined;
		const stated = statesPattern(e) || (!!e.parts?.length && e.parts.every(statesPattern));
		if ((kind?.category === 'code' || kind?.category === 'data') && (style === 'new' || style === 'modified') && !stated)
			lint(
				rules.missingPattern,
				'missing-pattern',
				`${style} ${e.kind} states neither a pattern nor "bespoke" with a reason${e.parts?.length ? ' (on itself or on each of its parts)' : ''}`,
				e.id
			);
		if (style === 'modified' && kind?.role !== 'library' && !e.changeSummary?.trim() && rules.missingChangeSummary && rules.missingChangeSummary !== 'off')
			lint(
				rules.missingChangeSummary,
				'missing-change-summary',
				`modified ${e.kind} has no changeSummary explaining how its responsibilities change`,
				e.id
			);
		if (e.pattern && style !== 'removed' && e.revision !== 'removed') {
			const patDef = profile.patterns[e.pattern] ?? (model.proposedPatterns ?? []).find((p) => p.id === e.pattern);
			if (patDef?.naming) checkPatternNaming(e, e.pattern, patDef.naming, rules.patternNaming ?? 'warning', lint);
		}
		textBudget(e, rules, lint);
	}

	// ---- parent tree has no cycles ---------------------------------------------
	for (const e of model.elements) {
		const seen = new Set<string>([e.id]);
		let cur = e.parent ? elements.get(e.parent) : undefined;
		while (cur) {
			if (seen.has(cur.id)) {
				err('parent-cycle', `parent chain of "${e.id}" loops through "${cur.id}"`, e.id);
				break;
			}
			seen.add(cur.id);
			cur = cur.parent ? elements.get(cur.parent) : undefined;
		}
	}

	// ---- relationships -----------------------------------------------------------
	for (const r of model.relationships ?? []) {
		const kind = profile.relationshipKinds[r.kind];
		if (!kind) err('unknown-relationship-kind', `relationship kind "${r.kind}" is not in the profile`, r.id);
		for (const [end, ref, field] of [
			['from', r.from, r.fromField],
			['to', r.to, r.toField]
		] as const) {
			const el = elements.get(ref);
			if (!el) err('unknown-ref', `${end} "${ref}" does not exist`, r.id);
			else if (profile.elementKinds[el.kind]?.role === 'library')
				err('library-endpoint', `${end} "${ref}" is a library; libraries are chips, not connector endpoints`, r.id);
			else if (field && !(el.fields ?? []).some((f) => f.id === field))
				err('unknown-field', `${end}Field "${field}" is not a field of "${ref}"`, r.id);
		}
		if (r.from === r.to) err('self-relationship', `relationship points at its own source`, r.id);
		checkEnforcement(r.enforcement, r.id);
		checkChange(r.change, r.id);
		checkViews(r.views, r.id);
		if (r.contract && !contracts.has(r.contract)) err('unknown-contract', `contract "${r.contract}" does not exist`, r.id);
		if (kind?.enforcementRequired && !r.enforcement)
			lint(rules.missingEnforcement, 'missing-enforcement', `${r.kind} connector does not state who enforces it (no neutral lines)`, r.id);
		if (r.change === undefined) lint(rules.missingChange, 'missing-change', `relationship has no change state (drawn as reused)`, r.id);
		if (r.label && r.label.length > (rules.labelMaxChars ?? 40))
			lint(rules.textBudget, 'text-budget', `label is ${r.label.length} chars (budget ${rules.labelMaxChars ?? 40}); move the rest to details`, r.id);
		if (r.label?.includes('\n')) lint(rules.textBudget, 'text-budget', `label has line breaks; keep it to one short line`, r.id);
		const from = elements.get(r.from);
		const to = elements.get(r.to);
		const isRemoved = (c?: string) => c !== undefined && profile.changeStates[c]?.style === 'removed';
		if (from && to && (isRemoved(from.change) || isRemoved(to.change)) && !isRemoved(r.change) && profile.relationshipKinds[r.kind]?.category !== 'lifecycle')
			lint(rules.removedWithLiveEdges, 'removed-with-live-edge', `connects a removed element but is not itself removed`, r.id);
	}

	// ---- contracts, notes, absences --------------------------------------------
	for (const c of model.contracts ?? []) checkChange(c.change, c.id);
	for (const n of model.notes ?? []) {
		if (n.on && !elements.has(n.on) && !relationships.has(n.on)) err('unknown-ref', `note target "${n.on}" does not exist`, n.id ?? n.on);
		checkViews(n.views, n.id ?? 'note');
	}
	for (const a of model.absences ?? []) {
		if (a.parent && !elements.has(a.parent)) err('unknown-parent', `parent "${a.parent}" does not exist`, a.id);
		checkViews(a.views, a.id);
	}

	// ---- views ---------------------------------------------------------------
	for (const v of model.views) {
		const notation = profile.views[v.kind];
		if (!notation) {
			err('unknown-view-kind', `view kind "${v.kind}" is not in the profile`, `view:${v.id}`);
			continue;
		}
		for (const ref of [...(v.include ?? []), ...(v.exclude ?? [])])
			if (!elements.has(ref) && !(model.absences ?? []).some((a) => a.id === ref))
				err('unknown-ref', `view references unknown element "${ref}"`, `view:${v.id}`);
		for (const ref of v.omitRelationships ?? [])
			if (!relationships.has(ref)) err('unknown-ref', `view omits unknown relationship "${ref}"`, `view:${v.id}`);
		const members = viewMembers(model, profile, v);
		const collapsible = collapsibleContainers(model, profile, v, members);
		const checkCollapseRef = (ref: string, field: 'collapsed' | 'expanded') => {
			if (!elements.has(ref)) {
				err('unknown-ref', `view "${v.id}" ${field} references unknown element "${ref}"`, `view:${v.id}`);
			} else if (!members.has(ref)) {
				lint('warning', 'collapse-not-in-view', `view "${v.id}" ${field} lists "${ref}", which is not shown in this view`, `view:${v.id}`);
			} else if (!collapsible.has(ref)) {
				lint('warning', 'collapse-not-collapsible', `view "${v.id}" ${field} lists "${ref}", which has no child elements in this view`, `view:${v.id}`);
			}
		};
		if (Array.isArray(v.collapsed)) for (const ref of v.collapsed) checkCollapseRef(ref, 'collapsed');
		for (const ref of v.expanded ?? []) checkCollapseRef(ref, 'expanded');
		// Card colour and line colour are separate channels (D19): pattern on cards + enforcement on
		// lines is fine. Two categorical palettes (pattern hues on cards, kind hues on lines) are not.
		if (notation.colour.nodes === 'pattern' && notation.colour.edges === 'kind')
			lint('warning', 'colour-meaning', `view kind "${v.kind}" colours cards by pattern AND lines by kind; two palettes compete — colour lines by enforcement or not at all`, `view:${v.id}`);
		if (notation.forbidSiblingChains) siblingChains(model, v, members, elements, (m, at) => lint(rules.siblingChains, 'sibling-chain', m, at));
	}

	// ---- sequences, tours, plan & comments (only when the core model is otherwise sound) --------
	if (!out.some((d) => d.severity === 'error')) {
		out.push(...validateSequences(model, profile));
		for (const d of validateTours(model, profile)) {
			if (d.code === 'tour-coverage' || d.code === 'scenario-coverage') lint(rules.tourCoverage, d.code, d.message, d.at);
			else if (d.code === 'requirement-coverage' || d.code === 'missing-requirements') lint(rules.requirementCoverage, d.code, d.message, d.at);
			else out.push(d);
		}
		out.push(...validatePlan(model, profile));
		out.push(...validateComments(model));
	}
	return out;
}

function textBudget(
	e: Element,
	rules: NonNullable<Profile['rules']>,
	lint: (rule: Severity | undefined, code: string, message: string, at?: string) => void
) {
	const tMax = rules.titleMaxChars ?? 40;
	const sMax = rules.subtitleMaxChars ?? 64;
	const csMax = rules.changeSummaryMaxChars ?? 96;
	if (e.title.length > tMax) lint(rules.textBudget, 'text-budget', `title is ${e.title.length} chars (budget ${tMax})`, e.id);
	if (e.title.includes('\n') || e.subtitle?.includes('\n'))
		lint(rules.textBudget, 'text-budget', `title/subtitle has line breaks; put prose in details`, e.id);
	if (e.subtitle && e.subtitle.length > sMax)
		lint(rules.textBudget, 'text-budget', `subtitle is ${e.subtitle.length} chars (budget ${sMax}); it will be truncated`, e.id);
	if (e.changeSummary?.includes('\n'))
		lint(rules.textBudget, 'text-budget', `changeSummary has line breaks; keep it to one concise sentence`, e.id);
	if (e.changeSummary && e.changeSummary.length > csMax)
		lint(rules.textBudget, 'text-budget', `changeSummary is ${e.changeSummary.length} chars (budget ${csMax}); move the rest to details`, e.id);
}

/** Split a title or naming token into lowercase camelCase / kebab / snake / space-delimited words. */
function namingWords(s: string): string[] {
	return (
		s
			.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
			.replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
			.toLowerCase()
			.match(/[a-z0-9]+/g) ?? []
	);
}

function containsNamingTerm(title: string, titleWords: string[], term: string): boolean {
	const termWords = namingWords(term);
	if (!termWords.length) return title.toLowerCase().includes(term.toLowerCase());
	for (let i = 0; i <= titleWords.length - termWords.length; i++) {
		if (termWords.every((w, j) => titleWords[i + j] === w)) return true;
	}
	return false;
}

function checkPatternNaming(
	e: Element,
	patternId: string,
	naming: NonNullable<import('./types.js').PatternDef['naming']>,
	rule: Severity,
	lint: (rule: Severity | undefined, code: string, message: string, at?: string) => void
) {
	if (rule === 'off') return;
	const trimmed = e.title.trim();
	const lower = trimmed.toLowerCase();
	const suffixes = (naming.suffix ?? []).map((s) => s.trim()).filter(Boolean);
	const forbidden = (naming.forbidden ?? []).map((s) => s.trim()).filter(Boolean);
	const hint = naming.hint?.trim() ? ` — ${naming.hint.trim()}` : '';

	// Matching an allowed suffix satisfies the naming convention and skips `forbidden`.
	if (suffixes.length > 0 && suffixes.some((s) => lower.endsWith(s.toLowerCase()))) return;

	if (forbidden.length > 0) {
		const words = namingWords(trimmed);
		const hit = forbidden.find((f) => containsNamingTerm(trimmed, words, f));
		if (hit) {
			const expected = suffixes.length ? ` (expected suffix: ${suffixes.join(', ')})` : '';
			lint(rule, 'pattern-naming', `title "${e.title}" uses forbidden term "${hit}" for pattern "${patternId}"${expected}${hint}`, e.id);
			return;
		}
	}

	if (suffixes.length > 0) {
		lint(rule, 'pattern-naming', `title "${e.title}" does not end with an expected suffix for pattern "${patternId}" (${suffixes.join(', ')})${hint}`, e.id);
	}
}

/** Siblings never chain: A→B→C where A, B, C share a parent reads as "A becomes B". */
function siblingChains(
	model: Model,
	view: View,
	members: Set<string>,
	elements: Map<string, Element>,
	report: (message: string, at: string) => void
) {
	const viewId = view.id;
	const omit = new Set(view.omitRelationships ?? []);
	const rels = (model.relationships ?? []).filter(
		(r) => !omit.has(r.id) && members.has(r.from) && members.has(r.to) && (!r.views || r.views.includes(viewId))
	);
	for (const a of rels) {
		for (const b of rels) {
			if (a === b || a.to !== b.from) continue;
			const pa = elements.get(a.from)?.parent;
			if (pa === undefined) continue;
			if (elements.get(a.to)?.parent === pa && elements.get(b.to)?.parent === pa && a.from !== b.to)
				report(`siblings chain ${a.from} → ${a.to} → ${b.to}; siblings should converge on their parent`, `view:${viewId}`);
		}
	}
}
