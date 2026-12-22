# Plan: a delegation for the whole DAO

**Status:** draft (user, 2026-12-15), before the mainnet deployment of `QuestVoteEnforcer`

## Goal

A member can delegate their vote for the whole Intuition Box DAO, not only for the quests. The
domains become a tree:

```
(DAO, of, intuition.box)        depth 0  every decision of the DAO (quests for now)
└── Quests                       depth 1  every quest
    └── Quest #1                 depth 2  one quest
        └── entries              (entry, best of, Quest #1): the votes
```

- **The DAO** is the triple `(DAO, of, intuition.box)`, itself a term: it reuses the existing
  `intuition.box` atom (mainnet `0x2cf7…f34c`) inside it (user, 2026-12-15).
- **Quests** is a new atom, named "Quests" (user). It replaces the "Intuition.box Quest" collection.
- **A delegation on the DAO covers every kind of DAO vote** (user): quests now; values, budget
  lines and members later, when their enforcers exist and accept the same root.

## Decisions taken

| Decision                    | Choice                                                             |
| --------------------------- | ------------------------------------------------------------------ |
| Top of the tree             | the triple `(DAO, of, intuition.box)`                              |
| Middle level's name         | Quests                                                             |
| DAO level's reach           | every DAO vote; the quest enforcer is the first to accept it       |
| Predicate linking the levels | **open** (user: "need more thinking")                             |

## Contract change (`QuestVoteEnforcer`)

- `Config` gains `daoId` (immutable `DAO_ID`), checked non-zero and a created term at deployment.
- `_validateDomain` passes when the domain is `DAO_ID`, `COLLECTION_ID` (Quests) or the quest
  voted on. Any other domain still reverts `QuestNotInDomain` (ADR 0031 holds: no level comes
  from a triple anyone can create; the DAO and Quests are fixed in the contract).
- The quest's membership in Quests stays a triple check `(quest, P, Quests)`. Today `P` is
  `best of` (`BEST_OF_ID`). If the open predicate decision picks another one for the quest →
  Quests link, it becomes a new immutable (`PART_OF_ID`), so it must be settled **before** the
  mainnet deployment: the contract cannot change after.
- Tests: a delegation on the DAO votes on any quest; on Quests, same; on one quest, that quest
  only; any other domain reverts, including a triple `(Quests, P, X)` someone created.
- SECURITY_REVIEW.md: an addendum for the new domain, reviewed by the `contract-reviewer` pass.
- New ADR superseding 0031 in part (three fixed levels).

## App change

- Core: `inDomain` in `delegate-vote.ts` mirrors the contract; the manifest gains `daoId`.
- Delegations page and "My delegates": the scope choice becomes "The whole DAO" (default),
  "Every quest", or one quest. Graph and candidates read `daoId` beside `collectionId`.
- Testnet: redeploy the enforcer with the DAO and Quests atoms, re-seed, run the e2e scenarios
  (CLAUDE.md: a transaction flow runs on 13579 first).

## Mainnet setup (`packages/core/scripts/setup-mainnet.ts`)

- Atoms "DAO", "of", "Quests"; triple `(DAO, of, intuition.box)`; triple `(Quests, P, DAO triple)`
  once P is chosen. Then the enforcer with `daoId`, then quests 1 and 2 (links to
  `intuition-box/quests`), schedules, rewards, the 20 values. Dry run, fork rehearsal, then send.

## Open

- The predicate between levels (Quests → DAO, Quest #1 → Quests). Options seen so far: `best of`
  everywhere, or `is part of` for domains with `best of` kept for entries.
- Whether values (and later budget lines, members) are claimed against the DAO triple rather than
  the `intuition.box` atom.

## Mainnet state (2026-12-15)

Sent from account 1 (`0x868f…Daf0`) with `setup-mainnet.ts --send`, 12 transactions, 7.54 TRUST,
**without the enforcer** (user: not before the demo):

- The ontology atoms `best of`, `Intuition.box Quest` (url: the quests repo), `starts_on`, `ends_on`.
- Quest 1 "Give actionable feedback" (2026-12-21 → 2026-12-27) and quest 2 "Implement a feedback"
  (2026-12-28 → 2027-01-03), linked to their files in `intuition-box/quests`, filed as
  `(quest, best of, Intuition.box Quest)`, schedules held by account 1, reward $250 (125/75/50).
- The 20 values, `(value, is value of, intuition.box)`, 0.01 TRUST FOR each.

When the rework lands, the quests move under "Quests" with one `(quest, best of, Quests)` claim
each; their schedules and rewards hang off the quest atoms and stay.
