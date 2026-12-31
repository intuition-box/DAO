# 0110 — The enforcer is upgradeable, behind a Timelock the DAO's Safe controls

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Supersedes in part:** 0005 ("not upgradeable")
**Details:** `spec/brainstorm/enforcer-behind-a-proxy.md` (PR #60), the draft ADR and review in
PRs #82 and #83, `spec/plan/dao-delegation-domain.md`, `contracts/src/QuestVoteEnforcer.sol`

## Context

Every signed delegation names its enforcer by address. With a fixed enforcer (ADR 0005), each
change of rule is a new contract and every member signs every delegation again. The call of
2026-12-11 settled on one enforcer for the whole DAO, behind a proxy. PR #60 compared four
options; PR #82 (AmateurGenius) reviewed them and listed what an upgradeable version must
guarantee. Quest 1 runs on mainnet from 2026-12-21; its delegation window opens on 2026-12-24,
and nothing is deployed on mainnet yet.

## Decision

- **Option C.** `QuestVoteEnforcer` becomes a UUPS implementation behind an ERC-1967 proxy. The
  proxy's address is the one delegations name.
- **Who upgrades.** Only an OpenZeppelin `TimelockController` can upgrade. The DAO's Safe on
  Intuition proposes and executes through it. No single wallet can upgrade.
- **The delay is 7 days**, longer than a quest's delegation window, so a member who disagrees
  with a queued upgrade can revoke first.
- **The Safe can pause at once.** A pause takes effect without delay and stops every vote made
  through the enforcer. It changes no rule and moves no TRUST. A vote from the wallet directly
  never goes through the enforcer and keeps working. Unpausing is also the Safe's.
- **The admin list stays the owner's** (`Ownable2Step`, renounce disabled), as today. Changing it
  is not an upgrade.
- **The first version includes the DAO level** of `spec/plan/dao-delegation-domain.md`: a
  delegation's domain is the DAO, the quests collection or one quest.
- **Deployed before 2026-12-24** (user), after the same version passes on testnet 13579.

## Requirements on the code

- The settings move from immutables to an `initialize` run once by the proxy's deployment. The
  implementation's constructor disables initializers.
- Storage is namespaced (ERC-7201) and append-only. The use flags survive every upgrade.
- `_authorizeUpgrade` passes for the Timelock only. Tests show that an upgrade from anyone else
  reverts, that `initialize` cannot run twice on the proxy or the implementation, and that a
  delegation signed before an upgrade still votes after it.
- CI compares the storage layout between versions.

## Alternatives considered

- **B, fixed but configurable**: no upgrade trust, but any new rule redeploys and everyone
  re-signs.
- **A, ADR 0005 as it stands**: a re-sign round for every change.
- **D, upgrades by the owner's wallet with no delay**: one key could change what every signed
  delegation allows.
- **No pause**: a bug found after deployment would stay exploitable for the 7 days of the delay.

## Consequences

- Members trust the Safe's signers, within the delay. The app shows a queued upgrade on the
  delegations page.
- The DAO needs a Safe on Intuition mainnet. Safe v1.4.1 is deployed there (singleton
  `0x41675C099F32341bf84BFc5382aF534df5C7461a`, proxy factory
  `0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67`, checked on chain 2026-12-22). Its signers and
  threshold are decided before the mainnet deployment.
- Testnet 13579 has no Safe contracts. The testnet rehearsal uses a Timelock whose proposer is a
  test wallet.
- `SECURITY_REVIEW.md` gets an addendum for the proxy, the Timelock and the pause.
- `.claude/rules/solidity.md` ("not upgradeable") changes with this record.
