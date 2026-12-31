# 0118 — The storage layout is checked against a committed baseline and a slot test

**Status:** Proposed (Claude, 2026-12-22)
**Date:** 2026-12-22
**Details:** `contracts/storage-layout/QuestVoteEnforcer.json`,
`contracts/storage-layout/QuestVoteEnforcerStorage.json`, `contracts/storage-layout/check.sh`,
`contracts/test/utils/QuestVoteEnforcerLayoutProbe.sol`, `contracts/test/QuestVoteEnforcer.layout.t.sol`,
ADRs 0110, 0114

## Context

ADR 0110 asks CI to compare the storage layout between versions. `forge inspect QuestVoteEnforcer
storageLayout` lists sequential variables only: it shows none for the enforcer, whose state is in
ERC-7201 namespaces (ADR 0114), and it says nothing about a namespaced struct.
`slither-check-upgradeability` does not see the struct either: a version that swaps two of its
members gets the same report as one that changes nothing (contract review of 2026-12-22). A
version can break the storage in two ways: declare a variable outside the namespaces, or move,
retype or remove a member of `QuestVoteEnforcerStorage`.

## Decision

- **Sequential storage**: `contracts/storage-layout/QuestVoteEnforcer.json` holds the output of
  `forge inspect QuestVoteEnforcer storageLayout --json`, an empty layout.
- **The struct's members**: `contracts/test/utils/QuestVoteEnforcerLayoutProbe.sol` declares
  `QuestVoteEnforcerStorage` as plain storage, so `forge inspect` lists each member's slot,
  offset and type; `contracts/storage-layout/QuestVoteEnforcerStorage.json` holds that layout.
- `contracts/storage-layout/check.sh` regenerates both, strips AST ids and source paths, and
  diffs them with the baselines; it exits 1 on any difference. It is the one command for CI to
  run; wiring it into CI is a separate change.
- **Append-only, in review**: a version may add members after the last one, which the diff shows as
  added lines and a larger struct. A changed or removed line in either baseline, or a changed
  assertion of the slot test, blocks the upgrade.
- **The namespace**: a Foundry test recomputes the ERC-7201 slot from the id and reads each
  member with `vm.load` on an initialized proxy, mappings through
  `keccak256(abi.encode(key, slot))`. It also reads the OpenZeppelin parents in their own
  namespaces, checks that no other namespace or ERC-1967 slot falls inside the enforcer's 12
  slots (11 before ADR 0122 appended the DelegationManager), and that the implementation holds
  no state.
- `slither-check-upgradeability` runs on the implementation against the next version, for what it
  does see (initializers, function collisions, constants); its triage is in
  `contracts/SECURITY_REVIEW.md`.

## Alternatives considered

- **OpenZeppelin's upgrades plugin** (`@openzeppelin/foundry-upgrades`): it validates namespaced
  layouts, but runs Node through `ffi` and needs extra build outputs, which this Foundry project
  does not enable.
- **The sequential baseline alone**: it cannot see a change inside the namespace.
- **The slot test alone**: the change that moves a member can edit its assertions in the same
  diff, where a reviewer reads them as a test update.

## Consequences

- A version that appends a member regenerates `QuestVoteEnforcerStorage.json` and adds slot-test
  assertions and `MEMBER_SLOTS` for it; one that moves a member fails both checks.
- A version that adds a parent with sequential storage fails `check.sh`.
- Both checks compare a version with the source of the one before it. Before the first upgrade,
  a fork test also upgrades the deployed proxy and reads every member back.
