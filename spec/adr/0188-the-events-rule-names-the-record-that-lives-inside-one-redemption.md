# 0188. The events rule names the record that lives inside one redemption

**Status:** Accepted (user, 2026-12-29)
**Date:** 2026-12-29
**Follows:** 0167 (the record a delegated link leaves, whose deletions emit nothing), 0169 (what
the record holds), and finding H-2 of the reviewer's pass of 2026-12-24
(`contracts/SECURITY_REVIEW.md`)
**Details:** `.claude/rules/security.md` ("Events"), `.claude/rules/solidity.md` ("Events on every
state change"), `contracts/src/QuestVoteEnforcer.sol` (`_useDelegation`, `_consumeCheckedLink`,
`afterHook`)

## Context

Both rule files ask every state change to emit an event. ADR 0167 added one storage member that
does not: `checkedLink`, the record a delegated link leaves for the manager link above it.
`_useDelegation` writes it, and `beforeHook` emits `DelegationUsed` for the same use.
`_consumeCheckedLink` and `afterHook` delete it and emit nothing. ADR 0167 records that as an
exception, but neither rule names it (finding H-2): a review that applies the rules as written
flags both deletions as silent writes.

## Decision

Both rules name the exception. Storage written and deleted inside one redemption emits no event of
its own, when its write comes with the event of the use it stands for. `checkedLink` is the only
such storage, and its event is `DelegationUsed`. Every other write keeps its event.

## Alternatives considered

- **An event for each deletion:** two more logs per delegated vote, for a value nobody outside the
  redemption can read. Between two transactions no record exists.
- **Leave the rules as they are:** each review meets the same two deletions, and either flags them
  again or learns to skip the rule.

## Consequences

- The "Events" sections of `security.md` and `solidity.md` state the exception, with ADR 0167 and
  this record.
- A later version that adds storage of this kind names it in both rules, or emits.
- Finding H-2 is closed.
