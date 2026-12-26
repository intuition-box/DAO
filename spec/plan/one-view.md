# One view for every list

**Status:** done (Saulo, 2026-12-26). The decision is [ADR 0180](../adr/0180-every-list-is-a-view-and-its-page-says-how-it-groups.md).

Everything the app lists goes on the one view the quests and the members have, so that learning one page
teaches the others. Each step is a commit of its own, finished before it is merged.

| Step | What moves | How it groups | Status |
|---|---|---|---|
| 1 | The view itself, with the activity, the History and the activity on an item's page. One page header for every page | By day, or by person | built, 2026-12-26 |
| 2 | The inbox, which has the rows and the peek already | By how recent it is, with a tab for what is unread | built, 2026-12-26 |
| 3 | The delegations, in place of the table under the graph. The graph becomes one of the displays | By who gives their voice | built, 2026-12-26 |
| 4 | The treasury's transfers, one list in place of three tables | By month, with what came in and went out | built, 2026-12-26 |
| 5 | Cards as a third display, for the quests, the members, the values, the budget lines and the delegations. Then the delegates one picks as a newcomer, and the voices one carries | As each does, and the voices by who handed them over | built, 2026-12-26 |

The activity, the inbox and the transfers stay lists, since their lines are sentences.

What isn't a list stays as it is: the home page, the path of the money on the treasury, the accounts of a
profile, and the voting sliders. They share the page header and the look of the cards.
