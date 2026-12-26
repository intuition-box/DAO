# 0179. The inbox is one line per item, and what is read stays in the browser

**Status:** Proposed (Claude, 2026-12-25). Saulo saw a drawing of it before it was built.
**Date:** 2026-12-25
**Extends:** 0170 (the activity), 0173 (the peek), 0177 (the shortcuts)
**Details:** `packages/core/src/dao/inbox.ts` (what it tells), `packages/core/src/dao/inbox-reads.ts` (the reads),
`apps/web/src/inbox/`, `useDatedQuests` in `apps/web/src/quests/use-quests.ts`

## Context

[The plan](../brainstorm/dao-and-content-types.md) has an inbox, as Linear's, for what needs someone. Until now
the app told everyone everything, on `/activity`, and nobody what was theirs. An owner keeps the last word on
their voice (ADR 0004) and had to go and look whether a delegate had voted. On 2026-12-25, two days before its
end, mainnet's first quest had seven entries, six members and not one member's vote.

## Decision

- **One line per item**, a quest, an entry, a value, a budget line, a membership or a voice, with the last thing
  that happened to it and what one can still do. Something new brings the line back to the top. What came before
  is in the item's activity.
- **A line is told only to whom it concerns.** A quest is a member's, and anyone's who proposed it, backed it
  before, voted on it, submitted an entry or has a delegate who voted. Only a member hears that the last day began
  without their vote, since only members' votes pick the winners. An admin also gets the nominations and the
  proposals nobody has decided.
- **It is read from the graph and the clock.** Nothing is stored for it, so it is the same in every browser. A
  line stays for 30 days, since the activity and the History keep everything.
- **What is read is kept in this browser**, for each wallet and network, up to the last news of a line. The app
  has no server that knows a visitor. On a first visit, the last week is new.
- **Being on an item's page reads its line**, however one got there, and so does a peek at it, from the inbox or
  from the list it is on. A count that asks for what one has just seen is a count one stops reading.
- **A vote is called a delegate's only when the delegation's log says so.** The visitor's own votes through their
  browser key are paid by the same voting account (ADR 0033). On testnet 32 of 128 votes paid that way were the
  owner's own. A vote whose log can't be read is left out until it can.
- **The rules are plain functions in `packages/core`**, so the Discord bot of
  [discord-notifications.md](../brainstorm/discord-notifications.md) can tell the same news.
- **The page a visitor opens comes first.** The inbox is read a second and a half later, by the claims' IDs, in a
  few short questions side by side. One question for all of them took 5 to 25 seconds on mainnet.

## Alternatives considered

- **A line per event.** Ten delegates would make ten lines for one quest, and the last day would be an eleventh.
- **What is read on the graph, or on a server.** The first costs a transaction to read a line. The second needs
  accounts and a database, for the comfort of a second browser. It can come with them, if they ever do.
- **Read once the inbox was opened.** It is the simplest, and it loses what one meant to come back to.
- **Lines that stay until they are removed.** An inbox to empty is a chore, for a quest a week.

## Consequences

- Another browser has its own count, and private browsing starts over each time.
- The History and the activity still call every vote paid by a voting account a delegate's, until pull request 88
  or something like it. Until then the two can disagree, and the inbox is the one that is right.
- A delegate who is no member and proposed nothing is "A delegate", since only the accounts the claims name are
  known.
- Delegations about to expire aren't in it. Nobody can set an end date in the app yet.
