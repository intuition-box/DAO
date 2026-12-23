# 0153 — The member chooses how deep a delegation reaches

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Supersedes in part:** 0150 (a link signed for the enforcer v2 reads as depth 2)
**Follows:** 0120 (`maxDepth` signed, 5 by default), 0150 (every domain read from the graph), 0152
(the manager link names the DAO)
**Details:** `spec/plan/graph-domains.md`; Mission 10's delegation panel
(`intuition-box/Liquid-Voting`, `src/components/ChainPanel.tsx`: "how deep it reaches", 0 to 5,
5 by default, `src/lib/actions/common.ts`)

## Context

ADR 0150 signs a depth, `maxDepth`, in each new link: how many levels below its domain the
scheduled domain voted in may be. It left the choice to the app, 5 by default, and read a link
signed for the enforcer v2 as depth 2, the depth of its three levels. Those links have no field
for a depth: the enforcer v2 refuses terms longer than 160 bytes.

On 2026-12-23 the user asked for a choice of depth as in Mission 10, whose delegation panel
offers "that domain only", then 1 to 5 levels below, 5 by default. Members sign on 1155 from that
day, before the upgrade that reads depths.

## Decision

- **The member chooses the depth of each delegation and relay when signing it,** as in Mission
  10: from 0, the domain only, to 5 levels below, 5 by default.
- **The manager link takes the contract's most, `MAX_PATH_HOPS` (8).** It bounds every voice, and
  the delegations under it carry the member's choice.
- **A link signed before the upgrade reads as depth 5,** the default, as if signed with it.
- **The contract refuses a signed depth above `MAX_PATH_HOPS`.**

## Alternatives considered

- **Depth 2 for the links signed before the upgrade** (ADR 0150): exactly the three levels of the
  enforcer v2, so a domain deeper than 2 levels needs new signatures.
- **The most, 8, for the links signed before the upgrade:** an old link would reach everything
  below its domain.
- **A depth fixed by the app:** no choice for the member, unlike Mission 10.

## Consequences

- The delegation flow gets a depth control, and the app shows each link's reach in the words of
  Mission 10: "that domain only", "N levels below".
- A manager link signed before the upgrade reaches 5 levels below the DAO: a scheduled domain
  deeper than that needs a new manager link.
- A relay keeps its own depth, and every link of the chain checks its own path, so a voice reaches
  no further than the narrowest link above it allows.
