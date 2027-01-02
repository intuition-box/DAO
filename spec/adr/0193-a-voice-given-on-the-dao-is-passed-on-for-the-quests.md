# 0193. A voice given on the DAO is passed on for the quests

**Status:** Accepted (user, 2026-12-29): a voice given on the whole DAO is passed on for the quests,
proposed by saulodigital in their review of the stack. That a live relay on the DAO, signed by
other means, is left alone while its share holds is Claude's, reported to the user
**Date:** 2026-12-29
**Supersedes in part:** 0017 (a relay keeps the carried delegation's domain: not when that domain is
the DAO)
**Follows:** 0018 (how a save plans the relays), 0112 (a domain is the DAO, the quests or one quest;
a relay keeps or narrows its parent's), 0155 (the app never signs a delegation or a relay on the
DAO)
**Details:** `packages/core/src/delegation/delegation-domain.ts` (`relayDomain`) and
`relay-plan.ts` (`planRelayChanges`, `planSave`); `apps/web/src/delegation/use-my-delegations.ts`
and `my-delegates.tsx`

## Context

ADR 0155 decided that the app never signs a delegation or a relay on the DAO: the widest domain it
offers is the quests. The enforcer still accepts a delegation on the DAO signed by other means, so
a member can carry such a voice.

ADR 0017 passes on every carried voice with the carried delegation's domain. For a voice on the
DAO the two decisions disagree, and the code followed the older one: saving "My delegates", or
"Pass on to my delegates", signed a relay on the DAO with the browser key.

## Decision

- **A voice given on the DAO is passed on for the quests.** The plan that signs the relays gives
  such a voice's relay the quests as its domain (`relayDomain`). A voice on the quests or on one
  quest keeps its domain, as before.
- **The plan is told the deployment's levels.** `planRelayChanges` and `planSave` take them, so
  every caller plans the same relay, and the editor lists the relay with the domain it will have.
- **A live relay on the DAO is left alone while its share holds.** It was signed by other means and
  keeps working (ADR 0155). When the carrier's shares change, the save revokes it as it revokes any
  changed relay, and signs its replacement on the quests.
- **Where the deployment has no DAO level,** the DAO's id is one more term and nothing changes.

## Alternatives considered

- **Keep the voice's domain:** the app would sign on the DAO what ADR 0155 says it never signs, and
  the voice would reach each domain added later through a relay the carrier's delegate never chose.
- **Skip the voice, with a reason on its row:** the carrier's delegates would get nothing of a
  voice that the quests' rules let them carry.
- **Revoke a live relay on the DAO at the next save:** the app would undo what the member signed
  by other means, for a relay the enforcer accepts.
- **Refuse a relay on the DAO in the builders:** the scripts and the tests build such relays to
  check that the enforcer accepts them, and the follow signs a live delegation again as it is.

## Consequences

- The carrier keeps the voice on the whole DAO. Its delegates receive it for the quests only: on a
  domain added later, the carrier casts it or signs by other means.
- The quests are the only domain under the DAO the app delegates on. When the picker offers another
  one (ADR 0155), passing a voice given on the DAO on needs its own decision.
- The automatic follow is not changed (ADR 0038): a relay on the DAO signed by other means is
  signed again on the DAO when its delegate changes delegation account.
- "Voices I carry" shows a voice given on the DAO with its shortened term id, as it shows any
  domain it has no title for.
