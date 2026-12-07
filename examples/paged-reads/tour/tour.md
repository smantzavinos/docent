# Review: bounded pages replace the bulk collector

What changes, the two read paths, the proposed patterns, then the risks.

## 1. Requirements

*View: Stock items — bounded pages, not a bulk collector* · viewer link: `#tour=review&step=requirements`

**2 are derived**: inferred by the author, not stated by whoever asked for the change. Confirm them.

**Requirements**

- **R1** The stock page shows its rows even when metadata, counts or tags fail to load · source: Support tickets: blank stock page during the tag-service outage
- **R2** No read loads every item: each read is bounded and authorised on its own · source: Platform team: read budget per call

**Constraints (decisions given to the design)**

- **R3** Page cursors never expose raw sort values to the browser · source: Security review
- **R4** The bulk collector is deleted, with no fallback to it · *derived: confirm*

**Out of scope**

- **R5** Making placements always point at a real item (divergence DV-2)

**Assumptions**

- **R6** Dashboard counts may include rows of a newer version than the page shows · *derived: confirm*

![Requirements](01-requirements.svg)

## 2. What changes

*View: Stock items — bounded pages, not a bulk collector* · viewer link: `#tour=review&step=what-changes`

Every new, modified and removed card is lit; reused context fades.

The page loader, the live owner and the cards each get their **own** bounded read.

![What changes](02-what-changes.svg)

## 3. Page read path

*View: Stock items — bounded pages, not a bulk collector* · viewer link: `#tour=review&step=page-read`

The loader awaits only the page read: `items.page` → index merge → the stock table. One global cut, native index order.

Meets: **R1** The stock page shows its rows even when metadata, counts or tags fail to load · **R2** No read loads every item: each read is bounded and authorised on its own

![Page read path](03-page-read.svg)

## 4. Summary read path

*View: Stock items — bounded pages, not a bulk collector* · viewer link: `#tour=review&step=summary-read`

Dashboard cards subscribe to a summary that filters by scope before counting. Counts are complete, not version-pinned — see the question.

Meets: **R2** No read loads every item: each read is bounded and authorised on its own

![Summary read path](04-summary-read.svg)

## 5. Each read meters itself

*View: Stock items — bounded pages, not a bulk collector* · viewer link: `#tour=review&step=budgets`

Metadata, page and summary each authorise against the existing admission meter. A metadata failure no longer blocks rows.

Meets: **R1** The stock page shows its rows even when metadata, counts or tags fail to load · **R2** No read loads every item: each read is bounded and authorised on its own

![Each read meters itself](05-budgets.svg)

## 6. Proposed patterns — approve or redirect

*View: Stock items — bounded pages, not a bulk collector* · viewer link: `#tour=review&step=proposed`

Four hatched patterns are new to the catalog:
- sealed page history
- scope-first bounded read
- native index merge
- sealed continuation

![Proposed patterns — approve or redirect](06-proposed.svg)

## 7. Sealed continuation

*View: Stock items — bounded pages, not a bulk collector* · viewer link: `#tour=review&step=sealing`

The cursor is sealed with a deployment key. **Rollout:** every environment needs the key before deploy.

Meets: **R3** Page cursors never expose raw sort values to the browser

![Sealed continuation](07-sealing.svg)

## 8. The bulk collector goes

*View: Stock items — bounded pages, not a bulk collector* · viewer link: `#tour=review&step=removed`

Deleted with no fallback; `items.page` replaces it.

Meets: **R4** The bulk collector is deleted, with no fallback to it

![The bulk collector goes](08-removed.svg)

## 9. Existing divergence DV-2

*View: Stock items — bounded pages, not a bulk collector* · viewer link: `#tour=review&step=divergence`

Nothing enforces that a placement points at a real item. This change reads through it but does not fix it.

![Existing divergence DV-2](09-divergence.svg)
