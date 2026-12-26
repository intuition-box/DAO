# 0173. Space peeks at an item beside its view

**Status:** Proposed (Claude, 2026-12-23).
**Date:** 2026-12-23
**Extends:** 0143, 0144 and 0174 (every item has a page)
**Details:** `apps/web/src/components/peek.tsx`, `apps/web/src/components/use-view-keys.ts`,
`apps/web/src/components/view-link.tsx`, `apps/web/src/lib/use-resting-param.ts`, `useQuestAtom` in
`apps/web/src/quests/use-quests.ts`, `apps/web/src/intuition/wider-read.ts`

## Context

Weighing proposals means reading them one after the other. Each one was a page to open, read, go back from
and find one's place again. [The plan for the views](../brainstorm/dao-and-content-types.md) had the answer,
Linear's peek, which shows an item beside the list, from the keyboard.

A peek is only worth it when it is as quick as moving down the list. Opening a proposal took about 300 ms and
11 to 13 requests, most of them for what the list had already read, and the testnet indexer takes 75 requests
a minute.

## Decision

- **Space shows an item in a panel over the end of its view**, the one in focus or under the pointer, whichever
  moved last. So do a button that shows at the end of a row or a card where one points, and ⌥ (Alt) with a click.
- **It is the item's own page**, laid out for a narrow column, without the way back, the browser tab's title
  and the links to its sections. One reads it, stakes and votes there as on the page.
- **The view stays in use beside it.** `J` and `K`, and the arrows at the top of the panel, go to the next
  item and the one before. A click on another item shows that one. Enter, "Open the page" and a click on the
  item already shown go to its page. Space or Escape closes it, and the focus is back on the item.
- **Which item it shows is in the address**, `?peek=<ID>`, in place of the entry before. Back from an item's
  page finds the panel as it was, and Back from the view leaves the view.
- **It reads next to nothing.** What the list holds is what the panel shows, and what a list keeps live isn't
  read a second time. A held key moves the mark down the list at once, and the panel follows when it rests.
  The full pages open faster for it too.
- **What the visitor's wallet holds is always read again** (`isOwn`), since a stake is planned from it and a
  live update can be lost. The panel shows what is known meanwhile, as a page does.
- **On a phone an item opens on its page.** A link with a peek in it shows the item over the whole screen.

## Alternatives considered

- **A click that always opens the panel**, as in Notion. A link that goes to the page is what Linear does and
  what a link says, and a quest with many entries wants the whole page.
- **Room made for the panel**, the list growing narrower beside it. Every row would change height under the
  pointer, twice. Only the board gets room, at its end, to bring out the columns the panel covers, and the cards
  since ADR 0180, beside it.
- **A shorter version of the page.** Two layouts of every item would drift apart, and staking is the point.
- **Wave UI's `Drawer`.** It dims the page and holds it still. A `Dialog` that doesn't would make the dialogs
  opened from it, such as a stake's progress, lose the dimming behind them.
- **Closing when Space is let go after a long press**, as Linear also does. Someone who presses slowly could
  never keep it open.

## Consequences

- Space no longer scrolls a page of items while the pointer is on one of them. Elsewhere it does.
- What takes the keys over a view has the role of a dialog, a list box or a menu. Anything else that opens over
  a view and answers `J`, `K`, Space or Escape needs one too, or the view answers them as well.
- A new content type gives its view the page of an item (`peek`), and gets the panel with it.
- A quest's page reads its entries once its week has started, since a proposal has none to show.
