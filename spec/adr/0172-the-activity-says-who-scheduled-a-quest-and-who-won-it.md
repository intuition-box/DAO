# 0172. The activity says who scheduled a quest, and who won it

**Status:** Proposed (Claude, 2026-12-23).
**Date:** 2026-12-23
**Extends:** 0170 (the activity is the DAO's, one line per action)
**Details:** `packages/core/src/dao/activity.ts` (`datesOf`, `questActivity`),
`apps/web/src/activity/use-activity-feed.ts`, `apps/web/src/activity/activity-row.tsx`,
`apps/web/src/activity/activity-line.ts`, `useQuestAtClose` in `apps/web/src/quests/use-quest-outcome.ts`,
`useEndedQuests` in `apps/web/src/quests/use-quests.ts`

## Context

A quest's activity told who proposed it, who backed it, its entries and their votes. It left out the two
moments everyone waits for, the day it gets its dates and the day it is won, though
[the item page](../brainstorm/dao-and-content-types.md) was to have both. On `/activity`, a quest went from
proposed to full of entries with nothing in between.

An admin's stakes on a quest's two dates are what schedules it (ADR 0002), so the graph knows who did it and
when. Nobody's transaction says who won. The result is the members' vote as it stood at the last block of the
quest (ADR 0076).

## Decision

- **An admin's stake FOR a quest's dates is a line**, "scheduled this quest for Dec 6 to Dec 13, 2026". The
  two dates of one transaction are one line. So are several quests dated at once, which it opens onto, with
  the days of each. Dates an admin takes back are a line too.
- **It counts what the stage counts**, an admin's stake on the default curve. The claim of a date is no line,
  since the date counts once an admin holds it, and neither is anyone else's stake on one.
- **It shows no amount.** Scheduling stakes the least the protocol takes, which says nothing of the quest.
- **The end of a quest is a line**, at its last second, "This quest ended, won by" the entries that share the
  reward, in order. It is the one line that is nobody's action, so it wears the stage's icon where the others
  have a face, and its time leads to the results.
- **The winners come from the vote at the close, never from current positions**, which can still move. Where
  that vote can't be read, the line says that the quest ended and no more.
- **Both are on the quest's page and on `/activity`**, under All and Quests. Someone's page and the History
  tell of the quests they scheduled, as of anything else they did, and not of the ends.

## Alternatives considered

- **The winners from current positions when the close can't be read**, as the results do. The results say so
  beside them, and a line of history that changes later is worse than one that says less.
- **The reward on the line of the dates.** It is another claim, made in another transaction, and the panel of
  the quest has it.
- **A line for the day a quest opens.** The line of its dates says it already.
- **Naming who submitted the entries that won.** Anyone may submit an entry, for someone else too, so it could
  name the wrong person.
- **A line for the dates pinned before ADR 0002.** Two quests on testnet have some. Nobody holds them and the
  enforcer ignores them.

## Consequences

- The winners show on every network, with or without the enforcer (2026-12-25, before mainnet's first quest
  ended). MultiVault alone holds the vote at the close. The enforcer's deployment block only starts the search
  for the closing block, so a network without one is searched from block 0, which gives the same block and the
  same winners for testnet's three quests that ended. Mainnet's public nodes serve the vault as it was back to
  January 2026.
- The quest's page turns to its results by itself, on a page left open as the quest ends. Its vote is asked for
  again during half a minute, while the chain gets past the end. On mainnet, 10 of 14 first tries came too
  early, and viem keeps the number of the last block for 4 seconds, so one more try a second later never
  helped. Any other failure is tried once more, then the current positions stand in, as before.
- An admin who moves a quest sends two transactions, so it is two lines, the new dates and the ones taken
  back. The day the app can change the dates of a scheduled quest, they can become one, as a flip is.
- `/activity` reads the list of quests for their ends. The end of a quest older than the last line shown is
  left out, as the lines around it are.
- The charts of a quest's participation read stakes only, which the types enforce.
