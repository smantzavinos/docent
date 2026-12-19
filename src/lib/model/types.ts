/**
 * docent schema v0 — TypeScript types for models and profiles.
 *
 * The JSON Schemas in `./schema.ts` mirror these types; keep them in sync.
 */

/* ------------------------------------------------------------------ */
/* Model                                                               */
/* ------------------------------------------------------------------ */

export interface Model {
	schemaVersion: 1;
	/** Short slug for the change. */
	id?: string;
	title: string;
	summary?: string;
	/** Path to a profile JSON file, relative to the model file. CLI `--profile` wins. */
	profile?: string;
	/** Free-form provenance (baseline commits, sources). Not rendered. */
	provenance?: Record<string, unknown>;
	views: View[];
	elements: Element[];
	relationships?: Relationship[];
	contracts?: Contract[];
	notes?: Note[];
	absences?: Absence[];
	/** Patterns this model proposes (not yet in the profile catalog). */
	proposedPatterns?: PatternDef[];
	/** Scripted review walkthroughs across the views (usually one). */
	tours?: Tour[];
	/** Ordered data-flow sequences across containers/components, rendered as sequence diagrams and animated over C4 views. */
	sequences?: Sequence[];
	/**
	 * What the change must make possible, by id and title only (the rest stays in the plan text).
	 * Tour steps name the scenarios they walk; a scenario no step walks is reported.
	 */
	scenarios?: Scenario[];
	/**
	 * What the design was asked to do and the decisions it was given: the basis of the design,
	 * reviewed before it. If a requirement is wrong, the design built on it is wrong too. Drawn first
	 * on every static view, listed first in the viewer, and walked as the first step of every tour.
	 */
	requirements?: Requirement[];
	/**
	 * Stage-2 implementation plan: dependency-ordered steps, non-model artifacts (migrations, config,
	 * docs), planned tests with verification links, and optional verification gates. Optional so a
	 * model can be reviewed for design first, then extended with an implementation plan in the same file.
	 */
	plan?: ImplementationPlan;
	/**
	 * Inline review comments anchored to any object in the model (elements, relationships, contracts,
	 * requirements, sequences, tour steps, plan steps, tests, artifacts, or the whole model). Stored
	 * top-level so they survive refactoring, stay cleanly separated from authored `notes[]`, and never
	 * trigger structural design diffs.
	 */
	comments?: Comment[];
}

export type RequirementPersistence = 'plan' | 'durable';

/**
 * One requirement the design is built on (DECISIONS 82–87). `title` is the requirement itself, as
 * one statement; the rest is context for the reviewer.
 *
 * `persistence` separates ephemeral plan framing (`plan`, default: out-of-scope, assumptions,
 * temporary constraints) from canonical system/product requirements (`durable`: existing requirements
 * referenced by this change or new/modified/retired requirements persisted into the repo's store).
 */
export interface Requirement {
	id: string;
	/** The requirement as one statement (≤ `rules.requirementMaxChars`, default 120). */
	title: string;
	/**
	 * `requirement` (default): what the design must achieve. `constraint`: a decision handed to the
	 * design (it must be built this way). `out-of-scope`: deliberately not addressed. `assumption`:
	 * taken as true without being checked.
	 */
	kind?: RequirementKind;
	/**
	 * `stated` (default): given by whoever asked for the change. `derived`: inferred by the author of
	 * the model; the reviewer must confirm it, since nobody asked for it.
	 */
	origin?: 'stated' | 'derived';
	/** `plan` (default): local to this change. `durable`: lives in or will be persisted to the repo's canonical store. */
	persistence?: RequirementPersistence;
	/** For durable requirements: what implementing this plan does to the canonical store (`new`, `modified`, `reused`, `removed`). */
	change?: string;
	/** Optional durable taxonomy (e.g. `functional`, `non-functional`, `operational`, `use-case`, `workflow`, `invariant`). */
	category?: string;
	/** Optional upward trace reference (e.g. parent use case id `UC-04`). */
	parent?: string;
	/** Optional multiple upward trace references when a requirement traces to more than one parent (DAG). */
	parents?: string[];
	/** Optional location/identifier in the repo's canonical store (e.g. `docs/requirements/sequences/UC-04.md`). */
	target?: string;
	/** Optional canonical/external ID when `id` is a local shorthand. */
	externalId?: string;
	/** Who stated it or where it comes from (a person, a ticket, a document). */
	source?: string;
	/** Longer explanation: shown in the viewer and the appendix. */
	details?: string | string[];
}

