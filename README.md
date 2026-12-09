# docent

**docent** is a JSON model, CLI, and offline viewer for **rapidly understanding and communicating software design, architecture, and changes**. One model shows:
- what changes for the user: product concepts;
- how it is built: containers, components, data, and runtime sequences/flows;
- which project-defined pattern each piece follows;
- what is new, modified, reused or removed;
- guided tours that walk a reviewer through the design step by step.

A reviewer should be able to look at one model or tour and say "yes, I understand what you're doing, go ahead".

*(Previously named `c4ish`; a temporary `c4ish` CLI alias is kept during migration.)*

See [`docs/VISUAL_SPEC.md`](docs/VISUAL_SPEC.md) for the notation, [`docs/AUTHORING.md`](docs/AUTHORING.md) for the authoring reference, [`docs/DESIGN.md`](docs/DESIGN.md) for the concepts, [`docs/DECISIONS.md`](docs/DECISIONS.md) for the decision log, and [`docs/PLAN.md`](docs/PLAN.md) for the build plan.

## What it is for
- **Plan review & design communication.** An agent or engineer writes a model of a proposed change. docent validates it against the project's catalog and notation and renders interactive views, animated flows, guided tours, and static SVGs/HTML. A human understands and approves the change from it.
- **Requirements first.** A model lists the requirements the design was built on: what it was asked to do, the decisions it was handed, and what its author inferred. Every view, the viewer and every tour show them before the design, because a design built on a wrong requirement is wrong however well it is drawn.
- **Pattern visibility.** Every element names the project pattern it follows, so review can focus on deviations and new patterns.
- **Throwaway by design.** A model belongs to one change. It isn't a maintained inventory of the whole system.

## Pieces
| Piece | What |
|---|---|
| JSON Schema and validator | The model, plus project profiles: element types, relationship kinds, notation |
| Lint | Notation rules, such as "every connector states its enforcement", plus tour and scenario coverage |
| Layout | Automatic layout (elkjs now; TALA adapter and pins later), with manual adjustments kept in a sidecar layout file |
| Renderer | Svelte components, standalone SVG export, and self-contained offline HTML export |
| Viewer | An offline SvelteKit app: open a model, step through guided tours, animate sequences over views, inspect the implementation plan, leave/resolve inline review comments, filter, and export |
| CLI | `validate`, `render`, `export`, `tour`, `view`, `comments`, `requirements`, `tests`, `code`, `diff`, `profile`, `guide`, `schema` |
| Code references | An element names the code it stands for; `docent code` resolves the names by parsing and reports what changed since a commit |

Editing the model itself in the viewer comes later.

## Install

With Nix, from any directory:

```bash
nix run github:smantzavinos/docent -- validate plan.docent.json
nix profile install github:smantzavinos/docent     # or add the flake's `packages.<system>.default` to your config
```

The package holds the CLI and the prebuilt viewer, so `docent view` works offline. In a checkout, use `pnpm docent …` as below.

## Usage

```bash
docent guide            # the authoring reference (docs/AUTHORING.md): how to write a model, with one complete example
docent schema model     # the JSON Schema of a model; `schema profile` for a profile
docent --version        # tool version and the schema versions it reads
pnpm docent validate examples/paged-reads/model.docent.json
pnpm docent render examples/versioned-wiring/model.docent.json --view product --out product.svg --png
pnpm docent render examples/versioned-wiring/model.docent.json --sequence write-pin --out seq-write-pin.svg
pnpm render:examples   # every example view and sequence -> examples/*/<view>.svg, seq-<id>.svg (+ --png)
pnpm docent render <model> --view engineering --out eng.svg --appendix   # + eng.svg.appendix.md (details, contracts, notes)
pnpm docent export <model> --tour --out design.html   # one self-contained interactive HTML file (works offline over file://)
pnpm docent tour <model> --png   # guided review tour -> <model dir>/tour/: NN-<step>.svg (+png), index.html, tour.md
pnpm docent view <model> --tour  # local viewer with this model, in tour mode; live-reloads on save (--step id, --port n, --no-open)
pnpm docent code <model> --base <commit>   # resolve the model's code references; what changed in each since <commit> (--json; --head <commit> in place of the working tree)
pnpm docent code <profile>                 # do the reference implementations its patterns name resolve?
pnpm docent profile <profile>              # the profile as docent reads it, default merged in (no file: the default)
pnpm docent diff <old> <new> --only structure   # what differs between two versions of a model, by id (--json; --base <commit>; --out review.json for a tour of the differences)
pnpm docent comments <model>               # list open inline review comments (--resolved, --all, --json, --fail-on-open; add|reply|resolve|reopen)
pnpm docent requirements <model> --changes # export durable requirement delta & approved file targets for repo hooks (--durable, --plan, --json)
pnpm docent tests <model>                  # export planned verification tests, E2E scripts, requirement ancestry & evidence (--layer, --change, --json)
pnpm dev               # demo page with the example diagrams; /viewer is the interactive viewer
pnpm build             # static site in build/ (open build/viewer/index.html via any static server; works offline)
pnpm check && pnpm test
```

