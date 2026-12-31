# 0167 — A delegated vote through the manager link needs the enforcer on the link below it

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Amends:** 0033 (the manager link sets no flag)
**Follows:** 0105 (the agent signer), 0129 (every redeemer but the delegation account is a
delegate), 0163 (v3 on a new proxy)
**Proposed by:** chenyiheng162-byte, for finding I-1 of issue #101
(https://github.com/intuition-box/DAO/pull/100#issuecomment-8006744474)
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`checkedLink`, `DelegationWithoutEnforcer`,
`afterHook`)

## Context

The manager link sets no flag, so "once per quest" rests on the enforcer that each delegation
signed by the delegation account carries (finding I-1). A delegation that account signs without
the enforcer, under the manager link, votes again and again on one quest. The app always adds the
enforcer, but the agent signer (ADR 0105) signs delegations outside the app, and so would a
stolen browser key.

The manager link's hook sees its own delegation hash, not the hash of the link below it, so a flag
the manager link writes alone cannot be keyed by delegation.

## Decision

The DelegationManager runs a chain's `beforeHook`s from the leaf to the root, then the execution,
then the `afterHook`s from the root to the leaf (framework v1.3.0).

- **A delegated link records its delegator** once its checks pass, beside its use flag:
  `checkedLink[DelegationManager][delegator]`.
- **The manager link, when a delegate redeems it** (ADR 0129), requires the record of its
  delegation account, `terms.manager`, deletes it, and otherwise reverts
  `DelegationWithoutEnforcer(delegationAccount)`. An own vote needs no record.
- **`afterHook` deletes the record of its own delegator,** under the DelegationManager that calls
  it, so no record outlives its redemption.
- **The record lives in storage,** appended at offset 14 of the namespace: solc 0.8.23 has no
  transient storage.

## Alternatives considered

- **A flag on the manager link, keyed by quest:** one delegate per owner and quest, against the
  delegation model.
- **A flag keyed by redeemer:** still one vote for each redeemer.
- **Leave I-1 open until after the launch** (the reply of 2026-12-23 on #100): v3 is re-reviewed
  before its deployment, so the fix lands now.

## Consequences

- A delegation the delegation account signs without the enforcer casts no delegated vote. A relay
  further down the chain may still omit it: the enforced link above keeps the once-per-quest rule
  and the caps.
- Two chains in one redemption cannot share a record: the first manager link uses it up.
- The record is per account, not per delegation: where the delegation account signs two links of
  one chain, the deeper enforced link satisfies the manager link. That link is flagged once per
  quest, and only the account can sign it.
- Each delegated link writes and deletes one slot: `afterHook` costs at most 6,534 gas in the unit
  suites, and the manager link's check one slot read and one deletion.
- A record is written and deleted inside one redemption, so between transactions none exists. The
  manager link's check and `afterHook` emit no event, an exception to the rule that every state
  change emits one (`.claude/rules/security.md`): the write that sets a record comes with
  `DelegationUsed`. `afterHook` writes under `msg.sender` only.
