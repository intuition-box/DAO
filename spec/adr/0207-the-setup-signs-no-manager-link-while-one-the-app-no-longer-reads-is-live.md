# 0207. The setup signs no manager link while one the app no longer reads is live

**Status:** Accepted (user, 2026-12-31): the setup is blocked while a link signed for an earlier
version of the app is still live. That the block stands where the setup would sign a new link, and
that a run reads the live links again before its first step, are Claude's, approved by the user the
same day
**Date:** 2026-12-31
**Supersedes in part:** 0197 (the setup "stays open under that sentence" until the user answers
whether it is blocked)
**Follows:** 0197 (which links count as live, the setup's sentence), 0206 (one operation revokes
them all)
**Details:** `apps/web/src/delegation/account-setup.tsx` (`AccountSetup`),
`use-account-setup.ts` (`run`)

## Context

When a link of an earlier version is live and the wallet has no link the app accepts, ADR 0197's
setup says why it asks for a signature again, and offers its steps. A member who sets up then holds
two live links. The earlier one still lets its delegates vote with the member's budget, from any
software that builds the chain, and the app speaks of it in the danger zone alone.

On 2026-12-31 the user decided that the setup is blocked while such a link is live: the member
revokes everything, in one operation (ADR 0206), then sets up again.

## Decision

- **The setup offers no step while a link the app no longer reads is live,** when the wallet has
  no link the app accepts. It shows its sentence alone (ADR 0208).
- **A run checks it again before its first step.** When the run would sign a manager link, it
  reads the wallet's live links (`liveLinksOf`, the candidates of "Revoke everything") and stops,
  before it creates, sends or signs anything, with: "A manager link you signed for an earlier
  version of the app is still live: revoke everything on your profile’s delegation account card,
  then set up again." The view the page shows can be old, or still loading, when the member
  presses "Set up".
- **A wallet whose own link counts is not blocked:** its setup signs no link, and its delegation
  account card warns of the earlier link (ADR 0210).

## Alternatives considered

- **Block in `planSetup`, beside its two blocks:** `readSetupState` would read every published
  link and check each one at every step of a run, more requests to an RPC that already refuses
  some.
- **Keep the setup open under the sentence (ADR 0197):** the member can end with two live links.
- **Revoke the earlier link inside the setup run:** a step that revokes without the member asking
  for it (ADR 0197).

## Consequences

- A member with an earlier link revokes everything, two wallet popups, then sets up.
- A run that would sign a link reads the published links once more, as the security view reads
  them (ADR 0197), then checks each candidate's signature and reads its `disabledDelegations`.
- The setup the vote's dialog shows says the same and leads to the profile.
- A live link the app does not find (ADR 0211) does not block the setup.
