# Plan: every domain of the DAO, read from the graph (step 2 of ADR 0120)

**Status:** plan, decided, being built (user, 2026-12-23; ADRs 0150 to 0157). It lands as the first
upgrade of the enforcer's proxy on 1155, after a deployment and an upgrade on 13579.

## Goal

A member delegates their vote on any domain of the DAO, and the enforcer reads the domain from the
graph, as Mission 10's `GraphDomainScope` does. Every domain votes by the quests' rules, and a
domain the Safe adds after the deployment works at once, with no upgrade and no new signature.

```
(DAO, of, intuition.box)                     the root, DAO_ID
├── Intuition.box Quest   is domain of root  a domain
│   ├── Quest #1          is subdomain of    a scheduled domain: starts_on, ends_on held by an admin
│   │   └── (entry, best of, Quest #1)       the votes
│   └── Quest #2          is subdomain of
├── Budget                is domain of root  a domain added later (to confirm with Jérémy)
│   └── Budget 2027-01    is subdomain of    a scheduled domain
│       └── (line, best of, Budget 2027-01)  the votes
└── ...
```

## Decisions taken

| Decision | Choice |
| --- | --- |
| Rules | the quests' rules in every domain: a session from an admin's dates, the window, once per delegation and scheduled domain, the cap (ADR 0150) |
| What a vote is | a deposit on `(entry, best of, scheduled domain)` or its counter-triple (ADR 0134) |
| How a domain is resolved | a path from the scheduled domain up to the DAO, given by the redeemer and checked hop by hop by every link; the link's domain is on it, at most its depth above the scheduled domain (ADRs 0150, 0154) |
| Which links count | those a listed admin holds shares on, at every level (ADR 0150) |
| Depth | `maxDepth` signed in each new link: the member's choice for a delegation or a relay, 0 (the domain only) to 5, 5 by default; the most, `MAX_PATH_HOPS` (8), for a manager link; a link signed before the upgrade reads as 5 (ADR 0153), whatever its domain, one quest included (ADR 0156) |
| Graph manipulation | the live tree by default; a snapshot root fixes a delegation's domains when it is signed: the hops below its domain must be leaves of it (ADRs 0151, 0154) |
| The manager link | names the DAO, so own votes reach every domain; on 1155 from the first signature, 2026-12-23 (ADR 0152) |
| A delegation's domain | a domain hanging from the DAO by `is domain of`, or one below it, never the DAO itself: a domain added later gets its own delegations, each with its depth (ADR 0155) |
| How it lands | an upgrade of the proxy through the Timelock, at the same address (ADRs 0110, 0120) |

## Contract change (`QuestVoteEnforcer`)

### Terms

- A new link is `abi.encode(wallet, domainId, capPerSession, manager, delegateLink, maxDepth,
  snapshotRoot)`, 224 bytes, for a delegation, a relay or a manager link alike (`manager` and
  `delegateLink` zero where they do not apply, as today).
- The three v2 lengths (96, 128 and 160 bytes) still decode, with `maxDepth` 5 (ADR 0153) and
  `snapshotRoot` zero.
- `maxDepth` above `MAX_PATH_HOPS` (8) reverts.

### Args (from the redeemer, untrusted)

```solidity
struct Args {
    bytes32 sessionId;          // the scheduled domain voted in; v2's questId
    bytes32[] entryIds;
    ScheduleWitness startsOn;
    ScheduleWitness endsOn;
    bytes32[] path;             // the domains above sessionId, nearest first, ending with the DAO
    address[] hopAdmins;        // one listed admin per hop, holding shares on its link
    bytes32[][] proofs;         // under a snapshot root, one Merkle proof per hop below domainId
}
```

The path is empty only when the scheduled domain is the DAO itself.

Each link of the chain reads its own args and checks the whole path, so each link shows on its own
that the vote is on a session hanging from the DAO. The app gives every link the same path, and
each link finds its own domain on it (ADR 0154).

### `beforeHook`, in order

1. The pause, the caller, the mode, the terms, the delegate's manager link (as v2).
2. The vote: the MultiVault, `deposit` or `depositBatch`, the receiver is the wallet, 1 to 32
   term ids, as many entries as term ids (as v2).
