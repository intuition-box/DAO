# 0211. "Revoke everything" speaks of the links the app finds

**Status:** Accepted (user, 2026-12-31): the danger zone says "every live manager link the app
finds for your wallet", and the docs say which links the app does not find. The sentences are
Claude's, approved by the user the same day
**Date:** 2026-12-31
**Supersedes in part:** 0197 (the danger zone says "every live manager link your wallet signed")
**Follows:** 0197 (the candidates and the links it does not find), 0204 (13579 no longer reads the
links published under `has delegation manager`), 0206 (one transaction)
**Details:** `apps/web/src/delegation/manager-security.tsx` (`RevokeEverythingButton`);
`apps/web/content/docs/delegation/revoke-and-recover.mdx`

## Context

ADR 0197's danger zone said "Revokes every live manager link your wallet signed", and its
consequences named live links the app does not find. ADR 0204 adds one more on 13579: a link
published under `has delegation manager` before the predicate changed, unless this browser keeps
it.

## Decision

- **With no delegation account the app reads,** the danger zone says: "Revokes every live manager
  link the app finds for your wallet: every delegation you gave and the voices entrusted to you
  stop. Your wallet signs, then sends one transaction."
- **With one,** after ADR 0087's text, it adds when a link of an earlier version is live: "Any link
  the app finds that you signed for an earlier version of the app is revoked too, in the same
  transaction."
- **The docs list the live links the app does not find:** one whose row was created by a publisher
  other than the one the manifest names, and not by the wallet; one whose row the Quest publisher
  created and no longer holds a position on; one only another browser keeps; one signed outside the
  app and never published; and on 13579 one published under `has delegation manager`, unless this
  browser keeps it.

## Alternatives considered

- **Keep "every live manager link your wallet signed":** it promises what the app cannot see.
- **Find more of them,** under every predicate and from every publisher: the app would read rows
  the manifest does not name, for cases the docs can name instead.

## Consequences

- A link the app does not find stays live after "Revoke everything", and the docs say so.
