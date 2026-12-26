# 0117 — The pause stops votes only

**Status:** Proposed (Claude, 2026-12-22)
**Date:** 2026-12-22
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`beforeHook`), ADR 0110, ADR 0116

## Context

ADR 0110: a pause stops every vote made through the enforcer, at once, and changes no rule. The
enforcer also has functions that are not votes: the owner's `setAdmin`, the ownership transfer,
and the upgrade through the Timelock. A pause either stops them too or leaves them working.

## Decision

- Only `beforeHook` carries `whenNotPaused`, as its first check. While paused, every chain that
  carries the enforcer reverts `EnforcedPause`: own votes through the manager link, delegated
  votes and relays, and a wallet redeeming its own delegation. A vote from the wallet directly
  never reaches the enforcer and keeps working.
- `setAdmin`, `transferOwnership` and `acceptOwnership`, the upgrade through the Timelock,
  `unpause` and every view keep working while paused.
- An upgrade does not unpause. The flag survives the upgrade; the Safe unpauses once it has
  checked the new version.

## Alternatives considered

- **Pause the admin list too**: the owner could not remove a compromised admin while votes are
  stopped, which is when it matters most.
- **Pause upgrades too**: the fix for the bug that caused the pause could not land without
  unpausing first, which reopens the bug for the 7 days of the delay.

## Consequences

- The pause is the Safe's answer to a bug in the vote rules: stop the votes, queue the fixed
  version, unpause after it lands.
- The use flags stay as they were: a delegation used before the pause stays used after it.