3. A manager link comes from the wallet's voting account; every vote deposits; a delegated vote
   stays within the cap; every deposit uses the default curve, read live (as v2).
4. **The entries:** each term id is `(entry, best of, sessionId)` or its counter-triple (v2,
   with `sessionId` for `questId`).
5. **The path:** at most `MAX_PATH_HOPS` hops; its last domain, or `sessionId` when it is empty,
   is `DAO_ID`; one admin per hop. The terms' `domainId` is `sessionId` (depth 0) or a domain of
   the path (its place on the path, from 1, is its depth), and its depth is at most `maxDepth`.
   Under a snapshot root, one proof per hop below `domainId`. Each hop goes from the domain below
   (first `sessionId`) to the next domain of the path:
   - the predicate is `is domain of` when the parent is `DAO_ID`, `is subdomain of` otherwise;
   - `(child, predicate, parent)` is created, then is a positive triple (`getVaultType` 1, read
     after `isTermCreated` since it reverts on an unknown id), as for a schedule triple;
   - the hop's admin is listed and holds shares on it, on the default curve;
   - under a snapshot root, a hop below `domainId`: its triple id, hashed twice, verifies under the
     root with its proof. The hops above count on the live tree: they place the domain in the
     tree and do not widen what the delegation covers.
6. An own vote (a manager link its delegation account redeems) stops here.
7. **The window:** both schedule witnesses name one listed admin holding `sessionId`'s
   `starts_on` and `ends_on` (as v2).
8. A manager link redeemed by anyone else stops here; a delegation or a relay is used once per
   `sessionId` (`used`, as v2) and emits `DelegationUsed`.

`QuestNotInCollection` and `QuestNotInDomain` go, and `NotAQuestEntry` becomes `NotAnEntry`. New
errors: `InvalidMaxDepth`, `PathTooLong`, `PathEndMismatch`, `HopAdminsMismatch`,
`DomainNotOnPath`, `SessionTooDeep`, `ProofsMismatch`, `LinkMissing`, `LinkNotATriple`,
`LinkNotHeld`, `LinkNotInSnapshot`; a hop's admin who is not listed reverts `NotAnAdmin`, as a
schedule's does.

### Storage and settings

- One member appended to the namespace: `isDomainOfId` (slot 13). Nothing moves (ADR 0114); the
  layout file and its test pin it.
- A reinitializer, `initializeDomainTree(isDomainOfId)`, version 2, runs in the upgrade's own
  call (`upgradeToAndCall` from the Timelock). Only the Timelock calls it; it refuses a zero or
  uncreated id and emits `DomainTreeInitialized`. A proxy deployed after this version gets it by
  a Timelock call after `initialize`; until then no path reaches the DAO, so no vote on a session
  under the DAO passes, own votes included (ADR 0154).
- `COLLECTION_ID()` stays readable; the rules no longer read it.

### Limits

- A path has at most 8 hops; each hop costs four view calls on the MultiVault, and every link of
  a chain checks the whole path.
- A cycle in the graph cannot loop: the path is given, bounded and checked end to end.
- The admins hold every link on the vault's default curve: if the default curve changes, no vote
  on a session under the DAO passes, own votes included, until they hold the links on the new one
  (ADR 0154).

## App and scripts

- **`packages/core`**
  - `domain-tree.ts` (new): reads, from the enforcer and the MultiVault on chain, the path of a
    vote on a quest, the quests then the DAO (ADR 0134), and for each hop the first listed admin
    who holds its link on the default curve. On the enforcer on the quests, which reads past the
    path, the path stops at the deployment's top and its hops go unread (ADR 0157). Reading a
    deeper tree from the indexer, and a snapshot's leaves, root and proofs, are not built yet.
  - `quest-vote-enforcer.ts`: the new terms and args, the only args the app sends (ADR 0157);
    the v2 terms still decode.
  - `manager-link.ts` and `chain-verification.ts`: the manager link names the DAO, at the most
    depth, `MAX_PATH_HOPS` (ADR 0153).
  - `delegation-domain.ts`: what a link covers comes from the tree, not from three levels.
  - `safe-schedule.ts` and `schedule-quest-as-safe.ts`: any scheduled domain; the batch backs
    the domain's link when the Safe holds no shares on it.
  - The resolution script reads any scheduled domain.
