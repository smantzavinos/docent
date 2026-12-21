# Writing a docent model

A short reference for whoever writes a model: an agent or an engineer. It covers model schema v0 and profile v0. The full contract is `docent schema model` and `docent schema profile`; larger examples are in the `examples/` directory of the docent repository.

## The loop

```bash
docent validate plan.docent.json --strict       # schema, references, notation lint, tour & plan coverage
docent view plan.docent.json --tour             # local viewer, reloads on save, auto-saves review comments
docent export plan.docent.json --tour           # standalone interactive HTML (works offline over file://)
docent tour plan.docent.json                    # static review pages in ./tour/ (add --png for rasters)
docent render plan.docent.json --all            # one SVG per view (+ sequences)
docent comments plan.docent.json                # list open inline review comments (--json, --fail-on-open)
docent requirements plan.docent.json --changes  # list durable requirement changes for repo hooks (--json)
docent code plan.docent.json                    # does every code reference resolve?
```

Start with the requirements: write down what the design was asked to do before designing it (see Requirements). Then write the model, run `validate --strict` until it prints `0 error(s), 0 warning(s)`, and look at the tour yourself before handing it to a reviewer. `validate` checks that the model is well formed. It cannot tell whether the design is right or whether something was left out.

## What goes in a model

A model describes **one planned change** and the unchanged context it touches. It is not an inventory of the system. A rule of thumb for context: one hop from anything that changes.

| Key | Holds |
|---|---|
| `schemaVersion` | `1` |
| `title`, `id`, `summary` | What the change is |
| `requirements` | What the design was asked to do and the decisions it was given. Reviewed first: a wrong requirement makes the design built on it wrong |
| `profile` | Relative path to the project profile. Omit to use the built-in default |
| `views` | The pictures: usually `engineering`, plus `product` when users see a difference |
| `elements` | Containers, components, data, libraries, product concepts |
| `relationships` | Connectors between elements |
| `contracts` | Interfaces two parties build against, as named clauses |
| `notes` | Callouts on an element or connector: `focus`, `risk`, `note`, `question` |
| `absences` | Things deliberately not built, stated where they would be |
| `proposedPatterns` | Patterns this change introduces that the profile doesn't have yet |
| `sequences` | Ordered data-flow sequences across containers/components, rendered as sequence diagrams and animated onto C4 views |
| `tours` | Guided review walkthrough(s): one `review` tour for small changes, or multiple `scope: "focused"` tours whose union covers every review item |
| `scenarios` | What the change must make possible, as `{ "id", "title" }`. Each must be walked by a tour step |
| `plan` | Optional Stage-2 implementation plan: ordered/parallel `steps[]` (DAG via `dependsOn`), non-diagram `artifacts[]`, `tests[]`, and runnable `gates[]` |
| `comments` | Inline review comments targeting any item in the model (`open` or `resolved`), persisted in the JSON file and isolated from `structure` diffs |

## Requirements

Requirements are the basis of the design, so a reviewer checks them before the design. docent shows them first everywhere: above the review focus on every static view, at the top of the viewer's side column, and as step 1 of every tour, a step docent adds itself (id `requirements`; a tour step of yours cannot use that id).

```json
"requirements": [
  { "id": "R1", "title": "At least 10 users work at the same time", "source": "Product owner" },
  { "id": "R2", "kind": "constraint", "title": "One shared broker, not one per worker", "source": "Product owner" },
  { "id": "R3", "kind": "constraint", "origin": "derived", "title": "Live algorithms bypass the broker",
    "details": "Inferred from R2: a shared broker would add latency to tracking data." },
  { "id": "R4", "kind": "out-of-scope", "title": "Windows and the robot" },
  { "id": "R5", "kind": "assumption", "title": "Case ids are random and hard to guess" }
]
```

