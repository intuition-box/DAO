# 0166 — `initialize` sets `is domain of`, and the Safe's batch only backs the links

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Supersedes in part:** 0150 (a reinitializer sets `is domain of`), 0154 (until
`initializeDomainTree` runs, no path reaches the DAO), 0163 (the Safe's batch schedules and
executes `initializeDomainTree`)
**Follows:** 0134 (the tree's predicates), 0163 (v3 on a new proxy)
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`initialize`, `IS_DOMAIN_OF_ID`),
`contracts/script/DeployQuestVoteEnforcer.s.sol` (`MAINNET_IS_DOMAIN_OF_ID`,
`IS_DOMAIN_OF_TERM_ID`), `contracts/test/fork/MainnetLaunch.fork.t.sol`

## Context

ADR 0150 gave the enforcer its `is domain of` setting through a reinitializer,
`initializeDomainTree`, which only the Timelock calls: the v2 proxy would have taken it in its
upgrade to v3. ADR 0163 then put v3 on a new proxy, whose `initialize` runs in its deployment, and
left the reinitializer in place. The Safe's batch after the deployment had to schedule and execute
it through the new Timelock, two of its five calls.

Every path to the DAO ends with the hop `(domain, is domain of, DAO)`, so a proxy without the
setting takes no vote, own votes included (ADR 0154).

## Decision

- **`initialize` takes `is domain of` with the other settings** (`Config.isDomainOfId`). It refuses
  zero and an id the vault has not created. `initializeDomainTree`, `DOMAIN_TREE_VERSION` and
  `DomainTreeInitialized` are removed.
- **The deploy script pins it on 1155**, `MAINNET_IS_DOMAIN_OF_ID`
  (`0x53ad70aad2c86e2912836eaaabfbb4e8bbf5c292ded67f46ff1113a66d311f83`, read on 1155 on
  2026-12-23), and reads `IS_DOMAIN_OF_TERM_ID`, an atom, on any other chain.
- **The Safe's batch after the deployment is three deposits:** the vault's minimum on each of the
  tree's three links. It may add the pause of the v2 proxy (ADR 0163), which the rehearsal adds
  with `LAUNCH_PAUSE_V2`.
- **The storage does not move:** `isDomainOfId` stays at offset 13, after `subdomainOfId`.

## Alternatives considered

- **Keep the reinitializer (ADR 0163):** two Timelock calls in the Safe's batch, and a proxy that
  takes no vote between the deployment and the batch.
- **Set it in `initialize` and keep the reinitializer for an upgrade of v2:** v2 is not upgraded
  (ADR 0163), so the reinitializer would be code nobody calls.

## Consequences

- The batch calls neither the new proxy nor its Timelock. The rehearsal checks that the Timelock
  emitted only its constructor's logs (ADR 0165).
- The proxy stays at version 1 after the batch; a later version's setup is `reinitializer(2)`.
- The v2 proxy cannot take this version as an upgrade without a setup that sets `is domain of`.
  ADR 0163 retires it.
