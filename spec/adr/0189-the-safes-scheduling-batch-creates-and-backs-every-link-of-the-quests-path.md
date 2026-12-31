# 0189. The Safe's scheduling batch creates and backs every link of the quest's path

**Status:** Accepted (user, 2026-12-29), announced on #113 on 2026-12-25
**Date:** 2026-12-29
**Supersedes in part:** 0164 (the batch backs only the quest's claim; the script reads a link with
`getShares` alone)
**Follows:** 0139 (the Safe is the enforcer's only admin), 0150 (a link counts only if an admin
holds it), 0154 (the path runs up to the DAO), 0166 (the Safe's batch after the deployment backs
the tree's links), and the reviews of #113 by chenyiheng162-byte (2026-12-24, 2026-12-25)
**Details:** `packages/core/src/quests/safe-schedule.ts` (`safeScheduleCalls`, `LinkStatus`);
`packages/core/src/quests/dao-link.ts` (`readDaoLink`);
`packages/core/scripts/schedule-quest-as-safe.ts`; `spec/plan/graph-domains.md`, "App and scripts"
and "The launch on v3", step 7

## Context

A vote on a quest climbs two links: the quest's claim
`(quest, is subdomain of, Intuition.box Quest)`, then
`(Intuition.box Quest, is domain of, DAO)`. The enforcer v3 refuses the vote when nobody created
one of them (`LinkMissing`) or when no listed admin holds shares on it on the default curve
(`LinkNotHeld`), own votes included (ADRs 0150, 0154). On 1155 the Safe is the only admin
(ADR 0139).

ADR 0164 has the scheduling batch back the first link. The second is backed once, by the Safe's
batch after the deployment (ADR 0166). The first review of #113 found the gap: after a run on a
fork of 1155 the Safe held no shares on the link to the DAO, so on v3 every vote would revert, and
the script still ended with its success line. Commit `8aadcce0` answered with a warning, and added
three lines to the consequences of ADR 0164, which was already accepted.

The lead developer then decided, on #113, that the Safe takes every position on the path: the
batch deposits on each link the Safe does not hold, and the simulation fails if one is missing.
The second review, run on a fork with a v3 enforcer, added two facts. A deposit on a link nobody
created reverts (`MultiVaultCore_TermDoesNotExist`), so the batch has to create a missing link
before it backs it. `getShares` answers 0 for a missing link as for one the Safe does not hold,
and `isTermCreated` tells them apart.

## Decision

- **The batch covers every link of the quest's path:** the quest's claim, then
  `(Intuition.box Quest, is domain of, DAO)` when the enforcer reads it, in the order the enforcer
  climbs them.
- **Each link is read at each run, in one of three states:** missing (`isTermCreated` is false),
  created (it exists and the Safe holds no shares on it on the default curve), or held.
- **A missing link is created, then backed.** It joins the batch's one `createTriples`, after the
  schedule triples, and the batch's one `depositBatch`, after the schedule triples too.
- **A created link is backed:** the vault's minimum FOR deposit, for the Safe, on the default
  curve.
- **A held link adds nothing.** A quest whose dates and path the Safe holds gets an empty batch.
- **The simulation fails unless the Safe holds every link of the path after the batch,** and each
  exists. The warning of `8aadcce0` goes: the batch does what the warning asked for.
- **The three lines `8aadcce0` added to ADR 0164 are removed** by the commit that lands this
  record, which takes their subject over. An accepted ADR is superseded, not edited.

## Alternatives considered

- **Keep the warning:** the script ends with its success line under a warning, and whoever prepares
  the batch has to notice it and prepare a second batch for one deposit.
- **Back the link without creating it:** on a deployment where nobody created it, the vault refuses
  the deposit and the whole batch fails. The script would stop on the vault's error, with the fix
  left to a batch written by hand.
- **Leave the link to the DAO to the batch after the deployment:** enough while that deposit stays.
  Nothing restores it if the Safe redeems it, and a deployment on another chain would need the same
  hand-written batch before its first quest.

## Consequences

- A scheduling batch carries one more deposit when the Safe does not hold the link to the DAO, and
  one more created triple when nobody created it. On 1155 that link exists, and the Safe's batch
  after the deployment backs it (ADR 0166): prepared after that batch, a quest's file carries
  neither.
- Prepared before it, the files for quests 1 and 2 each carry a deposit on the link to the DAO, on
  top of the second deposit on their claim that ADR 0164 names. They are still prepared after it.
- Creating the link to the DAO needs its three atoms. `initialize` refuses a DAO, a collection or
  an `is domain of` id the vault has not created (`contracts/src/QuestVoteEnforcer.sol`), so the
  three exist wherever the script finds an enforcer that reads the link.
- An enforcer that predates the domain tree reads no link to the DAO: the path is the claim alone
  there, as in ADR 0164.
- The batch covers a quest's two links. A scheduled domain elsewhere in the tree, after the opening,
  needs each link of its own path read and covered the same way.
- The rest of ADR 0164 stands: one rule on every enforcer, the deposits in the same `depositBatch`
  as the schedule triples, the files prepared after the batch that follows the deployment.
