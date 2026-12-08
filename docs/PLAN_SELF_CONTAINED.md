# docent — Self-Contained Plans: Implementation Order, Durable Requirements, and Inline Review Comments

**Status:** Approved for implementation · **Date:** 2026-12-08 · **Schema:** Additive on `schemaVersion: 1`, `profileVersion: 0`

This durable plan captures the complete architecture, data model, validation/diff semantics, CLI surface, viewer UX, and process integration for turning a `docent` model into a self-contained design + implementation + review document.

---

## 1. Goals & Two-Stage Workflow

A single `*.docent.json` file should support the complete lifecycle of planning and reviewing a software change:

1. **Stage 1 — Requirements & Design Review (existing + enhanced):**
   - Review the requirements (clearly separating **durable** canonical requirements from **plan-local** framing), C4 views, contracts, runtime sequences, and guided tour.
   - Agree on *what* is being built and *why*.
2. **Stage 2 — Implementation Plan (new, optional `plan` block):**
   - Add dependency-ordered implementation slices (`steps[]` with `dependsOn`), non-diagram changes (`artifacts[]`), planned verification (`tests[]`), and optional `gates[]` in the **same JSON file**.
   - `docent diff --only structure` stays empty between Stage 1 and Stage 2, proving the agreed design was not silently altered.
3. **Cross-Cutting — Inline Review Comments (new, top-level `comments[]`):**
   - Reviewers click any item in the viewer (elements, edges, contracts, requirements, sequences/steps, tour steps, plan steps, tests, artifacts, or the whole model) and leave comments stored directly in the JSON file.
   - Reviewers then ask an AI to review all open comments (`docent comments <model> --open`), address them, reply, and resolve them.

All additions are **strictly additive** on `schemaVersion: 1` and `profileVersion: 0`: existing models and design-only models remain valid with zero changes.

---

## 2. Feature 1: Plan-Local vs. Durable Requirements & Repo Hooks

