# 0161 — The launch on v3 is tested on 1155 step by step

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Supersedes in part:** `spec/plan/graph-domains.md`, "Testnet and mainnet", step 1 (a deployment
and an upgrade on 13579 first)
**Follows:** 0139 (the v2 launch is tested on mainnet step by step), 0158 (the quests open on v3)
**Details:** `CLAUDE.md`, "Checks before pushing" (a change to a vote flow runs on 13579 first);
`contracts/test/fork/UpgradeToDomainTree.fork.t.sol`

## Context

The plan deploys v3 on 13579 and upgrades it there first, and the repository's rule runs a change
to a vote flow on 13579 first. The 13579 enforcer is the deployment from before the proxy, which
cannot be upgraded. None of the admins' quests has an open window there, and the testnet has no
use once the quests open. Every member signs on 1155 for the first time either way (ADR 0158).
The own vote with the args of ADR 0157 passed live on 13579 on 2026-12-23
(`0x971dfda0328b40e522310bf6b942a7258d339e68e5657dadce32987799cf7c58`).

## Decision

- **No v3 on 13579.** The fork suite of 1155 rehearses the upgrade.
- **On 1155, step by step, each write signed by the lead developer:**
  - after the upgrade and before the opening, a live own vote through a manager link with the
    224-byte terms;
  - before the opening, a delegated vote simulated on the live proxy: outside the window it stops
    at the window check, after the terms, the entries and the path passed;
  - in the first quest's window, a delegated vote and a carrier's vote, live.

## Alternatives considered

- **v3 on 13579 first:** a new proxy there, and a window that only an admin can open, on a
  testnet that stops at the opening.

## Consequences

- A defect in the delegated votes would show in the first window, on 1155. The members whose
  links it touches would sign again, and vote from the wallet meanwhile.
- The rule that a vote flow runs on 13579 first does not hold for this step, as for the v2 launch
  (ADR 0139).
