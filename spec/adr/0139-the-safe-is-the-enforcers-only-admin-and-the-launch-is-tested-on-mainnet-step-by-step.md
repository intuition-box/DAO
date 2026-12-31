# 0139 — The DAO's Safe is the enforcer's only admin, and the launch is tested on mainnet step by step

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Supersedes in part:** 0136 (the testnet steps of the launch order: the graph on 13579, the
testnet ids, the rehearsal)
**Follows:** 0131 (the Safe), 0132 (the Timelock's delay starts at 0), 0133 (the Safe owns the
admin list), 0136 (the ids pinned), 0138 (who signs)
**Details:** `contracts/script/DeployQuestVoteEnforcer.s.sol`;
`packages/core/scripts/setup-enforcer-graph.ts`; `apps/web/src/delegation/use-delegate-vote.ts`
(the schedule witnesses come from `VITE_QUEST_ADMINS`); the mainnet indexer read on 2026-12-22
(the schedules of quests `0xa9330e88…dc6b` and `0x0ddf18a2…c0a1` held by
`0x868fE5943fc9F1f515b72601951eFA20B693Daf0` and `0xf5004d3895b96c4371BB5773732c13ADCB746a19`);
issue #102 (the stress test)

## Context

The enforcer counts a quest's dates only from a listed admin's shares on the quest's `starts_on`
and `ends_on` triples (ADR 0008). The app's admins, in `VITE_QUEST_ADMINS`, are personal
wallets: on mainnet two of them hold the schedules of the two quests. Every other role of the
enforcer is the DAO's Safe (ADRs 0131-0133), which exists on 1155 only, so a testnet rehearsal
would stand a test wallet in for it. The testnet has no use for the app after the launch. While
the Timelock's delay is 0, the Safe pauses the enforcer and upgrades it at once (ADR 0132).

## Decision

- **The Safe is the enforcer's only admin on 1155.** The deploy script lists the Safe alone at
  `initialize` and refuses any other list on 1155. A quest opens its delegated votes only once
  the Safe holds its `starts_on` and `ends_on` triples and its `is subdomain of` claim exists
  (ADR 0134). The Safe keeps the list (ADR 0133) and may add an admin later.
- **No testnet rehearsal and no testnet stress test.** Before the deployment, everything runs on
  local forks of 1155: the graph as the Safe, the deploy script, and the forge fork suites.
- **After the deployment, the launch is tested on mainnet step by step**, each write signed by
  the lead developer: the Safe schedules one quest, then one delegated vote, then the other paths
  of the stress test (#102), from small amounts.
- The departure from `CLAUDE.md`'s rule that a change to a flow sending transactions runs on
  13579 first is deliberate, and is to be confirmed with Jeremie: the only admin and every role
  are the Safe's, and the Safe exists on 1155 only.

## Alternatives considered

- **The app's admin wallets listed beside the Safe**: their schedules on the two quests would
  count at once, but a personal key would open delegation windows.
- **A testnet rehearsal with a test wallet in place of the Safe (ADRs 0136, 0138)**: it proves the
  scripts on a live chain, but not the Safe as admin, on a network the app no longer uses after
  the launch.
- **Mainnet without fork simulations**: every mistake would be paid in TRUST.

## Consequences

- The schedules the app's admins hold on the two mainnet quests do not count for delegated votes
  until the Safe holds those triples. Own votes do not depend on any admin, but a quest takes own
  votes through the delegation account only once its `is subdomain of` claim exists (ADR 0134).
- Scheduling a quest for delegated votes is a Safe batch: the deposits on its two schedule
  triples, created when missing, and its `is subdomain of` claim. A script prints it, as the
  graph script prints the graph's. The app's schedule button still writes its admin's own
  schedule; the enforcer reads the Safe's.
- A delegated vote takes its schedule witnesses from `VITE_QUEST_ADMINS`: on mainnet that list
  must include the Safe, a setting of the app's deployment.
- The graph script on 1155 runs before the deployment with the app's admins (`--admins`), so its
  batch files the two quests they scheduled and both take own votes from the deployment on; the
  Safe's schedule batch files each quest it schedules later.
- The launch's steps run as a fork suite against 1155 (`contracts/test/fork/MainnetLaunch.fork.t.sol`):
  the graph by the Safe, the deployment, the Safe's schedule, a delegated vote, an own vote, the
  pause and an upgrade. It shares its accounts, delegations and redemptions with the testnet
  delegation suite (`DelegationFork.sol`); the testnet suites stay as regression suites. Issue
  #102 moves from testnet to the mainnet steps.
