# 0169 — The record holds the redeemer and the vote its link checked

**Status:** Proposed (Claude, 2026-12-24): the lead developer decides
**Date:** 2026-12-24
**Amends:** 0167 (a delegated link records its delegator)
**Follows:** 0167, finding H-1 of the reviewer's pass of the fixes of G-1 to G-5, I-1 and
`is domain of` (`contracts/SECURITY_REVIEW.md`)
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`checkedLink`, `_useDelegation`,
`_consumeCheckedLink`, `_checkedVote`), `contracts/test/fork/DelegationManager.fork.t.sol`,
`contracts/test/mocks/NestingEnforcerMock.sol`

## Context

ADR 0167 has each delegated link record its delegator, `checkedLink[DelegationManager][delegator]
= true`, and the manager link, redeemed by a delegate, consume the record of its delegation
account. A record lives from its link's `beforeHook` to that link's `afterHook`, after the chain's
execution.

The framework's `redeemDelegations` takes no reentrancy guard, and each caveat hook is an external
call. A hook that runs while a record lives can redeem a second chain whose manager link names the
same delegation account, and that chain spends the record (finding H-1, low). A bare delegation of
the account, I-1's premise, then votes in the owner's name on entries its holder picks, once per
use of the outer chain, and no link flags it.

## Decision

- **The record is the hash of the redeemer and the execution** its link checked:
  `keccak256(abi.encodePacked(_redeemer, _executionCalldata))`, a `bytes32` in place of the
  `bool`. Every hook of one chain receives the same redeemer and execution.
- **The manager link, redeemed by a delegate, requires the record** of its delegation account to
  equal the hash of its own redeemer and execution, deletes it, and otherwise reverts
  `DelegationWithoutEnforcer`.
- **A private helper reads the hash from `beforeHook`'s calldata:** passing it as an argument
  takes more stack than `via_ir = false` gives.

## Alternatives considered

- **Accept the residual in a new ADR,** the reviewer's other option: ADR 0167's consequence, "a
  delegation the delegation account signs without the enforcer casts no delegated vote", would
  stay false for a chain redeemed inside another.
- **The execution alone,** the reviewer's fix: a nested chain casting another vote, for another
  wallet, quest, entry or amount, finds no record. A byte-identical vote still passes where the
  outer chain holds two enforced links of the same account, as when a voice comes back to its
  owner's delegation account and goes on (max to saulo, back to max, then to z): a hook on saulo's
  relay repeats z's vote through max's manager link, unflagged
  (`test_Fork_RevertWhen_AChainRedeemedInsideACycleRepeatsItsVote` fails with the execution
  alone).
- **A reentrancy guard in the enforcer:** a hook sees one link, not the chain, so it cannot tell
  the first link of a redemption from a nested one; solc 0.8.23 has no transient storage.

## Consequences

- A chain redeemed from a hook has the hook's contract, or whoever it calls, as its redeemer, so
  it finds no record of the outer chain's. Only the outer chain's redeemer itself could redeem
  it, which takes that redeemer's own signature or code; the nested vote could then only repeat
  the very vote an enforced link of the account checked in the outer chain. The app names only
  delegation accounts as delegates and signs no caveat but the enforcer and the timestamp.
- The member's value type changes at offset 14, the slot and its size unchanged.
  `storage-layout/QuestVoteEnforcerStorage.json` is regenerated, which is possible while no proxy
  runs v3.
- The deployment costs 9,490 more gas and the runtime grows by 44 bytes, to 18,464: each enforced
  link hashes its redeemer and execution once, and the manager link once more.
- Slither reports one more informational `assembly` result, for `_checkedVote`.