### Viewer

`/viewer` opens a model (and optionally its profile) from a file picker or drag-and-drop, or one of the bundled examples. Ctrl/Cmd + wheel zooms around the cursor; a plain wheel pans. Drag to pan freely at any zoom, including beyond the diagram edges; dragging continues outside the canvas until release. **Fit** centres the whole diagram with a margin. Click a card or connector for its details, pattern (with catalog reference), libraries, fields, contract, enforcement and notes. Hover shows its neighbourhood. Click key rows to highlight a pattern, connector style or change state; **Only changes** hides reused context. **Export SVG** writes the same page as the CLI, and **Export HTML** downloads a self-contained interactive HTML file with the model, profile and viewer embedded (works offline over `file://`). Deep links: `?example=versioned-wiring&view=engineering&select=rewire&highlight=pattern:api/tenant-query&only=changes`.

**Requirements & Trace tab.** A model's `requirements` sit at the top of the left column, above the review focus, separating durable canonical changes, existing durable references, and plan-local framing, with derived ones tagged **DERIVED · CONFIRM**. Clicking one that elements or connectors `satisfy` lights them (deep link `?highlight=requirement:R1`), and the details panel lists the requirements an item meets. When a model has requirements, a dedicated **Trace** tab renders the full multi-level hierarchy (`parent`/`parents` governed by profile `allowedParents` & `verifiable` rules) down to implementing elements, plan steps, and expandable verification test scripts. Every tour starts with a generated **Requirements** step (`#tour=review&step=requirements`), and each later step lists the requirements it meets. Use `docent requirements <model> --changes --json` and `docent tests <model> --json` to feed durable requirement changes and planned verification specs into your repository's own hooks.

**Implementation plan (`Plan` tab & auto-generated Plan tour).** A model can optionally carry a Stage-2 `plan` with execution steps (`dependsOn[]` grouped into parallel waves), non-diagram `artifacts[]`, verification `tests[]`, and runnable `gates[]`. When present, a **Plan** tab appears beside the view and sequence tabs, and docent automatically synthesizes a separate **Plan tour** (`#tour=plan`) alongside the **Design tour** (`#tour=review`) that walks each execution wave right over the C4 diagram with one-click switching between both tours. Adding or editing `plan` produces `plan` diffs only — zero `structure` diffs against an agreed Stage-1 design.

**Inline review comments.** Click any element, connector, requirement, sequence message, or plan item to view, add, reply to, or resolve comments directly in the viewer, or open the **💬 Comments** drawer to see and jump to every thread across the model. Under `docent view`, edits auto-save atomically to the model's top-level `comments[]` field on disk (`PATCH /__docent/comments`); in standalone HTML mode, drafts persist locally with **Copy open (MD)** and **Download JSON**. Use `docent comments <model> [--fail-on-open]` and `docent comments add|reply|resolve|reopen` for AI-assisted review loops.