- **`title`** is the requirement itself, as one statement of at most 120 characters (`rules.requirementMaxChars`). Longer explanation goes in `details`.
- **`kind`**: `requirement` (the default; what the design must achieve), `constraint` (a decision handed to the design: it must be built this way), `out-of-scope` (deliberately not addressed) or `assumption` (taken as true without checking).
- **`origin`**: `stated` (the default; whoever asked for the change said it) or `derived` (you inferred it). Derived ones are drawn with a **DERIVED · CONFIRM** tag, because nobody asked for them: say which stated requirement each comes from in `details`.
- **`source`** says who stated it or where it comes from: a person, a ticket, a document.
- **Write down every requirement you were given**, in the asker's terms, and keep design decisions you made yourself out of the list unless they are derived requirements the design rests on. A requirement belongs here if the design would be different without it.
- **A tour step names the requirements it shows being met** in its own `requirements`; they are listed under its narration as "Meets". Each requirement and constraint must be named by some step (`requirement-coverage`); out-of-scope items and assumptions need not be. A model with a tour and no requirements is reported (`missing-requirements`). Both take the severity of `rules.requirementCoverage`.
- **An element or connector can say which requirements it exists to meet** with `"satisfies": ["R1"]`. In the viewer, clicking the requirement lights them, and the details panel lists what an item meets.
- **Plan-local vs. durable requirements.** By default a requirement is plan-local (`"persistence": "plan"`): framing for this change only (assumptions, out-of-scope, one-off constraints). Mark lasting system requirements `"persistence": "durable"` with `"change": "new" | "modified" | "reused" | "removed"`, optional `"category"`, `"parent"`, `"externalId"`, and `"target"` (the canonical file or store location to update when approved). `docent requirements <model> --changes --json|--markdown` extracts the durable delta for your repository's hooks without coupling docent to any specific tracker. Retired durable requirements (`change` style `removed`) do not require a tour step showing them met.

## Implementation plan (`plan`)

A model can be reviewed in two stages: agree on the design first (no `plan` key needed), then add `plan` to turn the same file into a self-contained implementation plan. Adding or editing `plan` produces `plan` diffs only — zero `structure` diffs against an approved Stage-1 design.

- **`steps[]`**: execution steps forming a DAG via `dependsOn[]` (independent steps run in the same parallel wave; cycles are validation errors). Each step references existing IDs (`elements`, `relationships`, `contracts`, `artifacts`, `requirements`, `tests`) plus `doneWhen[]` acceptance checks.
- **`artifacts[]`**: non-diagram files the plan changes (migrations, config, docs, scripts) with `id`, `path`, `kind`, `change`, and `summary`.
- **`tests[]`**: planned verification (`id`, `title`, `layer`: `unit | integration | e2e | manual`, `spec`, `verifies[]`, `asserts[]`).
- **`gates[]`**: verification commands (`id`, `label`, `command`, `scope`: `step | plan`, `when`).
- When `plan` is present, lint checks `plan-coverage` (every changed element, relationship, contract, artifact, and durable requirement mutation appears in some step) and `test-coverage` (every requirement/constraint and scenario is verified by some test). Both default to `warning` and can be configured via `profile.rules`.
- **Auto-generated Plan Tour (`#tour=plan`)**: Whenever `plan.steps` is non-empty, docent automatically synthesizes a separate **Plan tour** alongside your authored Design tour (`review`) — starting with a plan overview slide (`overview`), walking each step in `plan.steps[]` in topological wave order with cumulative earlier-wave shading, parallel-sibling outlines, a clickable Mini-DAG progress strip, hover-to-highlight tests/dependencies, and ending with a **Ship & verify** (`ship`) readiness slide. Zero duplication in JSON and exempt from design `tour-coverage`. Use `docent tour`, `docent export --tour plan`, or `docent view --tour plan`.

## Inline review comments (`comments`)

Reviewers can click any element, connector, requirement, sequence message, or plan item in `docent view` and post, reply to, or resolve comments. `docent view` persists changes atomically to the model's top-level `comments[]` field on localhost (`PATCH /__docent/comments`) without touching any other field.

- Open comments **do not** fail `docent validate --strict`; use `docent comments <model> --fail-on-open` as an approval gate.
- Query and update comments from the CLI or an AI agent with `docent comments <model> [--open|--resolved|--all] [--json] [--fail-on-open]` and `docent comments add|reply|resolve|reopen <model> ...`.
- Comments have their own `comments` diff aspect and never pollute `structure` or `plan` diffs.

## Elements

```json
{ "id": "listNotes", "kind": "component", "parent": "api",
  "title": "notes.list", "subtitle": "Newest first, at most 50",
  "pattern": "api/read-query", "change": "new" }
```

