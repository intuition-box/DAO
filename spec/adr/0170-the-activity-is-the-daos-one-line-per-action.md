# 0170. The activity is the DAO's, one line per action

**Status:** Proposed (Claude, 2026-12-23).
**Date:** 2026-12-23
**Extends:** 0025 (the Activity feeds group a delegated cast into one block), 0024 (the History and its
filters by role)
**Details:** `packages/core/src/dao/activity.ts`, `packages/core/src/delegation/history-casts.ts`,
`apps/web/src/activity/use-activity-feed.ts`, `apps/web/src/activity/activity-line.ts`,
`apps/web/src/activity/activity-row.tsx`, `apps/web/src/activity/activity-page.tsx`,
`apps/web/src/activity/item-activity.tsx`

## Context

The activity read quests and nothing else. A value, a budget line and a membership had none, so their
pages could not say who had backed them since they were proposed (ADRs 0143, 0144). Someone's page and
the visitor's History left out whatever they did on those three.

Some of its lines were wrong.

- A quest proposal read "submitted Implement a feedback in Intuition.box Quest", and the link led to no
  quest.
- On mainnet, a contract stakes for one account on most new claims, on Intuition's second bonding curve.
  The feed read each of those stakes as a delegate's, "cast 1 voice", though nobody had delegated
  anything and no other screen counts that curve.

It also gave a line to each stake. Twenty values proposed in one transaction were twenty lines, and a
vote over ten entries was ten.

## Decision

- **The activity covers everything members decide**, the quests and their entries, the values, the
  memberships and the budget lines. `/activity` shows it all by day, or one type, which the address
  keeps. The History covers the same. A value, a budget line and a quest end with their own activity.
  Someone's page tells what they did, and what others did about their membership.
- **What one account does in one transaction to several items of a kind is one line.** It says how many,
  "staked FOR 10 values", and opens onto them. ADR 0025 does the same for a delegate's cast. Stakes and
  flips sent together are one vote.
- **Each thing has its words, the same on every page.** One proposes a quest, a value or a budget line,
  submits an entry and nominates a person. One votes on an entry and stakes on the rest. An admin's
  stake FOR a membership reads "approved", since that stake is what makes someone a member (glossary,
  Member). An item's own page says "this value" or "them" in place of its name.
- **Only the stakes the app counts are in it**, the ones on MultiVault's default curve, as in the
  support, the members' vote and the results.
- **Only a vote on an entry can be a delegate's**, since a delegation covers quests' entries. Anywhere
  else a stake is its holder's, whoever paid for it.
- **A name leads to that person's page**, and the time to the transaction.
- **The stakes are asked for by their claims' IDs.** Asked by the claims' labels, the indexer took 45
  seconds on mainnet to find those of the whole DAO. The app reads which claims there are, then asks for
  the stakes on the quests' claims and on the others' side by side, which takes 1 to 2 seconds. A plain
  request brings the first lines and the socket keeps them current, since a subscription takes twice as
  long to start.

## Alternatives considered

- **An activity on each item's page only, and `/activity` left to the quests.** Nothing would tell what
  happens in the DAO as a whole, and the History would still leave out half of what one did.
- **Filtering the loaded lines by type in the browser.** The last 100 events can all be votes on one
  quest, so the other types would look empty.
- **Showing the stakes on the second curve, marked as not counted.** It asks the reader to know what a
  curve is, for stakes that change nothing in the app. To take up again if the team decides to count
  them.
- **A line per stake, as before.** One vote on the values would push a week of quests off the page.

## Consequences

- The number of events a page asks for still applies before they are grouped (ADR 0025), so the last 100
  events can be fewer lines.
- The History's filter "My votes" is "My own", since it holds proposals and nominations too.
- The day a delegation covers more than quests, the rule that only an entry's vote can be a delegate's
  changes in one place, `use-activity-feed.ts`.
- The indexer returns 250 rows at most, whatever limit it is asked for. The Participation of a quest with
  more stakes than that would miss the oldest. The most any quest has is 141.
