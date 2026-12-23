# 0159 — Until members choose a depth, the app signs 8 for every quest and 0 for one quest

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Supersedes in part:** 0153 (the member's choice of depth in the delegation flow, 0 to 5, 5 by
default)
**Follows:** 0151 (a snapshot root), 0152 (the manager link names the DAO), 0155 (a delegation
names a domain of the DAO), 0158 (the quests open on v3)
**Details:** `packages/core/src/delegation/quest-vote-enforcer.ts` (the terms), `manager-link.ts`;
`spec/plan/graph-domains.md`, "Decisions taken"

## Context

ADR 0153 lets the member choose each delegation's depth, from 0 to 5, 5 by default, as Mission
10's panel does. The delegation flow has no depth control yet, and the quests open on v3 (ADR
0158), whose terms carry a depth. The app offers two domains: every quest, the quests hanging
from the DAO, and one quest.

## Decision

- **A delegation or a relay on every quest is signed at depth 8,** the contract's most,
  `MAX_PATH_HOPS`: a member who signs at the opening need not sign again when levels are added
  under the quests.
- **A delegation or a relay on one quest is signed at depth 0:** that quest only, as the screen
  says.
- **The manager link stays at 8** (ADR 0153).
- **Every link the app signs has a zero snapshot root:** the live tree (ADR 0151).
- **The depth control comes later,** in a draft pull request, which settles its range and its
  default.

## Alternatives considered

- **5 for every link, ADR 0153's default:** the quests already take two levels below the DAO, so a
  member would sign again sooner.
- **The depth control at the opening:** a new user flow to design and review before Monday.

## Consequences

- The delegation flow's words stay: "every quest" reaches every quest and whatever is filed under
  the quests, up to 8 levels; "this quest" reaches that quest alone.
- These terms are 224 bytes, which only v3 reads: the app signs them where the enforcer answers
  `IS_DOMAIN_OF_ID()`, and the v2 terms elsewhere (ADR 0157).
