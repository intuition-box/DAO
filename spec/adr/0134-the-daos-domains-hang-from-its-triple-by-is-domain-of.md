# 0134 — The DAO's domains hang from its triple by `is domain of`, and each quest is a subdomain of the quests

**Status:** Accepted (user and Jeremie, 2026-12-22)
**Date:** 2026-12-22
**Supersedes in part:** 0120 (one predicate, `is a subdomain of`, between domains, and `best of` as
the link from a quest to the quests), 0123 (a quest is one of the quests when
`(quest, best of, Intuition.box Quest)` exists)
**Follows:** 0112 (the DAO is the triple `(DAO, of, intuition.box)`), 0120 (domains in two steps),
0123 (the quests are `Intuition.box Quest`), 0127 (the graph script)
**Details:** `packages/core/src/quests/constants.ts` and
`apps/web/src/quests/propose-quest-form.tsx` (the two `best of` claims);
`QuestVoteEnforcer._validateDomain` (`QuestNotInCollection`); `createTriples` with a triple as
object, simulated on 13579 and 1155 on 2026-12-22; the meeting of 2026-12-22 with Jeremie

## Context

ADR 0120 links every domain to its parent with one predicate, `is a subdomain of`, from the
contract's first upgrade on, and keeps `best of` as the link from a quest to the quests. The code
files a quest proposal as `(quest, best of, Intuition.box Quest)`, the triple members vote on, and
an entry as `(entry, best of, quest)`. The enforcer's first version counts a quest as one of the
quests when that `best of` triple exists. At the meeting of 2026-12-22, the user and Jeremie drew
the tree with the DAO's whole triple at its root, so that anyone can build "DAO of X" the same
way, `is domain of` under it, and each quest as a subdomain of the quests. The MultiVault accepts
a triple as the object of a triple on both networks.

## Decision

- **The root is the triple `(DAO, of, intuition.box)`** (ADR 0112): the DAO of intuition.box.
- **A domain of the DAO hangs from that triple by `is domain of`**, with the whole triple as
  object: `(Intuition.box Quest, is domain of, (DAO, of, intuition.box))`, later the budget and the
  other areas.
- **Below a domain, every link uses `is subdomain of`**, from the child to the parent, at any
  depth. Each quest is one: `(quest, is subdomain of, Intuition.box Quest)`.
- **`best of` keeps its two votes**: `(quest, best of, Intuition.box Quest)` is the proposal members
  vote on, and `(entry, best of, quest)` is an entry.
- **The enforcer's first version reads `is subdomain of`**: a quest is one of the quests when
  `(quest, is subdomain of, Intuition.box Quest)` exists. The `is subdomain of` atom's id is a new
  setting, set once at `initialize`. Entries keep `best of`.
- **A delegation on a domain covers everything under it; on one quest, that quest** (ADR 0112).
- **The graph script creates, on each network**, `is domain of`, `is subdomain of`, the quests'
  triple, and `(quest, is subdomain of, Intuition.box Quest)` for the quests that already exist.
- **For each new quest, the app creates that claim when an admin schedules it** (user): a proposal
  becomes one of the quests once it is scheduled.
- **The labels are `is domain of` and `is subdomain of`**, the meeting's words. The three
  predicates keep generic descriptions, with no example, since anyone reuses them (user):
  `of` "Links a thing to the one it belongs to.", `is domain of` "Links a domain to the thing it
  belongs to.", `is subdomain of` "Links a domain to the domain it sits in." The `DAO` atom is
  `0x5dc027fe54ecf0c80c68c69ee2875d8cde2fbd969387845a516016b2784b4b52`, the same on both networks.

## Alternatives considered

- **One predicate for every link (ADR 0120)**: a simpler check, but the levels would not read as
  the DAO draws them.
- **`best of` alone from a quest to the quests**: one claim per quest, but the proposal vote would
  also be the quest's place in the tree.
- **The claim made when a quest is proposed**: every proposal would sit in the tree before any
  admin scheduled it.
- **`is subdomain of` read from the first upgrade only**: no change before the launch, but the
  first version would check the proposal's triple, not the tree.
- **The testnet's `is a sub-domain of`** (313 triples, named in the Mission 11 brief): another
  label, on a plain-text atom that the Intuition skill replaces with a pinned one.

## Consequences

- The enforcer changes before the launch: a new setting, `_validateDomain` reads the new triple,
  and the storage baselines are regenerated (ADR 0118). The core mirrors the check.
- A quest without `(quest, is subdomain of, Intuition.box Quest)` gets no delegated vote, even with
  its dates held by an admin. Anyone can create that triple; an admin's dates still decide which
  quests get a window (ADRs 0002, 0008).
- Both quests on mainnet, and the testnet quests the rehearsal uses, need the claim before a
  delegated vote on them.
- In step 2, the enforcer knows which predicate each depth expects: `is subdomain of` below a
  domain, `is domain of` from a domain to the DAO's triple. This is the cost ADR 0120 named; step
  2's plan and ADR carry it.
- A direction, not a design: a ruleset per quest (the number of winners, the length) would hang
  from the quest, and needs no `is ruleset of` now; a tree of expertise may later cross the tree of
  domains. Neither is built before it has a plan of its own.
