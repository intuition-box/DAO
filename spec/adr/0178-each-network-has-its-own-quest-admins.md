# 0178. Each network has its own quest admins

**Status:** Proposed (Claude, 2026-12-25). The two names and "no fallback" were agreed in
[#90](https://github.com/intuition-box/DAO/issues/90) on 2026-12-22.
**Date:** 2026-12-25
**Extends:** 0107 (the visitor chooses the Intuition network)
**Amends:** 0022, on where the resolution script takes the admins from
**Details:** `apps/web/src/lib/constants.ts`, `packages/core/scripts/resolve-quest.ts`

## Context

`VITE_QUEST_ADMINS` was one list for both networks, from when a build had one network. Since ADR 0107 one
build serves both. A wallet added to schedule a testnet quest was also an admin on mainnet: the app would take
its schedules, its rewards and the members it approves there.

## Decision

- **Two variables**, `VITE_QUEST_ADMINS_TESTNET` and `VITE_QUEST_ADMINS_MAINNET`. A wallet that is an admin on
  both networks is in both.
- **`questAdmins()` gives the list of the network in use**, each time it is called. On the server that is the
  network of the request, in the browser the page's. The list itself is not exported, so no module can keep one
  network's list as it loads.
- **`VITE_QUEST_ADMINS` is no longer read**, and an empty list stands for no admin. The browser's console names
  the variable that is empty.
- **The resolution script reads the variable of its `--chain`**, and still takes the manifest's admins when
  that one is unset.

## Alternatives considered

- **Fall back to `VITE_QUEST_ADMINS`.** A testnet admin would stay one on mainnet until someone set both.
- **Read the admins from the enforcer.** The contract decides for delegated votes only, and `dev` has no
  deployment on mainnet. The app's list also approves members and sets rewards.

## Consequences

- Both variables are set as Build Variables in Coolify before the release that carries this. Without its list,
  a network shows every quest as a proposal and has no members.
