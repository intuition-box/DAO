# Plan: every domain of the DAO, read from the graph (step 2 of ADR 0120)

**Status:** plan, decided, being built (user, 2026-12-23; ADRs 0150 to 0169, 0186 to 0189, 0198,
0199, 0201, 0203 and 0204, of which 0158 and 0165 are proposed). It lands on a new proxy on 1155,
before the quests open (ADRs 0158, proposed, and 0163). On 13579 it is deployed since 2026-12-31,
test account 1 in the Safe's place (ADR 0203).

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
├── Budget                is domain of root  a domain added later (to confirm with Jeremie)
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
| Depth | `maxDepth` signed in each link: 8 for a delegation or a relay on every quest and 0 on one quest, until the delegation flow lets the member choose (ADR 0159); the most, `MAX_PATH_HOPS` (8), for a manager link; no link goes without a depth, since the enforcer reads only the 224-byte terms (ADR 0186) |
| Graph manipulation | the live tree by default; a snapshot root fixes a delegation's domains when it is signed: the hops below its domain must be leaves of it (ADRs 0151, 0154) |
| The manager link | names the DAO, so own votes reach every domain; on 1155 from the first signature, 2026-12-23 (ADR 0152); a delegate's vote through it needs the enforcer on the link below it, in the same redemption, for the same redeemer and vote (ADRs 0167, 0169) |
| A delegation's domain | a domain hanging from the DAO by `is domain of`, or one below it, never the DAO itself: a domain added later gets its own delegations, each with its depth (ADR 0155) |
| How it lands | a new implementation, Timelock and proxy from the deploy script, `is domain of` set by `initialize`, then one Safe batch that backs the links, before the quests open; the v2 proxy is retired, never upgraded (ADRs 0158, 0163, 0166) |
| The window | unchanged: from start + 3 days to end − 1 day; a window read from the end date alone would come with a later upgrade (ADR 0160) |

## Contract change (`QuestVoteEnforcer`)

### Terms

- A link is `abi.encode(wallet, domainId, capPerSession, manager, delegateLink, maxDepth,
  snapshotRoot)`, 224 bytes, for a delegation, a relay or a manager link alike (`manager` and
  `delegateLink` zero where they do not apply).
- Every other length reverts `InvalidTermsLength`, the three v2 lengths (96, 128 and 160 bytes)
  included: no member signed them for the new proxy (ADR 0186).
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
     tree and do not widen what the delegation covers. A vote in `domainId` itself has no hop
     below it and takes no proof, so no hop is proven under the root of a link signed at depth 0;
     such a root is allowed (ADR 0187).
6. An own vote (a manager link its delegation account redeems) stops here: it needs no link
   below it.
7. **The window:** both schedule witnesses name one listed admin holding `sessionId`'s
   `starts_on` and `ends_on` (as v2).
8. A manager link redeemed by anyone else requires the record its delegation account's link
   left, earlier in the same redemption, for the same redeemer and execution, deletes it and
   stops here; without one it reverts `DelegationWithoutEnforcer` (ADRs 0167, 0169).
   A delegation or a relay is used once per `sessionId` (`used`, as v2), records under its
   delegator the hash of its redeemer and execution (`checkedLink`) and emits `DelegationUsed`.

`afterHook` deletes the record of its own delegator, so no record outlives its redemption (ADR
0167). The record's deletions emit no event: it is the one exception the rules on events name
(ADR 0188).

`QuestNotInCollection` and `QuestNotInDomain` go, and `NotAQuestEntry` becomes `NotAnEntry`. New
errors: `InvalidMaxDepth`, `PathTooLong`, `PathEndMismatch`, `HopAdminsMismatch`,
`DomainNotOnPath`, `SessionTooDeep`, `ProofsMismatch`, `LinkMissing`, `LinkNotATriple`,
`LinkNotHeld`, `LinkNotInSnapshot`, `DelegationWithoutEnforcer`; a hop's admin who is not listed
reverts `NotAnAdmin`, as a schedule's does.

### Storage and settings

- Two members appended to the namespace: `isDomainOfId` (slot 13) and `checkedLink` (slot 14,
  ADRs 0167, 0169, a `bytes32` per delegation account). Nothing moves (ADR 0114); the layout file
  and its test pin them.
- `initialize` sets `isDomainOfId` with the other settings and refuses a zero or uncreated id
  (ADR 0166): every path to the DAO ends with an `is domain of` hop (ADR 0154). It refuses the
  same for each of its seven term ids, `best of`, `is subdomain of`, `starts_on` and `ends_on`
  included (ADR 0187).
- `COLLECTION_ID()` stays readable; the rules no longer read it.

### Limits

