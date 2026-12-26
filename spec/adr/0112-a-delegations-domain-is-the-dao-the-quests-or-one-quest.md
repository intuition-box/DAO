# 0112 — A delegation's domain is the DAO, the quests or one quest

**Status:** Accepted (user, 2026-12-15 plan; ADR 0110, 2026-12-22)
**Date:** 2026-12-22
**Supersedes in part:** 0031 (two levels: the collection at depth 0, one quest at depth 1)
**Details:** `spec/plan/dao-delegation-domain.md`, `contracts/src/QuestVoteEnforcer.sol`
(`_validateDomain`, `DAO_ID`), `contracts/test/QuestVoteEnforcer.t.sol`,
`contracts/test/fork/QuestVoteEnforcer.fork.t.sol`

## Context

ADR 0031 fixed two levels, the collection and one quest, and refused every domain that a triple
anyone can create links to the quest. The plan of 2026-12-15 (user) puts the DAO above the
quests, so a member can delegate their vote for the whole DAO. The DAO is the triple
`(DAO, of, intuition.box)`. ADR 0110 ships this level in the first upgradeable enforcer.

## Decision

- **Three fixed levels**: the DAO (depth 0), the term id of the triple `(DAO, of, intuition.box)`;
  the quests (depth 1), the collection atom; one quest (depth 2).
- **A domain equals one of them**: `DAO_ID`, `COLLECTION_ID` or the quest voted on. Any other
  domain reverts `QuestNotInDomain`, whether or not a triple links it to the quest, the collection
  or the DAO: no level comes from a triple anyone can create.
- **The collection check comes first, unchanged**: `(quest, best of, collection)` must exist for
  every level, so the DAO and the quests levels cover the same quests today.
- **The predicate between the levels is not read.** The DAO's id and the collection's are
  settings that `initialize` sets (ADR 0110).
- **A relay keeps or narrows its parent's domain**: the DAO to the quests or one quest, the quests
  to one quest. It never widens: every link of a chain checks its own domain against the quest
  voted on, so a relay that names a wider level still meets its parent's check.
- **The app's planner applies the same rule** (`inDomain` in `packages/core`).

## Alternatives considered

- **Read the predicate on chain** (a triple `(collection, P, DAO)` must exist): anyone can create
  that triple, the escape ADR 0031 closed.
- **Add the DAO level later**, with the other DAO votes: every delegation signed meanwhile would
  be signed again.

## Consequences

- A DAO delegation votes on every quest now. Values, budget lines and members accept it once
  their enforcers exist (plan).
- Each delegation's signed terms name its level's term id. An upgrade that changes `DAO_ID` or
  `COLLECTION_ID` stops every delegation that names the old id, so both ids must be final at the
  mainnet deployment.
- The counter-triple of the DAO and the `intuition.box` atom are not the DAO level.
