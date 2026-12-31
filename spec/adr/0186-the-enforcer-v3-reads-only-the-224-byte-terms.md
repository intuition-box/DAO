# 0186. The enforcer v3 reads only the 224-byte terms

**Status:** Accepted (user, 2026-12-29)
**Date:** 2026-12-29
**Supersedes:** 0156 (a link signed for v2 reaches 5 levels below its domain)
**Supersedes in part:** 0153 (a link signed before the upgrade reads as depth 5), 0163 (the v3
contract does not change and still reads the shorter terms), 0168 (the contract keeps decoding the
shorter terms)
**Follows:** 0163 (v3 on a new proxy), 0168 (the app signs only the 224-byte terms)
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`Terms`, `getTermsInfo`,
`TREE_TERMS_LENGTH`), `contracts/test/QuestVoteEnforcer.t.sol` ("Decoding")

## Context

The enforcer v3 decodes four lengths of terms: the 224 bytes of `abi.encode(Terms)`, and the 96,
128 and 160 bytes signed for the enforcer v2, which it reads at depth 5 with no snapshot root
(ADR 0153). ADR 0163 kept that reading when it put v3 on a new proxy: removing it meant a contract
change and a new review in the week of the launch, for code that cost nothing there.

No member holds a link in the shorter terms for v3. A delegation names its enforcer's address, and
the new proxy is not deployed yet. The app signs only the 224-byte terms (ADR 0168). The contract
changes again before its deployment, for the reviewers' findings, so the review before the
deployment covers this change too. The user wants no backward compatibility in v3.

## Decision

- **`getTermsInfo` reads only the 224-byte terms.** Every other length reverts
  `InvalidTermsLength`, the 96, 128 and 160 bytes included.
- **Every link signs its depth.** The contract has no default depth: `DEFAULT_MAX_DEPTH` goes,
  with `TERMS_LENGTH`, `MANAGER_TERMS_LENGTH` and `LINKED_TERMS_LENGTH`.
- **A manager link is the 224-byte terms with a manager,** as it already was in that length.
  Terms with no manager are a delegation or a relay. The 128-byte layout's check that a manager
  link names a manager goes with that layout.
- **The storage does not change.** The four constants live in the code, not in the proxy's
  storage.

## Alternatives considered

- **Keep the shorter terms (ADR 0163):** code, tests and review surface for signatures nobody made
  for the new proxy, and a default depth no member chose.
- **Remove them at the proxy's first upgrade:** an upgrade of a live proxy, after members signed,
  for what costs one change before the deployment.

## Consequences

- A link in the shorter terms, whoever signed it, reverts `InvalidTermsLength` at the vote's
  simulation.
- The contract's ABI loses the four constants. The app's ABI lists three of them and no code reads
  them, so they go from it too.
- ADR 0156's case, a v2 link widened by a session filed under a quest, cannot arise on v3.
- The member's choice of depth (ADR 0153) and the depths the app signs (ADR 0159) do not change.