export type RequirementKind = 'requirement' | 'constraint' | 'out-of-scope' | 'assumption';

/* ------------------------------------------------------------------ */
/* Implementation Plan                                                 */
/* ------------------------------------------------------------------ */

export interface ImplementationPlan {
	/** Short summary of the rollout / sequencing strategy. */
	summary?: string;
	/** Dependency-ordered implementation slices. Steps with satisfied `dependsOn` can run in parallel. */
	steps?: PlanStep[];
	/** Changes outside the C4 model: migrations, config, CI, docs, catalog/rule/profile files. */
	artifacts?: PlanArtifact[];
	/** Planned verification: what each test proves, at which layer, and what it asserts. */
	tests?: PlanTest[];
	/** Optional verification / gate commands (per step, per plan, or full suite). */
	gates?: PlanGate[];
}

export interface PlanStep {
	id: string;
	title: string;
	summary?: string;
	details?: string | string[];
	/** Step ids that must complete before this step starts (forms a DAG). */
	dependsOn?: string[];
	/** Element ids created, modified, or removed in this step. */
	elements?: string[];
	/** Relationship ids created, modified, or removed in this step. */
	relationships?: string[];
	/** Contract ids established or changed in this step. */
	contracts?: string[];
	/** Non-model artifact ids touched in this step. */
	artifacts?: string[];
	/** Durable requirement ids persisted/updated/retired in this step. */
	requirements?: string[];
	/** Planned test ids written or updated in this step. */
	tests?: string[];
	/** Observable completion criteria for this step. */
	doneWhen?: string[];
}

export type PlanArtifactKind =
	| 'migration'
	| 'config'
	| 'docs'
	| 'requirement-doc'
	| 'catalog'
	| 'rule'
	| 'profile'
	| 'test-infra'
	| 'ci'
	| 'other';

export interface PlanArtifact {
	id: string;
	/** Path or glob relative to repository root. */
	path: string;
	kind?: PlanArtifactKind;
	/** Change state from the profile (new, modified, removed, …). */
	change?: string;
	summary?: string;
	details?: string | string[];
}

export type PlanTestLayer = 'unit' | 'contract' | 'integration' | 'e2e' | 'manual';

export interface PlanTestStep {
	/** What the user or test harness does in this step. */
	action: string;
	/** Observable outcome or assertion verified after the action. */
	expect?: string;
}

export interface PlanTest {
	id: string;
	title: string;
	layer?: PlanTestLayer;
	/** Target test file or workflow spec path. */
	spec?: string;
	/** Change state (`new`, `modified`, `reused`, `removed`). */
	change?: string;
	/** Optional external/canonical test case identifier (e.g. `TC-001`). */
	testCaseId?: string;
	/** Expected unit test names or workflow IDs inside `spec` for automated conformance checking. */
	testNames?: string[];
	/** Ids of requirements, scenarios, contracts, or elements this test proves. */
	verifies?: string[];
	/** Starting state, fixtures, datasets, or environment mode required before step 1. */
	preconditions?: string[];
	/** Human-readable numbered test script (especially for E2E / integration workflows). */
	steps?: Array<string | PlanTestStep>;
	/** Observable behaviors / invariants asserted and regressions caught. */
	asserts?: string[];
	/** Expected proof artifacts produced at PR time (e.g. `E2E .webm video`, `Vitest pass log`). */
	evidence?: string[];
	details?: string | string[];
}

export type PlanGateScope = 'step' | 'plan' | 'full';

export interface PlanGate {
	id: string;
	label: string;
	command: string;
	scope?: PlanGateScope;
	when?: string;
}

/* ------------------------------------------------------------------ */
/* Review Comments                                                     */
/* ------------------------------------------------------------------ */

export type CommentStatus = 'open' | 'resolved';

export type CommentTargetKind =
	| 'model'
	| 'requirement'
	| 'scenario'
	| 'view'
	| 'element'
	| 'relationship'
	| 'contract'
	| 'sequence'
	| 'tour'
	| 'planStep'
	| 'test'
	| 'artifact'
	| 'gate'
	| 'note';

