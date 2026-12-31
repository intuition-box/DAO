# 0158 — The quests open on the enforcer v3

**Status:** Proposed (user, 2026-12-23): Jeremie decides after reviewing #110 to #113
**Superseded in part by:** 0163 (v3 on a new proxy, in place of the upgrade)
**Date:** 2026-12-23
**Follows:** 0120 (the enforcer's domains come in two steps), 0153 (each new link signs a depth),
0156 (a link signed for v2 reads as depth 5)
**Details:** `spec/plan/graph-domains.md`, "The launch on v3"; the meeting of 2026-12-23 (the
user's notes)

## Context

The proxy on 1155 runs the enforcer v2 since 2026-12-23, step 1 of ADR 0120, and the domain tree,
step 2, was to come as its first upgrade after the quests opened. No member has signed on 1155
yet: every delegation so far was signed on testnet 13579, so every member signs anew on 1155
either way.

A link signed for v2 carries no depth, and v3 reads it as 5 (ADRs 0153, 0156). The quests already
take two of those levels below the DAO, the quests and then a quest. A member who signs at the
opening may not come back for one or two months. At the meeting of 2026-12-23, the user and
Jeremie leaned toward opening on v3, so that members sign links with a depth from their first
signature.

## Decision

- **The Safe upgrades the 1155 proxy to v3 before the quests open on Monday 2026-12-28:** the v3
  implementation, the Safe's batch 1 (the links), its batch 2 (the upgrade through the Timelock)
  and the manifest. The proxy, the Timelock and the Safe stay.
- **The app opens with v3's side:** it sends the args with the path (ADR 0157) and signs the
  224-byte terms with a depth (ADR 0159).
- **The v3 pull requests merge into v2's:** #110 into `feat/enforcer-v2` (#100), and #111 to #113
  above it, so that merging #100 into `dev` brings v2 and v3 together. #100 itself does not
  change.
- **v2 stays the fallback:** if Jeremie keeps v2 for the opening, the quests open on it and v3
  comes later, as ADR 0120 planned.

## Alternatives considered

- **Open on v2 and upgrade later** (the plan until this ADR): members sign links that v3 reads at
  depth 5, and sign again for a deeper reach.

## Consequences

- Every link signed at the opening carries its own depth; none is read with v2's default.
- The opening needs #110 to #113 reviewed and merged, and the upgrade sent, before Monday.
- The first delegated votes on v3 are sent live in the first quest's window (ADR 0161).
- The upgrade comes while the Timelock's delay is 0, before the Safe raises it (ADR 0132).
