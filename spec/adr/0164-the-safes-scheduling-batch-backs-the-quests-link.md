# 0164 — The Safe's scheduling batch backs the quest's link

**Status:** Accepted (Claude, 2026-12-23), applying a consequence of ADR 0150 (user)
**Date:** 2026-12-23
**Supersedes in part:** 0142 (the batch's deposits, and what the simulation checks)
**Follows:** 0139 (the Safe is the enforcer's only admin), 0150 (a link counts only if an admin
holds it), 0154 (the path runs up to the DAO), 0163 (the launch batch backs the links of quests 1
and 2)
**Details:** `packages/core/src/quests/safe-schedule.ts`; `packages/core/scripts/schedule-quest-as-safe.ts`;
`spec/plan/graph-domains.md`, "App and scripts" and "The launch on v3", step 7

## Context

ADR 0142 has the Safe's scheduling batch hold what the enforcer reads, and nothing else: the
timestamp atoms and schedule triples the days still need, the quest's
`(quest, is subdomain of, Intuition.box Quest)` claim when it is missing, the vault's minimum FOR
deposit on both schedule triples, and the redemption of the Safe's earlier schedule.

The enforcer v3 reads more. Each hop of a vote's path up to the DAO, the quest's claim included,
counts only if a listed admin holds shares on it on the default curve, and a vote whose path climbs
a link no admin holds reverts `LinkNotHeld` (ADRs 0150, 0154). On 1155 the Safe is the only admin
(ADR 0139), so a quest whose claim the Safe does not hold takes no vote, own votes included. ADR
0150 names the fix among its consequences: the schedule batch of each new scheduled domain backs
its link. The launch batch backs the links of quests 1 and 2 (ADR 0163); a quest scheduled after
them needs its own.

## Decision

- **The batch backs the quest's claim when the Safe holds no shares on it:** the vault's minimum
  FOR deposit, for the Safe, on the default curve, in the same `depositBatch` as the schedule
  triples and after them. A missing claim is created first, in the same `createTriples` as the
  schedule triples, or alone when the days already exist.
- **Nothing is added when the Safe holds it.** A quest whose dates and claim the Safe holds gets
  an empty batch.
- **The script reads the claim's state at each run:** missing, created but not held by the Safe,
  or held, with `getShares` on the default curve, the read the enforcer makes. Its simulation fails
  unless the Safe holds the claim after the batch.
- **One rule on every enforcer.** 13579's enforcer does not check that an admin holds the claim,
  so the deposit is not needed there; the script makes it anyway.

## Alternatives

- **A separate batch for the claim:** one more batch to sign and check in Den for each quest, for a
  deposit that belongs with the schedule.
- **No deposit, and the enforcer accepts a quest's claim no admin holds:** anyone who creates a
  claim would file a quest, the case ADR 0150 closes, and the contract would change.

## Consequences

- From quest 3, a scheduling batch carries one more deposit, and one more created triple when the
  claim is missing.
- The files for quests 1 and 2 are prepared after the launch batch lands (step 3 of the launch).
  Prepared before, each carries a second deposit on its claim, and Den's hash check one more call.
- The batch does not back the link above the claim, `(Intuition.box Quest, is domain of, DAO)`, which
  the launch batch backs (ADR 0163). The script warns when the enforcer reads that link and the
  Safe holds no shares on it, since every vote then reverts `LinkNotHeld` (review of #113).
- The rest of ADR 0142 stands: the ids read from the enforcer, one schedule per quest, dry, then
  simulated, then signed.