- A path has at most 8 hops; each hop costs four view calls on the MultiVault, and every link of
  a chain checks the whole path. On a fork of 1155, a relayed vote, three links and one entry,
  needs 938,476 gas for its call on a quest, two hops deep, and 1,180,663 on a path of 8 hops, of
  the 1,500,000 the app gives a vote of one chain (ADR 0187, `contracts/SECURITY_REVIEW.md`).
- A cycle in the graph cannot loop: the path is given, bounded and checked end to end.
- The admins hold every link on the vault's default curve: if the default curve changes, no vote
  on a session under the DAO passes, own votes included, until they hold the links on the new one
  (ADR 0154).

## App and scripts

For the opening on v3 (ADR 0158): #111 sends the args with the path, #112 signs the new terms,
and #113 has the Safe's scheduling batch create and back every link of a quest's path. The rest
comes after the opening.

- **`packages/core`**
  - `domain-tree.ts` (new): reads, from the enforcer and the MultiVault on chain, the path of a
    vote on a quest, the quests then the DAO (ADR 0134), and for each hop the first listed admin
    who holds its link on the default curve, among the admins the manifest names (ADR 0192).
    Reading a deeper tree from the indexer, and a snapshot's leaves, root and proofs, are not
    built yet.
  - `quest-vote-enforcer.ts`: the new terms and args, the only ones the app signs and sends: the
    app speaks to one enforcer, v3 (ADR 0168).
  - `manager-link.ts` and `chain-verification.ts`: the manager link names the DAO, at the most
    depth, `MAX_PATH_HOPS` (ADR 0153); the chain checks read the 224-byte terms, on the live tree
    only (ADRs 0162, 0168). The follow signs the 224-byte terms.
  - `safe-schedule.ts`, `dao-link.ts` and `schedule-quest-as-safe.ts`: the batch covers every link
    of a quest's path, the quest's claim then the link from the quests to the DAO. It creates a
    link nobody created and backs a link the Safe holds no shares on, and its simulation fails
    unless the Safe holds each one afterwards (ADRs 0164, 0189); any scheduled domain after the
    opening.
  - After the opening: `delegation-domain.ts`, what a link covers, from the tree rather than three
    levels; the resolution script on any scheduled domain.
- **`apps/web`**: the vote and the delegation flows send the new args and sign the new terms, at
  depth 8 on every quest and 0 on one quest (ADR 0159). The depth control, as Mission 10's panel
  has it, comes after the opening in a draft pull request; each link then shows its reach (ADR
  0153). The app sends the new args, with the path, to v3 only (ADR 0168), which runs on 13579
  too (ADR 0203).
  The domain picker, the tree explorer and "why this vote passes or fails" are the Mission 11
  screens, issues for the contributors. The picker lists the domains hanging from the DAO and their
  subdomains, never the DAO (ADR 0155).

## Tests (first, `tdd`)

- **Unit:** every new revert path; fuzz on the path's length, its content, `maxDepth` and the
  hop admins; invariants: every vote deposits for the owner, on the default curve, a use flag is
  never cleared, no path passes beyond `MAX_PATH_HOPS`.
- **Upgrade:** the layout only grows; a later version's setup runs in the upgrade's own call, and a
  link signed before an upgrade still votes after it.
- **Snapshot:** a link added after the signature is refused under a root and accepted on the live
  tree.
- **Fork:** on 1155, the deploy script deploys v3 on a new proxy and the Safe's batch backs the
  links. Then the links the app signs on v3 vote end to end: the manager link, a delegation on
  every quest and on one quest, a relay and a carrier's vote, in and outside the window, and a
  delegation with no enforcer is refused (ADRs 0163, 0167). On a fork of 13579, a chain a
  caveat's hook redeems inside another, for another redeemer or vote, finds no record of the outer
  chain's (ADR 0169). On 13579, the deployment and the tree ran on a fork first, then on the
  chain (ADR 0203).
- **`packages/core`:** the path search, the terms, the proofs.

## The launch on v3 (ADRs 0158, 0161, 0163)

On 1155, before the quests open, each write signed by the lead developer, and the v2 proxy is not
upgraded (ADR 0163). On 13579 the same scripts deployed v3 on 2026-12-31, test account 1 in the
Safe's place (ADR 0203).

1. **The v3 deployment,** from the lead developer's wallet with `DeployQuestVoteEnforcer.s.sol`: a
   new implementation, a new Timelock at delay 0 and a new proxy, the Safe its owner, pauser and
   only admin, `is domain of`
   (`0x53ad70aad2c86e2912836eaaabfbb4e8bbf5c292ded67f46ff1113a66d311f83`) among its settings (ADR
   0166). Each is verified on the explorer once it accepts the verification (ADR 0165).
