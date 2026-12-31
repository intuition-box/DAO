# 0150 — Every domain votes by the quests' rules, on a tree read from the graph

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Supersedes in part:** 0120 (step 2 keeps the quests apart: the link from a quest to the quests
counts by existing, and the path starts from a quest), 0031 and 0112 (a domain is the DAO, the
quests or one quest)
**Follows:** 0110 (the upgradeable enforcer), 0114 (append-only storage), 0120 (domains in two
steps), 0121 (one admin's schedule), 0128 and 0129 (every vote deposits, on the default curve),
0134 (the tree: `is domain of`, `is subdomain of`, `best of`)
**Details:** `spec/plan/graph-domains.md`; Mission 10's `GraphDomainScope`
(`intuition-box/Liquid-Voting`, `contracts/src/enforcers/GraphDomainScope.sol`); the Mission 11
brief

## Context

The enforcer v2, deployed on 1155 on 2026-12-23, takes quest entries only. A delegation covers
the DAO, the quests or one quest, three levels fixed in its code (ADR 0112). ADR 0120 planned the
graph's domains for the first upgrade of the proxy, with the quests still the only items voted.

The lead developer answers the Mission 11 brief: a delegation is scoped to a domain the enforcer
resolves by walking `is a sub-domain of` on the graph, proposals are voted in any domain, and the
work builds on Mission 10's `GraphDomainScope`. On 2026-12-23 the user asked for an enforcer that
is general, with the same rules in every domain ("pas de différence entre quest et autres
domaines"), and for domains that work when they are added after the deployment ("on veut un
standard").

On 1155, the Safe holds no share on the tree's links: the graph batch created them at the
triple's cost.

## Decision

- **One rule set for every domain: the quests'.**
  - A **scheduled domain** is a node of the tree whose `starts_on` and `ends_on` triples one
    listed admin holds (ADRs 0002, 0121). A quest is one; so is a node of any other domain.
  - A vote is a deposit for the owner's wallet, on the default curve, on
    `(entry, best of, scheduled domain)` or its counter-triple (ADRs 0128, 0129, 0134).
  - A delegate votes inside `start + 3 days .. end - 1 day`, once per delegation and scheduled
    domain, within the delegation's cap (ADRs 0004, 0005). An own vote has no window, no cap and
    no flag (ADR 0128).
- **The tree is read from the graph, as `GraphDomainScope` reads it.** The redeemer gives each
  link of the chain the path from the scheduled domain up to that link's domain. For each hop
  the enforcer checks that `(child, is subdomain of, parent)` exists as a positive triple, or
  `(domain, is domain of, DAO)` for the hop that reaches the root, and that the listed admin the
  redeemer names for that hop holds shares on it, on the default curve.
- **Every link counts only if a listed admin holds shares on it, the quests' links included.**
  Anyone can create a triple, so only the admins' links shape the tree. This replaces ADR 0120's
  rule that the link from a quest to the quests counts by existing.
- **A domain added after the deployment works at once.** The Safe creates its link and holds
  shares on it, with no upgrade and no new signature. A delegation covers its domain and every
  domain under it, within its depth.
- **`maxDepth` is signed in each new link,** 5 by default in the app (ADR 0120), and the contract
  refuses more than `MAX_PATH_HOPS` hops whatever was signed. A link signed for v2 reads as depth
  2, the depth of its levels: it keeps covering what it covered, and covers a new domain within
  that depth.
- **The manager link names the DAO,** so a member's own votes reach every domain.
- **It lands as the first upgrade of the proxy** (ADR 0120), at the same address. The storage
  only grows (ADR 0114), and a reinitializer in the upgrade's own call sets the `is domain of`
  id. A redeployment is kept for a storage the upgrade cannot extend (user, 2026-12-23).

## Alternatives considered

- **Votes with no session in the other domains** (PR #105, for issue #96): any time, once per
  member and claim, a total per area. The user wants the quests' rules everywhere.
- **The quests kept apart,** as ADR 0120 wrote it: two rules, and a domain beyond the quests
  would need rules of its own.
- **A predicate per domain for its votes** (`is value of`, `is budget line of`): the enforcer
  would keep a list of predicates. `best of` already names both votes of the quests (ADR 0134).
- **The attestor named in each delegation,** as in `GraphDomainScope`: ADR 0120 turned it down,
  since changing it means signing every delegation again.
- **A second enforcer for the other domains:** two contracts to audit, two caveats on each link.
- **A redeployment:** a new address, and every link signed again.

## Consequences

- Values and budget lines vote like quests: each round is a scheduled domain, and its items are
  entries `(item, best of, round)`. The app's claims `(value, is value of, intuition.box)` and
  `(line, is budget line of, intuition.box)` (`spec/plan/dao-app.md`, D6 and D10, "to confirm")
  change shape, which Jeremie confirms.
- The Safe holds shares on every link. On 1155, the three links the graph batch created get the
  vault's minimum with the upgrade, and the schedule batch of each new scheduled domain backs its
  link.
- The redeemer's args carry the path and one admin per hop. New links carry `maxDepth` and a
  snapshot root (ADR 0151) in their terms, and v2 terms keep working.
- The glossary's Domain, Session, Delegation window and Entry take the general meaning, and
  "scheduled domain" gets its entry.
- A compromised admin key can attach a domain under the DAO and open sessions in it. Every vote
  still deposits only for the owner, within the cap and the window, and the Safe removes the
  admin (ADR 0133).
- The contract keeps its name until the user renames it.
