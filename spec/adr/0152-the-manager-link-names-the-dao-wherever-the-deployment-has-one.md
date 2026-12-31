# 0152 — The manager link names the DAO wherever the deployment has one

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Supersedes:** 0125 (the manager link stays on the quests level)
**Follows:** 0112 (the DAO, the quests or one quest), 0150 (every domain votes by the quests'
rules; the manager link names the DAO)
**Details:** `packages/core/src/delegation/manager-link.ts` (`buildManagerLink`),
`packages/core/src/delegation/chain-verification.ts` (`manager-link-domain`)

## Context

Each member signs one manager link, the root of every chain they vote or delegate through
(ADRs 0032, 0039). Its domain bounds every voice. ADR 0125 kept it on the quests, the
`Intuition.box Quest` collection: once other votes accept the DAO through the enforcer, every
member would sign a new manager link and sign again the delegations that depend on the old one.

ADR 0150 makes the manager link name the DAO in step 2. The enforcer v2, deployed on 1155 on
2026-12-23 with a DAO level, already accepts a manager link on the DAO, since a domain is the DAO,
the collection or the quest voted on (ADR 0112). No member had signed a manager link on 1155 when
this was decided, and quest 1's delegated votes open on 2026-12-24.

## Decision

- **`buildManagerLink` names the DAO where the deployment has a DAO level** (the manifest's
  `daoId`), and the collection where it has none.
- **The chain check accepts a manager link on the collection or, where the deployment has a DAO
  level, on the DAO.** Any other domain stays refused.

## Alternatives considered

- **The collection, as ADR 0125 decided:** at the step 2 upgrade, every member would sign a new
  manager link, and sign again each delegation meant to reach the other domains.
- **No manager link on 1155 before the upgrade:** quest 1's delegated votes open before it.

## Consequences

- A member who signs on 1155 signs one manager link: after the step 2 upgrade it covers the
  other domains under the DAO within its depth (ADR 0150), with no new signature.
- Under the enforcer v2, a manager link on the DAO covers exactly the quests, as one on the
  collection does: the DAO covers every quest of the collection (ADR 0112).
- 13579, whose manifest has no DAO level, keeps manager links on the collection.
- A manager link on the collection signed before still passes the chain check.
