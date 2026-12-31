# 0129 — Every vote but the own vote follows the delegated rules

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Supersedes in part:** 0005 (check 4: when the redeemer is the wallet, nothing more is
checked), 0012 (the owner path is kept, unused)
**Details:** `contracts/src/QuestVoteEnforcer.sol` (`beforeHook`), `contracts/SECURITY_REVIEW.md`,
ADRs 0003, 0033, 0102

## Context

ADR 0005 gave the enforcer an owner path: when the redeemer is the owner's wallet, only the
receiver, the entries and the domain are checked. It served the self-delegation of ADR 0003,
through which the wallet voted. ADR 0012 retired the self-delegation and kept the path as unused
and harmless, noting that removing it is a contract change that needs a new review.

Two audit passes of 2026-12-22 flagged it before the enforcer is frozen for mainnet: the
maturity pass (Low) and the Trail of Bits pass (I-2). The path skips the curve, the cap, the
window and the use flag, and allows `redeem` and `redeemBatch`; only the wallet's deposit-only
approval of the voting account (ADR 0012) stops a redemption. Nothing in `apps/web` reaches it,
and the agent's ceilings (ADR 0102) do not carry the enforcer.

## Decision

- **No path for a redeemer that is the owner's wallet.** A vote is either the own vote (the
  delegation account that the manager link names redeems it, ADR 0033) or delegated: deposits
  only, the default curve, the cap, the window, once per delegation and quest (ADR 0005).
- With the own vote deposit-only as well, every vote through the enforcer is a deposit: a
  `redeem` or `redeemBatch` reverts `DelegateCannotRedeem` whoever redeems.

## Alternatives considered

- **Keep the path**: harmless while no self-delegation exists, but one more path for every audit,
  and a redemption path that only the vault's approval guards.
- **Keep it for deposits only**: a second exemption from the window and the cap that nobody uses.

## Consequences

- A chain that the wallet itself redeems meets every delegated check.
- The owner withdraws and moves votes from the wallet directly, as today (ADR 0012).
- The owner-path tests are replaced by tests of the delegated rules for that redeemer.
