# 0194. A vote leaves out a voice whose link stops above the quest

**Status:** Accepted (user, 2026-12-29): proposed by saulodigital in their review of #112, with the
code and its tests
**Date:** 2026-12-30
**Supersedes in part:** 0162 (a depth that does not reach the session is left to the vote's
simulation)
**Follows:** 0015 (a voice out of its domain is not shown to the delegate), 0031 and 0112 (the
plan applies the enforcer's rule on domains), 0153 (a link signs how deep it reaches), 0154 (every
link's args carry the path up to the DAO), 0159 (the depths the app signs)
**Details:** `packages/core/src/delegation/delegation-domain.ts` (`reachesQuest`) and
`delegate-vote.ts` (`inDomain`)

## Context

The enforcer refuses a link whose domain lies more levels above the session than the link signed:
`SessionTooDeep` (ADR 0153). A link on the quests at depth 0 covers the quests and no quest under
them.

ADR 0162 had the chain checks accept every depth from 0 to 8, and left a depth that does not reach
the session to the vote's simulation. The plan of a delegate's vote compared only the domain: such
a link was "in domain".

A delegate's vote casts every voice it carries in one call, with its own vote (ADR 0059). One link
that reverts takes the whole call. The simulation then refuses the vote, and names no voice: the
delegate casts nothing, its own vote included, until the voice is revoked. Anyone can sign such a
delegation to anyone, and a delegate does not accept the voices it is given.

## Decision

- **The plan leaves out a voice with a link that stops above the quest.** A link reaches the quest
  when its domain is the quest, or lies on the vote's path at most the link's depth above it, as
  the enforcer counts (`_depthOf`). Every link of the chain is checked, the manager link included.
- **The reason is `out-of-domain`,** as for a link on another domain. For the delegate both mean
  the same: this delegation does not cover this quest. Such a voice is not shown (ADR 0015).
- **The path decides, not the manifest's levels.** The plan compares a link's domain with the path
  read for the vote, which holds the quests and the DAO the enforcer names.
- **The chain checks do not change.** How far a link reaches depends on the quest voted on, which
  a chain's shape does not know. They still accept every depth the enforcer accepts (ADR 0162).

## Alternatives considered

- **Leave it to the simulation (ADR 0162):** right for one chain. With several in one call, the
  simulation refuses them together, and `SessionTooDeep` does not say which voice it refuses.
- **Refuse such a link in the chain checks:** they would pin the depths the app signs today, and
  refuse the links the depth control will sign (ADR 0153).
- **A reason of its own, shown to the delegate:** one more line on the delegate's screen for a
  delegation that, like one on another quest, gives nothing to cast here.

## Consequences

- A voice signed too shallow no longer stops the delegate's other voices, nor its own vote.
- A delegation on the DAO is cast wherever the vote's path holds the DAO. The manifest's `daoId`
  no longer decides it.
- `coversQuest` goes: the plan was its only caller.
- When the depth control ships (ADR 0153), a delegation on every quest signed at depth 0 reaches no
  quest. The control has to say so before the member signs.
