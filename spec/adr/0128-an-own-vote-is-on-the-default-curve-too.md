# 0128 — An own vote is on the default curve too

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Amends:** 0033 (an own vote: deposits only, `receiver = wallet`, domain checked; no window,
no use flag, no cap), 0005 (check 5: every curve id is the vault's default, for delegated votes)
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`beforeHook`, `_validateCurves`),
`contracts/SECURITY_REVIEW.md`, ADRs 0105, 0110

## Context

`beforeHook` checks the curve only for delegated votes. An own vote, the delegation account
redeeming the manager link alone (ADR 0033), deposits on any curve. Whoever holds a signer of
the delegation account can use that: a stolen browser key, an agent signer (ADR 0105), or a
script running in the app's page. On a progressive curve, an accomplice buys a term first, the
signer deposits the owner's budget on the same term, and the accomplice sells into the raised
price. The Trail of Bits pass of 2026-12-22 showed it on a fork of 13579: the accomplice put 1
TRUST in and took 2.635 out of a 5 TRUST budget. The positions stay on the owner's wallet; the
TRUST the accomplice took does not come back.

## Decision

- **Every vote through the enforcer is on the vault's default curve**, read live with
  `getBondingCurveConfig`, own votes included. Any other curve id reverts, as a delegated vote's
  does.
- An own vote keeps the rest of ADR 0033: no window, no use flag, no cap.

## Alternatives considered

- **Own votes free of the curve check, as before**: the owner could pick a curve, but no flow in
  the app does, and the owner stakes on any curve from the wallet directly.
- **A list of allowed curves in the manager link's terms**: more terms to sign and check, for a
  choice nothing in the app offers.

## Consequences

- Nothing changes for members: the app always votes on the default curve (`multivault.ts`,
  `use-delegate-vote.ts` in `apps/web`).
- An own vote reads `getBondingCurveConfig` once, as a delegated vote already does.
- A stolen signer of the delegation account can still deposit the owner's budget for the owner,
  within the quests the manager link covers, but no longer on a curve that hands part of it to
  an earlier buyer.
- The enforcer deployed on 13579 before v2 (`0xEF4b…28C6`) keeps the gap until v2 replaces it.
