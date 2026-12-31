# 0169 — The record holds the redeemer and the vote its link checked

**Status:** Accepted (user, 2026-12-29), as proposed by Claude on 2026-12-24
**Date:** 2026-12-24
**Amends:** 0167 (a delegated link records its delegator)
**Follows:** 0167, finding H-1 of the reviewer's pass of the fixes of G-1 to G-5, I-1 and
`is domain of`, and findings J-1 to J-3 of the reviewer's pass of the fixes of H-1 and H-3
(`contracts/SECURITY_REVIEW.md`)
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
- **A guard against nested redemptions,** which the reviewer's pass of this fix describes: the
  DelegationManager calls every caveat's `beforeAllHook` before the first `beforeHook` of a call,
  and every `afterAllHook` after the last `afterHook`. The enforcer could set a flag under its
  DelegationManager in `beforeHook`, clear it in `afterAllHook`, and refuse a `beforeAllHook` that
  arrives while it is set. That would close J-1 below, and refuse every redemption through the
  enforcer nested inside another, which the app never makes, at a storage write and its deletion
  per redemption, since solc 0.8.23 has no transient storage. It is left out for now: J-1 needs
  the owner's own keys outside the app, and those keys already spend the voting account's budget
  through delegations that carry the enforcer. The guard would also add one more state shared by
  the hooks of a call, on the path of every vote. A later upgrade can add it. If a later version
  limits one of the account's signers on chain, an agent signer for instance, J-1 would get
  around that limit, and the guard is reconsidered then.

## Consequences

- A chain redeemed from a hook has as its redeemer the hook's contract, or an account the hook
  makes redeem, so it finds no record of the outer chain's.
- One case remains (finding J-1, informational). The outer chain's redeemer itself redeems from
  the hook, through a root delegation of its own delegation account, with the same execution.
  Each such redemption spends the record, and the outer manager link needs a later write, so the
  case pays off only in a chain that passes the owner's delegation account twice. For example:
  max delegates to z, z relays the voice back to max with a hook, max relays it on to z, and
  max's account has also signed z's account a delegation with no caveat. One redemption by z then
  casts its vote twice on one quest from max's voting account, where the flags allow one.
  - The bound: on one quest, one vote per enforced link of the account in the redemption, each
    the vote that link checked for that redeemer, so within its caps, domain and window. The
    shares land on the owner's wallet, and a voice weighs 1 whatever the amounts, so a repeat
    adds TRUST, not weight. It is flagged nowhere and emits no `DelegationUsed`.
  - It takes at least four signatures the app never makes, whatever the chain's shape. The
    owner's delegation account signs two: a delegation with no caveat, and its own link of the
    cycle, which carries the hook or relays a chain that does, and which the app's chain checks
    refuse. The redeemer signs a root delegation of its own account, which lets the hook make it
    redeem. And the voice's way back to its owner's account takes a relay the app never signs:
    the relay plan never passes a voice to its owner or into its own chain (ADR 0017), and the
    app refuses a delegation of the owner that would close a loop.
  - In this case alone, ADR 0167's consequence that a delegation the account signs without the
    enforcer casts no delegated vote does not hold.
- The member's value type changes at offset 14, the slot and its size unchanged.
  `storage-layout/QuestVoteEnforcerStorage.json` is regenerated, which is possible while no proxy
  runs v3.
- The deployment costs 9,490 more gas, and the runtime grows by 44 bytes, to 18,208, 6,368 under
  EIP-170's limit: each enforced link hashes its redeemer and execution once, and the manager link
  once more.
- Slither reports one more informational `assembly` result, for `_checkedVote`.
