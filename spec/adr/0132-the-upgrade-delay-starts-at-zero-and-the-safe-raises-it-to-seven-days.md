# 0132 — The upgrade delay starts at zero, and the Safe raises it to seven days

**Status:** Accepted (user and Jeremie, 2026-12-22)
**Date:** 2026-12-22
**Supersedes in part:** 0110 (an upgrade waits 7 days from the deployment on)
**Follows:** 0110 (the upgradeable enforcer), 0130 (the manager link's caveats), 0131 (the Safe at
one signature of three)
**Details:** OpenZeppelin's `TimelockController` (`updateDelay`, `getMinDelay`);
`contracts/script/DeployQuestVoteEnforcer.s.sol` (`UPGRADE_DELAY`); the meeting of 2026-12-22
with Jeremie

## Context

ADR 0110 makes a `TimelockController` with a delay of 7 days the only account that may upgrade the
enforcer, so a member who disagrees with a queued upgrade can revoke first. The deploy script
creates it with `UPGRADE_DELAY = 7 days`. At the meeting of 2026-12-22, the user and Jeremie chose
to let each change of the first weeks land the day it is ready, and to reach 7 days later without
redeploying the proxy.

## Decision

- **The Timelock starts with a delay of 0.** It stays the only account that may upgrade. The Safe
  stays its only proposer, canceller and executor, and it has no admin.
- **The Safe raises the delay to 7 days once the DAO is active and its members understand how
  upgrades work.** It schedules `updateDelay(7 days)` on the Timelock and executes it. The proxy,
  the enforcer and every signed delegation stay as they are.
- **From then on, the delay guards itself**: only the Timelock can call `updateDelay`, so lowering
  it again waits the 7 days.

## Alternatives considered

- **7 days from the start (ADR 0110)**: every fix during the first weeks waits a week.
- **The Safe as the upgrader now, a Timelock later**: the enforcer's Timelock is set once at
  `initialize`, so adding one later would itself take an upgrade.
- **A delay kept in the enforcer's own storage**: new code to write and audit, where the
  `TimelockController` already changes its delay without touching the proxy.

## Consequences

- Until the delay is raised, an upgrade takes effect in the transaction that executes it, and one
  signer can execute it (ADR 0131). Members get no notice and no time to revoke. This is the risk
  ADR 0110 refused in its option D, with any of three keys instead of one.
- ADR 0130 bounds that risk. Whatever the version, the manager link allows only `deposit` and
  `depositBatch` on the MultiVault, with the owner's wallet as receiver. A hostile version could
  still let a delegate spend a voting account's budget on positions its owner did not choose,
  which stay on the owner's wallet, or stop every delegated vote. The first mainnet version
  therefore carries ADR 0130's caveats: without them, one signer key could take the TRUST of every
  voting account.
- While the delay is 0, the app has no queued upgrade to show. Every upgrade still emits the
  Timelock's `CallScheduled` and `CallExecuted` and the proxy's `Upgraded`.
- The security review, the docs' security model and the rules say the delay is 0 until the Safe
  raises it.
- The deploy script creates the Timelock with a delay of 0. A test shows the Safe raising it to
  7 days, then an upgrade waiting 7 days.
