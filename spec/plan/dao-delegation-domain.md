# Plan: a delegation for the whole DAO

**Status:** plan, being built (user, 2026-12-15; ADR 0110, 2026-12-22): the contract change is built, tested and reviewed, not deployed (ADR 0112); the enforcer reads `is subdomain of` from its first version (ADR 0134); it goes to 1155 on 2026-12-23 by the steps of Mainnet launch, with no testnet deployment (ADR 0139)

## Goal

A member can delegate their vote for the whole Intuition Box DAO, not only for the quests. The
domains become a tree:

```
(DAO, of, intuition.box)        depth 0  every decision of the DAO (quests for now)
└── Intuition.box Quest          depth 1  every quest
    └── Quest #1                 depth 2  one quest
        └── entries              (entry, best of, Quest #1): the votes
```

- **The DAO** is the triple `(DAO, of, intuition.box)`, itself a term: it reuses the existing
  `intuition.box` atom (mainnet `0x2cf7…f34c`) inside it (user, 2026-12-15).
- **The quests** are the existing `Intuition.box Quest` atom (mainnet `0x70e9…9f6c`), the
  collection the quests are already filed under with `(quest, best of, Intuition.box Quest)`
  (user, 2026-12-22, ADR 0123). It replaces the new "Quests" atom planned on 2026-12-15.
- **A delegation on the DAO covers every kind of DAO vote** (user): quests now; values, budget
  lines and members later, when their enforcers exist and accept the same root.

## Decisions taken

| Decision                    | Choice                                                             |
| --------------------------- | ------------------------------------------------------------------ |
| Top of the tree             | the triple `(DAO, of, intuition.box)`                              |
| Middle level                | the existing `Intuition.box Quest` atom (ADR 0123)                 |
| DAO level's reach           | every DAO vote; the quest enforcer is the first to accept it       |
| Predicate linking the levels | decided (ADR 0134): `is domain of` from the quests to the DAO's triple, `is subdomain of` from each quest to the quests, read by the first version; `best of` stays the proposal and the entry |

## Contract change (`QuestVoteEnforcer`)

- `Config` gains `daoId`, read by `DAO_ID()`. The settings are set by `initialize`, run once by
  the deployment of the enforcer's proxy (ADR 0110). It refuses a zero `daoId` and one that is not
  a created term on the vault; the deploy script also requires a triple (ADR 0119).
- `_validateDomain` passes when the domain is `DAO_ID`, `COLLECTION_ID` (`Intuition.box Quest`)
  or the quest voted on. Any other domain still reverts `QuestNotInDomain` (ADR 0031 holds: no
  level comes from a triple anyone can create; the DAO and the collection are settings of the
  contract) (ADR 0112).
- A quest is one of the quests when `(quest, is subdomain of, Intuition.box Quest)` exists
  (`SUBDOMAIN_OF_ID`, a setting set once by `initialize`, ADR 0134). A proposal,
  `(quest, best of, Intuition.box Quest)` alone, gets no vote through the enforcer; entries keep
  `best of`. This version reads no link between the quests and the DAO, whose id is a setting
  (`DAO_ID`). Reading domains from the graph at any depth stays for a later upgrade (ADR 0120,
  step 2). Delegations name the proxy, so they keep working across an upgrade.
- `DAO_ID` and `COLLECTION_ID` are in every delegation's signed terms: an upgrade that changes
  either stops the delegations that name the old id. Both are final at the mainnet deployment.
- Tests: a delegation on the DAO votes on any quest; on the collection, same; on one quest, that
  quest only; any other domain reverts, created or not, including a triple someone created that
  links a quest or the collection to the DAO (`contracts/test/QuestVoteEnforcer.t.sol`,
  `contracts/test/fork/QuestVoteEnforcer.fork.t.sol`).
- SECURITY_REVIEW.md: an addendum for the new domain, reviewed by the `contract-reviewer` pass.
- ADR 0112 supersedes 0031 in part (three fixed levels).

## App change

