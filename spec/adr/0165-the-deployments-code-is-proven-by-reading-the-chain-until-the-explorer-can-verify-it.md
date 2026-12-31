# 0165 — The deployment's code is proven by reading the chain until the explorer can verify it

**Status:** Proposed (user, 2026-12-23): settled with Jeremie before the deployment, who may bring a
way to verify through Sourcify
**Date:** 2026-12-23
**Follows:** 0126 (only the Foundry script deploys the enforcer), 0163 (`MainnetLaunch.fork.t.sol`
runs against the deployed contracts)
**Details:** `contracts/test/fork/MainnetLaunch.fork.t.sol` (`LAUNCH_ENFORCER`, `LAUNCH_DEPLOYER`,
`LAUNCH_DEPLOY_BLOCK`);
`spec/plan/dao-delegation-domain.md`, step 4 (the explorer)

## Context

The repository's security rules ask that every deployment be verified on the explorer, and the
verification confirmed through the explorer's API. Intuition's explorers,
`explorer.intuition.systems` and `testnet.explorer.intuition.systems`, now run Caldera's edge
explorer, which verifies only through Sourcify: its API submits "a verification to Sourcify", and
its page reads "Publish source code via Sourcify". Sourcify supports neither 1155 nor 13579 (its
list of 477 chains, read on 2026-12-23).

On 2026-12-23, `forge verify-contract` on the v2 implementation got the explorer's answer:
"Sourcify doesn't support chain 1155 yet. Ask Sourcify to add it, or point this chain at a
self-hosted Sourcify server." The `--verify` of the v2 deployment had failed the same way. Neither
explorer lists a verified contract, the MultiVault included, and the testnet enforcer
`0xEF4b…28C6`, verified on the former Blockscout explorer on 2026-12-08, now shows as unverified.
The chain registry names no other explorer for 1155, and Routescan does not support it.

## Decision

- **The deployment does not wait for the explorer.**
- **The code and the powers are proven by reading the chain.** `MainnetLaunch.fork.t.sol`, with
  `LAUNCH_ENFORCER`, `LAUNCH_DEPLOYER` and `LAUNCH_DEPLOY_BLOCK`:
  - compares the code at the three addresses with the build of the deployed commit (the
    implementation's `__self` patched) and with OpenZeppelin's;
  - compares the settings with the deploy script's pins;
  - ties the three addresses to the deploying wallet's nonces, in the script's order;
  - reads the Timelock's and the proxy's logs since the deployment, so that the Safe alone holds a
    role or the admin flag, since neither list can be read on chain (finding G-1).

  It runs from the commit the manifest records, on a fork taken after the deployment and before
  the Safe uses the new Timelock.
- **The verification is sent to the explorer as soon as it accepts it,** from the deployed commit,
  with `forge verify-contract` as the DAO domain plan's step 4 has it, for v3 and for v2's three
  contracts.
- **The lead developer asks Intuition** to point its explorers at a Sourcify server that supports
  1155 and 13579, or Sourcify to add the two chains.

## Alternatives

- **Wait for the explorer:** the quests open on 2026-12-28, and the fix is not in the DAO's hands.
- **Another explorer:** none supports 1155.

## Consequences

- Until the explorer verifies, members see no source on the explorer. The proof is the suite,
  which needs Foundry and an RPC that serves the fork's block.
- The security rules' deployment line holds again once the explorer verifies; until then, the
  suite's code check stands in for it on both networks.