export interface CommentTarget {
	kind: CommentTargetKind;
	/** Target item id (omitted when `kind === 'model'`). */
	id?: string;
	/** Optional sub-target: element member (`field:x`, `part:x`, `tie:x`), contract clause, sequence step id/index, or tour step id. */
	subId?: string;
}

export interface CommentReply {
	id?: string;
	author?: string;
	createdAt?: string;
	body: string;
}

export interface Comment {
	id: string;
	target: CommentTarget;
	/** Snapshot of the target's display label captured at creation time, so resolved comments remain legible if the target is removed. */
	targetLabel?: string;
	status: CommentStatus;
	body: string;
	author?: string;
	createdAt?: string;
	resolvedAt?: string;
	resolvedBy?: string;
	resolution?: string;
	replies?: CommentReply[];
}

export interface Sequence {
	id: string;
	title: string;
	subtitle?: string;
	/** What the reviewer should check in this flow. Shown in the review focus card. */
	focus?: string[];
	/** Default C4 view id to animate this sequence onto (defaults to the first engineering view, else the first view). */
	view?: string;
	/** Explicit lifeline order (element ids). Inferred from step order when omitted. */
	participants?: SequenceParticipantRef[];
	/** Container groups collapsed into single container lifelines by default (`"all"` or container element ids). */
	collapsed?: CollapseSpec;
	/** Container groups kept expanded by default (most useful alongside `collapsed: "all"`). */
	expanded?: string[];
	/** Ordered messages, control-flow blocks and inline notes. */
	steps: SequenceItem[];
}

export type SequenceParticipantRef = string | { element: string; label?: string };

export type SequenceItem = SequenceMessage | SequenceBlock | SequenceNote;

export interface SequenceMessage {
	id?: string;
	/** Optional discriminator (default `'message'`). */
	type?: 'message';
	/** Optional link to `model.relationships[]`; inherits from, to, kind, enforcement, contract and change. */
	relationship?: string;
	/** Required when `relationship` is omitted; validated against `relationship` when both are given. */
	from?: string;
	to?: string;
	/** `'call'` (default, filled arrow), `'async'` (open arrow), `'return'` (dashed arrow; flips a linked relationship). */
	style?: 'call' | 'async' | 'return';
	/** Short action label (<= labelMaxChars). Falls back to the linked relationship's label or kind. */
	label?: string;
	/** Compact data payload summary (e.g. `"{ orderId, body }"`). Shown on the arrow and animation HUD. */
	data?: string;
	details?: string | string[];
	/** Enforcement level (inherited from `relationship` when linked). */
	enforcement?: string;
	/** Contract id (inherited from `relationship` when linked). */
	contract?: string;
	/** Change state (inherited from `relationship` when linked). */
	change?: string;
}

export interface SequenceBranch {
	label?: string;
	steps: SequenceItem[];
}

export interface SequenceBlock {
	id?: string;
	type: 'alt' | 'opt' | 'loop' | 'par';
	/** Guard condition, loop predicate or parallel label. */
	label: string;
	/** Primary branch / body steps. */
	steps: SequenceItem[];
	/** Additional branches (`alt` else/else-if branches or `par` concurrent lanes). */
	branches?: SequenceBranch[];
}

export interface SequenceNote {
	id?: string;
	type: 'note';
	/** Lifeline element id(s) the note spans; omit for a full-width note. */
	on?: string | string[];
	kind?: 'focus' | 'risk' | 'note' | 'question';
	text: string;
}

export interface Scenario {
	id: string;
	title: string;
}

/**
 * A guided review: an ordered list of viewer states with narration. Each step is what a person
 * would do for the reviewer — switch view, select, highlight, trace a path — plus a short text.
 */
export interface Tour {
	id: string;
	title: string;
	summary?: string;
	/**
	 * `"full"` requires this tour on its own to cover every review item; `"focused"` scopes it to a
	 * subset of the design (validated via union coverage across all authored tours).
	 */
	scope?: 'full' | 'focused';
	/** Short reviewer/subsystem tag shown in tour switchers and index pages (e.g. "Overview", "Frontend"). */
	audience?: string;
	/**
	 * Whether docent prepends the generated requirements step when `model.requirements` is non-empty.
	 * Defaults to `true` for full/single/first tours and `false` for additional `scope: "focused"` tours.
	 */
	includeRequirementsStep?: boolean;
	steps: TourStep[];
	/**
	 * Written by the tool only: `plan` marks the tour docent synthesizes from `model.plan`.
	 * Not part of the JSON schema.
	 */
	generated?: 'plan';
}

