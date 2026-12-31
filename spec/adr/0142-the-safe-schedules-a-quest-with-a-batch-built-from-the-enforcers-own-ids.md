# 0142 — The Safe schedules a quest with a batch built from the enforcer's own ids

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-22
**Follows:** 0011 (an admin keeps one schedule by redeeming the old one), 0134 (a quest is filed as
a subdomain when it is scheduled), 0138 (the Safe batches in its interface, simulated on a fork
first), 0139 (the Safe is the enforcer's only admin; the launch is tested on mainnet step by step)
**Details:** `packages/core/scripts/schedule-quest-as-safe.ts`; `packages/core/src/quests/safe-schedule.ts`;
`packages/core/scripts/safe-fork.ts`; `planDateSchedule` and `findHeldScheduleTriples`
(`packages/core/src/quests/schedule.ts`); `readDelegationWindow`
(`packages/core/src/delegation/delegation-window.ts`); finding L-3 (`contracts/SECURITY_REVIEW.md`)

## Context

Once the enforcer is deployed, the Safe is the only account whose schedule a delegated vote can
name (ADR 0139). The app schedules a quest from a connected wallet; the Safe signs batches in its
own interface instead (ADR 0138). The first mainnet step after the deployment is the Safe
scheduling a quest. A schedule on another predicate or another vault than the enforcer's would look
right in the app and refuse every delegated vote. An admin holding two schedules of one quest opens
the gap between them to delegates (finding L-3).

## Decision

- **A script prepares the batch from the deployed enforcer.** `schedule-quest-as-safe.ts` takes
  the enforcer, the Safe, the quest and its first and last days, and reads every id from the
  enforcer's getters: `MULTI_VAULT`, `COLLECTION_ID`, `BEST_OF_ID`, `SUBDOMAIN_OF_ID`,
  `STARTS_ON_ID`, `ENDS_ON_ID`, `DELEGATE_OPENS` and `DELEGATE_CLOSES`. It stops unless the
  enforcer runs against the network's MultiVault, lists the Safe as an admin, and the quest is a
  proposal of the collection, `(quest, best of, Intuition.box Quest)`.
- **The batch holds what the enforcer reads, and nothing else.** In this order: the timestamp
  atoms and schedule triples the days still need, the quest's
  `(quest, is subdomain of, Intuition.box Quest)` claim when it is missing (ADR 0134), the vault's
  minimum FOR deposit on both schedule triples for the Safe, and the redemption of the Safe's
  earlier schedule of the quest (ADR 0011). The quest's reward is not part of it: the enforcer does
  not read it, and the app shows the reward its admins set.
- **The Safe keeps one schedule per quest, which answers L-3 without a contract change.** The
  earlier schedule comes from the indexer, as in the app: `findHeldScheduleTriples` lists the
  candidates and `planDateSchedule` keeps those the Safe still holds on chain. Other admins'
  schedules are not looked for, since the Safe is the only admin.
- **Dry, then simulated, then signed.** The script prints the calls and writes the Transaction
  Builder's file (`--out`); it sends nothing. With `--simulate` on a local anvil fork it runs the
  calls from the Safe's address, then reads the schedule with the app's `readDelegationWindow`,
  checks the claim, and checks that the Safe holds no earlier schedule. The fork run is the graph
  script's, now shared (`scripts/safe-fork.ts`): each call costs the Safe its value and no gas, and
  a call that sends no value, a redemption, may pay it back.

## Alternatives

- **The ids from the manifest.** The manifest is written from the deployment, after it (ADR
  0127). Reading the enforcer leaves no copy that can differ from what the enforcer checks.
- **The reward in the batch.** It would make the Safe the source of the reward the app shows, a
  choice for the app and its admins, not for the launch.
- **The earlier schedule from the vault's logs.** The Safe's deposits since its creation would not
  depend on the indexer, but the app's MultiVault ABI declares no event, and the app itself reads
  the indexer; each candidate is checked on chain either way.
- **A check in the contract that an admin holds one schedule per quest.** It would need the
  enforcer to enumerate schedule triples, which the vault cannot do, and an upgrade.

## Consequences

- The first mainnet test co-schedules a quest an admin already scheduled, on the same days: the
  schedule triples exist, so the batch is one call, the Safe's two minimum deposits, with the claim
  when it is missing.
- Rehearsed on a local fork of 1155 after the rehearsed deployment. Quest 2 (2026-12-28 to
  2027-01-03) gets that one call, and the enforcer reads the Safe's schedule. Quest 1 on new days
  gets the atoms, the triples and the deposits. Rescheduling quest 1 back to its days redeems the
  new ones, and the window the app reads falls back to the old days. The indexer does not see a
  fork's blocks, so that reschedule named the earlier schedule directly.
- A delegated vote on quest 2 can be tested only inside its window, from 2026-12-31 00:00:00 UTC
  to 2027-01-02 23:59:59 UTC. An own vote needs no window (ADRs 0033, 0128).
- If another admin is ever listed, the script must look for that admin's schedules too, and
  `readDelegationWindow`, which takes the first held start and the first held end separately, must
  pair a start and an end of one admin, or delegated votes fail with `ScheduleAdminsDiffer`
  (ADR 0121).
