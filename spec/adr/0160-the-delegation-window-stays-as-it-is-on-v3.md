# 0160 — The delegation window stays as it is on v3

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Follows:** 0005 (the enforcer), 0008 (its fixed parameters: 3 days after the start, 1 day before
the end), 0158 (the quests open on v3)
**Details:** `contracts/src/QuestVoteEnforcer.sol` (the window check); the meeting of 2026-12-23
(the user's notes)

## Context

At the meeting of 2026-12-23, the delegation window was described from the end date alone:
delegations open 4 days before the end and close 24 hours before it, and a session with no end
date has no delegation, only direct votes. The enforcer opens the window 3 days after the start
and closes it 1 day before the end, and refuses a delegated vote unless one listed admin holds
both dates. For a 7-day quest the two windows are the same. The window lives in the enforcer's
code, not in the terms members sign.

## Decision

- **v3 keeps the window:** from start + 3 days to end − 1 day, both dates held by one listed
  admin.
- **A window read from the end date alone, if adopted, comes with a later upgrade.**

## Alternatives considered

- **The end-date window in v3 now:** a contract change, its tests and another reviewer pass
  before Monday.

## Consequences

- Nothing changes for a 7-day quest.
- The later upgrade needs no new signature, since the window is not in the terms.
- The idea waits in the backlog, with the permanent feedback quest it serves.
