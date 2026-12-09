# docent — Implementation Plan: Requirement Trace Trees, E2E Test Scripts & Test Manifest (`v0.4.0`)

**Status:** Implemented (`v0.4.0`) · **Date:** 2026-12-08 · **Release:** `0.4.0` (strictly additive on `schemaVersion: 1`, `profileVersion: 0`)

> **Companion vision:** `engineering-agents/docs/approaches/plan_to_pr_conformance_vision.md`
> **Prior milestone (shipped in `v0.3.0`):** [`PLAN_SELF_CONTAINED.md`](PLAN_SELF_CONTAINED.md)

---

## 1. Goal & Scope

Extend `docent` — while keeping it **100% process-agnostic** and **backwards-compatible with `schemaVersion: 1`** — so a single `model.docent.json` can clearly express, validate, visualize, and export:

1. **Full multi-level requirement trace trees** (e.g. `UN → UC → FR → DR → Elements + Tests`, or any profile-defined hierarchy) with profile-driven parent rules and legal test-tracing rules.
2. **Rich verification specs on `plan.tests[]`**, including `change` state (`added | modified | reused`), optional external `testCaseId`, exact `testNames[]`, `preconditions[]`, **human-readable numbered E2E test `steps[]`** (`action` + `expect`), and expected `evidence[]`.
3. **Interactive Requirements Trace Tree & E2E Test Script UI** in the viewer so humans can review the entire requirement-to-test trace chain and every E2E test script before implementation, leaving inline review comments on any node.
4. **Structured `docent tests` CLI manifest** (mirroring `docent requirements`) and clear `docent diff` visibility for test-plan changes so external conformance tools (such as `engineering-agents`'s `model-check.mjs`) can verify shipped tests against the approved plan mechanically.

### Non-goals
- Never hardcode specific requirement taxonomies (`UN/UC/FR/DR`), external trackers, industry-specific terminology, or `engineering-agents` into `docent`. All category names, hierarchy levels, and verifiability rules come strictly from `profile.docent.json`.
- Never execute tests or mutate external requirement/test repositories from `docent`.

---

## 2. Schema & Model Changes (Additive on `schemaVersion: 1`, `profileVersion: 0`)

### 2.1 Profile: `profile.requirements.categories[]`
Extend `ProfileRequirementCategory` (`src/lib/model/types.ts`, `src/lib/model/schema.ts`, `schema/profile.schema.json`):

```ts
export interface ProfileRequirementCategory {
	id: string;
	label: string;
	idPattern?: string;
	/** Allowed parent category IDs for requirements in this category. Empty array means top-level root. */
	allowedParents?: string[];
	/**
	 * Whether tests (`plan.tests[].verifies`) may trace directly to this category.
	 * Default: true. Set `false` for intermediate levels (e.g. FR when tests must trace to DR/UC/UN).
	 */
	verifiable?: boolean;
}
```

- Array order in `profile.requirements.categories` defines top-down tree level order when rendering the Requirements Trace Tree.
- Models without `profile.requirements.categories` behave identically to `v0.3.0`.

### 2.2 Model: Multi-parent `Requirement`
Extend `Requirement` (`src/lib/model/types.ts`, `src/lib/model/schema.ts`, `schema/model.schema.json`):

```ts
export interface Requirement {
	// ...existing fields (id, title, text, kind, source, derived, persistence, change, category, parent, target, externalId)
	/** Multiple parent requirement IDs when a requirement traces to more than one parent (DAG). */
	parents?: string[];
}
```

- Add helper `requirementParents(r: Requirement): string[]` returning the deduplicated union of `r.parent` and `r.parents`.
- Keep `parent` fully supported as single-parent shorthand.

### 2.3 Model: Rich `PlanTest` (E2E scripts, test names & evidence)
Extend `PlanTest` (`src/lib/model/types.ts`, `src/lib/model/schema.ts`, `schema/model.schema.json`):

```ts
export interface PlanTestStep {
	/** What the test or user does in this step. */
	action: string;
	/** Observable outcome or assertion checked after this action. */
	expect?: string;
}

export interface PlanTest {
	id: string;
	title: string;
	layer: 'unit' | 'integration' | 'e2e' | 'manual';
	/** Change state from profile (e.g. 'added' | 'modified' | 'reused'). */
	change?: string;
	/** Optional external/canonical test case ID (e.g. 'TC-001'). */
	testCaseId?: string;
	/** Spec file or workflow path (e.g. 'e2e/checkout.spec.ts'). */
	spec?: string;
	/** Expected unit test names or workflow IDs inside `spec` for conformance checking. */
	testNames?: string[];
	/** Requirement, constraint, scenario, contract, or element IDs this test verifies. */
	verifies?: string[];
	/** Starting state, fixtures, datasets, or stack mode required before step 1. */
	preconditions?: string[];
	/** Human-readable numbered test script (especially for E2E / integration workflows). */
	steps?: Array<string | PlanTestStep>;
	/** Concise summary assertions (continues to work alongside or instead of `steps`). */
	asserts?: string[];
	/** Expected proof artifacts at PR time (e.g. 'E2E .webm video', 'Vitest pass log'). */
	evidence?: string[];
	notes?: string;
}
```

---

## 3. Validation, Coverage & Diff Rules

### 3.1 New profile-driven lint rules (`src/lib/model/requirements.ts`, `src/lib/model/plan.ts`, `src/lib/model/validate.ts`)
1. **`requirement-hierarchy`** (configurable via `profile.rules`, default `warning` when `categories` declare `allowedParents`):
   - Checks that parent IDs declared on a requirement resolve to a requirement in the model (or flags dangling internal references) and have no parent cycles (cycle = `error`).
   - When `allowedParents` is defined on a requirement's category:
     - If `allowedParents` is non-empty and the requirement has no parents (and is not marked as an external root / `reused` ancestor anchor), warn.
     - For every parent present in the model whose category is known, verify `parent.category` is in `allowedParents`.
2. **`illegal-test-trace`** (configurable via `profile.rules`, default `error` when a profile explicitly sets `verifiable: false`):
   - If a `PlanTest.verifies[]` entry references a requirement whose profile category has `verifiable: false` (e.g. an `FR` when tests must trace to `DR`), emit an error/diagnostic naming both the test and requirement and suggesting the verifiable categories.
3. **`test-coverage` refinement**:
   - Exclude requirements whose category has `verifiable: false` (e.g. `FR`) from direct `test-coverage` warnings when they are decomposed into child verifiable requirements (e.g. `DR`s) — so `test-coverage` checks the exact leaf requirements that legally require tests (every active `DR` + every scenario), without noisy false positives on `UN`/`UC`/`FR` ancestor nodes!
   - Still warn if a non-verifiable active requirement has **zero** child requirements implementing it.
4. **E2E script completeness lint (optional rule `e2e-test-steps`, default `info` or profile-configurable)**:
   - When a `PlanTest` has `layer: 'e2e'` and `change !== 'reused'`, optionally warn if neither `steps[]` nor `asserts[]` is provided.
5. **Change state validation on `PlanTest.change`**:
   - If `PlanTest.change` is set, validate it against `profile.changeStates` (same rule as `Requirement.change` and `PlanArtifact.change`).

### 3.2 Tree & trace derivation helpers (`src/lib/model/trace.ts`)
Create a pure, framework-free module (`src/lib/model/trace.ts`, re-exported from `src/lib/index.ts`):
- `requirementParents(r)` — normalized parent IDs.
- `buildRequirementTraceTree(model, profile)` — builds the DAG/tree grouped by category rank:
  - Roots (requirements with no in-model parents), children edges, multi-parent handling (with shared-node reference badges when a node has >1 parent),
  - Per-node attached **implementing design items** (elements/relationships/contracts via `satisfies`),
  - Per-node attached **verifying tests** (`plan.tests[]` whose `verifies` points to this requirement),
  - Per-node **coverage status** (`covered` | `missing-tests` | `missing-design` | `ancestor-only` | `retired`),
  - Ancestor trace chain lookup `requirementAncestry(model, id)` (returns `DR → FR → UC → UN` paths for any requirement or test).
- `buildTestManifest(model, profile, filter?)` — structured manifest of every `PlanTest` with resolved DR/FR/UC/UN ancestry, grouped by layer and change state, for CLI + static appendix + UI.

### 3.3 Diff isolation & test-plan diff clarity (`src/lib/model/diff.ts`)
- Confirm all new `Requirement` fields (`parents`) stay in the existing `requirements` / `structure` diff classification as appropriate (verify `diff.test.ts` covers every schema property!).
- Confirm all new `PlanTest` fields (`change`, `testCaseId`, `testNames`, `preconditions`, `steps`, `evidence`) stay inside the `plan` diff aspect with clear human-readable diff summaries when a test is added, removed, changed in layer/verifies/steps/evidence.

---

## 4. CLI & Static Render Enhancements

### 4.1 New CLI subcommand: `docent tests` (`src/lib/cli/main.ts`)
Mirror `docent requirements`:
```sh
docent tests <model> [--layer unit|integration|e2e|manual] [--change added|modified|reused] [--json|--markdown]
```
- `--json`: emits `{ summary, tests: [{ id, testCaseId, title, layer, change, spec, testNames, verifies, ancestry, preconditions, steps, asserts, evidence }], uncoveredRequirements }` — ready for `engineering-agents`'s `model-check tests` and PR conformance scripts.
- `--markdown`: emits a clean PR-ready Markdown breakdown of unit tests, E2E test scripts (numbered steps), DR traces, and expected evidence.

### 4.2 Enriched `docent requirements` & static appendix (`src/lib/cli/main.ts`, `src/lib/render/page.ts`)
- Update `docent requirements --markdown` and `--json` to include `parents[]` and resolved ancestry paths.
- Update `renderAppendix` in `src/lib/render/page.ts` so static Markdown appendices render E2E test `preconditions`, numbered `steps[]` (`Action` → `Expect`), `testCaseId`, `testNames`, and `evidence[]`.

---

## 5. Interactive Viewer UI

### 5.1 Dedicated Requirements Trace Tree (`src/lib/viewer/TraceTreeView.svelte`)
Add a **Trace** top-level tab (shown alongside C4 views, Sequences, and **Plan** whenever the model has hierarchical requirements or requirements + tests) — plus a compact **Tree / List** toggle in `RequirementsPanel.svelte`:
- Renders the full `UN → UC → FR → DR → Implementing Elements + Verifying Tests` tree at full canvas width:
  - Category column/level pills (`UN`, `UC`, `FR`, `DR`, `TEST`),
  - Change-state badges (`reused` subtle context vs. `added` green / `modified` blue / `removed` red),
  - Immediate **Coverage Gap** indicators (e.g. amber pill `0 tests` on an uncovered active `DR`, or `0 elements` when no C4 element satisfies it),
  - Filter bar: `All` | `Changes only` | `Gaps only` | by layer (`unit` / `e2e`),
  - Clicking any `DR` or `Test` opens its detail & inline `CommentThread` (and offers a 1-click **Show on diagram →** jump to spotlight implementing elements on the C4 view),
  - Open comment count badge on every requirement and test node.

### 5.2 Readable E2E Test Scripts in `PlanView.svelte` & `TourCard.svelte`
- In `PlanView.svelte` (**Verification Tests** section):
  - Group cleanly by layer (**E2E**, **Integration**, **Unit**, **Manual**) with change badges (`new` / `modified` / `reused`) and `testCaseId` pills.
  - Show `spec` path and expected `testNames[]` chips.
  - Show clickable `DR` trace pills (with tooltip showing full `DR → FR → UC → UN` ancestry; hover spotlights diagram items).
  - Render **E2E tests** with a structured **Test Script** block:
    - **Preconditions** (compact bullet strip)
    - **Numbered steps** (`1.` Action + `↳ Expect: …` assertion callout)
    - **Expected evidence** chips (e.g. `🎬 E2E .webm video`, `📄 Pass log`)
    - Inline `CommentThread` (`target: { kind: 'test', id: t.id }`).
- In `TourCard.svelte` (**Plan tour**):
  - Expandable compact preview of a step's E2E test script right inside the step card (plus **Open full script in Plan tab →**), and on the closing **Ship & verify** slide include a breakdown of `Unit / Integration / E2E` test counts and required evidence artifacts.

---

## 6. Example, Documentation & Verification

1. **Enrich `examples/profile.docent.json` & `examples/versioned-wiring/model.docent.json`:**
   - Configure `requirements.categories` with `allowedParents` and `verifiable` (demonstrating a clean multi-level hierarchy where intermediate functional requirements decompose into verifiable design requirements).
   - Add multi-level ancestor requirements (`reused`) + feature requirements (`added`/`modified`) + rich E2E `steps[]`, `preconditions[]`, `testNames[]`, and `evidence[]` on the example tests.
   - Ensure `docent validate --strict` stays at `0 error(s), 0 warning(s)`.
2. **Docs:**
   - Update `docs/AUTHORING.md`, `docs/DECISIONS.md`, and `README.md`.
3. **Tests & Gate:**
   - Unit tests: `src/lib/model/trace.test.ts` (tree construction, multi-parent DAG, cycle detection, `requirement-hierarchy`, `illegal-test-trace`, leaf-only `test-coverage`, `buildTestManifest`), extended `src/lib/model/plan.test.ts`, `src/lib/model/diff.test.ts`, and `src/lib/cli/main.test.ts` (`docent tests`).
   - Final gate: `nix develop -c bash -c "pnpm gen:schema && pnpm check && pnpm test && pnpm build"` (0 errors, 0 warnings, `publint` clean).