export interface TourStep {
	/** Unique within the tour; used in deep links (`#tour=<tour>&step=<step>`). */
	id: string;
	title: string;
	/** Short markdown narration (a few sentences; **bold**, `code`, lists). */
	body?: string;
	/** View id the step is shown in. */
	view: string;
	/** Element or relationship ids to spotlight. A frame spotlights everything inside it. */
	focus?: string[];
	/** Element or relationship id to select (opens the details panel). */
	select?: string;
	/** Light every item matching any of these (same as clicking key rows). */
	highlight?: TourHighlight;
	/** Ordered relationship ids, numbered ①②③ along the connectors. `{ "jump": … }` marks an intended gap. */
	path?: TourPathEntry[];
	/** Note ids to spotlight (their targets light up; the cards are emphasised). */
	notes?: string[];
	/** Dim everything not lit by this step. Default true when focus, path, select, notes or highlight is set. */
	dimOthers?: boolean;
	/** Hide reused context (the viewer's "Only changes"). */
	onlyChanges?: boolean;
	/** Override which containers are collapsed on this step (`"all"`, an array of container ids, or `[]` for none). */
	collapsed?: CollapseSpec;
	/** Containers kept expanded on this step (overrides view or step `collapsed`). */
	expanded?: string[];
	/** Ids of the scenarios this step walks. Shown under the narration. */
	scenarios?: string[];
	/** Ids of the requirements this step shows being met. Shown under the narration. */
	requirements?: string[];
	/**
	 * Written by the tool only: `requirements` marks the step docent puts first in every authored
	 * tour of a model with requirements (DECISIONS 84); `plan-overview`, `plan-step`, and
	 * `plan-ship` mark steps of the generated plan tour. Not part of the JSON schema.
	 */
	generated?: 'requirements' | 'plan-overview' | 'plan-step' | 'plan-ship';
	/** Written by the tool only: links a generated plan-tour step to its `PlanStep.id`. */
	planStepId?: string;
	/** Written by the tool only: 1-based execution wave number for a generated plan-tour step. */
	planWave?: number;
	/** Written by the tool only: true when other steps share this wave and can run in parallel. */
	planParallel?: boolean;
}

export interface TourHighlight {
	/** Pattern ids (catalogued or proposed). */
	patterns?: string[];
	/** Change state ids from the profile (new, modified, removed, …). */
	change?: string[];
	/** Enforcement ids from the profile (data connectors). */
	enforcement?: string[];
	/** Every element whose pattern is proposed (in `proposedPatterns`). */
	proposed?: boolean;
	/** Every element that is bespoke, or has a bespoke part. */
	bespoke?: boolean;
}

/** A relationship id, or an intentional gap between two contiguous runs. */
export type TourPathEntry = string | { jump: true; text?: string };

export interface View {
	id: string;
	/** A view kind defined in the profile (e.g. "engineering", "product"). */
	kind: string;
	title: string;
	subtitle?: string;
	/** What the reviewer must check first. Rendered as a "review focus" card. */
	focus?: string[];
	/** Element ids. Ancestors of included elements are included automatically. Omit = all elements allowed in this view. */
	include?: string[];
	exclude?: string[];
	/** Relationship ids hidden in this view (the model keeps them). */
	omitRelationships?: string[];
	direction?: Direction;
	/** Field rendering for data elements in this view. Default "all". */
	fields?: 'all' | 'changed' | 'none';
	/** Containers collapsed by default in this view (`"all"` or an array of container element ids). */
	collapsed?: CollapseSpec;
	/** Containers kept expanded by default (most useful alongside `collapsed: "all"`). */
	expanded?: string[];
}

/** Container collapse setting: `"all"` collapses every collapsible container; an array collapses those ids. */
export type CollapseSpec = 'all' | string[];

/** `auto` lays out both top-down and left-right and keeps the better result. */
export type Direction = 'right' | 'down' | 'left' | 'up' | 'auto';

