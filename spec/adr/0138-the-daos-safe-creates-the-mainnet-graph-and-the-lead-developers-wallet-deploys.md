# 0138 — The DAO's Safe creates the mainnet graph, and the lead developer's wallet deploys through the browser

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Supersedes:** 0137 (one launch wallet, in an encrypted keystore)
**Follows:** 0126 (the Foundry script deploys), 0127 (the graph script), 0131 (the Safe, one
signature of three), 0136 (the ids pinned)
**Details:** `forge script --browser` (Foundry 1.7.1); the DAO's Safe
`0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658` read on 1155 on 2026-12-22 (threshold 1, the three
signers of ADR 0131, nonce 0); the deterministic deployment proxy
`0x4e59b44847b379578588920cA78FbF26c0B4956C` (forge-std's `CREATE2_FACTORY`) read on 1155 and
13579 on 2026-12-22

## Context

ADR 0137 has the lead developer create and fund one launch wallet per network, in a Foundry
keystore, for the graph script and the deploy script. Two facts make those wallets unnecessary.
The Safe takes one signature of three (ADR 0131), so any of its signers signs alone. Foundry 1.7.1
signs a script's transactions in a browser wallet (`--browser`), so the key never leaves the
wallet. And nothing in the enforcer is bound to the account that deploys it: `initialize`
receives the Safe, the Timelock and the admins as arguments.

## Decision

- **On 1155 the DAO's Safe creates the graph**, with the lead developer's signature alone. The
  graph script prints the ordered calls (to, value, data) for the batch in Den's interface, and
  writes them in the Safe Transaction Builder's JSON format. Before the signature, it runs the same
  calls from the Safe's address on a local fork of 1155 and checks that every id it expects is
  created. The Safe first receives the creation costs, which the script reads on chain.
- **The lead developer's own wallet deploys, through the browser**:
  `forge script --browser --broadcast`. The wallet signs the implementation, the Timelock and the
  proxy; the script's checks (the chain, the Safe, its signers and modules, the pinned ids) run
  before anything is broadcast. The wallet holds no role once the enforcer is deployed.
- **No launch wallet and no keystore.** The deploy script reads no key from the environment; its
  tests deploy as a test address.

## Alternatives considered

- **One launch wallet per network, in a keystore (ADR 0137)**: two keys to create, fund and then
  forget, for writes that leave no role behind.
- **The Safe also deploys, through the deterministic deployment proxy**: the proxy exists on both
  networks, the addresses would be known before the batch, and the DAO's Safe would send the
  deployment. But the deploy script and its fork suite would be rewritten to print calls instead
  of broadcasting, the script's checks would run before the batch instead of at broadcast, and
  the bytecode of three contracts would be pasted into Den's interface. It stays open for a
  later deployment.
- **A test wallet on mainnet**: its mnemonic is shared by ten test wallets that agents sign with
  every day, and Foundry cannot sign with OWS unless the key is exported.
- **The lead developer's wallet also creates the mainnet graph**: the DAO's tree would carry a
  personal address as its creator.

## Consequences

- The graph script gains a Safe mode: the calls, the Transaction Builder file, and the run on a
  fork as the Safe. Its OWS mode stays for testnet runs.
- The deploy script's `run()` broadcasts as the sender the command line connects
  (`--browser`), and no longer reads `DEPLOYER_PRIVATE_KEY`; `.env.example` drops it.
- The Safe's history holds the graph's creation. The explorer shows the lead developer's wallet
  as the creator of the implementation, the Timelock and the proxy.
- Each mainnet write is still confirmed in the session before it is signed.
- The launch has no testnet rehearsal (ADR 0139): forks of 1155, the graph by the Safe, the
  mainnet ids pinned, the deployment, then mainnet step by step.
