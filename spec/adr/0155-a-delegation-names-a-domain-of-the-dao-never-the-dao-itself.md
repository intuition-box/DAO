# 0155 — A delegation names a domain of the DAO, never the DAO itself

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Follows:** 0112 (the DAO, the quests or one quest), 0150 (a link covers its domain and every
domain under it), 0152 (the manager link names the DAO), 0153 (the member chooses the depth),
0154 (every link finds its own domain on the vote's path)
**Details:** `apps/web/src/delegation/my-delegates.tsx` (`domainOptions`),
`packages/core/src/delegation/delegation-domain.ts`, `spec/plan/graph-domains.md`

## Context

The enforcer accepts a delegation on the DAO, as on the quests or one quest (ADR 0112), and keeps
accepting it on the domain tree. On the tree, a link covers its domain and every domain under it,
within its depth (ADR 0150), so a delegation on the DAO would cover every domain the Safe adds
later. A member who gives a voice for the quests would find it carried in the budget the day the
budget is added, with no signature of theirs.

The delegate picker offers every quest (the `Intuition.box Quest` collection) or one quest, never
the DAO (`domainOptions` in `my-delegates.tsx`). Only the manager link names the DAO (ADR 0152),
and it carries no voice by itself: a delegated vote passes only if every link of its chain finds
its own domain on the vote's path (ADR 0154), so a delegation on the quests stops a vote on the
budget whatever the manager link above it names.

## Decision

- **The app never signs a delegation or a relay on the DAO.** The widest domain it offers is a
  domain hanging from the DAO by `is domain of`, today the quests; below it, any of its
  subdomains.
- **A domain added later gets its own delegations.** A member who wants a delegate on it signs a
  new delegation, with the depth they choose (ADR 0153). A delegation signed before reaches it only
  if the new domain lies under that delegation's domain, within its depth.
- **Only the manager link names the DAO** (ADR 0152), so the member's own votes reach every domain
  with no new signature.
- **No new check in the enforcer** (user, 2026-12-23): it still accepts a delegation on the DAO
  signed outside the app.

## Alternatives considered

- **Offer the DAO in the picker, as "everything":** one signature covers every domain, but a voice
  given for the quests reaches each domain added later without its owner's say.
- **The enforcer refuses a delegation on the DAO:** a new rule for a case the app never signs, and
  a change to the contract the user did not want.

## Consequences

- The step 2 domain picker lists the domains hanging from the DAO and their subdomains, each with
  a depth, never the DAO.
- A member who delegates on the quests and on the budget signs two delegations.
- A delegation on the DAO signed by other means keeps working, with the reach its terms give it.
