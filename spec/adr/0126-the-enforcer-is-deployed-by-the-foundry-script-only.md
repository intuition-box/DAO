# 0126 — The enforcer is deployed by the Foundry script only

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Follows:** 0110 (the upgradeable enforcer), 0119 (the deploy script hands the Timelock and the
pause to the Safe)
**Details:** `contracts/script/DeployQuestVoteEnforcer.s.sol`,
`packages/core/scripts/setup-mainnet.ts`, `packages/core/deployments/`

## Context

Two paths deploy `QuestVoteEnforcer`. The Foundry script deploys the implementation, then the
7-day Timelock, then the proxy, whose deployment runs `initialize`, behind the guards of ADR 0119.
`setup-mainnet.ts --with-enforcer` still deploys the version from before ADR 0110 from its
artifact, then writes the network's manifest. `initialize` refuses only a zero Timelock address,
so a path that does not deploy the Timelock itself could hand upgrades to an account without the
delay.

## Decision

- **The Foundry script is the only path that deploys the enforcer**, on testnet and on mainnet.
- **`setup-mainnet.ts` sets up the graph only**: atoms, triples, quests, schedules, rewards and
  values. It no longer deploys the enforcer.
- **The manifest is filled from the chain**: after the deployment, the proxy's settings are read
  from its own getters, never copied by hand.
- **The graph comes first**: the script's guards need the DAO triple and the four atoms before
  anything is sent.

## Alternatives considered

- **Keep both paths**, with `setup-mainnet.ts` redoing the three steps in TypeScript: two paths to
  keep aligned, and one more place where the Timelock could be left out.

## Consequences

- The mainnet deployment runs in three steps: the graph, the Foundry script, then the manifest.
  The first two run dry first, and every write has the user's confirmation in the session.
- `--with-enforcer` and its deployment code leave `setup-mainnet.ts`.
