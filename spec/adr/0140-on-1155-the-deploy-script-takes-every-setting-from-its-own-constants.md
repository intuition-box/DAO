# 0140 — On 1155 the deploy script takes every setting from its own constants

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Supersedes in part:** 0136 (one set of pinned ids per network, 13579 and 1155)
**Follows:** 0131 (the Safe and its signers), 0136 (the ids pinned), 0138 (who signs), 0139 (the
Safe, the only admin)
**Details:** `contracts/script/DeployQuestVoteEnforcer.s.sol`;
`contracts/test/DeployQuestVoteEnforcer.t.sol`; `contracts/test/fork/MainnetLaunch.fork.t.sol`;
the ids and the Safe read on 1155 at block 12848864 (2026-12-22), the DAO triple and
`is subdomain of` computed there by the vault's `calculateTripleId` and `calculateAtomId` from the
data the graph script pins; findings L-2 (`contracts/audits/2026-12-22.md`), A-3 and A-4
(`contracts/SECURITY_REVIEW.md`)

## Context

ADR 0136 pins the six term ids of each network once the graph script has created them. On 1155
the deploy script still read the MultiVault, the Safe, its signers and the admins from the
environment: a wrong `SAFE_ADDRESS` would hand the admin list, the pause and the upgrades to
another account, and a wrong `MULTIVAULT_ADDRESS` would deploy an enforcer that reads another
vault (finding A-4). ADR 0139 drops the testnet launch, so no testnet id is to be pinned, and
makes the Safe the only admin. The two ids the graph creates are known before it runs: the vault
computes them from the data the graph script pins, and the pin API returns the same data for the
same predicate.

## Decision

- **On 1155 every setting is a constant of the deploy script**: the MultiVault, the
  DelegationManager, the six ids, the offsets, the Safe, its three signers, and the admin list,
  the Safe alone. On 1155 `run()` reads `EXPECTED_CHAIN_ID` and no other variable.
- **On 1155 `deploy()` refuses any other value** before it reads the chain, naming the setting
  (`NotTheMainnetValue`). The chain checks follow: each term exists, and the Safe is a Safe with
  the three signers and no module.
- **The account the command line names deploys** (`--sender`, signing with `--browser`); the
  script reads no key.
- On another chain the script reads every setting from the environment, and pins none.

## Alternatives considered

- **The ids alone pinned (ADR 0136)**: a typo in `SAFE_ADDRESS` or `MULTIVAULT_ADDRESS` would
  still deploy an enforcer the DAO does not hold.
- **The pins in `run()` only**: `deploy()` would take any value on 1155 from a test or a `--sig`
  call; refusing in `deploy()` keeps one gate for both.
- **The two new ids pinned once the Safe's batch has run on 1155**: the deployment would wait for
  a reading that the vault's pure functions already give.

## Consequences

- A change of the Safe's signers before the deployment, or an admin beside the Safe at the
  launch, needs a change of the script and its review.
- On 1155 the deployment stops until the Safe's graph batch has run, since the `is subdomain of`
  atom and the DAO triple are missing before it (`test_RevertWhen_TheGraphIsNotCreatedYet`).
- The pin tests need no fork and run in CI; the Safe's checks run on a fork of 1155 against the
  real Safe, changed through transactions from itself.
- `.env.example` drops `DEPLOYER_PRIVATE_KEY` and `SAFE_SIGNER_ADDRESSES`; `SafeMock` is removed.
- Finding L-2 is fixed: `test_RevertWhen_TheCollectionIsNotTheMainnetOne`.
