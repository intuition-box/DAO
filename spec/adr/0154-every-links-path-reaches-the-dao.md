# 0154 — Every link's path reaches the DAO

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Supersedes in part:** 0150 (the path goes from the scheduled domain up to the link's domain), 0151
(each hop of the path is proven a leaf under a snapshot root)
**Follows:** 0134 (the tree), 0150 (every domain read from the graph), 0153 (the depth)
**Details:** `spec/plan/graph-domains.md`

## Context

Under ADR 0150, the redeemer gives each link of a chain the path from the scheduled domain up to
that link's domain, as Mission 10's `GraphDomainScope` does. A link scoped to the scheduled domain
itself then checks no link of the tree: nothing in it shows that the session hangs from the DAO.
Only the manager link, at the root of every chain the app builds, would show it. The enforcer v2
checks on every link that the quest voted on is one of the quests.

## Decision

- **The redeemer gives the path from the session up to the DAO,** and every link checks every hop
  of it. Every vote through the enforcer is then on a session hanging from the DAO by links the
  admins hold, whatever the link.
- **The link's domain is the session or a domain of that path,** at most its depth above the
  session (ADR 0153).
- **Under a snapshot root, the hops below the link's domain are proven leaves.** The hops above it
  are checked on the live tree only: they place the domain in the tree, and do not widen what the
  delegation covers.
- **A path has at most `MAX_PATH_HOPS` hops.**

## Alternatives considered

- **The path up to the link's domain** (ADR 0150, `GraphDomainScope`): a link scoped to one
  session would not check that the session is in the tree.
- **The path to the DAO checked by the manager link only:** each link's guarantee would then rest
  on the other links of its chain.

## Consequences

- The app computes one path per vote and gives it to every link of the chain; each link finds its
  own domain on it.
- Each link checks the hops up to the DAO: two for a quest, `(quest, is subdomain of, quests)` and
  `(quests, is domain of, DAO)`.
- Every path to the DAO ends with an `is domain of` hop: until `initializeDomainTree` sets that
  predicate, the enforcer refuses every vote on a session under the DAO.
- The admins hold every link on the vault's default curve, as they hold the schedules. If the
  default curve changes, no vote on a session under the DAO passes, own votes included, until they
  hold the links on the new one.
