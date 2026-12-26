# Plan: the visitor chooses the network

Goal: publish one deployment on dao.intuition.box where each visitor picks Intuition testnet
(the default) or mainnet, with a warning on mainnet. Decided with Zet on 2026-12-15: one
deployment, the user chooses (not two builds).

## Today

`VITE_DEPLOY_ENV` picks the network when the app is built, and `INTUITION` in
`packages/core/src/intuition/network.ts` is a constant read by about 30 files, the server's
included. Some values are frozen at module load: `lib/constants.ts`, the MultiVault binding in
`intuition/multivault.ts`, the server's viem client, `DELEGATION_CHAIN_ID`, the publisher's
CAIP-2 id.

## Design

- **A cookie holds the choice**: `intuition-network`, `testnet` or `mainnet`, readable by the
  page, a year long. No cookie, or anything else in it: testnet.
- **`INTUITION` reads the active network when it is used**, not when it is imported:
  - in the browser, the cookie as the page loaded;
  - on the server, the request's cookie, kept for the request by a middleware on the root
    route (`AsyncLocalStorage`), so loaders, actions and the server render agree with the page.
- **Changing the network reloads the page**: every browser-side cache and client starts again
  on the new network, so nothing mixes the two.
- **Values frozen at module load become reads at use**: `CURRENCY_SYMBOL` and the other
  constants become reads of `INTUITION`; the server's viem client is one per network.
- **The wallet follows**: the root already asks the wallet to switch to the app's chain; it
  now asks for the chosen network's.
- **The switcher sits in the top bar**: Testnet / Mainnet.
- **Mainnet shows a warning on every page**: "This is still a work in progress and under
  review. Don't use it on mainnet for your main wallet yet. Only do that if you fully
  understand how Intuition Box DAO delegation works under the hood."
- **What mainnet lacks is said, not hidden**: `QuestVoteEnforcer` has no mainnet deployment,
  so delegation reports "not deployed" there (unchanged behavior), and the DAO's atoms exist on
  testnet only, so its lists are empty on mainnet.

## Not in this change

- Deploying `QuestVoteEnforcer` or the DAO's atoms on mainnet: real money, a separate step.
- `VITE_DEPLOY_ENV` stays for what is not the network (it no longer picks the network).

## Checks

- Unit: the cookie parsing, `INTUITION` per request on the server, the default.
- Both networks loaded in the browser: home, treasury, values, quests; the warning on mainnet
  only; the switcher reloads on the other network.
- Full format, lint, typecheck, test, build.
