# 0133 — The DAO's Safe owns the admin list

**Status:** Accepted (user and Jeremie, 2026-12-22)
**Date:** 2026-12-22
**Supersedes in part:** 0124 (the Safe holds the Timelock's roles and the pause, nothing else)
**Follows:** 0110 (the admin list stays the owner's, `Ownable2Step`, renounce disabled), 0131 (the
Safe's signers and threshold)
**Details:** `QuestVoteEnforcer.setAdmin` and `initialize`;
`contracts/script/DeployQuestVoteEnforcer.s.sol` (`ENFORCER_OWNER_ADDRESS`); the meeting of
2026-12-22 with Jeremie

## Context

A quest's dates count for a delegated vote only when a listed admin holds them (ADRs 0002, 0008,
0121). The enforcer's owner adds and removes admins with `setAdmin` (ADR 0110). The deploy script
reads the owner from `ENFORCER_OWNER_ADDRESS`, and who it would be on mainnet was open. The meeting
of 2026-12-22 put every admin right in the DAO's Safe: the start and end dates, and the upgrades.

## Decision

- **The Safe is the enforcer's owner from `initialize`.** It adds and removes the admins whose
  dates count.
- **The admins keep setting the dates.** `0x868fE5943fc9F1f515b72601951eFA20B693Daf0` stays the
  only admin at `initialize`, and schedules quests from the app as today. The Safe schedules no
  quest itself.
- **The deploy script passes the Safe as the owner**, and `ENFORCER_OWNER_ADDRESS` is removed.
- **The Timelock does not own the list**, so removing an admin never waits for the upgrade delay.

## Alternatives considered

- **The Safe as the only admin**: every quest would be scheduled by a Safe transaction, and the app
  would have to propose them.
- **The Timelock as the owner**: once the delay is 7 days, removing a compromised admin would take
  7 days too.
- **A wallet as the owner**: one key for the list, outside the Safe the DAO controls.

## Consequences

- Adding or removing an admin is a Safe transaction, at the Safe's threshold (1 of 3 for now,
  ADR 0131).
- One stolen signer key can list a hostile admin, who can open or shift a quest's delegation window
  by holding shares on other timestamp atoms. It cannot move TRUST. Any signer removes that admin
  at once.
- The owner changes only through `Ownable2Step`'s two steps, which the Safe signs. Renouncing stays
  disabled (ADR 0110).
