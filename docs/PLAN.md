# docent — Plan

**Status:** phase 3+ built; self-contained plans (`v0.3.0`) in [`PLAN_SELF_CONTAINED.md`](PLAN_SELF_CONTAINED.md); requirement trace trees, E2E test scripts & `docent tests` (`v0.4.0`) planned in [`PLAN_TRACE_AND_TESTS.md`](PLAN_TRACE_AND_TESTS.md) · **Date:** 2026-12-08

## Goal

A first usable version: an agent writes a model; `docent validate` and `lint` check it against a profile; `docent render` produces SVG; a human opens it in the viewer, adjusts the layout and exports. Good enough to review real planned changes.

## Milestones

| # | Milestone | Done when |
|---|---|---|
| M0 | **Model real changes by hand** | 2–3 representative changes are written as JSON against a draft profile, with a hand-drawn or throwaway render. The schema is settled from what they needed, not designed upfront |
| M1 | **Schema, profile and validator** | JSON Schema plus semantic validation (references, tree, profile types); a precompiled validator; `docent validate`; example models pass, broken fixtures fail with clear messages |
| M2 | **Lint** | Profile notation rules run as `docent lint`, with element-level messages |
| M3 | **Layout** | Automatic layout of nested elements and relationships (TALA first; built reproducibly in the Nix flake). Pins and a sidecar layout file. Re-layout respects pins; new elements are placed automatically |
| M4 | **Renderer and SVG export** | Svelte components draw both views with the profile's notation: change states, enforcement styles, ties, libraries, divergence and new-pattern markers. Greyscale-safe. `docent render` writes a standalone SVG |
| M5 | **Viewer** | An offline SvelteKit app: open or drop a model and profile; view switch; details panel; drag, resize, pin, re-layout, reset; save the sidecar; export SVG. Ctrl/Cmd + scroll zooms; plain scroll scrolls the page |
| Later | Model editing in the viewer; side-by-side version comparison; guided routes and ports | — |

## Phase 1 status (2026-10-21)

| Milestone | State |
|---|---|
| M0 | Done on two real changes (outside this repo) and two invented examples in `examples/` |
| M1 | Done: JSON Schema (`schema/*.json`, generated from `src/lib/model/schema.ts`), semantic validation, `docent validate` |
| M2 | Done: lint runs inside `validate` (severity is configurable per profile `rules`) |
| M3 | Automatic layout via elkjs behind `LayoutEngine`. Pins/sidecar and TALA are **not** built |
| M4 | Static SVG renderer and `docent render [--png]`. No Svelte components yet: the demo page inlines the SVG |
| M5 | Not started |

## Phase 2 status (2026-10-21)

| Area | State |
|---|---|
| Notation | Card colour = pattern, line colour = enforcement; change state on badge + border, reused faded (DECISIONS 19–20) |
| Page | Diagram first, notes and compact key in a right column; details/contracts in `--appendix` markdown (21) |
| Layout | Own label placement after routing; `direction: 'auto'` picks top-down or left-to-right by score (22) |
| M4 | Svelte components (`docent/viewer`) over the shared `Diagram` (23) |
| M5 | Viewing done: `/viewer` (offline, adapter-static) opens or drops model + profile, bundled examples, view tabs, Ctrl/Cmd+wheel zoom, pan, fit, side panel, hover neighbourhood, legend highlights, "only changes", SVG export, deep links. **Not built:** drag/resize/pin, sidecar save, re-layout |

Next: pins and the sidecar layout file (via the `override` hook); a TALA adapter spike against the same layout invariants; less dead space in disconnected views (component packing).

## Phase 3 status (2026-10-21)

| Area | State |
|---|---|
| Schema | `tours[]` with steps over view, focus, select, highlight keys, ordered `path` (with `{jump}`), notes, only-changes (DECISIONS 24) |
| Lint | Tour reference errors, `tour-path-gap`, strict per-tour `tour-coverage` with uncovered ids (25, 27) |
| Static | `docent tour` → per-step SVG (+ local PNG), offline `index.html`, `tour.md`; examples export to `examples/*/tour/` (26) |
| Viewer | ▶ Tour, step card, ←/→/Esc, camera glide, path draw-on + badges (reduced-motion safe), explore/resume, `#tour=&step=` links (24) |
| CLI | `docent view` local server with live reload and `--tour/--step` (28); PNGs never committed (29) |

Next: authoring help (write a step from the current viewer state), timing a cold reviewer through a tour.

## Code references (2026-11-17)

Done: `code` on elements and parts (schema v1); `docent code` resolves names in TypeScript, TSX and JavaScript and compares with a base commit (DECISIONS 33–41).

Not yet:
- other languages (Svelte, Python and others take whole-file references for now);
- "built from" across files, through imports;
- a code reference on a profile pattern, for its reference implementation;
- which element kinds are expected to carry a reference (a profile setting and a lint).

## Comparing versions (2026-11-18)

Done: `docent diff` compares two versions of a model by id, with an aspect on every difference, and writes a review model whose tour walks what differs; optional `id` on parts; a dropped element or relationship is drawn in its place, marked (DECISIONS 42–48).

Not yet:
- drawing a field, part, contract or note that is gone. The review tour describes it in words and spotlights where it was;
- a marker in the drawing for an item that was added or changed since the earlier version, separate from the change state;
- `docent view` taking the two versions directly, without the review file in between.

## Risks
- **Layout and routing quality.** TALA handles hierarchical placement but ignores preset waypoints; strict containment and stable routes after manual moves aren't guaranteed by any tested open-source option. The fallback: recompute only the routes a move affects, and accept engine routes otherwise. A commercial router is an option, but only after it passes the same tests.
- **TALA availability and build.** Confirm licensing and a reproducible Nix build early (M3 spike before M4 work depends on it).
- **Label measurement.** Approximate text sizes cause overlaps; measure text in the browser for the viewer and use a fixed font for CLI renders.
- **Schema overreach.** M0 exists to stop the schema growing beyond what real changes need.

## Open questions
1. Default generic profile: how much notation ships built in versus per project.
2. Model splitting: one file per change, or includes for shared context.
3. ~~Server-side rendering for the CLI~~ — settled: pure TypeScript SVG output (DECISIONS 12).
4. Comparing two versions of a model (before/after a change) as a first-class view, or only through change states.
