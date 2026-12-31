# 0210. The delegation account card warns of an earlier link live beside the accepted one

**Status:** Accepted (user, 2026-12-31): the card warns a member who set up again while a link
signed for an earlier version of the app is still live, with a sentence that says why. The user
kept ADR 0197's note for an accepted link whose delegation account is not deployed. The sentence
and its place among the card's notes are Claude's, approved by the user the same day
**Date:** 2026-12-31
**Supersedes in part:** 0197 (the card "does not" ask for attention, "and only the danger zone says
so")
**Follows:** 0197 (`hasEarlierLink`), 0206 (one operation revokes both links)
**Details:** `apps/web/src/profile/control-dashboard.tsx`

## Context

A member can hold the link the app accepts and a link of an earlier version, both live: one who set
up before ADR 0207 blocked the setup, or one who set up from software of their own. The earlier
link still lets its delegates vote with the member's budget. ADR 0197 said so in the danger zone
alone, inside the card's modal.

## Decision

- **The card asks for attention, and says why:** "A manager link you signed for an earlier version
  of the app is still live, and its delegates can still vote with your budget. Revoke everything,
  then set up again."
- A delegation account taken over by a key keeps its own note first: both end with the same
  advice.
- The note of an accepted link whose delegation account is not deployed stays ADR 0197's: "A
  manager link of your wallet is still live. Revoke everything, then set up again."

## Alternatives considered

- **The danger zone alone (ADR 0197):** the member sees it only on opening the modal.

## Consequences

- "Revoke everything" then disables both links in one operation (ADR 0206), and the member sets
  up again: a new link, signed by the wallet.
- The control band keeps its sentence for this card.
