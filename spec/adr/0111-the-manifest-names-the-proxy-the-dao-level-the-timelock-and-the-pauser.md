# 0111 — The manifest names the enforcer's proxy, the DAO level, the Timelock and the pauser

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-22
**Amends:** 0014 (the fields of the per-chain manifest)
**Details:** ADRs 0110 and 0112, `packages/core/src/delegation/quest-vote-enforcer.ts`
(`enforcerManifestSchema`, `questVoteEnforcerDeployment`), `packages/core/deployments/13579.json`

## Context

ADR 0014 fixes the fields the app reads from `packages/core/deployments/<chainId>.json`. ADR 0110
puts `QuestVoteEnforcer` behind an ERC-1967 proxy that only a Timelock upgrades and that the DAO's
Safe pauses. ADR 0112 adds the DAO level, the term id of the triple `(DAO, of, intuition.box)`,
which the enforcer returns from `DAO_ID()`. The app applies the enforcer's domain rule before it
builds a call (ADR 0031), so it needs the DAO's id. The testnet manifest describes an enforcer
deployed before the proxy and the DAO level, and carries neither.

## Decision

- **`questVoteEnforcer` keeps its name and holds the proxy's address**, the address every
  delegation names. The implementation's address is not a field the app reads: a deployment may
  record it beside the others, and the app ignores it.
- **`daoId` is optional**: a non-zero 32-byte term id, lowercased like the other ids. The parsed
  config always carries it, as `null` when the manifest names none. Null means the deployment has
  no DAO level: the app then treats the DAO's id like any other term, and the two levels of
  ADR 0031 hold, as on the enforcer deployed without it.
- **`timelock` and `pauser` are optional** non-zero addresses, the enforcer's `timelock()` and
  `pauser()`. The parsed deployment carries them checksummed, or `null`. Nothing reads them yet.
- **A malformed `daoId`, `timelock` or `pauser` makes the manifest `invalid`**, the field named in
  the reason, as for every other field (ADR 0014).
- **`deployBlock` is the proxy's deployment block.** The enforcer runs in the proxy's context, so
  its events carry the proxy's address, and no log of it comes earlier.

## Alternatives considered

- **A required `daoId`**: the testnet manifest would read as `invalid` until the enforcer is
  redeployed there, and every delegation on 13579 would stop meanwhile.
- **Zero for "no DAO level"**: every term id of the manifest is non-zero (ADR 0014), and a zero
  would reach the domain checks as an id.
- **A second address field for the proxy, beside the implementation's**: two addresses where the
  app uses one. A delegation signed against the implementation names a contract with no settings,
  since its initializers are disabled (ADR 0110).
- **Reading `DAO_ID()`, `timelock()` and `pauser()` from the enforcer at runtime**: one more read
  per page, and an RPC for the resolution script, for values the deployment knows (the reason
  ADR 0014 gives for the other ids).

## Consequences

- `13579.json` parses unchanged, with no DAO level, Timelock or pauser, until the enforcer is
  redeployed there.
- The proxy's deployment, on 13579 then on 1155, writes `questVoteEnforcer` as the proxy, the
  proxy's `deployBlock`, `daoId`, `timelock` and `pauser`.
- Every `QuestVoteEnforcerConfig` names `daoId`; a test config says `null` unless it tests the
  DAO level.
- Nothing compares the manifest with the enforcer's getters yet; a fork test against the deployed
  proxy is the place for it.