### Problem
Previously `model.requirements[]` did not distinguish between:
- **Plan-local framing** (ephemeral to one change: out-of-scope boundaries, temporary assumptions, delivery constraints), and
- **Durable system/product requirements** (persisted in a repository's canonical requirements store — either existing requirements referenced by the change, or new/modified/retired requirements created and persisted when the plan is implemented).

### Data Model (`Requirement` extensions, additive)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `persistence` | `'plan' \| 'durable'` | `'plan'` | Ephemeral plan framing vs. canonical repo-persisted requirement |
| `change` | `string` (profile change state: `new \| modified \| reused \| removed`) | — | For durable requirements: what implementing this plan does to the canonical store (`reused` = referenced unchanged; `new`/`modified`/`removed` = canonical mutation approved with this plan) |
| `category` | `string` | — | Optional durable taxonomy (`functional`, `non-functional`, `operational`, `actor`, `use-case`, `workflow`, `invariant`, or profile-defined) |
| `parent` | `string` | — | Optional upward trace link (e.g. `UC-04`), keeping links one-directional |
| `target` | `string` | — | Optional location/identifier in the repo's canonical store where this durable requirement lives or will be written (e.g. `docs/requirements/sequences/UC-04_owner_takeover.md` or CLI/tracker target) |
| `externalId` | `string` | — | Optional canonical/external ID when `id` is a short local alias (using canonical IDs like `FR-4.1` directly as `id` is also supported) |

### Profile Configuration (optional, process-agnostic)

`Profile.requirements?: ProfileRequirementsConfig`:
- `categories?: Record<string, { label: string; idPattern?: string }>` — optional durable categories and ID regex validation.
- `store?: { kind?: string; location?: string; docs?: string; applyHint?: string }` — descriptive metadata pointing at the repo's canonical store. `docent` never mutates repo requirement files directly; it stays decoupled from any repo's storage format.

### New Lint Rules (in `profile.rules`, configurable `error | warning | off`)
- `durableRequirementTarget` (default `'warning'` when `profile.requirements?.store` is set, `'off'` otherwise): warns if a `durable` requirement with `change` style `new | modified | removed` omits `target`.
- `requirementIdPattern` (default `'warning'`): warns if a requirement's `id` (or `externalId`) fails `profile.requirements.categories[category].idPattern`.
- Existing `requirementCoverage`: continues to check that `requirement` and `constraint` items (excluding `removed`/retired durable requirements) are named by at least one tour step.

### CLI & Engineering-Agents Integration
- **`docent requirements <model> [--durable | --plan] [--changes] [--json | --markdown]`** prints a deterministic manifest:
  - Referenced durable requirements (`reused`) → directly supplies `Requirement refs`.
  - Proposed durable mutations (`new`, `modified`, `removed`) grouped by `target` → exact canonical requirement edits to apply via the repo's documented hook (Markdown edit, sequence-doc update, or `<req-cli>`).
  - Plan-local requirements (`plan`) → stays in the plan, never written to canonical docs.
  - Verification matrix (`requirement → elements/relationships → plan steps → tests`).
- **How `engineering-agents` hooks are fulfilled without coupling `docent` to `engineering-agents`:**
  1. `scope`/`plan`: author queries repo hooks (`AGENTS.md`), populates `model.requirements[]` with `persistence: "durable"` + `change` + `target`.
  2. Approval gate: Tour Step 1 and the Requirements panel group **Canonical Requirement Changes to Persist** prominently above **Existing Durable Requirements** and **Plan Scope & Framing**. Approving the tour approves the canonical delta.
  3. `implement`: executes the plan step referencing durable requirement IDs, applying the manifest via the repo's documented requirements hook.
  4. `model-check` / `review`: reads approved non-code file paths from `plan.artifacts[].path` ∪ `requirements[durable & change != reused].target`, and verifies `plan.tests[]` covers every new/modified durable requirement.

---

## 3. Feature 2: Implementation Plan (`model.plan`)

### Data Model (`Model.plan?: ImplementationPlan`)

```ts
export interface ImplementationPlan {
  summary?: string;
  steps?: PlanStep[];
  artifacts?: PlanArtifact[];
  tests?: PlanTest[];
  gates?: PlanGate[];
}

export interface PlanStep {
  id: string;
  title: string;
  summary?: string;
  details?: string | string[];
  /** Step ids that must complete before this step starts. Forms a DAG; independent steps form parallel waves. */
  dependsOn?: string[];
  /** Model element ids built/modified/removed in this step. */
  elements?: string[];
  /** Model relationship ids built/modified/removed in this step. */
  relationships?: string[];
  /** Contract ids established/changed in this step. */
  contracts?: string[];
  /** Non-model artifact ids touched in this step. */
  artifacts?: string[];
  /** Durable requirement ids created/updated/retired in this step. */
  requirements?: string[];
  /** Planned test ids written or extended in this step. */
  tests?: string[];
  /** Observable completion criteria for this step. */
  doneWhen?: string[];
}

export interface PlanArtifact {
  id: string;
  /** Path or glob relative to repo root (migrations, config, docs, catalog/rule/profile files). */
  path: string;
  kind?: 'migration' | 'config' | 'docs' | 'requirement-doc' | 'catalog' | 'rule' | 'profile' | 'test-infra' | 'ci' | 'other';
  change?: string;
  summary?: string;
  details?: string | string[];
}

export interface PlanTest {
  id: string;
  title: string;
  layer?: 'unit' | 'contract' | 'integration' | 'e2e' | 'manual';
  /** Test file or workflow spec path. */
  spec?: string;
  change?: string;
  /** Requirement, scenario, contract, or element ids this test proves. */
  verifies?: string[];
  /** Observable behaviors / invariants asserted and regressions caught. */
  asserts?: string[];
  details?: string | string[];
}

export interface PlanGate {
  id: string;
  label: string;
  command: string;
  scope?: 'step' | 'plan' | 'full';
  when?: string;
}
```

### Semantics, Validation & Diffing
- **DAG & Waves (`src/lib/model/plan.ts`):**
  - `validatePlan(model, profile)` checks: unique IDs across `steps`, `artifacts`, `tests`, `gates`; all references (`dependsOn`, `elements`, `relationships`, `contracts`, `artifacts`, `requirements`, `tests`, `verifies`) resolve; no dependency cycles (`plan-cycle` error).
  - `computePlanWaves(steps)` groups steps into topological execution waves (`wave 0`, `wave 1`, ...) so the viewer and CLI clearly show sequential dependencies and parallelizable tracks.
  - `planCoverage(model, profile)` (lint rule `planCoverage`, default `'warning'` when `model.plan?.steps?.length` is present): checks that every `new`, `modified`, or `removed` element, relationship, contract, artifact, and every mutated (`new`/`modified`/`removed`) durable requirement is assigned to at least one step.
  - `testCoverage(model, profile)` (lint rule `testCoverage`, default `'warning'` when `model.plan` is present): checks that every addressed requirement/constraint (including mutated durable requirements) and scenario is listed in at least one `plan.tests[].verifies`.
- **Diff Aspect (`'plan'`):**
  - Added to `ASPECT_NAMES` in `src/lib/model/diff.ts`.
  - Plan steps, artifacts, tests, and gates diff under aspect `'plan'` (titles/details/summaries as `'text'`), never polluting `'structure'`.

### Viewer UX (`PlanView.svelte`)
- Dedicated **`Plan`** tab in the top toolbar whenever `model.plan` is present (deep-linkable via `?tab=plan` and `?step=<stepId>`).
- **Execution waves / dependency lanes:** Renders waves horizontally/vertically with explicit dependency chips (`Depends on: S1`) and parallel-track indicators.
- **Interactive step cards:** Show elements, relationships, contracts, artifacts, durable requirement updates, tests, and `doneWhen` criteria.
- **"Show on diagram" button** on every step: switches to the engineering view (or relevant view) and spotlights that step's elements & relationships via `FilterState`, plus a step-through bar (`Prev step` / `Next step`) to walk the incremental build directly over the C4 architecture!
- **Tests matrix:** Filterable by layer (`unit` / `contract` / `integration` / `e2e` / `manual`), showing spec path, assertions, and clickable `verifies` links.
- **Artifacts & Durable Requirement Changes & Gates** sections with copyable commands and inline comment triggers.

---

## 4. Feature 3: Inline Review Comments (`model.comments[]`)

### Storage Decision: Top-Level `comments[]` with Typed Targets
Comments are stored in a top-level `comments[]` array inside `model.docent.json` (not embedded inside each object), mirroring `notes[]`:
- One place for humans and AIs to read all review feedback (`docent comments <model> --open`).
- Comments survive when the AI deletes or refactors the targeted element (resolved comments remain valid audit history with a snapshotted `targetLabel`).
- Cleanly separated from author-written `notes[]` (which render on static SVGs and count toward `tour-coverage`).
- Own diff aspect (`'comments'`) in `src/lib/model/diff.ts` so review chatter never triggers `structure` diffs or re-approval stops.

### Data Model

```ts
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
  /** Target item id (omitted when kind === 'model'). */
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
  /** Snapshot of target display title captured at creation so resolved threads stay readable if target is removed. */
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
```

### Validation Rules
- Duplicate comment IDs or empty body → error.
- Open comment pointing to a nonexistent target → warning (`orphaned-comment`).
- Resolved comment pointing to a removed target → valid.
- Open comments **never** fail `docent validate --strict`; use `docent comments <model> --open --fail-on-open` for approval gates.

### Persistence (Local Write-Back + Offline Fallback)
1. **`docent view <model>` (`src/lib/cli/serve.ts`):**
   - Exposes `PATCH /__docent/comments` on `127.0.0.1` only (and `OPTIONS` / JSON body validation).
   - Server reads the current model file from disk, validates the incoming `comments[]` array against the schema, replaces **only** the top-level `comments` property (preserving all other keys and indentation), and writes atomically (`writeFileSync` to temp + `renameSync`).
   - Suppresses self-triggered SSE reload echoes for ~300ms so saving a comment never jolts the viewer or steals focus, while external edits by an AI still live-reload immediately.
2. **Standalone HTML (`file://`) or drag-and-dropped `/viewer`:**
   - Persists comment edits in memory + `localStorage` (keyed by model id/title).
   - Provides **"Download JSON"** (complete model with comments merged) and **"Copy open comments"** (formatted prompt/JSON for pasting to an AI).

### CLI Commands (`docent comments`)
- `docent comments <model> [--open | --resolved | --all] [--json] [--fail-on-open]` — lists comments with resolved target context (title, kind, summary) so an AI or human can review them immediately.
- `docent comments add <model> --target <kind[:id[:subId]]> --body <text> [--author <name>]`
- `docent comments reply <model> <commentId> --body <text> [--author <name>]`
- `docent comments resolve <model> <commentId> [--resolution <text>] [--by <name>]`
- `docent comments reopen <model> <commentId>`

### Viewer UI (`CommentThread.svelte` + `CommentsDrawer.svelte`)
- Toolbar button `💬 N` opens the global Comments Drawer (filter `Open` / `Resolved` / `All`, add model-level comment, reply, resolve/reopen, and click any comment to jump straight to its target across Views, Sequences, Requirements, or Plan tab).
- Inline `CommentThread` embedded inside:
  - `Panel.svelte` (elements, relationships, contracts)
  - `SequencePanel.svelte` (participants, sequence messages)
  - `RequirementsPanel.svelte` (per-requirement quick comment trigger + inline drawer/thread)
  - `TourCard.svelte` (comment on the current tour step or spotlighted item)
  - `PlanView.svelte` (per-step, per-test, per-artifact, per-gate)
- Open-comment badges drawn on C4 cards (`DiagramNode.svelte`) and edges (`DiagramEdge.svelte`) when open comments target them.

---

## 5. Implementation Phases & Acceptance Gates

| Phase | Scope | Acceptance Criteria |
|---|---|---|
| **1. Core Model, Schema, Validation, Diff** | `types.ts`, `schema.ts`, `schema/*.json`, `profile/resolve.ts`, `model/requirements.ts`, `model/plan.ts`, `model/comments.ts`, `model/validate.ts`, `model/diff.ts`, `model/diff-tour.ts`, unit tests | `pnpm gen:schema`, `pnpm check`, `pnpm test` green; schema-completeness diff test covers every new property |
| **2. CLI, Local Write-Back Server & Static Output** | `cli/serve.ts` (`PATCH /__docent/comments`), `cli/main.ts` (`docent comments`, `docent requirements`, updated `validate`), `render/page.ts` (durable req badges + plan appendix), tests | `serve.test.ts` proves atomic comments-only write-back preserves formatting & concurrent model edits; `main.test.ts` covers all new subcommands |
| **3. Viewer UI** | `PlanView.svelte`, `CommentThread.svelte`, `CommentsDrawer.svelte`, updates to `RequirementsPanel.svelte`, `TourCard.svelte`, `Panel.svelte`, `SequencePanel.svelte`, `DiagramNode.svelte`, `DiagramEdge.svelte`, `Viewer.svelte`, `state.ts`, `index.ts` | `pnpm check`, `pnpm test`, `pnpm build` (including standalone HTML bundle) green; commenting works in `docent view` and standalone mode |
| **4. Examples, Docs & End-to-End Verification** | `examples/versioned-wiring/model.docent.json`, `docs/AUTHORING.md`, `docs/DECISIONS.md`, `docs/DESIGN.md`, `docs/PLAN.md`, `README.md` | All examples validate cleanly with `--strict`; `pnpm check && pnpm test && pnpm build` pass |