**Tours.** When the model has `tours`, a **▶ Tour** button appears. The step card replaces the notes column (step n / N, narration, the step's notes, Prev/Next, the step list), ←/→ step and Esc exits. The camera glides to the step and path connectors are numbered in order. Click around freely: the card offers **Back to this step**. Deep link: `?example=versioned-wiring#tour=review&step=write-path`. The same tour exports as static pages with `docent tour` (see `examples/*/tour/`).

**Sequences & Flow.** Models can define top-level `sequences[]` linking steps to `relationships[]` (with `data` payloads, `return` arrows, `alt`/`opt`/`loop`/`par` blocks and inline notes). Sequence tabs appear beside structural view tabs in the toolbar (`?sequence=write-pin`), and **▶ Flow** (`?flow=write-pin`) animates any sequence over a C4 view—rolling component messages up to container frames when needed—alongside a synchronized docked or floating sequence pane with three modes: **`Focus`** (pinned headers, animated accordion columns, teleprompter scroll, live synced arrows), **`Feed`** (pinned 2-actor stage and indented call-stack stream) and **`Full`** (pan/zoom 2D sequence diagram). The bottom transport bar offers Prev/Play/Next (`Space`, `←`/`→`, `Esc`), an 8-speed menu (`0.2×`–`3×`), `ALT` branch switching and pan-only **`Follow`** (preserves your zoom). On desktop, both sidebars can be collapsed with their toolbar toggles or `[` / `]`.

**On a phone.** Below 1000px wide the panels float over the diagram instead of sitting beside it: ☰ opens the title, review focus and key, and ⋯ holds the picker, **Only changes**, **Export SVG** and **Export HTML**. One finger pans; two pan and pinch-zoom. Wheel, trackpad, drag, the zoom buttons and **Fit** work as on a desktop. In a tour the step card is a sheet over the diagram (a card in the corner in landscape) with Prev and Next always in reach: tap its header to fold it to a bar, **Hide** to see the whole diagram, and the small step button to bring it back. Each step is framed in the part of the diagram the card leaves free, again after you turn the phone, unless you have panned or zoomed yourself.

**Coverage.** Lint `tour-coverage` checks each tour on its own. Every new, modified or removed element, proposed-pattern element, risk note and divergence must be pointed at by some step through `focus`, `select`, a `path` (its connectors, their endpoints and the frames they enter) or a named note. Highlights by change state or pattern are fine for an overview step but don't count.

**`docent view`** serves this viewer on localhost with one model (and its profile) loaded, opens the browser, and reloads when either file changes. The view, selection, tour step and camera are kept. It uses the prebuilt viewer in `build/` and builds it once if it is missing (`--rebuild` forces a build). Any static host can do the same with `/viewer/?src=<model url>&profile=<profile url>`.

**`docent export`** writes a single self-contained HTML file (`<model>.html` by default, or `--out <file>` / `--out -` for stdout) with the model, its resolved profile and the full interactive viewer embedded, including optional initial `--view`, `--sequence`, `--flow`, `--tour` and `--step` state. It opens directly from disk (`file://`) with no server required.

PNGs are never committed. Use `--png` for local rasters.

Library: `import { check, renderView, renderSequence, buildDiagram, buildSequenceDiagram, buildLegend } from 'docent'`; Svelte components from `docent/viewer`. `check(modelJson, profileJson)` returns diagnostics plus the resolved model and profile. `renderView(model, profile, { view })` returns `{ svg, width, height, geometry }`. A model names its profile by relative path (`"profile": "../profile.docent.json"`); profiles can `"extends": "default"`.

## Development
Nix provides only the toolchain (Node 22, pnpm, Git); pnpm manages JS dependencies.

```bash
nix develop
nix build              # the package; it also runs the installed CLI from outside the source tree
```

Named code references are resolved with tree-sitter. The grammars are prebuilt `.wasm` files from the `tree-sitter-*` dev dependencies; `pnpm build` copies them to `grammars/`, which the package ships.

After `pnpm-lock.yaml` changes, update the dependency hash in `nix/package.nix`: set it to `lib.fakeHash`, run `nix build`, and copy the hash it reports.
