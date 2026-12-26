# 0116 — The pause is OpenZeppelin's Pausable

**Status:** Proposed (Claude, 2026-12-22)
**Date:** 2026-12-22
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`pause`, `unpause`, `beforeHook`), ADR 0110,
`@openzeppelin/contracts-upgradeable` 5.0.2 `utils/PausableUpgradeable.sol`

## Context

ADR 0110 lets the Safe pause the enforcer at once. The flag can be the enforcer's own boolean or
OpenZeppelin's `PausableUpgradeable`, which the proxy setup already brings in.

## Decision

- The enforcer inherits `PausableUpgradeable` 5.0.2: `paused()`, the `whenNotPaused` modifier, the
  errors `EnforcedPause()` and `ExpectedPause()`, the events `Paused(account)` and
  `Unpaused(account)`, and its flag in its own namespace, `openzeppelin.storage.Pausable`.
- `pause()` and `unpause()` call its internal `_pause()` and `_unpause()`, behind `onlyPauser`,
  which reverts `NotThePauser(account)` for anyone else.
- Pausing a paused enforcer reverts `EnforcedPause`; unpausing one that is not paused reverts
  `ExpectedPause`.

## Alternatives considered

- **Our own boolean, errors and events**: the same behavior with more code to review, and new
  names for what explorers and wallets already decode.

## Consequences

- The pause flag lives in OpenZeppelin's namespace, not in `QuestVoteEnforcerStorage`; the storage
  check (ADR 0118) covers both.
