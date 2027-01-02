# 0209. A card's modal opens with the focus outside its danger zone

**Status:** Accepted (user, 2026-12-31): the keyboard's focus no longer lands first on the red
"Revoke everything". That the rule holds for every account card's modal, that the close button
takes the focus when the danger zone is all the modal holds, and that a tap lands where a click
does are Claude's, approved by the user the same day
**Date:** 2026-12-31
**Supersedes in part:** 0197 (the focus lands on "Revoke everything" when the modal opens on the
danger zone alone)
**Follows:** 0087 (every modal ends with its danger zone)
**Details:** `apps/web/src/profile/first-focus.ts` (`firstFocus`), `account-card.tsx`;
`packages/ui/src/modal-layout.tsx` (`DANGER_ZONE_SLOT`)

## Context

Base UI moves the focus to a modal's first control when it opens. The delegation account card's
modal holds only its danger zone when the app reads no delegation account for the wallet (ADR
0197), so the focus landed on "Revoke everything", where one more key asks for the confirmation.

## Decision

- **An account card's modal opens on its first control outside the danger zone,** and on its close
  button when the danger zone is all it holds. A control counts when the Tab key reaches it: one
  with a `tabindex` of -1, disabled, or inside a hidden or inert part is passed by. With no control
  outside the danger zone, the popup itself takes the focus.
- The danger zone marks itself, `data-slot="danger-zone"`, for the card to pass it by.
- **A tap lands where a click does.** The card opens its modal from its own button, not through
  Base UI's `Dialog.Trigger`, so Base UI cannot tell a tap from a click, and the rule above holds
  for both. In a modal whose first control is a field, such as the browser account's "Key gas", a
  tap may raise a phone's keyboard, as it did before this rule.

## Alternatives considered

- **Focus the popup itself on a tap,** Base UI's own rule when a dialog opens through its trigger:
  the card would have to open its modal through `Dialog.Trigger`, or record the pointer that
  pressed its button. Left for later.
- **Focus the popup itself on every open:** a keyboard user then starts from the top of the modal,
  where the close button is a control already.
- **The rule for the delegation account card alone:** the browser account's card and the agent's
  have danger zones too.

## Consequences

- A modal whose first control stands before its danger zone opens as it did.
- The Agent card's modal, while the agent is active, opens on Close and no longer on "Stop the
  agent", its danger zone's action: the user chose to keep it on 2026-12-31.
- The MultiVault permission dialog is a dialog of its own, not an account card's modal. It still
  opens on "Remove permission" when that is its first control: unchanged, a choice for the user.