- **`apps/web`**: the vote and the delegation flows send the new args and sign the new terms. The
  delegation flow lets the member choose the depth, as Mission 10's panel does, and each link shows
  its reach (ADR 0153): "5 levels below" for a link signed for v2 (ADR 0156). The app sends the new
  args, with the path, to both versions: the enforcer on the quests reads their first fields as its
  own and ignores the path, so the upgrade and the app's release need no common moment (ADR 0157).
  The domain picker, the tree explorer and "why this vote passes or fails" are the Mission 11
  screens, issues for the contributors. The picker lists the domains hanging from the DAO and their
  subdomains, never the DAO (ADR 0155).

## Tests (first, `tdd`)

- **Unit:** every new revert path; fuzz on the path's length, its content, `maxDepth` and the
  hop admins; invariants: every vote deposits for the owner, on the default curve, a use flag is
  never cleared, no path passes beyond `MAX_PATH_HOPS`.
- **Upgrade:** a v2 proxy holding admins and use flags is upgraded with the reinitializer; the
  layout is unchanged; a link signed for v2 still votes, with depth 5.
- **Snapshot:** a link added after the signature is refused under a root and accepted on the live
  tree.
- **Fork:** on 1155 after the deployment, the Safe upgrades the real proxy through the Timelock,
  then a quest vote and a vote in a domain added on the fork pass end to end; the same on 13579.
- **`packages/core`:** the path search, the terms, the proofs.

## Testnet and mainnet

1. **13579:** deploy v2 with its script, then upgrade it to step 2 through its Timelock, as on
   1155; the end-to-end flows with the OWS test wallets.
2. **1155, Safe batch 1:** the vault's minimum on the three links the graph batch created, which
   the Safe does not hold:
   - `(Intuition.box Quest, is domain of, DAO)` `0x5cb0b983121d9e5cdbbfd29f3007dd1e28458c18073c9a3f6a10b4fec4e4b5b0`
   - `(Quest #1, is subdomain of, Intuition.box Quest)` `0xbf29f4545475a9a987eab526bb685e120a2afbd677aa80a7a66cc930259fdfb5`
   - `(Quest #2, is subdomain of, Intuition.box Quest)` `0xded194a10c93d1966a680744bb11bdd455b0fc05c66a524b014862f09c7aa263`
3. **1155, Safe batch 2:** `schedule` then `execute` on the Timelock, in one batch while its
   delay is 0, of `upgradeToAndCall(new implementation, initializeDomainTree(is domain of))`.
   `is domain of` is `0x53ad70aad2c86e2912836eaaabfbb4e8bbf5c292ded67f46ff1113a66d311f83`. The
   upgrade comes before the Safe raises the delay (ADR 0132), or 7 days after the schedule.
4. The manifest gains `isDomainOfId` and the new implementation; small votes on 1155.

## Steps

1. This plan, ADRs 0150 to 0154, the glossary.
2. The contract, tests first; `contract-reviewer` and the three Trail of Bits passes.
3. `packages/core`, then the app's flows.
4. The fork suites on 1155 and 13579.
5. 13579, then 1155, by the runbook above.
6. The issues for the contributors: the Mission 11 screens, the factory's design, the
   architecture doc and the user guide.

## Open

- **Values and budget lines as scheduled domains** (Jérémy): each round a node with dates, its
  items `(item, best of, round)`, in place of `(value, is value of, intuition.box)` and
  `(line, is budget line of, intuition.box)` (`spec/plan/dao-app.md`, D6, D10, "to confirm").
- **The contract's name:** the user renames it later.
- **The delegation factory** of the Mission 11 brief: its design comes after the enforcer.
- **The quest publisher on 1155:** the manifest has none, so the wallet shares each delegation
  itself (ADR 0027).