export interface Element {
	id: string;
	/** An element kind defined in the profile (system, container, component, data, product, library, …). */
	kind: string;
	parent?: string;
	/** Short title (≤ ~40 chars). */
	title: string;
	/** One line (≤ ~64 chars). */
	subtitle?: string;
	/** Concise one-sentence summary of how a modified element's responsibilities change (≤ ~96 chars). */
	changeSummary?: string;
	/** Long text: footnotes in static SVG, side panel in the viewer. */
	details?: string | string[];
	/** Pattern id from the profile catalog or `proposedPatterns`. `null` = deliberately no pattern. */
	pattern?: string | null;
	/** How well the element follows its pattern. Default "full". */
	patternFit?: 'full' | 'partial';
	/**
	 * A one-off that follows no pattern on purpose: the reason, in one line. Stands in place of
	 * `pattern` (never beside it) and is drawn and reviewed as its own state.
	 */
	bespoke?: string;
	/** Additional patterns that apply (e.g. data patterns on a table). */
	patterns?: string[];
	/** Change state id from the profile (new, modified, reused, removed). Missing = lint warning, drawn as reused. */
	change?: string;
	/** Lifecycle state id from the profile (draft, released, …). */
	lifecycle?: string;
	/** Model area for colour in area-coloured views (product, system, …). Inherited from the parent. */
	area?: string;
	/** Ids of `library` elements used inside this element. */
	libraries?: string[];
	/** Library version/label shown in the chip (library elements). */
	version?: string;
	fields?: Field[];
	indexes?: Index[];
	ties?: Tie[];
	/** Grouped members that carry their own pattern/change. */
	parts?: Part[];
	divergence?: Divergence;
	/** Product → engineering mapping. */
	implementedBy?: string[];
	/** Short text for the mapping footer (otherwise derived from implementedBy titles). */
	mappingLabel?: string;
	/**
	 * Where the element lives in the repository: `path`, `path#Name` or `path#Outer.Inner`, relative
	 * to the repository root; also `path#LIST[name='x']` (an array entry), `path#f('text')` (a call
	 * statement) and `path#f.case('x')`. Several when it spans definitions or files. Not rendered.
	 */
	code?: string[];
	/** Ids of the requirements this element exists to meet. Lights it when the requirement is picked. */
	satisfies?: string[];
	/** Restrict this element to these view ids. */
	views?: string[];
	/**
	 * `removed`: an earlier version of the model had this item and this version does not. Written by
	 * `docent diff --out` so the item can still be drawn; not for authoring.
	 */
	revision?: 'removed';
}

export interface Field {
	id: string;
	title?: string;
	type?: string;
	change?: string;
	note?: string;
}

export interface Index {
	id: string;
	fields: string[];
	change?: string;
}

export interface Tie {
	/** Stable name for comparing versions of the model. Without it the pair of fields is the name. */
	id?: string;
	/** Two field ids of the same element that must agree. */
	fields: [string, string];
	/** What must be true. */
	label?: string;
	enforcement?: string;
	change?: string;
	divergence?: Divergence;
}

export interface Part {
	/** Stable name for comparing versions of the model. Without it the title is the name. */
	id?: string;
	title: string;
	pattern?: string | null;
	/** How well the part follows its pattern. Default "full". */
	patternFit?: 'full' | 'partial';
	/** A one-off part: the reason, in one line (see `Element.bespoke`). */
	bespoke?: string;
	change?: string;
	/** Where this part lives in the repository (see `Element.code`). */
	code?: string[];
}

export type Divergence = string | { id: string; text?: string };

export interface Relationship {
	id: string;
	from: string;
	to: string;
	/** Relationship kind id from the profile. */
	kind: string;
	enforcement?: string;
	change?: string;
	/** Short label (≤ ~40 chars). */
	label?: string;
	details?: string | string[];
	contract?: string;
	divergence?: Divergence;
	/** Illustrative scenario delta, independent of feature change. */
	delta?: 'added' | 'removed';
	fromField?: string;
	toField?: string;
	/** Ids of the requirements this connector exists to meet (see `Element.satisfies`). */
	satisfies?: string[];
	views?: string[];
	/** See `Element.revision`. */
	revision?: 'removed';
}

export interface Contract {
	id: string;
	title?: string;
	change?: string;
	/** Named clauses: args, returns, access, limits, ordering, atomicity, security, … */
	clauses: Record<string, string>;
}

export interface Note {
	id?: string;
	/** Element or relationship id. Omit for a view-level note. */
	on?: string;
	kind?: 'focus' | 'risk' | 'note' | 'question';
	title?: string;
	text: string;
	views?: string[];
}

