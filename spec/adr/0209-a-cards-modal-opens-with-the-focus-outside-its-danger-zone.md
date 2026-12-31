# 0209. A card's modal opens with the focus outside its danger zone

**Status:** Accepted (user, 2026-12-31): the keyboard's focus no longer lands first on the red
"Revoke everything". That the rule holds for every account card's modal, that the close button
takes the focus when the danger zone is all the modal holds, and that a touchscreen keeps Base UI's
behavior are Claude's, reported to the user
**Date:** 2026-12-31
**Supersedes in part:** 0197 (the focus lands on "Revoke everything" when the modal opens on the
danger zone alone)
**Follows:** 0087 (every modal ends with its danger zone)
**Details:** `apps/web/src/profile/account-card.tsx` (`firstFocus`);
`packages/ui/src/modal-layout.tsx` (`DANGER_ZONE_SLOT`)

## Context

Base UI moves the focus to a modal's first control when it opens. The delegation account card's
modal holds only its danger zone when the app reads no delegation account for the wallet (ADR
0197), so the focus landed on "Revoke everything", where one more key asks for the confirmation.

## Decision

- **An account card's modal opens on its first control outside the danger zone,** and on its close
  button when the danger zone is all it holds.
- The danger zone marks itself, `data-slot="danger-zone"`, for the card to pass it by.
- **On a touchscreen Base UI still decides:** it focuses the popup itself, so that the keyboard
  waits for a tap.

## Alternatives considered

- **Focus the popup itself on every open:** a keyboard user then starts from the top of the modal,
  where the close button is a control already.
- **The rule for the delegation account card alone:** the browser account's card and the agent's
  have danger zones too.

## Consequences

- A modal whose first control stands before its danger zone opens as it did.
- The MultiVault permission dialog is a dialog of its own, not an account card's modal. It still
  opens on "Remove permission" when that is its first control: unchanged, a choice for the user.