- Core: `inDomain` in `delegate-vote.ts` mirrors the contract; the manifest gains `daoId`.
- Delegations page and "My delegates": the scope choice becomes "The whole DAO" (default),
  "Every quest", or one quest. Graph and candidates read `daoId` beside `collectionId`.
- Testnet: none for this version. The DAO's Safe is the enforcer's only admin and exists on 1155
  only, so the flows are tested on 1155 step by step after the deployment (ADR 0139, issue #102).

## Mainnet launch (2026-12-23)

The setup of 2026-12-15 created the ontology, the two quests and the values, without the enforcer
(Mainnet state, below). The enforcer goes to 1155 in the steps that follow. The lead developer
signs every write on 1155: the Safe's batches in Den's Safe interface (`safe.onchainden.com`,
ADR 0131), the deployment in the browser wallet. No script sends anything on 1155 (ADR 0138). Each
batch is simulated as the Safe on a local anvil fork of 1155, and its Safe transaction hash checked,
before it is signed (step 2).

Every step runs from one checkout of `feat/enforcer-v2` at its pushed head, with no change to a
tracked file. Forge records the commit of `HEAD` in the broadcast record, whatever the working tree
holds, and the manifest keeps it (ADR 0127): a change left uncommitted would deploy code that commit
does not hold. The batch files go outside the checkout, so `git status` stays empty.

1. **Fund the Safe** `0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658` before step 2, with the total the
   graph script prints for its batch and what the two quests' schedules need (step 6). With the
   costs read on 2026-12-23: 0.900000000013 TRUST for the graph and 0.02 TRUST for each quest,
   0.940000000013 TRUST in all. Both scripts print what the Safe holds beside what their batch
   needs.
2. **The graph.** With no manifest on 1155 yet, the
   script takes the three atoms the deploy script pins, and the app's admins, whose scheduled
   quests it files with their `is subdomain of` claim. Both mainnet quests are scheduled by
   `0x868fE5943fc9F1f515b72601951eFA20B693Daf0`; `0xf5004d3895b96c4371BB5773732c13ADCB746a19` also
   holds their dates, which the lead developer takes for Jeremie's, to confirm with him; the Safe is
   to replace it (the lead developer, 2026-12-23).

   ```sh
   cd packages/core && bun --env-file=<the app's .env> scripts/setup-enforcer-graph.ts --chain 1155 \
     --safe 0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658 --admins <VITE_QUEST_ADMINS on mainnet> \
     --best-of 0xda00c8b305eda3350956f78c2d14b6cd7d794cadac6d2bb23d4d425abf002313 \
     --starts-on 0x2cb1ffb607e726d6e4b375acc63c114b6b9f84d8eae1a2da64cfa6d5de308d5c \
     --ends-on 0xe8fc2097d0de4dbc436cd0a1a3e89e9e7da875cf9d86c99a5ced86b15f5477d6 \
     --out <a folder outside the checkout>/graph.json
   ```

   Then the same with `--simulate --rpc <a local anvil fork of 1155>`. Before the Safe signs, the
   DAO id and the `is subdomain of` id the script prints must equal the deploy script's pins,
   `0x4fc0ee92eced8378da061ab16b75a89e2de5d801b1978ca809eaedb700d0c6e4` and
   `0x8231a9d7296bb8d87902636a5e32730edabcb8c0855bed88577b1a8f18702eea` (ADR 0127). The lead
   developer imports `graph.json` in Den's interface, a file in the Safe Transaction Builder's
   format.

   Before the signature, the Safe transaction hash Den shows must equal the one the Safe's own
   `getTransactionHash` returns for the same batch: to MultiSendCallOnly
   `0xA1dabEF33b3B82c7814B6D82A79e50F4AC44102B`, value 0, the call data of `multiSend(bytes)` over
   the batch's calls (each packed as its operation 0, `to`, `value`, the length of its data and the
   data), operation 1, no gas refund, and the Safe's nonce:

   ```sh
   cast call 0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658 \
     'getTransactionHash(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,uint256)(bytes32)' \
     0xA1dabEF33b3B82c7814B6D82A79e50F4AC44102B 0 <the multiSend call data> 1 0 0 0 \
     0x0000000000000000000000000000000000000000 0x0000000000000000000000000000000000000000 \
     <the Safe's nonce()> --rpc-url https://rpc.intuition.systems/http
   ```

   A different hash is not signed. Done by hand at the launch, this is the check of each Safe
   operation outside the interface that ADR 0131 leaves for later. The Safe needs one signature of
   three (ADR 0131), so the lead developer then signs and executes the batch.
