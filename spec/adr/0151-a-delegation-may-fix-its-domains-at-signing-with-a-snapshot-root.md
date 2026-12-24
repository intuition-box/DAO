# 0151 — A delegation may fix its domains at signing with a snapshot root

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Follows:** 0150 (every domain votes by the quests' rules, on a tree read from the graph)
**Details:** `spec/plan/graph-domains.md`; the Mission 11 brief, whose acceptance criteria name a
snapshot of the graph that prevents its manipulation, proven by the tests

## Context

On the live tree of ADR 0150, a domain the Safe adds is covered at once by every delegation above
it, within its depth. The Mission 11 brief also asks for a snapshot: the graph captured when the
delegation is signed and checked when it is redeemed, so that an edge added later cannot widen
it. Under ADR 0150 an outsider's edge already counts for nothing, since only an admin's links
shape the tree. A snapshot also holds against an admin who attaches a domain after the signature.

## Decision

- **A new link's terms carry `snapshotRoot`.** Zero, the app's default, means the live tree of
  ADR 0150.
- **A non-zero root fixes the delegation's domains.** It is the Merkle root of the links under the
  delegation's domain, within its depth, that a listed admin held when the link was signed. Each
  hop of the redeemer's path must then also be a leaf under that root, proven in the args, besides
  the live checks. A link added after the signature counts for nothing in that delegation, and a
  link no admin holds any more stops counting, as on the live tree.
- **A leaf is a link's triple id, hashed twice** (OpenZeppelin `MerkleProof`), so that an inner
  node cannot pass for a leaf.
- **The app builds the tree from the indexer at signing** and keeps its leaves with the
  delegation, to give the proofs at each vote.
- **The tests prove it:** a link added after the signature is refused under a snapshot and
  accepted on the live tree.

## Alternatives considered

- **No snapshot:** the brief names it in its acceptance criteria.
- **A snapshot on every delegation, with no live tree:** every new domain would mean signing
  every delegation again, against ADR 0150.
- **The subtree recomputed on chain:** the MultiVault cannot list a node's children, so a proof
  is the only way.
- **A plain hash of the whole subtree:** the redeemer would send the whole subtree at each vote,
  where a Merkle proof sends the hops of one path.

## Consequences

- New terms grow by two words, `maxDepth` (ADR 0150) and `snapshotRoot`.
- A delegation signed with a snapshot needs its leaves at each vote. If the app loses them, the
  delegate cannot vote under it until it is signed again.
- Each hop of a snapshot path costs one Merkle proof in gas.
