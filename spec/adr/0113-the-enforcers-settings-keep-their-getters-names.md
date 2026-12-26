# 0113 — The enforcer's settings keep their getters' names

**Status:** Proposed (Claude, 2026-12-22)
**Date:** 2026-12-22
**Details:** `contracts/src/QuestVoteEnforcer.sol` (external getters), ADR 0110

## Context

ADR 0110 moves the enforcer's settings from immutables to storage that `initialize` sets once.
The immutables were public, so the ABI had `MULTI_VAULT()`, `COLLECTION_ID()`, `BEST_OF_ID()`,
`STARTS_ON_ID()`, `ENDS_ON_ID()`, `DELEGATE_OPENS()` and `DELEGATE_CLOSES()`. The app, the scripts
in `packages/core` and the fork suites read them. Storage inside an ERC-7201 struct (ADR 0114) has
no automatic getter, so each one is written by hand, and its name is free.

## Decision

- Each setting keeps its getter: an `external view` function with the old name and return type
  (`IMultiVault`, `bytes32` or `uint64`), reading the namespaced storage.
- The new settings follow the same style: `DAO_ID()` (ADR 0112) and `DELEGATION_MANAGER()`
  (ADR 0122).
- The roles read like OpenZeppelin's own getters: `timelock()`, `pauser()`, next to `owner()`,
  `pendingOwner()` and `paused()`.

## Alternatives considered

- **Mixed-case getters** (`multiVault()`, `collectionId()`): the usual style for storage, but
  every caller renames its reads for no change in meaning.
- **Public storage variables**: not possible inside a namespaced struct.

## Consequences

- A caller of the fixed enforcer reads the upgradeable one without change.
- The capital names still say "fixed", which holds between upgrades: only an upgrade through the
  Timelock changes a setting.
