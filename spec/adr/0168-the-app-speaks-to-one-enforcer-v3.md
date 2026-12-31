# 0168 — The app speaks to one enforcer, v3

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Supersedes:** 0157 (the app sends the domain tree's args to both enforcers)
**Supersedes in part:** 0159 (the v2 terms where the enforcer does not answer `IS_DOMAIN_OF_ID()`),
0162 (the app reads the enforcer before it signs, chains mix the layouts, the follow keeps a
link's layout), 0163 (the app keeps reading the enforcer before it signs)
**Follows:** 0161 (no v3 on 13579), 0163 (v3 on a new proxy), 0166 (`initialize` sets
`is domain of`)
**Details:** `packages/core/src/delegation/` (`domain-tree.ts`, `manager-link.ts`,
`delegations.ts`, `follow.ts`, `chain-verification.ts`), `packages/core/src/test/fake-network.ts`

## Context

ADRs 0157, 0159 and 0162 had the app speak to two enforcers: 13579's, which predates the domain
tree, and v3, which a Safe upgrade would have brought to the 1155 proxy. The app told them apart
by `IS_DOMAIN_OF_ID()`, signed the shorter terms where it reverted, sent args whose path the old
enforcer ignored, and accepted chains that mixed the layouts.

ADR 0163 then put v3 on a new proxy, which no member has signed for, and the quests open on it on
2026-12-28. No member needs the app to sign for an enforcer without the tree.

## Decision

- **The app signs only the 224-byte terms** and sends only v3's args, with the path, to the
  enforcer its manifest names.
- **`IS_DOMAIN_OF_ID()` is a setting the app reads,** not a test of the version: an enforcer that
  does not answer it is an error.
- **The app's chain checks accept only the 224-byte terms.** The follow signs a delegation again
  in 224 bytes, at the depth it decodes from the old one.
- **The contract keeps decoding the shorter terms** (ADR 0163).

## Alternatives considered

- **Keep both enforcers (ADR 0157):** code and tests for an enforcer the quests leave on
  2026-12-28.

## Consequences

- `readsDomainTree` and the builders' option for the shorter terms go, and the fake network of the
  tests answers as v3 only.
- On 13579, whose enforcer predates the tree and refuses the 224-byte terms (ADR 0161), the app's
  delegation flows fail.
- **Open, the user decides:** deploy v3 on 13579 too, which supersedes 0161 in part, or take the
  enforcer out of the 13579 manifest so the app offers no delegation there.