- **`kind`** comes from the profile. The default has `system`, `container`, `component`, `data`, `store`, `external`, `person`, `library`, `product`, `version`, `configuration` and `page`.
- **`parent`** nests the element. Structure is nesting; a reference is a connector. Don't chain siblings to imply a flow.
- **`change`** is required on everything: `new`, `modified`, `reused` (unchanged context) or `removed`. Keep removed items in the model; they are drawn struck through.
- **`title`** is at most 40 characters and **`subtitle`** at most 64. Longer text goes in `details`, which the viewer shows in the side panel.
- **`changeSummary`** (optional, ≤ ~96 characters, configurable via `rules.changeSummaryMaxChars`) summarizes in one sentence how a `modified` element's responsibilities change. It renders as a compact `Δ` callout strip on the C4 card and prominently in the side panel. Profiles can require it on modified elements via `rules.missingChangeSummary` (default `off`).
- **Data elements** can list `fields` and `indexes`, each with its own `change`. A `tie` joins two fields that must agree.
- **`parts`** are grouped members with their own `pattern` (or `bespoke`), `patternFit` and `change`. Give a part or a tie an `id` when its title or its fields may change later (see Comparing two versions).
- **Libraries** are elements of kind `library`. A component names the ones it uses in `libraries`.
- **Product concepts** name the elements that implement them in `implementedBy`.
- **`code`** lists where the element lives in the repository (see Code references).

## Code references

`code` on an element, or on one of its `parts`, lists where it lives in the repository. Nothing is drawn from it; `docent code` checks it against the files.

| Form | Names |
|---|---|
| `src/notes/list.ts` | A whole file, of any type |
| `src/notes/list.ts#listNotes` | A top-level definition: a function, class, `const`, type, interface, enum or namespace |
| `src/schema.ts#tables.notes` | A definition inside another: an object property, a class member, an enum member |
| `src/schema.ts#default` | An `export default` with no name |
| `src/refs.ts#refs['note.create']` | A name with a dot or a space in it, in brackets and single quotes |
| `src/tools.ts#TOOLS[name='list_notes']` | The entry of an array whose property `name` is that text or number |
| `src/routes.ts#router.get('/notes')` | A call statement, by the first text it is given |
| `src/run.ts#run.case('note.create')` | A case of a switch, by its value |