3. **The deployment.**

   ```sh
   cd contracts && EXPECTED_CHAIN_ID=1155 forge script script/DeployQuestVoteEnforcer.s.sol \
     --rpc-url https://rpc.intuition.systems/http --sender 0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551
   ```

   This simulates and prints the log. It must read "chain id 1155" and "settings: pinned for 1155
   in the script", and list the Safe's three signers and no module. Then the broadcast, signed in
   the browser wallet:

   ```sh
   cd contracts && EXPECTED_CHAIN_ID=1155 forge script script/DeployQuestVoteEnforcer.s.sol \
     --rpc-url https://rpc.intuition.systems/http --sender 0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551 \
     --browser --broadcast --slow \
     --verify --verifier blockscout --verifier-url https://intuition.edge.calderaexplorer.xyz/api/
   ```

   Forge writes the record to `contracts/broadcast/DeployQuestVoteEnforcer.s.sol/1155/run-latest.json`.
4. **The explorer.** `explorer.intuition.systems` redirects to `intuition.edge.calderaexplorer.xyz`,
   whose API follows Etherscan's and has no Blockscout `/api/v2`. Step 3's `--verify` sends the
   implementation, the Timelock and the proxy there. Each is verified when
   `https://intuition.edge.calderaexplorer.xyz/api?module=contract&action=getsourcecode&address=<address>`
   gives its name in `ContractName` and its ABI, not "Contract source code not verified". A
   contract left unverified is sent again from the same checkout:

   ```sh
   cd contracts && forge verify-contract <address> <QuestVoteEnforcer|TimelockController|ERC1967Proxy> \
     --chain 1155 --verifier blockscout --verifier-url https://intuition.edge.calderaexplorer.xyz/api/ \
     --guess-constructor-args --rpc-url https://rpc.intuition.systems/http
   ```

   Not rehearsed. On 2026-12-22 the API answered its verification actions, and showed none of the
   MultiVault, its implementation, the Safe's singleton or the `DelegationManager` as verified.
5. **The manifest** (ADRs 0111, 0127):

   ```sh
   cd packages/core && bun scripts/write-enforcer-manifest.ts --chain 1155
   ```

   It reads the broadcast record step 3 wrote, its default `--broadcast`, and the chain, prints the
   manifest, and stops on any difference from the deployment the script makes. Before `--write`, its
   `hasVotingAccountId` and `hasDelegationManagerId` (`has voting account` and `has delegation account`, ADR 0148) must be the two predicates the graph batch
   created, which it finds on the indexer by their labels. It names no `publisher`, since no earlier
   manifest of 1155 holds one, so the app shares delegations from the owner's wallet. `--write`
   writes `packages/core/deployments/1155.json`; its `timelockBlock` goes into
   `TIMELOCK_DEPLOYMENT_BLOCK` for the raise.
6. **The Safe schedules both quests**, one run of the script each (the lead developer,
   2026-12-23): quest 1, `0xa9330e885dd2c61fb2e72afa090b8a80949976d9623181813bb532994cf9dc6b`, with
   `--start 2026-12-21 --end 2026-12-27`, and quest 2,
   `0x0ddf18a291822c9238c656cb60555ca5890c12b07d62b3c568546fdf4c5dc0a1`, with
   `--start 2026-12-28 --end 2027-01-03`.

   ```sh
   cd packages/core && bun scripts/schedule-quest-as-safe.ts --chain 1155 --enforcer <the proxy> \
     --safe 0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658 --quest <the quest's id> \
     --start YYYY-MM-DD --end YYYY-MM-DD --out <a folder outside the checkout>/schedule-<quest>.json
   ```

   Then the same with `--simulate --rpc <a local anvil fork of 1155>`, then the Safe signs each
   file in Den, after the check of step 2. A batch of one call may reach the Safe as that call
   alone: its hash is then the one `getTransactionHash` returns for the call's `to`, `value` and
   `data`, with operation 0.
