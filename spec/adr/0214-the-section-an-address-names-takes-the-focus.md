# 0214. The section an address names takes the focus

**Status:** Accepted (user, 2026-12-31): arriving at the section an address names moves the
keyboard's focus to it, which also serves the header's low budget badge; the card it lands on shows
a ring, and the docs and the account menu follow the same rule. That the focus waits for a closing
menu, that a section takes it from a script only and the ring's style are Claude's, approved by the
user on 2026-12-31. That the pointer lights a card once it moves or presses on it is Claude's,
approved by the user on 2027-01-02; that it turns off only a card it lit is Claude's, reported to
the user
**Date:** 2026-12-31
**Supersedes in part:** 0208 (on the profile, "the focus stays on the link")
**Follows:** 0080 (the profile's cards), 0097 (a focused card lights the control band), 0208 (the
setup's link to the delegation account card)
**Details:** `apps/web/src/lib/use-arrival.ts` (`useArrival`);
`apps/web/src/profile/account-card.tsx` (`AccountCard`); `apps/web/src/profile/use-point.ts`
(`usePoint`)

## Context

`useArrival` brings the section an address names into sight and holds it there while the page
above it loads, on the profile, on an item's page and in the docs. It did not move the focus. After
the setup's link to the delegation account card (ADR 0208), or the low budget badge's and the
account menu's way to the voting account card, the focus stayed where it was: the next Tab went to
the first control after the link, often back at the top of the page.

## Decision

- **The section takes the focus as it comes into sight,** so the next Tab goes on from it. The
  focus scrolls nothing (`preventScroll`): the hold and the cards' `scroll-mt-6` place the section.
- **A section the Tab key does not reach takes it from a script only:** with no tabindex of its
  own, it gets -1, so the Tab key still passes it by. This holds on every page that uses
  `useArrival`:
  - the profile's cards, which have their -1 already;
  - the titles of My delegates and Voices I carry;
  - an item page's sections;
  - the headings of the docs.

  A control keeps its own tabindex.
- **The focus moves after the current task,** so a menu or a dialog the link closes cannot take it
  back: one that unmounts at once gives it back to its button first, one that unmounts after its
  animation finds it moved. The account menu's "Low delegation budget" is such a link.
- **The cards a link leads to show a ring:** `focus-visible:ring-3 focus-visible:ring-focus/50`, as
  the profile's tabs show, for every account card. It shows where the browser matches
  `:focus-visible`, as the app's other rings do.
- **A visit the reader moved on keeps its focus.** Back to such a visit, the router places the page
  and the focus is not moved.
- **The pointer lights a card once it moves or presses on it,** not when the card only comes under
  it. The hold scrolls the page under a resting pointer, and the card it stops on would light the
  control band (ADR 0097) in place of the card the focus reached. A card or the band that only
  comes under a resting pointer, or goes out from under it, changes nothing.

## Alternatives considered

- **`tabIndex={-1}` written on each section and heading:** the docs' headings are Fumadocs', and
  each new section would have to know that an address can name it.
- **The focus at once, in the effect:** a menu that unmounts at once, closing in the same click,
  takes it back for its button.
- **Leave the focus on the link (ADR 0208):** the next Tab starts again from the link.

## Consequences

- On the profile a focused card lights the control band (ADR 0097): arriving at the voting
  account card or the delegation account card lights the accounts that control it, until the focus
  leaves it.
- After a click or a tap, the browser shows no focus ring: the band shows where the reader landed.
- A screen reader reads the section's name, or the heading, where the reader arrives.
- The cards' ring is `ring-focus` at half opacity, the app's ring, under 3 to 1 against the
  foundation, as every focus ring of the app is.
- Pages without `useArrival`, such as the treasury, the budget and the home page, are unchanged.
