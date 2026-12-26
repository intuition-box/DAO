# 0141 — The Safe raises the upgrade delay only once no operation is pending

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Amends:** 0132 ("from then on, the delay guards itself")
**Follows:** 0131 (the Safe at one signature of three), 0132 (the delay starts at 0)
**Details:** `contracts/script/RaiseUpgradeDelay.s.sol`; `contracts/test/RaiseUpgradeDelay.t.sol`;
`contracts/test/fork/RaiseUpgradeDelay.fork.t.sol`; OpenZeppelin 5.0.2's `TimelockController`
(`updateDelay`, `execute`, `cancel`); finding A-1 (`contracts/SECURITY_REVIEW.md`)

## Context

ADR 0132 starts the Timelock at a delay of 0, has the Safe raise it to 7 days, and says that from
then on the delay guards itself. It does not, for an operation already queued. OpenZeppelin's
`updateDelay` sets the delay of the operations scheduled after it only, and `execute` only asks
that an operation be ready. While the delay is 0, an operation the Safe schedules is ready in the
same block and stays ready until the Safe executes or cancels it. One left pending, by a signer
who stopped halfway or by a stolen key that waits, still runs at once after the raise, while
`getMinDelay()` reads 7 days. A queued upgrade then lands with no notice, and a queued
`updateDelay(0)` brings the delay back to 0 (finding A-1, proven on a copy of the contracts). The
Safe starts at one signature of three (ADR 0131), so one key is enough for either.

## Decision

- **The raise waits until no operation is pending on the Timelock.** `RaiseUpgradeDelay` reads the
  Timelock's logs from the block that created it (`TIMELOCK_DEPLOYMENT_BLOCK`) to the current
  block. It lists every operation the Timelock scheduled (`CallScheduled`), and while one is
  neither executed nor cancelled it refuses, naming each (`OperationsPending`). The Safe executes
  or cancels each (`cancel(id)` on the Timelock), runs the script again, and sends its two
  transactions back to back. A raise sent halfway is pending too.
- **The script refuses logs that miss the Timelock's creation** (`LogsMissTheCreation`). The
  creation's first log, where the Timelock grants itself the admin role, shows that the logs start
  early enough. A block given after it could hide an operation.
- **The raise takes a salt** (`RAISE_SALT`, 0 when unset). The Timelock never takes an operation
  id twice, so a raise after a later lowering of the delay takes another salt. The script refuses
  a salt already used (`SaltAlreadyUsed`).

## Alternatives considered

- **The cancels printed in the raise's Safe batch**: one transaction for the signers, but the
  script would cancel for them an operation they meant to execute.
- **The delay checked alone (ADR 0132)**: finding A-1 shows that a pending operation keeps the
  delay it was scheduled with.
- **The pending operations read from the indexer or the explorer**: a second source to trust, where
  the chain's logs, read through the RPC the script runs against, list every operation.

## Consequences

- An operation scheduled between the script's run and the raise goes unseen: the signers run the
  script just before they sign, and members can read every pending operation on the Timelock
  (R-8).
- The script reads the logs in queries of 100,000 blocks, about 2.3 days of 1155's two-second
  blocks. A query of 1,000,000 blocks passed on rpc.intuition.systems on 2026-12-22.
- `TIMELOCK_DEPLOYMENT_BLOCK` is the block of the Timelock's creation transaction, in the
  deployment's broadcast record or on the explorer.
- The deployment, at a delay of 0, does not wait for this change; the raise does.
- The security rules say that the 7 days give notice once the Safe raised the delay with no
  operation pending.
- Rehearsed on a fork of 1155 against the rehearsed deployment. The script printed the raise with
  no operation pending, refused logs read from a block after the Timelock's creation, refused an
  upgrade the Safe left pending, and printed the raise once the Safe cancelled it. Sent by the
  Safe, the raise set the delay to 7 days, and the script then refused (`DelayAlreadyRaised`).
