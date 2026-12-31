# 0119 — The deploy script hands the Timelock and the pause to the Safe

**Status:** Proposed (Claude, 2026-12-22)
**Date:** 2026-12-22
**Details:** `contracts/script/DeployQuestVoteEnforcer.s.sol`, `contracts/.env.example`,
`contracts/test/fork/DeployQuestVoteEnforcer.fork.t.sol`, ADR 0110

## Context

ADR 0110 puts the enforcer behind an ERC-1967 proxy, upgraded only through a 7-day OpenZeppelin
`TimelockController` that the DAO's Safe proposes and executes through, and lets the Safe pause.
Testnet 13579 has no Safe, so the rehearsal there uses a test wallet. The script reads every value
from the environment and checks what it can on chain before anything is sent.

## Decision

- **Three transactions**: the implementation, then the Timelock, then the proxy, whose
  deployment runs `initialize`, so nobody can initialize the proxy before the DAO does. Forge
  simulates all three before broadcasting: a failed guard or a revert in `initialize` stops the
  script with nothing sent.
- **One variable for the Safe**, `SAFE_ADDRESS`: the Timelock's only proposer (which
  OpenZeppelin also makes its canceller) and only executor, and the enforcer's pauser.
- **The Timelock administers itself**: its admin is `address(0)`, so only an operation through its
  own delay can grant a role or change the delay, and the deploying key keeps no role.
- **The delay is a constant**, `UPGRADE_DELAY = 7 days` on every chain, like the window offsets.
- **The owner is unchanged**: `ENFORCER_OWNER_ADDRESS` keeps the admin list (ADR 0005).
- **New guards**: `DAO_TERM_ID` must be a created triple (vault type 1, not an atom or a
  counter-triple). On mainnet 1155 the Safe must hold code, must not be a wallet upgraded with
  EIP-7702 (its code the 23-byte delegation designator, whatever the delegate answers, since the
  wallet's own key still signs alone), and must answer `getThreshold()` with at least
  `MIN_SAFE_THRESHOLD = 2`, so that no single wallet pauses or upgrades (ADR 0110). The
  guards of ADR 0008 stay: the chain id, code at the MultiVault, and four created atoms.
- **The log** prints the proxy, the implementation, the Timelock, the delay, the Safe, on
  mainnet its threshold and signers, the pauser, the DAO id, the MultiVault, the owner and the
  admins.

## Alternatives considered

- **A separate `PAUSER_ADDRESS`**: ADR 0110 gives both roles to the Safe; one variable cannot
  drift from the other.
- **The delay as a variable**: a typo could shorten it on mainnet.
- **The deployer as the Timelock's admin, renounced afterwards**: one more step that can be
  forgotten, and a window in which one key administers the Timelock.
- **Anyone may execute a ready operation** (an open executor role): the Safe would no longer
  choose when a ready upgrade lands; the Safe can still cancel before that either way.
- **Require code at the Safe on every chain**: testnet has no Safe contracts (ADR 0110).
- **Code at the Safe as the only mainnet check**: a wallet upgraded with EIP-7702 has code
  (ADR 0106), so one key pasted as `SAFE_ADDRESS` would pass.
- **Check the Safe's singleton or its version**: it ties the script to one Safe release, and the
  threshold is what ADR 0110's "no single wallet" needs.

## Consequences

- `.env.example` lists `DAO_TERM_ID` and `SAFE_ADDRESS`.
- The testnet rehearsal needs a `(DAO, of, intuition.box)` triple on 13579 first.
- `packages/core/scripts/setup-mainnet.ts` and `packages/core/src/delegation/delegation.fork.test.ts`
  deployed the enforcer from its artifact with the old constructor. The first no longer deploys it
  (ADR 0127), and the second is removed (finding F-3).
