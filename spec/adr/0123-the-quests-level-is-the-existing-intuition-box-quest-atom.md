# 0123 — The quests level is the existing `Intuition.box Quest` atom

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Supersedes in part:** the plan's decision of 2026-12-15 that the quests level is a new atom
named "Quests" (`spec/plan/dao-delegation-domain.md`)
**Details:** `spec/plan/dao-delegation-domain.md`, `contracts/.env.example`
(`COLLECTION_TERM_ID`), ADRs 0112, 0120

## Context

ADR 0112 gives a delegation's domain three fixed levels: the DAO, the quests and one quest. The
quests level is the collection atom, `COLLECTION_ID`, a setting of the enforcer. The plan of
2026-12-15 had the quests move under a new atom named "Quests", with one
`(quest, best of, Quests)` claim each, replacing the `Intuition.box Quest` collection.

The app and the quests already on mainnet use the existing atom. Quest 1, "Give actionable
feedback", and quest 2, "Implement a feedback", are each filed under it with
`(quest, best of, Intuition.box Quest)`. Their schedules and rewards hang off the quest atoms.

## Decision

- **The quests level is the existing `Intuition.box Quest` atom.** No "Quests" atom is created,
  and no quest is filed again.
- On mainnet its id is `0x70e9055f0120aafbcea9d002f814de8b2bfdd45440a7b1c4497e8f0d39cb9f6c`. On
  2026-12-22, at block 12834773, through `https://rpc.intuition.systems/http` on the MultiVault
  `0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e`, read-only:
  - `isTermCreated` and `isAtom` are true, and `getVaultType` is 0.
  - Its data is `ipfs://bafkreiclgkk7brludgduniwno7sedl2zceticeqhscxmb3zc7wq7xxj7ju`, and
    `calculateAtomId` of that data gives the id back. The indexer
    (`https://mainnet.intuition.sh/v1/graphql`) labels it `Intuition.box Quest`.
  - The claims of quests 1 and 2 (`0xa9330e88…dc6b`, `0x0ddf18a2…c0a1`) with `best of`
    (`0xda00c8b3…2313`) on it, recomputed with `calculateTripleId`, are created triples:
    `0xb5baa51e…a581` and `0x8e249fc6…c746`.
- On testnet the collection stays `0xae2a10b4…8659` (ADR 0008).
- No contract change: `COLLECTION_ID` is a setting, and the deploy script reads it from
  `COLLECTION_TERM_ID`.
- In ADR 0120, "the quests" and the `Quests` of its example `(Quests, is a subdomain of, DAO)`
  name this atom.

## Alternatives considered

- **A new "Quests" atom, as the plan had it**: quests 1 and 2 would be filed again under it, two
  days before the enforcer goes to mainnet, and the app would read a second collection.
- **Both atoms, the old one kept for the live quests**: two ids for one level, and a delegation's
  signed terms name only one of them.

## Consequences

- The mainnet deployment sets `COLLECTION_TERM_ID` to `0x70e9…9f6c`. Delegations on the quests
  level name it in their signed terms, so it is final at the deployment (ADR 0112).
- Quests 1 and 2 need no new claim: their `(quest, best of, Intuition.box Quest)` claims are the
  collection check of every vote.
- The label stays "Intuition.box Quest" on the graph. What the app shows for the level is the
  app's copy, not the atom's label.
