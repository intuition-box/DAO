# 0204. On 13579 too the manager link's predicate is `has delegation account`

**Status:** Accepted (user, 2026-12-31)
**Date:** 2026-12-31
**Supersedes in part:** 0148 (13579 keeps `has delegation manager`)
**Follows:** 0203 (v3 on 13579), 0197 ("revoke everything" reads the links published for the
wallet and the one the browser keeps)
**Details:** `packages/core/deployments/13579.json` (`hasDelegationManagerId`, `predicateAtoms`);
`packages/core/scripts/setup-enforcer-graph.ts`

## Context

ADR 0148 named the manager link's predicate `has delegation account` on 1155, and kept
`has delegation manager` on 13579, an atom already on chain
(`0xbc43dff9e1f9a03ac5a2d97fe35794c6178ccc68e240f11645b24a71ba507a87`) with links published under
it. The glossary avoids "delegation manager".

With v3 on 13579 (ADR 0203), the app accepts none of the links published there before: each carries
the 160-byte terms of the old enforcer. The graph script finds every predicate by its label, and
stops when the manifest names another atom: on 2026-12-31 it looked for `has delegation account` on
13579, found none, and stopped on the manifest's `has delegation manager`.

## Decision

- **13579 names the predicate `has delegation account` too,** pinned as the Thing of 1155, created
  by the graph script with the domain tree, and named by the manifest's `hasDelegationManagerId`.
- The lead developer asked for it on 2026-12-31, once v3 on 13579 was decided.

## Alternatives considered

- **Keep `has delegation manager` on 13579 (ADR 0148):** the graph script would look a label up per
  chain, and the two networks would keep two words for one claim.

## Consequences

- The app no longer reads the links published on 13579 under `has delegation manager`. Each is a
  link signed for the old enforcer, live until its wallet revokes it; "revoke everything" still
  finds the one the browser keeps, not one that is only published.
- The manifest's `predicateAtoms` records how the new atom was created.
- ADR 0053's title and the plans keep `has delegation manager` as history.
