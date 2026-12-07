# Review: wiring writes and the version page

The product change first, then the write and read paths, the proposals and the open risk.

## 1. Requirements

*View: Event contracts — services wire to exact versions* · viewer link: `#tour=review&step=requirements`

**1 is derived**: inferred by the author, not stated by whoever asked for the change. Confirm it.

**Requirements**

- **R1** A service version pins the exact contract version it provides or requires · source: Integration team
- **R2** The contract page shows which service versions are wired to each contract version · source: Integration team

**Constraints (decisions given to the design)**

- **R3** Released versions are frozen: only draft versions can change their pins · source: Release process
- **R4** Every pin write goes through one guarded mutation · *derived: confirm*

**Out of scope**

- **R5** Migrating the admin CLI off its direct pin writes

![Requirements](01-requirements.svg)

## 2. What changes for the user

*View: Event contracts — services wire to exact versions* · viewer link: `#tour=review&step=product-change`

Contract **v1.1** is new; Billing v2 (a draft) moves its pin; the contract page gains a **Wiring** tab.

Meets: **R2** The contract page shows which service versions are wired to each contract version

![What changes for the user](02-product-change.svg)

## 3. The pin moves

*View: Event contracts — services wire to exact versions* · viewer link: `#tour=review&step=pin-moves`

Billing v2 now provides v1.1, which was created from v1.0.

Meets: **R1** A service version pins the exact contract version it provides or requires

![The pin moves](03-pin-moves.svg)

## 4. Released versions stay frozen

*View: Event contracts — services wire to exact versions* · viewer link: `#tour=review&step=frozen`

The old v1.0 pin from Billing v2 is removed. Ledger v1 is released, so it keeps requiring v1.0.

Meets: **R3** Released versions are frozen: only draft versions can change their pins

![Released versions stay frozen](04-frozen.svg)

## 5. Engineering: what changes

*View: Event contracts — wiring writes and the version page* · viewer link: `#tour=review&step=eng-change`

One new table of pins, one guarded mutation, a new read query and a proposed picker.

Meets: **R1** A service version pins the exact contract version it provides or requires

![Engineering: what changes](05-eng-change.svg)

## 6. Write path

*View: Event contracts — wiring writes and the version page* · viewer link: `#tour=review&step=write-path`

Every pin write from the page goes through the **wiring guard**: draft-only, same tenant, one pin per contract.

Meets: **R3** Released versions are frozen: only draft versions can change their pins · **R4** Every pin write goes through one guarded mutation

![Write path](06-write-path.svg)

## 7. Read path

*View: Event contracts — wiring writes and the version page* · viewer link: `#tour=review&step=read-path`

The wiring tab reads pins with a tenant query and joins to service versions.

Meets: **R2** The contract page shows which service versions are wired to each contract version

![Read path](07-read-path.svg)

## 8. Proposed patterns — approve or redirect

*View: Event contracts — wiring writes and the version page* · viewer link: `#tour=review&step=proposed`

**Version picker** and **group re-wire** are proposed. Group re-wire still goes through the guard.

![Proposed patterns — approve or redirect](08-proposed.svg)

## 9. Risk: a second write path

*View: Event contracts — wiring writes and the version page* · viewer link: `#tour=review&step=risk`

The admin CLI writes pins directly; nothing enforces one pin per contract on that path.

![Risk: a second write path](09-risk.svg)
