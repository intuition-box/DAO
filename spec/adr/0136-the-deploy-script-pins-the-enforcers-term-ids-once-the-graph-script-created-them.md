# 0136 — The deploy script pins the enforcer's term ids, once the graph script has created them

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Follows:** 0119 (the deploy script), 0126 (the enforcer is deployed by the Foundry script only),
0127 (the graph script), 0134 (the DAO's domains and `is subdomain of`)
**Details:** `contracts/script/DeployQuestVoteEnforcer.s.sol`;
`packages/core/scripts/setup-enforcer-graph.ts`; finding L-2 of the secure workflow pass of
2026-12-22 (`contracts/audits/2026-12-22.md`) and its skipped proof
`test_OpenFinding_L2_RefusesAnotherCollectionOnMainnet`

## Context

The enforcer reads six term ids, set once at `initialize` with no setter: the DAO's triple, the
quests (`Intuition.box Quest`), `best of`, `is subdomain of`, `starts_on` and `ends_on`. The deploy
script takes all six from the environment and checks only that each exists and is of the right
kind. The secure workflow pass found that on 1155 a wrong `COLLECTION_TERM_ID` deploys a working
enforcer for other quests (L-2). Two of the six exist on neither network yet: the DAO's triple and
`is subdomain of` (ADRs 0127, 0134).

## Decision

- **The graph script creates every term the enforcer reads first**, on each network (ADRs 0127,
  0134). The user and Claude review it together before it sends anything.
- **Then the deploy script pins the ids the graph script printed**: one set of constants per
  network, 13579 and 1155, beside the MultiVault and the DelegationManager it already names.
- **On a pinned network the script refuses any other id.** The contract does not change: the same
  code runs on both networks, and the ids stay settings of `initialize`.
- The manifest of each network names the same ids, as ADR 0127's check requires.

## Alternatives considered

- **The ids as constants of the contract's code**: one build per network, and an upgrade could
  change them with no difference in the storage layout (the secure workflow pass).
- **The ids from the environment, checked by hand**: L-2 stays open, and a typo deploys an enforcer
  for other quests.
- **The ids pinned before the graph run**: the two missing ids cannot be known before they are
  created.

## Consequences

- The launch runs in this order: the graph script on 13579, reviewed and sent; the testnet ids
  pinned; the rehearsal; the graph script on 1155; the mainnet ids pinned; the deployment.
- L-2's skipped proof runs once the mainnet ids are pinned.
- The deploy fork suite's guard tests run with the pinned ids once they exist at the fork's block,
  or under a chain id the script does not pin.
