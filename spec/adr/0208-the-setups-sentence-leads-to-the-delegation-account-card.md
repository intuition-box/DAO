# 0208. The setup's sentence leads to the delegation account card

**Status:** Accepted (user, 2026-12-31): "Revoke everything" stays on the profile's delegation
account card, and the setup's sentence names that place, with a link. The words and the card's
anchor are Claude's, approved by the user the same day
**Date:** 2026-12-31
**Supersedes in part:** 0197 ("the control sits on the delegation account card alone, and the
sentence names no place")
**Follows:** 0087 (the control sits in the card's danger zone), 0207 (the setup waits for it)
**Details:** `apps/web/src/delegation/account-setup.tsx` (`AccountSetup`);
`apps/web/src/profile/control-dashboard.tsx` (`DELEGATION_ACCOUNT_ID`)

## Context

ADR 0197's sentence said "It stays live until you revoke everything: do that first, then set up
again", and named no place. The control is in the danger zone of the delegation account card's
modal, and the setup also shows in the vote's dialog, away from the profile.

## Decision

- **The control stays in the card's danger zone, and only there.**
- **The sentence names the place:** "Your manager link was signed for an earlier version of the
  app and no longer counts here. It stays live until you revoke everything on your profile’s
  delegation account card: do that first, then set up again."
- **Its words "your profile’s delegation account card" link to `/profile#delegation-account`,** the
  card's element id, which the profile brings into sight as it does the voting account's.

## Alternatives considered

- **The control in the setup, under the sentence:** the danger zone in two places, and its text
  speaks of the card (ADR 0197).
- **A link that also opens the card's modal:** the profile's cards keep their modal's state in the
  page, and the address opens none of them, as `?new=` opens the composer. The link would add that
  address, and land the member one key from "Revoke everything" before the card's note says why.

## Consequences

- From the vote's dialog, the link leaves the quest for the profile.
- On the profile, the link scrolls to the card under the setup, and the focus stays on the link.
