# 0124 — The DAO's Safe on Intuition needs two signatures of three

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Follows:** 0110 (the upgradeable enforcer), 0119 (the deploy script hands the Timelock and the
pause to the Safe)
**Details:** `packages/core/src/treasury/safes.ts` (the DAO's Safes on Ethereum); the Safe v1.4.1
contracts on Intuition mainnet 1155 (singleton `0x41675C099F32341bf84BFc5382aF534df5C7461a`,
`SafeL2` `0x29fcB43b46531BcA003ddC8FCB67FFE91900C762`, proxy factory
`0x4e1DCf7AD4e460CfD30791CCC4F9c8a4f820ec67`, read on chain 2026-12-22)

## Context

ADR 0110 gives the enforcer's upgrades and its pause to the DAO's Safe: the Safe proposes and
executes through the 7-day Timelock, and pauses or unpauses at once. The DAO's two Safes are on
Ethereum: Operations needs 2 signatures of 4, Treasury 3 of 5 (read on chain 2026-12-22). The
enforcer lives on Intuition mainnet 1155, where the DAO has no Safe yet. The Safe v1.4.1
contracts are deployed there at their canonical addresses, and the deploy script requires code at
the Safe's address on 1155 (ADR 0119).

## Decision

- **A new Safe on Intuition mainnet 1155**, Safe v1.4.1 from its canonical contracts, with three
  signers and a threshold of 2.
- **It holds the two roles of ADR 0110 and nothing else**: the Timelock's proposer and executor,
  and the enforcer's pauser. It holds none of the DAO's funds.
- **The user names the three signers before the mainnet deployment.** The Safe is created then,
  with the user's confirmation in the session, as every mainnet write.

## Alternatives considered

- **Treasury's signers and threshold, 3 of 5**: one more lost key before the Safe is stuck, and
  one more signature to gather before a pause.
- **Operations' signers and threshold, 2 of 4**: as fast to pause, with one more signer to keep
  safe.
- **One wallet as proposer, executor and pauser**: one stolen key could stop the votes and queue
  an upgrade.

## Consequences

- A pause, or the proposal of an upgrade, needs 2 of the 3 signers. An upgrade still waits the
  Timelock's 7 days, visible to members (ADR 0110).
- Two stolen keys can stop the votes at once and queue an upgrade; members see the queued upgrade
  for 7 days and can revoke first.
- Two lost keys leave the Safe unable to pause, unpause or upgrade. The enforcer keeps its rules
  and votes keep working, unless the votes were paused: then they stay paused.
- Changing a signer is a transaction of the Safe itself, at 2 of 3. The Safe keeps its address,
  so the enforcer and the Timelock change nothing (ADR 0115).
- Testnet 13579 has no Safe contracts; the rehearsal there uses a test wallet (ADR 0119).
