# 0130 — The manager link carries three of the framework's caveats

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Supersedes in part:** 0012 (no `AllowedTargets`, `AllowedMethods` or `ValueLte`: the enforcer
is the one place each check lives)
**Amends:** 0033 (the manager link's caveats)
**Details:** `packages/core/src/delegation/manager-link.ts` (`buildManagerLink`),
`packages/core/src/delegation/chain-verification.ts`, `apps/web/src/delegation/publisher.server.ts`,
`contracts/test/fork/DelegationManager.fork.t.sol`, `contracts/SECURITY_REVIEW.md`, ADRs 0039,
0102, 0110

## Context

ADR 0012 put `QuestVoteEnforcer` alone on every link, as the one place each check lives, when
the enforcer could not change. Since ADR 0110 it is upgradeable: the Timelock that the DAO's Safe
controls can replace its code after 7 days. A version that lets every hook pass would let every
chain under a live manager link run any call as the voting account: send its whole balance to a
delegate, or call the account itself and change its signers. The Trail of Bits pass of
2026-12-22 (M-2) showed it on a fork of 13579: after such an upgrade, a delegation signed before
it moved the owner's whole budget to the delegate's wallet. Members' only defense was to watch
the Timelock and revoke within the 7 days.

## Decision

The manager link carries, after `QuestVoteEnforcer`, three caveats of the Delegation Framework
v1.3.0 at their canonical addresses. No upgrade of the enforcer can change them:

| Order | Enforcer | Address | Terms |
|---|---|---|---|
| 2 | `AllowedTargetsEnforcer` | `0x7F20f61b1f09b08D970938F6fa563634d65c4EeB` | the MultiVault's address, 20 bytes |
| 3 | `AllowedMethodsEnforcer` | `0x2c21fD0Cb9DC8445CB3fb0DC5E7Bb0Aca01842B5` | `deposit` `0x2fb1d270`, then `depositBatch` `0xdea9423a` |
| 4 | `AllowedCalldataEnforcer` | `0xc2b0d624c1c4319760C96503BA27C347F3260f55` | start 4 as a 32-byte word, then the wallet as a 32-byte word |

- The fourth caveat pins the first argument of both methods, the receiver, to the owner's wallet.
- These are the addresses the core reads from the Smart Accounts Kit's canonical environment
  (`FRAMEWORK.enforcers`). On 2026-12-22, `cast code` at each address returned the same code
  hash on 13579 (`https://testnet.rpc.intuition.systems/http`) and 1155
  (`https://rpc.intuition.systems/http`). The terms follow each enforcer's `getTermsInfo` in
  the vendored v1.3.0 source.
- Their args are empty. The redeemer's args go to `QuestVoteEnforcer` only.
- Delegations and relays keep their caveats (ADR 0012). Every chain ends at a manager link, and
  the framework runs every caveat of every link on the execution, so the three bound every vote.
- The app and chain verification accept a manager link only with these four caveats, in this
  order and with these terms.

## Alternatives considered

- **The enforcer alone, as ADR 0012 has it**: the Timelock's 7 days would stay the members'
  only protection against a hostile version.
- **The three caveats on every delegation and relay too**: the manager link already bounds every
  chain; more terms to sign and verify for nothing more.
- **Also bound the curve, the terms or the value with stock caveats**: `depositBatch` keeps its
  curve ids and terms in arrays that no fixed offset reaches, and a value bound per execution
  would cap the owner's own votes, which ADR 0033 leaves uncapped.
- **An immutable enforcer of our own beside the proxy**: a second custom enforcer to write and
  audit, where audited stock ones are already deployed on both networks.

## Consequences

- No version of the enforcer can move TRUST out of a voting account, or have it call anything but
  the MultiVault's `deposit` and `depositBatch` for the owner's wallet.
- A hostile version could still let a delegate deposit the owner's budget for the owner on other
  quests, entries, curves or amounts. Watching the Timelock stays the members' defense against
  that.
- The manager link's hash changes, and with it every delegate link that names it (ADR 0039).
  Members sign new manager links for v2 anyway, since the enforcer's address is in their terms.
- Each vote runs three more hooks, all of them view checks.
- The core builds and verifies the manager link with four caveats, and the fork suites build it
  the same way.
- The agent's ceilings (ADR 0102) already pin the MultiVault, the methods and the receiver;
  nothing changes for them.