7. **The votes**, from small amounts (issue #102), through an app that reads `1155.json` and holds
   this branch's app side, with the Safe in `VITE_QUEST_ADMINS`. That app is either a local one run
   from this checkout (`bun dev`), or the deployed one once the branch, with step
   5's `1155.json` committed on it, reaches `main` through `dev`, a merge the lead developer and
   Jeremie decide; Coolify deploys `main`. The enforcer takes an own vote at any time, and a
   delegated vote only inside the quest's window: for quest 1, from 2026-12-24 00:00:00 UTC to
   2026-12-26 23:59:59 UTC; for quest 2, from 2026-12-31 00:00:00 UTC to 2027-01-02 23:59:59 UTC.

After the launch, the Safe raises the Timelock's delay to 7 days with the two transactions
`contracts/script/RaiseUpgradeDelay.s.sol` prints (ADRs 0132, 0141). The residual of its finding
C-2 is accepted, and weighed again before the raise (ADR 0146).

Rehearsed on local forks of 1155 on 2026-12-23, the Safe and the lead developer's wallet
impersonated: step 2, the batch run from the Safe's address; step 3 broadcast with `--unlocked` in
place of `--browser`, with `--slow`, which put the implementation, the Timelock and the proxy in
three blocks; step 5 without `--write`, on that broadcast record; step 6 for both quests, on the
deployment step 3 made. On a second fork, the graph batch ran through the Safe itself:
`execTransaction` to MultiSendCallOnly, sent from the lead developer's address with the signature a
Safe accepts from an owner who sends the transaction itself. It succeeded with 3,240,469 gas; the
Safe's event named the hash `getTransactionHash` had returned, the Safe kept the two schedules' 0.04
TRUST, its nonce went from 0 to 1, and the graph script then found nothing left to create. The same
batch run again was refused whole (`GS013`). The votes, the pause and the upgrade run in
`contracts/test/fork/MainnetLaunch.fork.t.sol`. Not rehearsed: the browser wallet's signatures, the
import of a batch file in Den's interface, and step 4.

## Open

- **Decided by ADR 0134**: the predicates between levels. `is domain of` links the quests to the
  DAO's triple and `is subdomain of` each quest to the quests; `best of` stays the proposal and
  the entry. The enforcer reads `is subdomain of` from its first version.
- Whether a delegation on the whole DAO reaches a new domain by itself, or asks the member first
  (ADR 0120, issue #96).
- Whether values (and later budget lines, members) are claimed against the DAO triple rather than
  the `intuition.box` atom.

## Mainnet state (2026-12-15)

Sent from account 1 (`0x868f…Daf0`) with `setup-mainnet.ts --send`, 12 transactions, 7.54 TRUST,
**without the enforcer** (user: not before the demo):

- The ontology atoms `best of`, `Intuition.box Quest` (url: the quests repo), `starts_on`, `ends_on`.
- Quest 1 "Give actionable feedback" (2026-12-21 → 2026-12-27) and quest 2 "Implement a feedback"
  (2026-12-28 → 2027-01-03), linked to their files in `intuition-box/quests`, filed as
  `(quest, best of, Intuition.box Quest)`, schedules held by account 1, reward $250 (125/75/50).
- The 20 values, `(value, is value of, intuition.box)`, 0.01 TRUST FOR each.

The quests stay under `Intuition.box Quest` (ADR 0123). A vote on one counts once its
`(quest, is subdomain of, Intuition.box Quest)` claim exists (ADR 0134), which the Safe's graph
batch creates for the quests the app's admins scheduled (Mainnet launch, step 2).
