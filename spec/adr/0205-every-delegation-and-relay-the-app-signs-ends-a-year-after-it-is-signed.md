# 0205. Every delegation and relay the app signs ends a year after it is signed

**Status:** Accepted (user, 2026-12-31): every delegation ends by default a year after it is
signed, with a sentence saying it can be revoked at any time and changed once revoked. That the
chain's clock sets the end, that a relay ends a year after its own signature, that the follow and
the recovery of a key keep the end of the link they copy, that a link past its end no longer
counts for the member, that the manager link keeps none, that the agent links and the ceilings do
not change, and the sentences are Claude's, approved by the user on 2026-12-31
**Date:** 2026-12-31
**Supersedes in part:** 0012 (point 3, "No default expiry", and a link carries an expiry "only
when the delegator sets an `expiresAt`")
**Follows:** 0033 (own votes go through the manager link), 0038 (the follow), 0057 (a new key signs
the delegations again), 0102 (the ceilings and the agent links), 0200 (a vote's gas is sized with
an expiry on every link below the manager link)
**Details:** `packages/core/src/delegation/delegations.ts` (`DELEGATION_LIFETIME`,
`delegationEndsAt`, `hasEnded`); `apps/web/src/delegation/use-my-delegations.ts` (`save`,
`passOn`, `inForce`), `delegation-view.ts` (`endDayIfSignedNow`), `my-delegates.tsx`,
`voices-i-carry.tsx`

## Context

ADR 0012 gave a delegation no default end: it lasts until it is revoked, unless the delegator sets
an `expiresAt`. The app never offered one, so every delegation and relay it signed lasted until it
was revoked, and a voice could stay for good with a delegate who stopped voting.

The framework's `TimestampEnforcer` already carries an end, terms `(after = 0, before)`, valid
while the block's time is before `before`. The chain reader, the follow and the vote's plan honor
it, and ADR 0200 sized a vote's gas with one on every link below the manager link.

On 2026-12-31 the user asked for an end of about a year by default, with a sentence saying the
delegation can be revoked at any time and changed once revoked.

## Decision

- **A year from the signature.** `DELEGATION_LIFETIME` is 365 days in seconds, 31,536,000, and
  `delegationEndsAt(signedAt)` adds it: the one place the rule lives. A year that holds a
  February 29 ends a day before the same date.
- **On the chain's clock.** A save of "My delegates" and "Pass on to my delegates" read the latest
  block's time before they sign, and give every link they sign the same end. `TimestampEnforcer`
  reads that clock; the browser's may drift. The agent links and the follow read it the same way.
- **Every delegation and relay the app signs carries it:** the delegations of a save, the
  delegate chosen at the onboarding included, since a save signs it; the relays of a save; the
  relays of "Pass on to my delegates". A relay ends a year after its own signature. The voice it
  passes on may end sooner, and the chain stops with it.
- **The manager link has none.** It carries the member's own votes (ADR 0033), which do not stop,
  and every chain below it.
- **The agent links and the ceilings do not change.** An agent link keeps the end the member
  chooses in the profile, never past its ceiling's, and a ceiling keeps the end the member signs
  in a terminal, or none (ADR 0102).
- **The follow and the recovery of a key keep the end of the link they copy.** They sign again
  what the member signed, for the delegate's new delegation account (ADR 0038) or the member's new
  key (ADR 0057); the member signs no new delegation there. A link signed with no end is copied
  with none.
- **A link past its end no longer counts for the member.** The member's delegations, the relays
  under them and the wallet's own relays are read without any whose chain holds a link past its
  end, on the chain's clock. Adding the delegate again and saving then signs a new delegation and
  revokes nothing for the one that ended, and the voice the relay passed on is offered again.
  "Voices I carry" already left out the voices that ended, on the browser's clock.
- **The app says so where the member signs, with no date to pick:**
  - "My delegates": "Each new delegation ends on Dec 31, 2027, a year after it is signed, and you
    can revoke it at any time.", before the sentences that already say a signed delegation cannot
    be modified and that saving a change revokes it and signs a new one;
  - beside each delegation signed with an end: "Signed, until Dec 30, 2027";
  - in the steps of a save, among the rules of each delegation: "Until Dec 31, 2027, a year after
    it is signed, unless you revoke it first", and of each relay the same, followed by ", or
    sooner if the voice it passes on ends first";
  - beside "Pass on to my delegates": "The relay ends on Dec 31, 2027, or sooner if the voice it
    passes on ends first." or "Each relay ends on Dec 31, 2027, or sooner if the voice it passes
    on ends first."

  These sentences are in `text-muted`, at 4.5 to 1 or more in both themes, where the notes around
  them are in `text-subtle`. The day shown is a year from the browser's clock, and the end the
  signature sets is a year from the chain's: they fall on the same day while the browser's clock
  is right, and only the day shown is off when it is not.
- **The builders keep the end optional.** The scripts and the tests build links with none, and the
  follow copies one with none.

## Alternatives considered

- **A date picker, or a choice of lengths:** one more decision at each delegation, which the user
  did not ask for; the default is the decision.
- **The same date a year later:** a calendar's year in the browser's time zone, where 365 days is
  one number of seconds, the one `TimestampEnforcer` compares, in every time zone and every test.
- **The browser's clock:** the year would no longer be counted on the clock `TimestampEnforcer`
  reads. A browser whose clock is wrong would sign a link that lasts more or less than a year, or
  one already ended; on the chain's clock, only the day shown can be off.
- **A relay ending with the voice it passes on:** the parent's end already bounds the chain, and a
  relay of a voice signed with no end would then have none.
- **A new end for the follow's and the recovery's copies:** a copy would end on another day than
  the one the member signed, or one signed with no end would end with nothing new signed.
- **An end on the manager link:** the member's own votes would stop after a year, and every voice
  below the link with them.
- **Counting a link past its end until it is revoked:** "My delegates" would show a delegation that
  no longer votes, and saving the same split would change nothing, so the member could not
  delegate again without revoking first.

## Consequences

- A delegation or a relay signed in the app stops a year later. After the end, "My delegates" no
  longer lists the delegation: the member adds the delegate again and saves, and a carrier passes
  the voice on again. Once every delegation has ended, the editor starts with no row and the
  onboarding banner shows its first-visit text again. Nothing says that a delegation ended, and
  nothing reminds the member before the end: the editor shows the day.
- The delegations and relays signed before this decision keep no end, and last until they are
  revoked.
- Each new link carries `TimestampEnforcer`, about 20,000 gas more per link on a vote. ADR 0200 gave
  an expiry no term of its own, and sized a vote's gas with one on every link below the manager
  link: the launch suite's tests with expiries measure that vote, and passed on a local fork of
  1155 on 2026-12-31. Its runs of several voices in one operation and its deepest path carry no
  expiry, so the measure that comes before a session deeper than a quest puts one on every link.
- The Quest publisher keeps its position on the claim of a delegation that ended: it withdraws
  only from a revoked one (ADR 0027).
- The delegations page and its graph still show a link past its end, with its "Until" day, as the
  page says: a vote checks every link again. The save's cycle check still reads it too, so an
  ended link from X to A still refuses A's new delegation to X. No link signed under this decision
  ends before a year after it shipped.
- The glossary's delegation has an end a year after it is signed, and the docs say so.