- **Paths** are relative to the repository root.
- **A name is the full chain** of named definitions around it, outermost first. Unnamed wrappers, such as a call's arguments, are skipped. When a short name doesn't resolve, `docent code` suggests the full one.
- **An array entry** is an object in an array literal. Any property whose value is a text or a number names it; choose the one that tells the entries apart. What the entry holds goes under its first such property: `TOOLS[name='list_notes'].run`.
- **A call statement** is a statement that calls something and declares nothing, such as a route, a command or a test: `router.get('/notes', handler)`. In a chain of calls the name is the first call given a text: `program.command('list').action(run)` is `program.command('list')`. What it holds goes under it: `describe('notes').it('lists')`.
- **Several references** go on an element that spans several definitions or files.
- **Names resolve in TypeScript and JavaScript** (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`), and in the script blocks of a Svelte component (`.svelte`): `src/List.svelte#toggle`. A component's markup and styles have no names; a whole-file reference covers them. Any other file takes a whole-file reference.
- **One name declared several times in one place** (overloads, a `const` and a `type`) is one definition. The same name in two different places is ambiguous: qualify it.
- **A whole-file reference** stands for whatever the named references into that file don't cover.

```bash
docent code plan.docent.json                    # every reference resolves in the working tree
docent code plan.docent.json --base <commit>    # what changed in each since that commit (--json for the full report)
docent code plan.docent.json --base <commit> --head <commit>   # between two commits: nothing later or uncommitted is seen
```

Without `--base`, the references of a removed element are not looked for: its code is gone, and there is no commit to find it at.

With `--base`, each reference is `added`, `removed`, `modified` or `unchanged`:
- The definition's text is compared, so one that only moved within its file is unchanged.
- A definition that was only laid out again (line breaks, indentation, spaces between tokens) is unchanged, and the report says its layout changed. A file with no parser, and a whole component, are compared as text.
- The comment lines directly above a definition are outside it. A change there, other than to its indentation, is reported as a changed comment.
- `changed through` names a changed top-level definition in the same file that this one is built from.
- A definition that was renamed or moved stops resolving, with a hint to where it went. Correct the reference.
- Every changed line is listed with the references that contain it, so lines inside no reference stand out.

Code in a git submodule of the root is named the same way, by its path from the root (`lib/src/sum.ts#sum`):
- At a commit of the root, a file under a submodule is read from the submodule's own repository, at the commit of it that the root commit points to.
- Its changes are the submodule's own between the two commits pointed to, or up to its working tree and untracked files, listed under the submodule's path. The pointer moving is not a changed line.
- The report names each submodule it read or compared, with those commits (`repositories` in `--json`, an empty list when it used none).
- A submodule that is needed and not checked out, or whose local repository lacks a commit pointed to, is a problem in the report (exit 1): check it out, or fetch. One that no reference points into and whose pointer did not move is not needed.
- A submodule inside a submodule is not followed, and a submodule removed since the base is not compared.

## Patterns

Every element that is code or data says which project pattern it follows, or that it is a one-off. `validate` warns when a new or modified one says neither (`missing-pattern`). Which kinds are code or data is the kind's `category` in the profile; in the default profile `component` is code and `data` is data.

| Case | Write |
|---|---|
| Follows a pattern in the profile | `"pattern": "api/read-query"` |
| Follows it only in part | add `"patternFit": "partial"`, and say what differs in `details` |
| A one-off that follows no pattern | `"bespoke": "<why, in one line>"` instead of `pattern`. Drawn as `BESPOKE`; the reason is in the side panel and the appendix |
| Several members with their own patterns | `"parts": [{ "title": "…", "pattern": "…", "change": "…" }]`. A part takes `patternFit` and `bespoke` too |
| More than one pattern applies | `"patterns": ["data/tenant-scoped"]` beside the main one |
| A new pattern | add it to `proposedPatterns` and reference its id; it is drawn hatched |
| No pattern applies, and it is not a one-off worth a reason (unchanged context, a stub) | `"pattern": null` |
| Code that departs from its declared pattern | `"divergence": { "id": "DV-1", "text": "…" }` on the element or connector |

A proposed pattern is `{ "id": "api/bounded-read", "label": "bounded read", "family": "api" }`. The family must exist in the profile.

- **`bespoke` and `pattern` exclude each other.** `patterns` (further patterns) may stand beside either.
- **A pattern can name its reference implementation:** `"code": ["src/notes/list.ts#listNotes"]` on a pattern, in the profile or in `proposedPatterns`, written like any code reference. `docent code <profile.json>` checks the ones in a profile.

## Relationships

```json
{ "id": "addWrites", "from": "addNote", "to": "notes", "kind": "writes",
  "enforcement": "our-code", "change": "new", "label": "one row per note" }
```

- **`kind`** comes from the profile. The default has runtime kinds (`calls`, `subscribes`, `submits`, `uses`, `composes`, `authorizes`) and data kinds (`reads`, `writes`, `references`, `pins`), plus `replaced-by`, `provides`, `requires`, `created-from`, `traces-to` and `selects`.
- **`enforcement`** is required on data kinds. It says who rejects a bad state: `platform`, `platform-correlated`, `our-code`, `nothing` or `derived`.
- **`contract`** names a contract by id. `fromField` and `toField` attach the connector to a field.
- **`label`** is at most 40 characters.

A contract is `{ "id": "listContract", "title": "notes.list", "change": "new", "clauses": { "args": "…", "returns": "…", "access": "…" } }`. Clause names are free; common ones are `args`, `returns`, `access`, `limits`, `ordering`, `atomicity` and `security`.

## Views

```json
{ "id": "engineering", "kind": "engineering", "title": "Order notes: add and list",
  "focus": ["Only staff of the order's tenant can add a note."] }
```

- **`focus`** lists what the reviewer must check first. It is drawn as a card at the top.
- **`include`** and **`exclude`** take element ids and mean their whole subtrees. With neither, the view shows everything its kind allows.
- **`omitRelationships`** hides repetitive connectors in this view. The model keeps them.
- **`collapsed`** and **`expanded`** set the initial container collapse state for progressive disclosure (`"collapsed": "all"` or `["api", "db"]`, with optional `"expanded": ["web"]` when collapsing all). Collapsed containers render as compact cards (`▸ N`) with rolled-up change state (a container's own `new`, `modified`, `removed`, or `DROPPED` badge is always preserved; a live `reused` container with changed or dropped descendants rolls up to `MODIFIED`, never `NEW` or `DROPPED`, with a compact child-change breakdown line), risk chips, and callouts; internal connectors hide while cross-boundary connectors lift to the nearest visible ancestor and bundle parallel lifted edges without losing runtime vs. data enforcement channels or removed/dropped distinctions. Untouched direct connectors never bundle. Both static renders (`docent render`, `docent tour`) and the interactive viewer (`docent view`, `docent export`) honour these defaults; in the viewer, reviewers can toggle any container (`▸`/`▾`, double-click, or **Collapse all** / **Expand all** / **Reset** in the floating canvas HUD).

## Sequences

A sequence documents how data flows between containers and components over time. It renders as a standalone sequence diagram (`docent render <model> --sequence <id>`, or `--all` as `seq-<id>.svg`) and can animate step-by-step over any C4 view in the viewer (**▶ Flow**).

```json
"sequences": [{
  "id": "write-pin",
  "title": "Pin write path",
  "view": "engineering",
  "steps": [
    { "relationship": "pickerWrite", "label": "set pin", "data": "{ serviceVersionId, contractVersionId }" },
    { "from": "guard", "to": "guard", "label": "check draft + tenant" },
    {
      "type": "alt",
      "label": "draft",
      "steps": [
        { "relationship": "guardWrites", "data": "row" },
        { "relationship": "pickerWrite", "style": "return", "label": "pin updated", "data": "{ pinId }" }
      ],
      "branches": [
        { "label": "released", "steps": [{ "relationship": "pickerWrite", "style": "return", "label": "reject (frozen)" }] }
      ]
    }
  ]
}]
```

- **Link messages to `relationships[]`** with `"relationship": "<id>"` so endpoints, enforcement, contract and change state stay canonical. Setting `"style": "return"` flips the linked relationship's direction.
- **Unlinked cross-element messages** (non-return, `from !== to` without `relationship`) emit a lint warning (`unlinked-sequence-message`, configured via `rules.unlinkedSequenceMessage`).
- **`data`** holds a compact payload summary rendered on the arrow and in the C4 animation HUD.
- **Blocks** support `alt` (with `branches[]`), `opt`, `loop`, and `par` (with `branches[]`), plus inline `{ "type": "note", "on": "...", "kind": "risk", "text": "..." }`.
- **Participants** are inferred from steps in order of appearance unless explicitly listed in `participants`. Contiguous lifelines sharing a `parent` are automatically grouped under that container.
- **`collapsed`** and **`expanded`** collapse container groups into single container lifelines (`▸ N`) — e.g. `"collapsed": "all"` or `["worker"]` with optional `"expanded": ["browser"]`. Consecutive internal messages inside a collapsed container coalesce into a compact `··· N internal steps ···` summary pill, and cross-boundary messages re-route onto the container lifeline while preserving their canonical `from`/`to` endpoints in the side panel and appendix. Interactive toggles (`▸`/`▾`, double-click, and **Collapse all** / **Expand all** / **Reset**) work in the viewer.

## The review tour

A tour is an ordered list of steps. Each step is a view plus what is lit, with a few sentences of narration in `body`.

Large changes can split the review into **multiple focused tours** (for example, an architectural overview plus subsystem deep-dives):

| Tour key | Does |
|---|---|
| `scope` | `"full"` (requires this tour alone to cover every review item) or `"focused"` (scoped to a subsystem/audience; validated via union coverage across all authored tours) |
| `audience` | Short reviewer/subsystem badge shown in the viewer's `Tours ▾` dropdown, tour switcher, and static multi-tour index (e.g. `"Overview"`, `"Frontend"`, `"Engine"`) |
| `includeRequirementsStep` | Whether docent prepends the generated `requirements` step when the model has requirements (defaults to `true` for full/single/first tour; defaults to `false` for additional `scope: "focused"` tours unless explicitly `true`) |

| Step key | Does |
|---|---|
| `focus` | Spotlights elements or connectors. A frame lights everything inside it |
| `select` | Selects one element or connector and opens its details |
| `path` | Ordered connector ids, numbered on the drawing |
| `notes` | Note ids to show |
| `highlight` | Lights by `change`, `patterns`, `enforcement`, `proposed` or `bespoke`. For overview steps |
| `collapsed` | Overrides the view's default collapsed containers for this step (`"all"` or container id list) |
| `expanded` | Container ids to keep expanded in this step (useful alongside `"collapsed": "all"`) |
| `scenarios` | Ids of the scenarios this step walks. They are shown under the narration |
| `requirements` | Ids of the requirements this step shows being met. They are shown under the narration |

**Progressive disclosure in tours.** A tour can start zoomed out (`"collapsed": "all"`) and expand containers step by step. Ancestors of elements, connector endpoints, or note targets referenced in a step's `focus`, `select`, `path`, or `notes` expand automatically so referenced items stay visible — unless you pin a container explicitly in an array `"collapsed": ["api"]`. `tour-coverage` always validates underlying model elements and relationships regardless of collapse state.

**Coverage.** Every new, modified or removed element, every element with a proposed pattern, every new or modified bespoke element, every risk note and every divergence must be pointed at by some step. Only these count:
- `focus` or `select` covers that element, or that connector and its two ends. A frame's children are not covered;
- `path` covers its connectors, their ends and the frames those ends sit in;
- `notes` covers the note and what it is on.

`highlight` and `onlyChanges` never count. In a single-tour model, that tour must cover every review item on its own. In a multi-tour model (or one with `scope: "focused"` tours), any tour marked `scope: "full"` is validated individually, while focused tours are not flagged for out-of-scope items — instead **union coverage across all authored tours** verifies that every review item is covered by at least one step of at least one tour. `docent tour` generates a root `index.html` and `tour.md` linking all exported tours (including the auto-generated Plan tour when present).

**Scenarios.** List what the change must make possible in the model's `scenarios`, by id and title only; the detail stays in the plan text. A step names the scenarios it walks in its own `scenarios`. A scenario that no step of any tour names is reported (`scenario-coverage`), so `validate --strict` fails until every scenario is shown.

**Paths must be contiguous.** Each connector starts where the last one ended. Write an intended gap as `{ "jump": true, "text": "later" }`.

A good order: what changes for the user, the main flows as paths, the patterns in use, proposed patterns, what is removed, then the risks. The requirements need no step of yours: docent puts them first.

## Comparing two versions

```bash
docent diff approved.docent.json plan.docent.json    # two files
docent diff plan.docent.json --base <commit>        # the same file at that commit, against the working tree
docent diff ... --only structure                   # keep some aspects (comma-separated)
docent diff ... --json                             # the full comparison
docent diff ... --out review.docent.json            # a review model; open with `docent view review.docent.json --tour`
```

Items are matched by **id**, so ids must not change between versions. An item is `added`, `removed` or `changed`, and a changed item lists each property that differs with its value before and after.

| Aspect | Holds |
|---|---|
| `structure` | What the design is: kind, parent, change state, patterns and fit, becoming or ceasing to be bespoke, which scenarios there are, requirements (their wording, kind and origin) and what `satisfies` them, libraries, lifecycle, fields, indexes, ties and their enforcement, parts, relationship ends, kind, enforcement and contract, contract clauses, absences, proposed patterns, and risk and question notes with what they are on |
| `text` | Titles, subtitles, labels, details, the reason an item is bespoke, a scenario's title, and the wording of notes. A plain remark is text as a whole |
| `code` | Code references, on elements, parts and proposed patterns |
| `plan` | Implementation plan steps, dependency order, artifacts, tests and gates |
| `comments` | Inline review comments, replies and resolution status |
| `presentation` | Views, tours, container collapse defaults (`collapsed`/`expanded` on views, tour steps and sequences), per-view restrictions, icons and colours |
| `provenance` | The model's `id` and `provenance` |

- **Members are matched by name too.** A field or an index by its `id`; a tie by its `id`, or else by its pair of fields; a part by its `id`, or else by its title. Without an id, a retitled part reads as one part removed and another added.
- **A note without an id** is matched by what it is on, its kind and its rank among those. Give a note an id to keep it stable.
- **Order doesn't matter,** except the fields of an index.
- **The review model** from `--out` is the later version with its tours replaced by one generated tour: the requirements, an overview, then one step per item that differs, with differing requirements first. An element or relationship that is gone is put back and drawn where it was, marked `DROPPED`: red dashed border, title struck through. The tool marks it with `revision: "removed"`; do not write that yourself. Anything else that is gone (a contract, a note, a field, a part) is described in words, with the place it was spotlit. It honours `--only`. It is for viewing; its tour does not try to pass tour coverage, and it leaves the scenarios out.

## The profile

A project profile holds the vocabulary a model draws on: element kinds, the pattern catalog, relationship kinds, enforcement, change states and the lint rules. `"extends": "default"` adds to the built-in one. `"replaces": ["patterns", "patternFamilies"]` beside it names the catalogs that take nothing from the built-in one: a project with its own pattern catalog lists them, so that the built-in sample patterns are not there to be used.

```bash
docent profile                      # the default profile, as JSON
docent profile profile.docent.json   # that file as docent reads it, with the default merged in
docent code profile.docent.json      # do the patterns' reference implementations resolve? (--base says what changed in each)
```

- **An element kind states its `category`:** `container` (holds others), `code`, `data` or `product` (a product concept). Leave it out for a kind that is none of these, such as a person or an external system.
- **A pattern can name its reference implementation** in `code`, as code references.
- **A pattern can declare element naming rules** in `naming`: `{ "suffix": ["Worker", "Actor"], "forbidden": ["Manager", "Helper"], "hint": "Name actors by the role they execute." }`. Checked by `rules.patternNaming` (default `warning`, code `pattern-naming`). An element whose title ends with an allowed `suffix` satisfies the convention and does not trigger `forbidden`.
- **`rules.missingPattern`** sets how a new or modified code or data element with neither a pattern nor `bespoke` is reported: `warning` (default), `error` or `off`.
- **`rules.missingChangeSummary`** (default `off`) reports `modified` elements that omit `changeSummary` (`missing-change-summary`). `rules.changeSummaryMaxChars` (default `96`) sets the text budget for `changeSummary`.
- **`rules.patternNaming`** (default `warning`) enforces `PatternDef.naming` (`suffix` / `forbidden`) on non-removed elements using that pattern.
- **`rules.requirementCoverage`** sets how `missing-requirements` and `requirement-coverage` are reported: `warning` (default), `error` or `off`.
- **`rules.requirementHierarchy`** checks requirement `parent`/`parents` links against each profile category's `allowedParents` (parent cycles are always errors).
- **`rules.illegalTestTrace`** (default `error`) blocks `plan.tests[].verifies` from tracing directly to a requirement category whose profile entry sets `"verifiable": false` (so intermediate levels decompose into child verifiable requirements).
- **`rules.unlinkedSequenceMessage`** sets how a cross-element, non-return sequence message without a `relationship` link is reported: `warning` (default), `error` or `off`.

## Traceability trees & verification test scripts

Requirements can declare single (`parent`) or multi-parent (`parents`) upward trace links. When a profile defines `requirements.categories` with `allowedParents` and `verifiable`, `docent` validates the hierarchy, covers decomposed ancestor requirements transitively once all active leaf requirements are verified, and renders a dedicated **Trace** tab in the viewer alongside **Plan**.

Planned tests in `plan.tests[]` support rich verification metadata reviewed before implementation:
- `testCaseId` (optional external test case ID), `change`, `spec`, and `testNames[]` (expected unit test or workflow IDs).
- `preconditions[]`, numbered `steps[]` (`string` or `{ "action": "...", "expect": "..." }`), `asserts[]`, and `evidence[]` (expected PR proof artifacts such as pass logs or E2E recordings).
- Export the structured verification manifest with `docent tests <model> [--layer unit|contract|integration|e2e|manual] [--change state] [--json|--markdown]`.

## Example

A complete model on the default profile. It validates with no warnings.

```json
{
  "schemaVersion": 1,
  "id": "order-notes",
  "title": "Order notes",
  "requirements": [
    { "id": "R1", "title": "Staff can read and add notes on an order", "source": "Support lead" },
    { "id": "R2", "kind": "constraint", "title": "Only staff of the order's tenant can see its notes", "source": "Security policy" },
    { "id": "R3", "kind": "out-of-scope", "title": "Deleting a note" }
  ],
  "views": [
    {
      "id": "engineering",
      "kind": "engineering",
      "title": "Order notes: add and list",
      "focus": ["Only staff of the order's tenant can read or add a note."]
    }
  ],
  "elements": [
    { "id": "web", "kind": "container", "title": "Web app", "change": "modified" },
    { "id": "api", "kind": "container", "title": "Backend", "change": "modified" },
    { "id": "db", "kind": "store", "title": "Database", "change": "modified" },
    { "id": "orderPage", "kind": "component", "parent": "web", "title": "Order page", "subtitle": "Lists notes and adds one", "pattern": "web/page", "change": "modified" },
    { "id": "listNotes", "kind": "component", "parent": "api", "title": "notes.list", "subtitle": "Newest first, at most 50", "pattern": "api/read-query", "change": "new", "satisfies": ["R1"] },
    { "id": "addNote", "kind": "component", "parent": "api", "title": "notes.add", "pattern": "api/mutation", "change": "new", "satisfies": ["R1"] },
    { "id": "guard", "kind": "component", "parent": "api", "title": "Order access guard", "pattern": "api/guard", "change": "reused", "satisfies": ["R2"] },
    {
      "id": "notes", "kind": "data", "parent": "db", "title": "orderNotes", "pattern": "data/table", "change": "new",
      "fields": [
        { "id": "orderId", "type": "Id<orders>", "change": "new" },
        { "id": "body", "type": "string", "change": "new" }
      ]
    },
    { "id": "orders", "kind": "data", "parent": "db", "title": "orders", "pattern": "data/table", "change": "reused" }
  ],
  "relationships": [
    { "id": "pageList", "from": "orderPage", "to": "listNotes", "kind": "subscribes", "change": "new", "contract": "listContract" },
    { "id": "pageAdd", "from": "orderPage", "to": "addNote", "kind": "submits", "change": "new" },
    { "id": "listGuard", "from": "listNotes", "to": "guard", "kind": "authorizes", "change": "new" },
    { "id": "addGuard", "from": "addNote", "to": "guard", "kind": "authorizes", "change": "new" },
    { "id": "listReads", "from": "listNotes", "to": "notes", "kind": "reads", "enforcement": "our-code", "change": "new" },
    { "id": "addWrites", "from": "addNote", "to": "notes", "kind": "writes", "enforcement": "our-code", "change": "new" },
    { "id": "noteOrder", "from": "notes", "to": "orders", "kind": "references", "enforcement": "platform", "change": "new", "fromField": "orderId" }
  ],
  "contracts": [
    {
      "id": "listContract", "title": "notes.list", "change": "new",
      "clauses": { "args": "orderId", "returns": "notes, newest first, at most 50", "access": "staff of the order's tenant" }
    }
  ],
  "scenarios": [
    { "id": "S1", "title": "Staff read the notes of an order" },
    { "id": "S2", "title": "Staff add a note to an order" }
  ],
  "notes": [
    { "id": "n-delete", "on": "notes", "kind": "risk", "title": "No delete yet", "text": "A note cannot be removed in this change." }
  ],
  "tours": [
    {
      "id": "review",
      "title": "Review: order notes",
      "steps": [
        {
          "id": "read", "view": "engineering", "title": "Reading notes",
          "path": ["pageList", "listReads", "noteOrder"], "scenarios": ["S1"], "requirements": ["R1"],
          "body": "The order page subscribes to `notes.list`, which reads the new table. Each note references its order."
        },
        {
          "id": "write", "view": "engineering", "title": "Adding a note",
          "path": ["pageAdd", "addWrites"], "select": "addNote", "scenarios": ["S2"],
          "body": "The page submits to `notes.add`, which writes one row."
        },
        {
          "id": "access", "view": "engineering", "title": "Access",
          "focus": ["listGuard", "addGuard"], "requirements": ["R2"],
          "body": "Both functions check the **existing** order access guard before touching data."
        },
        {
          "id": "risk", "view": "engineering", "title": "Risk",
          "notes": ["n-delete"],
          "body": "Notes cannot be deleted yet."
        }
      ]
    }
  ]
}
```

## Common mistakes

- **A connector with no enforcement** on a data kind (`missing-enforcement`).
- **An element with no `change`**. It is drawn as reused and lint warns.
- **A tour that lights changes only with `highlight`**. Coverage then lists them as uncovered.
- **A scenario no step names.** Add its id to the `scenarios` of the step that shows it.
- **No requirements, or design decisions listed as requirements.** List what you were asked for; mark what you inferred `"origin": "derived"`.
- **A requirement no step meets.** Add its id to the `requirements` of the step that shows how the design meets it.
- **`bespoke` beside `pattern`.** An element is one or the other. For a pattern followed in part, use `patternFit`.
- **A removed element that still has live connectors.** Mark those connectors removed too.
- **Titles that carry the explanation.** Keep the title a name; put the explanation in `subtitle`, `details` or a note.
- **View or tour prose narrating diagram controls instead of the design.** Never write *"containers start collapsed"*, *"expanding X shows…"*, *"click ▸"*, or *"pick a tour"* in subtitles, `focus` bullets, or tour bodies; the viewer teaches itself.
- **Long edge labels clipping layout margins.** Keep relationship labels concise (`≤ 25–30` chars ideal, `40` max) and avoid parenthetical qualifiers on cross-container connectors.
- **Wrong component granularity (file soup *or* over-collapsing across patterns).** Group tightly coupled companion files *within a single pattern instance* (e.g., a UI component's `.ui`/`.contract`/`.stories` files, or a servicer + its adapter/conversion helper) onto one box with multiple `code[]` refs — but **never** collapse distinct pattern-level units (such as an RPC client, store/property source, derived/calculated property, manager, or UI component) into one box, because hiding pattern boundaries defeats architecture review.
- **A code reference by short name.** `schema.ts#notes` doesn't find a property of `tables`; write `schema.ts#tables.notes`.
- **Too much context.** Reused elements that nothing changed touches make the diagram slower to read.
