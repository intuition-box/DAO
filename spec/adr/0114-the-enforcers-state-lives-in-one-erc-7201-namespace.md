# 0114 — The enforcer's state lives in one ERC-7201 namespace

**Status:** Proposed (Claude, 2026-12-22)
**Date:** 2026-12-22
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`QuestVoteEnforcerStorage`, `STORAGE_LOCATION`),
ADR 0110, ERC-7201

## Context

ADR 0110 asks for namespaced (ERC-7201), append-only storage, so the use flags survive every
upgrade. OpenZeppelin Contracts Upgradeable 5 already keeps each of its parents' state in its own
namespace (`openzeppelin.storage.Ownable`, `Ownable2Step`, `Pausable`, `Initializable`). The
enforcer's own state is the settings, the Timelock, the pauser, the admin list and the use flags.

## Decision

- All of the enforcer's own state is one struct, `QuestVoteEnforcerStorage`, at the namespace
  `intuition-box.storage.QuestVoteEnforcer`: slot
  `0x50f8e1063597247dabef0b58ece0d81fcb066aeac7bef7646176dc0d59b2ba00`, from
  `keccak256(abi.encode(uint256(keccak256(id)) - 1)) & ~bytes32(uint256(0xff))` and confirmed by
  `cast index-erc7201`.
- Members, from the slot: `multiVault`, `daoId`, `collectionId`, `bestOfId`, `startsOnId`,
  `endsOnId`, `delegateOpens` and `delegateCloses` packed in one slot, `timelock`, `pauser`,
  `admins`, `used`.
- The contract declares no storage variable outside it, so `forge inspect QuestVoteEnforcer
  storageLayout` lists none.
- The struct is append-only: a later version adds members after the last one, and never moves,
  retypes or removes one.
- The id follows OpenZeppelin's form `<org>.storage.<Contract>`, with the GitHub organization's
  name.

## Alternatives considered

- **Sequential storage with a `__gap`** (OpenZeppelin 4's way): the layout then depends on the
  inheritance order, and OpenZeppelin 5's parents no longer use gaps.
- **One namespace per concern** (settings, admins, flags): more slots to pin, for one contract
  that a single struct describes.

## Consequences

- A version that needs new state appends it to the struct; the storage check (ADR 0118) pins the
  slot and every member's offset.
- The implementation's own storage stays empty: its constructor only disables initializers.
