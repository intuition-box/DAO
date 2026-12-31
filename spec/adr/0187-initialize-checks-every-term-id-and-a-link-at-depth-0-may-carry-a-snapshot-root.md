# 0187. `initialize` checks every term id, and a link at depth 0 may carry a snapshot root

**Status:** Accepted (user, 2026-12-29)
**Date:** 2026-12-29
**Extends:** 0112 (the DAO and the collection are created terms), 0166 (`is domain of` is a
created term)
**Follows:** 0151 and 0154 (the snapshot root), 0159 (the app signs no root), 0169 (the record),
and axionaut's review of pull request #110 (2026-12-26)
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`initialize`, `Terms`, `beforeHook`,
`_checkedVote`), `contracts/test/QuestVoteEnforcer.t.sol` ("Initialize", "The snapshot root", "The
manager link"), `contracts/test/fork/MainnetLaunch.fork.t.sol` ("A vote's gas"),
`contracts/SECURITY_REVIEW.md`

## Context

A review of the enforcer v3 raised four points before its deployment.

1. **`initialize` checks three of its seven term ids.** It refuses a zero id for all seven, and an
   id nobody created for the DAO, the collection and `is domain of` (ADRs 0112, 0166). `best of`,
   `is subdomain of`, `starts_on` and `ends_on` pass with any non-zero id. The deploy script reads
   all seven as atoms before it deploys, so the launch is covered. A deployment that does not go
   through the script is not, and a setting changes only by an upgrade.
2. **`_checkedVote` reads `beforeHook`'s calldata at fixed positions** (ADR 0169): the execution's
   offset in the fourth head word and the redeemer in the seventh. A change of `beforeHook`'s
   parameters, or a call of the helper from another function, still compiles, and the record then
   hashes other words.
3. **A snapshot root signed with a depth of 0 covers no hop.** The root fixes the hops below the
   link's domain (ADRs 0151, 0154). A link at depth 0 votes in its own domain only, where there is
   none.
4. **Each link of a chain walks the whole path,** four reads of the vault per hop and up to eight
   hops. The app gives a vote's call 500,000 gas and 1,000,000 per chain, set when a path had no
   hop.

## Decision

- **`initialize` reverts `TermNotCreated` for any of its seven term ids that is not a created
  term,** the four predicates included.
- **A snapshot root stays allowed at every depth, 0 included.** The NatSpec of `Terms` says that no
  hop is proven under the root on a vote in the link's own domain.
- **`beforeHook`'s NatSpec warns whoever upgrades it** about the two positions, and a fuzz test
  pins the record to `keccak256(abi.encodePacked(redeemer, execution))`.
- **The gas of the deepest vote is measured on a fork of 1155** and recorded in
  `contracts/SECURITY_REVIEW.md`. Two tests of the launch suite keep the measure: they fail if a
  vote of up to three links, on a quest or on a path of eight hops, needs more call gas than the
  app gives it.

## Alternatives considered

- **Check `isAtom` in `initialize`, as the deploy script does:** stricter for the predicates, but
  the DAO is a triple, so `initialize` would hold two kinds of check. ADRs 0112 and 0166 chose
  `isTermCreated`; the script keeps the stricter reading for the launch.
- **Write the seven checks out in `initialize`:** the same behavior with 780 more bytes of
  runtime (18,311) and a cyclomatic complexity of 13, which Slither reports. One private helper,
  `_requireCreated`, holds the check instead.
- **Refuse a root at depth 0 in `getTermsInfo`:** one more revert path on every hook, against a
  combination that changes nothing. Such a link votes exactly as the same link with no root: every
  hop above its domain still counts on the live tree. The app signs no root (ADR 0159).
- **Pass the redeemer and the execution to the helper as arguments:** more stack than
  `via_ir = false` gives (ADR 0169).

## Consequences

- A deployment with a predicate nobody created fails at `initialize`, in a test or by hand. The
  unit suites create the seven terms on their mock vault.
- The runtime is 17,531 bytes, 154 fewer than before this decision although `initialize` checks
  four more ids, and 7,045 under the limit of EIP-170. Slither reports the same 47 results as
  before.
- A vote in the link's own domain that carries a proof reverts `ProofsMismatch`, with or without a
  depth of 0, as before.
- Measured on a fork of 1155, each call its own transaction, one entry per vote: the deepest
  relayed vote, eight hops through three links, needs 1,180,663 gas for its call, of the 1,500,000
  the app gives; two such voices in one user operation need 2,107,421 of 2,500,000. On a quest, two
  hops deep, they need 938,476 and 1,670,898.
- The measure covers one entry and chains of at most three links. Past that the app's limit
  falls short, as chenyiheng162-byte's review of pull request #111 measured on a quest
  (2026-12-25): the third link alone costs 192,383 gas there and 255,859 on the deepest path, and
  each entry past the first costs more. The app's limit must count the links and the entries; that
  change is the app's, on #111.
