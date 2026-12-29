# 0185. What only the other network has is offered there

**Status:** Proposed (Claude, 2026-12-25), from
[#120](https://github.com/intuition-box/DAO/issues/120).
**Date:** 2026-12-25
**Extends:** 0107 (the visitor chooses the Intuition network)
**Details:** `apps/web/src/quests/use-quests-elsewhere.ts`, `apps/web/src/components/network-switch.tsx`

## Context

A first visit opens on testnet. A newcomer who followed the link to quest 1 on mainnet read "No quest at
this address". The quests and the entry form said that no quest was live. Nothing on the page led to the
network that had it.

## Decision

- **Testnet stays the default, and the visitor still chooses.** "Open it on Mainnet" does what the switch in
  the top bar does, with the same warning on mainnet. It works the other way too, with "Open it on Testnet".
- **Where this network has no quest at an address**, the page looks for the same term ID on the other one,
  whatever the quest's stage.
- **Where no quest is under way**, the quests and the entry form offer the one that runs on the other network.
  So does "This week’s quest" on the home of someone with a wallet (ADR 0183). A visitor's card still leads to
  the quests. If two run, the one that ends first is offered.
- **The page goes by all the quests it read.** A search or a filter can hide one that runs. The offer stays
  outside the view (ADR 0180), whose rows all belong to this network.
- **This network has to answer first.** If it couldn't be read, the page says so and keeps trying (ADR 0184).
  A later failure leaves the last answer in place.
- **The other network is asked once.** Every part of the page shares one read of its quests. The answer,
  even a failure, stays until the page reloads. If the read fails or never answers, the page keeps saying
  what it found here and offers nothing else.

## Alternatives considered

- **Links that carry the network** (`?network=mainnet`). The links already shared would still lead nowhere.
- **Mainnet as the default.** It takes real TRUST, and ADR 0107 decided against it.

## Consequences

- From the list or the home, the button opens the quest's page. From the entry form, it reopens the form.
- A quest added on the other network after the read can be offered after a reload.
- Reading who holds the dates assumes both networks have the same default curve. If they differ, the app
  will need to read the other network's too.
