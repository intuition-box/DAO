# 0163 — The quests open on a new v3 proxy, and the v2 proxy is retired

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Supersedes in part:** 0158 (the Safe upgrades the 1155 proxy to v3), 0161 (the fork suite of
1155 rehearses the upgrade); `spec/plan/graph-domains.md`, "The launch on v3", steps 1 to 4
**Follows:** 0110 (the enforcer is upgradeable), 0132 (the Timelock's delay), 0154 (a link counts
while an admin holds it), 0158 (the quests open on v3)
**Details:** `contracts/script/DeployQuestVoteEnforcer.s.sol`,
`contracts/test/fork/MainnetLaunch.fork.t.sol`

## Context

The v2 proxy on 1155 (`0x22AD5425b1e64e48D57f869C84b09853c31EdDC6`, its Timelock
`0x834307EAC7E3012e0B8f47200F0c518F69e1B696`) was deployed on 2026-12-23, and nobody has used it.
`main` and `dev` hold only the 13579 manifest, so the app never signed anything for 1155.

ADR 0158 opens the quests on v3 by upgrading that proxy. The upgrade needs its own Safe batch and
a rehearsal of the upgrade of the live v2. It also keeps v3 reading v2's terms for signatures
nobody made.

The deploy script deploys this branch's v3 as it deployed v2. A proxy it deploys takes
`is domain of` from its Timelock (`initializeDomainTree`), and `MainnetLaunch.fork.t.sol` already
rehearses that.

## Decision

- **If the quests open on v3 (ADR 0158), v3 goes on a new proxy.** The lead developer deploys it
  with `DeployQuestVoteEnforcer.s.sol`: a new implementation, a new Timelock at delay 0 and a new
  proxy, with the Safe as owner, pauser and only admin. The v2 proxy is not upgraded.
- **One Safe batch then sets the new proxy up:**
  - the vault's minimum on each of the tree's three links;
  - `schedule`, then `execute`, of `initializeDomainTree(is domain of)` on the new Timelock.

  The batch may also pause the v2 proxy, whose pauser is the Safe. The user decides that when the
  batch is prepared.
- **The manifest names the new proxy, Timelock and implementation, and `isDomainOfId`.**
- **The launch rehearsal is `MainnetLaunch.fork.t.sol`.**
  - It deploys with the script, sends the Safe's batch, and votes with the links the app signs on
    v3 (ADR 0159).
  - After the deploy and before the Safe's batch, it runs against the deployed contracts. Their
    code must be the build's, and the batch's calls must be the ones Den shows.
  - `UpgradeToDomainTree.fork.t.sol`, the rehearsal of the upgrade, is removed.
- **The v3 contract does not change.** It still reads the shorter terms. That reading may go at a
  later upgrade.

## Alternatives considered

- **Upgrade the v2 proxy (ADR 0158):** the proxy and Timelock keep their addresses. It costs the
  upgrade's batch, its rehearsal, and backward compatibility with signatures nobody made.
- **Remove the shorter terms from v3 before deploying it:** a contract change and a new review in
  the week of the launch, for code that costs nothing on a new proxy.

## Consequences

- No member signs for the v2 proxy: the app goes live on 1155 with the new proxy in its manifest.
- The v2 proxy and its Timelock stay deployed with no use, and the Safe keeps its roles on them.
  A delegation naming that proxy still deposits only for its own wallet.
- The reviewer's findings on the upgrade rehearsal move with it. E-2 and E-5 close with its file.
  `MainnetLaunch.fork.t.sol` answers the others: E-1 (the launch's links), E-3 (the deployed
  contracts and the batch's calls), E-4 (the tree set through the Timelock only), E-6 (the Safe
  pays its batch) and E-7 (the run, in `contracts/.env.example`).
- security.md's rule that a delegation signed before an upgrade still votes after it applies from
  the new proxy's first upgrade on.
- The app keeps reading the enforcer before it signs (ADR 0162), because 13579 runs the enforcer on
  the quests. It can stop once every enforcer the app names reads the domain tree.
