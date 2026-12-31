# 0156 — A link signed for v2 reaches 5 levels below its domain, a quest's included

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Follows:** 0153 (a link signed before the upgrade reads as depth 5), 0155 (a delegation names a
domain of the DAO, never the DAO)
**Details:** `contracts/SECURITY_REVIEW.md`, "Reviewer pass of the domain tree", finding D-1;
`contracts/src/QuestVoteEnforcer.sol` (`getTermsInfo`, `DEFAULT_MAX_DEPTH`)

## Context

The enforcer v2 lets a delegation or a relay on one quest vote in that quest only, and one on the
quests (the `Intuition.box Quest` collection) in the quests filed under it. Its terms carry no
depth. ADR 0153 reads every link signed for v2 as depth 5 once the proxy is upgraded, and names
what that means for the manager link only.

The reviewer pass of the enforcer v3 names what it means for the others (finding D-1, low). After
the upgrade, a delegation on Quest #1 also votes in every session an admin files up to 5 levels
below Quest #1. A delegation on the quests votes in every session up to 5 levels below the
collection. Each such session gives the delegate one more use and one more cap. The deposits still
go to the owner's wallet, on the default curve. Members sign v2 links on 1155 from 2026-12-23 until
the upgrade.

For now the DAO files nothing under a quest (user, 2026-12-23), and the Safe is the only admin on
1155.

## Decision

- **A delegation or a relay signed for v2 keeps depth 5 after the upgrade,** whatever its domain,
  one quest included, as ADR 0153 reads it. The enforcer does not change.
- **The app shows that reach:** each link signed for v2 reads "5 levels below" its domain, in the
  words of ADR 0153.

## Alternatives considered

- **Read a v2 link's depth from its domain:** 0 on a quest, 1 on the quests, 2 on the DAO, and 5
  for a manager link, so each link keeps exactly the reach it had in v2. It takes a change to
  `getTermsInfo`, its tests and another reviewer pass before the upgrade, for a case that needs a
  session filed under a quest.

## Consequences

- While the quests are the only sessions under the collection and nothing is filed under a quest,
  as on 2026-12-23, a v2 link reaches what it reached in v2.
- Filing a session under a quest widens every v2 link on that quest, and on the quests, to that
  session, with no signature of the member's. Whoever decides to file one knows it. A member who
  wants a link to stay on its quest signs it again, once the app signs depths (ADR 0153), with
  "that domain only".
- An admin can file sessions under a quest, which gives each v2 link on it one more use per
  session, within its cap, the deposits on the owner's wallet. The Safe is the only admin on 1155.
  Were it to list another key and that key were stolen, delisting the key stops every link and
  schedule the key holds from counting.
