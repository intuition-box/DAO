# 0137 — One launch wallet, in an encrypted keystore, creates the graph and deploys the enforcer

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Follows:** 0126 (the Foundry script deploys), 0127 (the graph script), 0131-0133 (the Safe's
roles), 0136 (the ids pinned)
**Details:** Foundry's encrypted keystores (`cast wallet import`, `forge script --account`,
`cast mktx --account`); the secure workflow pass of 2026-12-22 (`contracts/audits/2026-12-22.md`),
which advised against a raw `DEPLOYER_PRIVATE_KEY` on mainnet

## Context

On mainnet two scripts write: the graph script creates the terms the enforcer reads (ADR 0127),
then the deploy script deploys the implementation, the Timelock and the proxy (ADR 0126). The
graph script signs with an OWS wallet; the deploy script reads a raw `DEPLOYER_PRIVATE_KEY` from
the environment.

## Decision

- **One wallet, made for the launch, signs every mainnet write of both scripts.** It holds no role
  once the enforcer is deployed: the Safe keeps the admin list, pauses and drives the Timelock
  (ADRs 0131-0133).
- **Its key lives only in a Foundry encrypted keystore** on the user's computer. The user creates
  it (`cast wallet import <name> --interactive`); nobody else sees the key.
- **The deploy script broadcasts as the sender `forge script --account <name>` names**, and no
  longer reads `DEPLOYER_PRIVATE_KEY`.
- **The graph script signs with the same keystore** through `cast mktx --account <name>` (signed,
  not broadcast), recovers the signer, compares it with the launch wallet's address, and only then
  sends, as it does with OWS today.
- **The rehearsal on 13579 runs both scripts the same way**, with a testnet launch wallet in its
  own keystore.

## Alternatives considered

- **A hardware wallet (`--ledger`)**: the key never leaves the device, but its USB link under WSL2
  needs usbipd.
- **The raw key in `contracts/.env`**: what the secure workflow pass advised against.
- **One wallet for the graph and another for the deployment**: two keys to guard for one launch.
- **A member's or the admin's own wallet**: a personal key would sign the launch.

## Consequences

- The deploy script changes: `run()` broadcasts as the `--account` sender, and its fork suite keeps
  a test key. `.env.example` drops `DEPLOYER_PRIVATE_KEY` and names the keystore account.
- The graph script gains a keystore signer beside OWS.
- The user creates both launch wallets and their keystores before the rehearsal, and funds them.
