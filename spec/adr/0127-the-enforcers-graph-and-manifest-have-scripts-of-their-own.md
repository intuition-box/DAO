# 0127 — The enforcer's graph and its manifest have scripts of their own

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-22
**Follows:** 0126 (the enforcer is deployed by the Foundry script only), 0112 (the DAO level),
0119 (the deploy script), 0134 (the DAO's domains), 0136 (the ids pinned), 0138 (who signs),
0132, 0133 and 0141 (the Timelock's delay and the Safe's roles)
**Details:** `packages/core/scripts/setup-enforcer-graph.ts`,
`packages/core/src/delegation/enforcer-graph.ts`,
`packages/core/scripts/write-enforcer-manifest.ts`,
`packages/core/src/delegation/enforcer-manifest.ts`, `packages/core/scripts/setup-mainnet.ts`

## Context

ADR 0126 leaves the graph to `setup-mainnet.ts` and fills the manifest from the chain.
`setup-mainnet.ts` is Jeremie's script for mainnet: the quests' ontology, the first quests with
their schedules and rewards, and the values. The enforcer's deployment needs more from the graph:
the DAO's triple `(DAO, of, intuition.box)` (ADR 0112), which neither network holds yet, and the
delegation accounts' predicates (`has voting account`, `has delegation manager`), which the
removed deployment step created. The rehearsal on testnet 13579 needs the DAO's triple too, and
`setup-mainnet.ts` runs on mainnet only.

Foundry's broadcast record names each contract the deploy script created, its transaction's hash,
and the receipts the node returned. On 2026-12-22, a broadcast of the deploy script on a local
anvil fork of 1155, sent without `--slow`, had the Timelock and the proxy mined in one block, and
forge 1.7.1 wrote their hashes crosswise: the Timelock's entry, nonce 2413, named
`0xa19537d40d7f617769bc833c149249dec239ef576bf91f6cd6e2a3f706118375`, whose receipt created the
proxy at nonce 2414, and the proxy's entry named the Timelock's transaction. Each receipt still
named the contract its transaction created.

## Decision

- **`setup-enforcer-graph.ts` sets up what the enforcer reads from the graph**, on one network
  per run, named with `--chain 13579` or `--chain 1155`, as the Intuition skill works on one
  network chosen explicitly, in this order:
  - the predicates `of`, `is domain of` and `is subdomain of` (ADR 0134), and the two account
    predicates;
  - the DAO's triple `(DAO, of, intuition.box)`;
  - the quests' domain `(Intuition.box Quest, is domain of, the DAO's triple)`;
  - the claim `(quest, is subdomain of, Intuition.box Quest)` of each scheduled quest, which the
    enforcer reads before a vote counts.
  - The triple's subject and object are named by term id, because an id that must stay final is
    never looked up by a label that duplicates can share (the skill: resolve by `term_id`):
    - `DAO` is `0x5dc027fe54ecf0c80c68c69ee2875d8cde2fbd969387845a516016b2784b4b52` on both
      networks: of the five atoms with that label, the most used, a Thing describing DAOs in
      general and tagging other DAOs;
    - `intuition.box` is `0x2cf7041d688c5c89d3a3771388d500214ba46c74e91d45f1c40081693ff8f34c` on
      1155, the plan's atom, and
      `0x76e66fa5096a3217fef9a4835d3952adc0d51552d3c82b301a5956563d6b7783` on 13579, the one of
      three that membership claims name;
    - on 2026-12-22, at block 12838493 on 1155 and 10250494 on 13579, `isAtom` is true for each,
      and `calculateAtomId` of each atom's data gives its id back;
    - `Intuition.box Quest` is `0x70e9055f0120aafbcea9d002f814de8b2bfdd45440a7b1c4497e8f0d39cb9f6c`
      on 1155 (ADR 0123) and
      `0xae2a10b4b578a90f843ca9b13ec2d6ee5471e0d67d9290852717e60ecab68659` on 13579, the collection
      the testnet enforcer already reads (ADR 0008).
  - The predicates are found as the skill finds a predicate: by label, the most used atom that
    is not a plain string. A missing one is pinned as a Thing (`pinThing`, every field, `""` when
    empty) through `pin.intuition.systems` with the key `INTUITION_PIN_API_KEY`, as the app's
    server and the other scripts pin, then created at the creation cost. The indexers of both
    networks serve no mutation (read on 2026-12-22), so the skill's pin through the network's
    endpoint no longer works. The account predicates keep the fields they were pinned with on
    13579 on 2026-12-08, so mainnet gets the same content.
  - The scheduled quests are the subjects of the `starts_on` triples a listed admin holds shares
    on, as the indexer finds them; the script keeps those whose `(quest, best of, Intuition.box
    Quest)` the chain holds, and leaves out the others. The admins, `best of`, `starts_on` and
    `ends_on` come from the network's manifest, or from options where it names none.
  - Where the network has a manifest, every id it names must match: the script stops on a
    difference.
  - It prints the six ids the deploy script pins (ADR 0136): the DAO's triple, the quests,
    `best of`, `is subdomain of`, `starts_on` and `ends_on`.
  - It runs dry unless told otherwise: it reads, prints the plan, and pins and sends nothing.
  - With `--send`, OWS signs each call without broadcasting it, at the wallet's own derivation
    index, and the script checks the recovered signer before it sends anything (13579, ADR
    0138).
  - With `--safe <address>`, it prints the same calls for the Safe to batch and, with `--out`,
    writes them in the Safe Transaction Builder's format; it sends nothing (1155, ADR 0138).
    With `--simulate` against a local anvil fork, it first runs them from the Safe's address.
  - After sending or simulating, it reads the network again and stops unless nothing is left to
    create.
- **`setup-mainnet.ts` keeps the quests and the values.** It loses the enforcer's step and the
  manifest.
- **`write-enforcer-manifest.ts` writes the manifest from the deployment itself.**
  - It reads the three contracts the deploy script created from Foundry's broadcast record, and
    takes each one's transaction and block from the receipt that names it as created, not from
    the hash forge wrote beside its entry.
  - It then reads the proxy's getters, `SUBDOMAIN_OF_ID` among them, its ERC-1967 implementation
    slot, and the Timelock's delay and roles.
  - It stops on any value that differs from the deploy script's: the vault, the
    DelegationManager, the offsets, a delay other than the launch's 0 or the raised 7 days (ADRs
    0132, 0141), an owner other than the pauser (ADR 0133), and the pauser as the Timelock's only
    proposer, canceller and executor.
  - It records the `is subdomain of` id and the Timelock's creation block, from which
    `RaiseUpgradeDelay` reads the Timelock's logs (`TIMELOCK_DEPLOYMENT_BLOCK`, ADR 0141).
  - It keeps the manifest's fields the deployment does not set, the publisher and the
    predicates, and records the commit Foundry deployed from.

## Alternatives considered

- **The DAO's triple and the predicates in `setup-mainnet.ts`**: one script on mainnet, but it
  changes Jeremie's script beyond the enforcer's seam, and the testnet rehearsal would still need
  another way to create the triple.
- **The addresses copied from the deploy script's log**: ADR 0126 refuses values copied by hand.
- **Each creation's transaction as forge's entry names it**: with the hashes written crosswise,
  the manifest's `deployTx` names the Timelock's transaction, and on 1155, where each transaction
  gets its own block, the Timelock's logs are read from the proxy's later block, so the writer
  refuses a good deployment.
- **Refusing a record whose entries and receipts disagree**: it stops the manifest of a good
  deployment over forge's bookkeeping, and the way out is a hand edit of the record, which ADR
  0126 refuses.

## Consequences

- The mainnet deployment runs `setup-enforcer-graph.ts`, the Foundry script, then
  `write-enforcer-manifest.ts`; `setup-mainnet.ts` ran on 2026-12-15. There is no testnet
  rehearsal (ADR 0139).
- The scripts sign with OWS in a third copy of the sign, check and send code, beside
  `setup-mainnet.ts` and `seed-testnet.ts`. One module for every script goes to FUTURE.md.
- The three scripts pin through `pin.intuition.systems`, run with
  `bun --env-file=../../apps/web/.env` for the key.
- On 2026-12-22 the dry run on 13579 found the tree's three predicates, the DAO's triple and the
  quests' domain missing, the account predicates created, and three scheduled quests to file.
  On 1155 the account predicates are missing too.
- Whoever sends pays the creation costs: a test wallet on 13579, the DAO's Safe on 1155, which
  receives them before the batch (ADR 0138).
- A quest an admin schedules after the run needs its claim before delegated votes on it count:
  the app creates it when the admin schedules (ADR 0134).
- The manifest's `deployTx` and `deployBlock` are the proxy's creation as its receipt records it,
  which differs from forge's entry whenever forge writes the hashes crosswise.
- The raise's `TIMELOCK_DEPLOYMENT_BLOCK` takes its value from the manifest's `timelockBlock`, since
  the broadcast record stays in an ignored folder of the checkout that deployed.