2. **The rehearsal on the deployed contracts:** `MainnetLaunch.fork.t.sol`, with
   `LAUNCH_ENFORCER`, `LAUNCH_DEPLOYER` and `LAUNCH_DEPLOY_BLOCK`, on a fork taken after the
   deployment and before the Safe's batch (`contracts/.env.example`). It checks that their code is
   the build's, their settings the script's pins, their addresses the deployer's next three
   creations, and from their logs that the Safe alone holds a role or the admin flag (ADR 0165).
   It prints the Safe's transaction and its `safeTxHash` to compare with Den's and the signing
   device's, and runs the launch's votes on the deployed contracts.
3. **The Safe's batch,** after the hash check, one transaction to MultiSendCallOnly
   (`0xA1dabEF33b3B82c7814B6D82A79e50F4AC44102B`, operation 1):
   - the vault's minimum on the three links the graph batch created, which the Safe does not hold:
     - `(Intuition.box Quest, is domain of, DAO)` `0x5cb0b983121d9e5cdbbfd29f3007dd1e28458c18073c9a3f6a10b4fec4e4b5b0`
     - `(Quest #1, is subdomain of, Intuition.box Quest)` `0xbf29f4545475a9a987eab526bb685e120a2afbd677aa80a7a66cc930259fdfb5`
     - `(Quest #2, is subdomain of, Intuition.box Quest)` `0xded194a10c93d1966a680744bb11bdd455b0fc05c66a524b014862f09c7aa263`
   - if the user chooses it when the batch is prepared, `pause()` on the v2 proxy
     (`LAUNCH_PAUSE_V2` in the rehearsal).
4. **The manifest** names the new proxy, Timelock and implementation, and `isDomainOfId`.
5. **The app goes live** from `main`, once #111 is merged into #100 and #100 into `dev`: it signs
   the 224-byte terms from its first signature.
6. **Before the opening:** a live own vote through a manager link with the 224-byte terms, and a
   delegated vote simulated on the live proxy, whose witnesses name the Safe (ADR 0161). Before
   the Safe schedules the quest it stops at one of three errors, and only these:
   `ScheduleAtomMissing` while nobody created the date atoms, `ScheduleTripleMissing` once they
   exist, `ScheduleNotHeld` if another account created the schedule triples.
7. **The Safe schedules the quests:** quests 1 and 2, whose links the batch backs; from quest 3, the
   scheduling batch creates the quest's link and backs it. Each scheduling batch also backs the
   link from the quests to the DAO if the Safe no longer holds it (#113, ADRs 0164, 0189). A listed
   admin approves no account on the MultiVault but its own voting account, for deposits only, and
   the Safe approves none: the enforcer reads what an admin holds as the admin's decision, whoever
   deposited it. The scheduling script reads the Safe's approvals before each batch and stops while
   the Safe approves an account, with any type but 0, other than that voting account for deposits
   only (ADRs 0198, 0201).
8. **The first window:** a delegated vote and a carrier's vote, live.

Until the Safe's batch lands, the Safe holds none of the tree's links, so no vote passes (ADR
0154): the app goes live after it.

## Steps

1. This plan, ADRs 0150 to 0154, the glossary.
2. The contract, tests first; `contract-reviewer` and the three Trail of Bits passes.
3. `packages/core`, then the app's flows.
4. The fork suite on 1155 (ADRs 0161, 0163).
5. 13579, by the same scripts, test account 1 in the Safe's place (ADR 0203). Done on
   2026-12-31.
6. 1155, by the launch above (ADRs 0158, 0161, 0163).
7. The issues for the contributors: the Mission 11 screens, the factory's design, the
   architecture doc and the user guide.

## Open

- **Values and budget lines as scheduled domains** (Jeremie): each round a node with dates, its
  items `(item, best of, round)`, in place of `(value, is value of, intuition.box)` and
  `(line, is budget line of, intuition.box)` (`spec/plan/dao-app.md`, D6, D10, "to confirm").
- **The contract's name:** the user renames it later.
- **The depth control** in the delegation flow, after the opening: its range and default
  (ADR 0159).
- **A window read from the end date alone**, from the meeting of 2026-12-23, with a later upgrade
  if adopted (ADR 0160).
- **The delegation factory** of the Mission 11 brief: its design comes after the enforcer.
- **The quest publisher on 1155:** the manifest has none, so the wallet shares each delegation
  itself (ADR 0027).
- **J-1's guard,** with a later version (ADR 0169): the record holds the redeemer and the vote. It
  leaves one case, a chain the outer chain's redeemer itself redeems from a hook with the same
  vote, which needs four signatures the app never makes (finding J-1). A guard on
  `beforeAllHook`, `beforeHook` and `afterAllHook` would close it. It is reconsidered if a version
  limits one of the account's signers on chain.
