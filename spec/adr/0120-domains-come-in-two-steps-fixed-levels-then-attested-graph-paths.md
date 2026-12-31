# 0120 — Domains come in two steps: fixed levels now, attested graph paths next

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Follows:** 0110 (the upgradeable enforcer), 0112 (the DAO, the quests or one quest)
**Details:** Mission 10's `GraphDomainScope` (`/home/max/Project/Liquid-Demo`,
`contracts/src/enforcers/GraphDomainScope.sol`, its ADR 0003 and `docs/WRITEUP.md`),
`spec/plan/dao-delegation-domain.md`, issue #96

## Context

Mission 10's proof of concept, `GraphDomainScope`, read a delegation's domain from the Intuition
graph. The redeemer supplies a path from the voted item's domain up to the delegation's root
domain. The enforcer checks each link on chain: the triple `(child, predicate, parent)` exists
and an attestor holds shares on it. The number of links is capped by `maxDepth`, signed in the
delegation's terms (5 by default in the POC's app, "3 to 5 is the useful range"). A delegation
chain followed at most 8 links (`MAX_DELEGATION_DEPTH`, in the POC's governor).

Quest fixes its levels in the contract instead (ADRs 0031, 0112), with no graph read. The user
wants the POC's mechanism, with the quests as one domain and the others (the budget, the roles
and more) added later, each with subdomains of its own, at the POC's depths. The enforcer goes to mainnet before
2026-12-24 (ADR 0110).

## Decision

**Step 1, the first mainnet version: fixed levels.** A domain is the DAO, the quests or one
quest, as ADR 0112 decides. No graph read for domains.

**Step 2, the first upgrade of the proxy: domains from the graph, as `GraphDomainScope` reads
them.**

- The redeemer supplies a path from the quest voted on up to the delegation's domain. The
  enforcer checks every link of it on chain.
- **`best of` stays the link of the quests**: from a quest to the quests, and from an entry to
  its quest, as today, so the claims that file them keep their predicate.
- **Every link between domains outside the quests uses one predicate, `is a subdomain of`.**
  The DAO is the root. Its domains (the quests, the budget, the roles, and more later) are
  subdomains of it, such as `(Quests, is a subdomain of, DAO)`, and each domain holds
  subdomains of its own the same way, such as `(X, is a subdomain of, Budget)`. The predicate
  says one domain sits inside another, reads from the child to the parent, and holds at every
  depth. It is a new atom on both networks, and gets its glossary entry with step 2. Step 1
  does not read it.
- **The link from a quest to the quests counts as today**: the triple exists, and a delegated
  vote needs the quest's schedule held by a listed admin (ADRs 0002, 0008).
- **Every link above the quests counts only if a listed admin of the enforcer holds shares on
  it**, since anyone can create a triple. This differs from the POC, whose attestor was named
  in each delegation: the DAO adds a domain without anyone signing again.
- **`maxDepth` is signed in each new delegation**, 5 by default in the app, as in the POC. A path
  longer than it reverts. The member does not set it.
- **A delegation signed in step 1 keeps working after the upgrade**, with no new signature. Its
  terms carry no `maxDepth`. The plan for step 2 says how its terms read under the new rule.

**Chain length stays at 8 links at most**, as in the POC. The app stops there
(`MAX_CHAIN_LENGTH` in `packages/core/src/delegation/published-delegations.ts`), and the
contract does not check it, as the POC's enforcer did not.

## Alternatives considered

- **Graph domains in the first mainnet version**: two days to build, test and audit them before
  2026-12-24, with less time for the security passes.
- **An attestor named in each delegation, as in the POC**: every change of attestor would mean
  signing every delegation again.
- **The predicate in each delegation's terms, as in the POC**: more freedom, a larger surface to
  check, and nothing in the plan needs it.
- **`best of` for every link**: one predicate, but it reads as a contest, not as one domain
  holding another (#81).
- **A predicate of its own for the level under the DAO** (`is a domain of`), then
  `is a subdomain of` below it: closer to how the levels are named, but the enforcer would
  have to know which predicate each depth expects, one more rule to check and to audit.
- **`is area of`**, **`is part of`**, **`is domain of`**, **`is governed by`** (#81): the first
  fits only the level under the DAO, the second is vague, the third reads both ways, the last
  says who decides rather than what a delegation covers.
- **Fixed levels for good**: every new domain would need an upgrade.

## Consequences

- Step 2 needs its own plan, tests, security passes and an ADR that supersedes 0112 in part. The
  proxy lets it land without new signatures.
- An admin's stake decides which domains sit under the DAO. A compromised admin key could attach
  a domain under it; every vote still deposits only for the owner, within the cap and the window.
  The owner removes the admin with `setAdmin`.
- The app finds the path for the redeemer from the graph, as the POC's app did.
- Whether a delegation on the whole DAO reaches a new domain by itself, or asks the member first,
  stays open (#96).
