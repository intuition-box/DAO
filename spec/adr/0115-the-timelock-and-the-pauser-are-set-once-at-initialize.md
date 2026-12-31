# 0115 — The Timelock and the pauser are set once, at initialize

**Status:** Proposed (Claude, 2026-12-22)
**Date:** 2026-12-22
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`initialize`, `_authorizeUpgrade`,
`onlyPauser`), ADR 0110

## Context

ADR 0110 names two roles: the Timelock, the only account that upgrades, and the Safe, which
pauses and unpauses. Either could change later: a new Timelock, a new Safe address.

## Decision

- `initialize` takes the Timelock's address and the pauser's, refuses zero for each, and stores
  them. `SettingsInitialized(config, timelock, pauser)` records them with the settings.
- No function changes either. Changing one takes an upgrade through the Timelock, so it waits the
  same 7 days as any other change of rule.
- The owner, who keeps the admin list (ADR 0005), has neither role.

## Alternatives considered

- **Setters for the owner**: the owner's wallet could point upgrades at a Timelock it controls,
  which is alternative D of ADR 0110.
- **Setters for the Timelock**: one more surface for a change that an upgrade already covers, at
  the same delay.
- **OpenZeppelin `AccessControl` roles**: role admins, grants, revocations and renouncing, with
  their events and storage, for two accounts that are not meant to move.

## Consequences

- A change of the Safe's signers changes nothing here: the Safe keeps its address.
- Moving to another Safe or another Timelock is an upgrade, visible for 7 days.
- A compromised Safe can pause at once and queue an upgrade; members see the queued upgrade for 7
  days and can revoke first (ADR 0110). `SECURITY_REVIEW.md` walks through it.
