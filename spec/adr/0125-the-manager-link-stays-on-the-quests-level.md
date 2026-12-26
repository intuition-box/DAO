# 0125 — The manager link stays on the quests level

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Follows:** 0112 (the DAO, the quests or one quest), 0120 (domains in two steps)
**Details:** `packages/core/src/delegation/manager-link.ts` (`buildManagerLink`),
`packages/core/src/delegation/chain-verification.ts` (`manager-link-domain`), ADRs 0032, 0039

## Context

Each member signs one manager link, from their voting account to their delegation account: the
root of every chain they vote or delegate through (ADRs 0032, 0039). Its terms carry a domain.
`buildManagerLink` sets the quests, the `Intuition.box Quest` collection, and the chain check
refuses any other domain. The enforcer checks the domain of every link against the quest voted
on, so the root's domain bounds every voice.

ADR 0112 adds the DAO above the quests. In this version the DAO covers exactly the quests of
the collection. If votes on values or budget lines later accept the DAO through this enforcer
(ADR 0120, step 2), a manager link on the quests would refuse them. Every member would then sign
a new manager link, and the delegations that depend on the old one, chained below it or naming
it as their delegate link (ADR 0039), would be signed again.

## Decision

- **The manager link keeps the quests as its domain.** `buildManagerLink` and the chain check do
  not change.
- A delegation on the DAO stays possible (ADR 0112): each link checks its own domain, so it
  votes on every quest under a manager link on the quests.

## Alternatives considered

- **The DAO in every new manager link once the deployment has a DAO level**, with both domains
  accepted by the chain check: no new signature at step 2 if the new votes go through this
  enforcer. Not chosen for now.

## Consequences

- Every voice stays bounded by the quests, whatever a delegation's domain.
- When other votes accept the DAO through this enforcer, each member signs a new manager link,
  and the delegations that depend on the old one are signed again (ADR 0039). The plan of step 2
  says how the app leads members through it.
