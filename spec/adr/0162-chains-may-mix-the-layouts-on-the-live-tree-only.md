# 0162 — Chains may mix the layouts, on the live tree only, and the follow keeps a link's layout

**Status:** Accepted (Claude, 2026-12-23; within the user's plan for #112, reported to the user)
**Date:** 2026-12-23
**Follows:** 0151 (a snapshot root), 0153 (terms with a depth), 0157 (the app reads the enforcer at
run time), 0159 (the depths the app signs)
**Details:** `packages/core/src/delegation/quest-vote-enforcer.ts` (`encodeTreeTerms`,
`decodeEnforcerTerms`), `delegation-domain.ts` (`maxDepthFor`), `domain-tree.ts`
(`readsDomainTree`), `chain-verification.ts`, `follow.ts`; `apps/web/src/delegation/use-account-setup.ts`
and `use-my-delegations.ts`

## Context

ADR 0159 has the app sign the 224-byte terms where the enforcer answers `IS_DOMAIN_OF_ID()`, and
the v2 terms elsewhere. The enforcer on the domain tree reads all four layouts, the three shorter
ones at depth 5 with no snapshot root (ADR 0153); the enforcer on the quests reads only the shorter
ones. A member who signs before the upgrade keeps a 128-byte manager link and 160-byte delegations
after it. The app reads chains to vote, to count the voices published on the graph and to publish
them; the follow signs a delegation again when its delegate moves to a new delegation account.

## Decision

- **The app reads the enforcer before it signs,** with `readsDomainTree`, once for the manager
  link and once per save for the delegations and for the relays: a page open across the upgrade
  signs what the proxy reads at that moment. The builders sign the shorter layouts unless the
  caller says the enforcer reads the domain tree.
- **A chain may mix the layouts:** a 224-byte delegation below a 128-byte manager link, a 160-byte
  relay below a 224-byte delegation. The chain checks accept 128 or 224 bytes at the root and 160
  or 224 below it, whatever the enforcer. On the enforcer on the quests a 224-byte link reverts
  `InvalidTermsLength` at the vote's simulation, and the app signs none there.
- **The chain checks refuse a snapshot root other than zero:** the app gives no proofs, so a vote
  under one would revert (ADR 0151). They accept every depth the enforcer accepts, up to
  `MAX_PATH_HOPS`; a depth that does not reach the session is the enforcer's refusal
  (`SessionTooDeep`), which the vote's simulation shows.
- **224-byte terms read as the shorter layout that holds their other fields:** a manager link when
  they name a manager and no delegate link, linked terms otherwise. Every reader of these kinds
  works on both layouts unchanged.
- **The follow keeps a link's layout:** a 160-byte delegation is signed again in 160 bytes, a
  224-byte one at its own depth, and only when that depth and its snapshot root are the ones the
  app signs, so the new delegation says exactly what the old one said.

## Alternatives considered

- **A flag in the manifest:** the app would need a release at the moment of the upgrade, which ADR
  0157 avoided for the args.
- **Checks that refuse the 224-byte terms on the enforcer on the quests:** one more read of the
  chain in every check, for links the app never signs there.
- **The follow signs in the enforcer's current layout:** it would change the reach a member signed,
  without asking.
- **Checks that pin ADR 0159's depths:** they would refuse links the enforcer accepts, such as the
  ones the depth control will sign.

## Consequences

- A member who signed before the upgrade signs nothing again; the next delegation or relay is
  signed in 224 bytes.
- The app does not count a delegation another client signed with a snapshot root.
- The tests' fake network answers `IS_DOMAIN_OF_ID()` when a test sets `net.domainTree`.