export interface Absence {
	id: string;
	/** Element inside which the caption sits (omit = view root). */
	parent?: string;
	text: string;
	views?: string[];
}

/* ------------------------------------------------------------------ */
/* Profile                                                             */
/* ------------------------------------------------------------------ */

export type LineStyle = 'solid' | 'dashed' | 'dotted' | 'long-dash' | 'double';
export type ArrowHead = 'filled' | 'open' | 'diamond' | 'none';
export type Corners = 'sharp' | 'rounded';

export type ProfileCatalog = 'elementKinds' | 'patternFamilies' | 'patterns' | 'relationshipKinds' | 'enforcement' | 'changeStates' | 'lifecycle' | 'areas' | 'views';

export interface Profile {
	profileVersion: 0;
	id: string;
	title: string;
	/** "default" = the built-in docent default profile; entries here override/add. */
	extends?: string;
	/** Catalogs that take nothing from the extended profile: they hold only this profile's entries. */
	replaces?: ProfileCatalog[];
	elementKinds: Record<string, ElementKindDef>;
	patternFamilies: Record<string, PatternFamilyDef>;
	patterns: Record<string, Omit<PatternDef, 'id'>>;
	relationshipKinds: Record<string, RelationshipKindDef>;
	enforcement: Record<string, EnforcementDef>;
	changeStates: Record<string, ChangeStateDef>;
	lifecycle: Record<string, LifecycleDef>;
	areas: Record<string, AreaDef>;
	views: Record<string, ViewNotation>;
	/** Optional project-owned durable requirements conventions (categories, ID patterns, canonical store pointer). */
	requirements?: ProfileRequirementsConfig;
	rules?: LintRules;
	divergenceColour?: string;
}

export interface ProfileRequirementCategory {
	label: string;
	/** Optional regex validated against durable requirement IDs of this category. */
	idPattern?: string;
	/**
	 * Allowed parent category IDs for requirements of this category. An empty array marks a
	 * top-level root category. Key order in `profile.requirements.categories` defines tree depth.
	 */
	allowedParents?: string[];
	/**
	 * Whether `plan.tests[].verifies` may trace directly to requirements in this category (default
	 * `true`). Set `false` for intermediate levels that decompose into child verifiable categories.
	 */
	verifiable?: boolean;
}

export interface ProfileRequirementsStore {
	/** Descriptive store kind (e.g. `markdown`, `sequence-docs`, `cli`, `tracker`). */
	kind?: string;
	/** Canonical store location in the repository (e.g. `docs/requirements/`). */
	location?: string;
	/** Link or repo path to the project's requirements handling guide. */
	docs?: string;
	/** Short human/agent hint on how approved requirement changes are applied. */
	applyHint?: string;
}

export interface ProfileRequirementsConfig {
	categories?: Record<string, ProfileRequirementCategory>;
	store?: ProfileRequirementsStore;
}

/** element = card, or titled frame when it has children in the view; library = chip inside its users. */
export type ElementRole = 'element' | 'library';

export interface ElementKindDef {
	label: string;
	role?: ElementRole;
	icon?: string;
	area?: string;
	/** Allowed parent kinds (omit = any). */
	parents?: string[];
	/**
	 * What an element of this kind is: a `container` that holds others, `code`, `data`, or a
	 * `product` concept. Omit for a kind that is none of these (a person, an external system).
	 * Code and data are expected to state a pattern or to be bespoke (`rules.missingPattern`).
	 */
	category?: KindCategory;
}

export type KindCategory = 'container' | 'code' | 'data' | 'product';

export interface PatternFamilyDef {
	label: string;
	icon: string;
	colour: string;
}

export interface PatternNamingRule {
	/** Allowed title suffixes (case-insensitive, e.g. `["Page", "Store"]`). Matching an allowed suffix satisfies the rule and skips `forbidden`. */
	suffix?: string[];
	/** Disallowed words or phrases in element titles (e.g. `["Manager", "Helper"]`). */
	forbidden?: string[];
	/** Short guidance appended to `pattern-naming` lint warnings. */
	hint?: string;
}

export interface PatternDef {
	id: string;
	label: string;
	family: string;
	/** "catalogued" (default) or "proposed". */
	status?: 'catalogued' | 'proposed';
	icon?: string;
	/** Node colour for this pattern (default: the family colour). */
	colour?: string;
	catalog?: string;
	description?: string;
	/** The pattern's reference implementation: code references, as on an element (`Element.code`). */
	code?: string[];
	/** Optional element title naming convention checked by `rules.patternNaming`. */
	naming?: PatternNamingRule;
}

