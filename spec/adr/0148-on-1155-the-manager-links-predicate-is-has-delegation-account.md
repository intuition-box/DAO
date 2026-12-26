# 0148 — On 1155 the manager link's predicate is `has delegation account`

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Amends:** 0053 (the predicate's label, on 1155)
**Follows:** 0098 (the delegation manager is renamed "delegation account")
**Details:** `ACCOUNT_PREDICATE_LABELS` in `packages/core/src/delegation/quest-vote-enforcer.ts`,
the pinned Thing in `packages/core/src/delegation/enforcer-graph.ts`

## Context

ADR 0053 publishes a wallet's manager link as `(wallet, has delegation manager, signed manager
link)`. ADR 0098 renamed the account "delegation account" across the repository but kept that
predicate: on 13579 it was an atom already on chain, with links published under it. It noted that
a predicate `has delegation account` would need a new atom and every link published again. The
glossary lists "delegation manager" among the words to avoid.

On 1155 neither the atom nor any link exists yet. The Safe's first batch, about to be signed on
2026-12-23, was to create `has delegation manager` there, and an atom cannot be renamed or removed
once created.

## Decision

- **On 1155 the predicate is `has delegation account`.** It is pinned as a Thing with the
  description "Links a wallet to its signed manager link, which names its Quest delegation
  account." The graph script pins and creates it in the Safe's first batch, and the manifest script
  finds it by that label.
- **13579 keeps `has delegation manager`** (`0xbc43dff9e1f9a03ac5a2d97fe35794c6178ccc68e240f11645b24a71ba507a87`),
  which its manifest names and its published links use.
- **The manifest's field keeps its name, `hasDelegationManagerId`.** It is internal, and goes with
  the manager link's own name, which ADR 0098 left for later.

The lead developer chose the label on 2026-12-23: "has delegation account", over "has delegation
wallet", which they proposed first.

## Alternatives considered

- **`has delegation manager` on 1155 too**: the same atom as on 13579, with a word the glossary
  avoids, made permanent on mainnet.
- **`has delegation wallet`**: in the glossary a wallet is the person's own address, and "wallet"
  is avoided for the project's accounts ("smart wallet", "agent wallet"). The claim would read as a
  second wallet of the person, where it names a multisig account.

## Consequences

- The two chains no longer share this predicate's atom. `has voting account` keeps 13579's content
  and so the same id on 1155.
- The Safe's graph batch changes in its first call only, and its Safe transaction hash changes with
  it. The new batch is simulated again on a fork of 1155 before the signature.
- The code, its tests and the docs name the predicate `has delegation account`. The testnet's own
  records (its manifest, its deployment table, ADR 0053's title) keep `has delegation manager`.