export interface RelationshipKindDef {
	label: string;
	category: 'runtime' | 'data' | 'reference' | 'trace' | 'lifecycle';
	/** Arrow at the `to` end (forward), none, or both ends. */
	direction?: 'forward' | 'none' | 'both';
	arrow?: ArrowHead;
	/** Lint: relationship must state enforcement. */
	enforcementRequired?: boolean;
	/** Used when the view colours connectors by kind. */
	colour?: string;
	line?: LineStyle;
}

export interface EnforcementDef {
	label: string;
	description?: string;
	colour: string;
	line: LineStyle;
	width?: number;
}

export interface ChangeStateDef {
	label: string;
	/** Visual treatment from the docent change vocabulary. */
	style: 'new' | 'modified' | 'reused' | 'removed';
	badge?: string;
}

export interface LifecycleDef {
	label: string;
	border: 'solid' | 'dashed';
	colour: string;
	fill?: string;
	glyph?: 'lock' | 'none';
}

export interface AreaDef {
	label: string;
	colour: string;
	fill: string;
}

export interface ViewNotation {
	label: string;
	corners: Corners;
	colour: {
		/** Hue on nodes: area colour, pattern-family colour, or none. */
		nodes: 'area' | 'pattern' | 'none';
		/** Hue on connectors: by enforcement, by relationship kind, or none. */
		edges: 'enforcement' | 'kind' | 'none';
		/** The single sentence a reader learns: what colour means in this view. */
		meaning: string;
	};
	/** Lint: siblings must not chain (A→B→C among siblings). */
	forbidSiblingChains?: boolean;
	direction?: Direction;
}

export type Severity = 'error' | 'warning' | 'off';

export interface LintRules {
	missingEnforcement?: Severity;
	missingChange?: Severity;
	siblingChains?: Severity;
	textBudget?: Severity;
	removedWithLiveEdges?: Severity;
	/** Tour coverage: changed / proposed / risk / divergence items no step shows. Default warning. */
	tourCoverage?: Severity;
	/** A new or modified element of a code or data kind that states neither a pattern nor `bespoke`. */
	missingPattern?: Severity;
	/** A cross-element, non-return sequence message that does not link to a model relationship. Default warning. */
	unlinkedSequenceMessage?: Severity;
	/**
	 * A model with a tour but no requirements, and requirements (or constraints) that no tour step
	 * names. Default warning.
	 */
	requirementCoverage?: Severity;
	/** Durable requirement with a canonical mutation (new/modified/removed) missing a `target` when the profile declares a store. Default warning. */
	durableRequirementTarget?: Severity;
	/** Durable requirement ID not matching the profile category's `idPattern`. Default warning. */
	requirementIdPattern?: Severity;
	/** Requirement parent/category hierarchy violation when profile categories declare `allowedParents`. Default warning. */
	requirementHierarchy?: Severity;
	/** Test in `plan.tests[].verifies` tracing directly to a requirement category with `verifiable: false`. Default error. */
	illegalTestTrace?: Severity;
	/** Changed elements, relationships, contracts, artifacts, or durable requirement mutations not assigned to any `plan.steps[]`. Default warning when steps exist. */
	planCoverage?: Severity;
	/** Addressed requirements, constraints, or scenarios not verified by any `plan.tests[]`. Default warning when `plan` exists. */
	testCoverage?: Severity;
	/** A modified element missing `changeSummary`. Default `"off"` (opt-in per profile). */
	missingChangeSummary?: Severity;
	/** An element title violating its primary pattern's `naming` rule (`suffix` / `forbidden`). Default `"warning"`. */
	patternNaming?: Severity;
	titleMaxChars?: number;
	subtitleMaxChars?: number;
	changeSummaryMaxChars?: number;
	labelMaxChars?: number;
	/** Budget for a requirement's title (default 120). */
	requirementMaxChars?: number;
}

/** A profile as written on disk: every catalog is optional when it `extends` another profile. */
export type ProfileInput = Partial<Omit<Profile, 'profileVersion' | 'id' | 'title'>> & {
	profileVersion: 0;
	id: string;
	title: string;
};
