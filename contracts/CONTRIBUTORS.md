# Who shaped the enforcer

This file records who shaped each version of `QuestVoteEnforcer` deployed on Intuition mainnet
1155: its implementation, its proxy and its Timelock. The commit that deployed a version, recorded
in `packages/core/deployments/1155.json` ([spec ADR 0127](../spec/adr/0127-the-enforcers-graph-and-manifest-have-scripts-of-their-own.md)),
holds this file as it was written for that deployment
([spec ADR 0149](../spec/adr/0149-the-deployed-commit-names-who-shaped-the-enforcer.md)). Each line links
to the work it credits. The repository holds no `1155.json` from v2's retirement until v3 is
deployed ([spec ADR 0163](../spec/adr/0163-the-quests-open-on-a-new-v3-proxy-and-the-v2-proxy-is-retired.md)):
v2's commit is named in its section below.

## The enforcer v3

v3 is v2's code with the domain tree: every domain of the DAO votes by the quests' rules, on a tree
read from the graph, through a path up to the DAO that every link checks
([`spec/plan/graph-domains.md`](../spec/plan/graph-domains.md), spec ADRs 0150 to 0163, 0166, 0167,
0169 and 0186 to 0188). It is deployed on a new implementation, proxy and Timelock, and the v2 proxy
is retired
([spec ADR 0163](../spec/adr/0163-the-quests-open-on-a-new-v3-proxy-and-the-v2-proxy-is-retired.md)). The
v2 sections below name who shaped the code v3 starts from; this one names who shaped what v3 adds.

Before this section, 15 commits on v3's branch touched `contracts/` since v2's deployed commit.
Wieedze made all of them, co-written with Claude, and chenyiheng162-byte co-wrote two, the launch's
rehearsal ([`2c24b51b`](https://github.com/intuition-box/DAO/commit/2c24b51b)) and the manager
link's check of the link below it ([`d0a9bb27`](https://github.com/intuition-box/DAO/commit/d0a9bb27)).

From the commit that wrote this section to
[`c39a1e64`](https://github.com/intuition-box/DAO/commit/c39a1e64), 20 more commits touched
`contracts/`, three of them merges. Wieedze made 19, co-written with Claude, and axionaut co-wrote
one, `initialize`'s check of its seven term ids
([`2005c120`](https://github.com/intuition-box/DAO/commit/2005c120)). chenyiheng162-byte made one,
on the script that runs the fork suites
([`dca09fe1`](https://github.com/intuition-box/DAO/commit/dca09fe1)), which reached the branch
through `dev`.

On pull request #111, five more commits change the launch's fork suite. The gas tests of
[`a5191172`](https://github.com/intuition-box/DAO/commit/a5191172) and of
[`35685cd4`](https://github.com/intuition-box/DAO/commit/35685cd4): Wieedze made both, co-written
with Claude and chenyiheng162-byte. The third term of a voice's call gas,
[`bb0c246a`](https://github.com/intuition-box/DAO/commit/bb0c246a), and the checks of the tests
with expiries, [`c3176683`](https://github.com/intuition-box/DAO/commit/c3176683) and
[`b65d3158`](https://github.com/intuition-box/DAO/commit/b65d3158): Wieedze made the three,
co-written with Claude. `bb0c246a`'s trailer also names chenyiheng162-byte, who did not propose
the third term: it is one of the alternatives of
[spec ADR 0190](../spec/adr/0190-a-votes-call-gas-grows-with-its-links-and-entries-and-the-app-runs-the-vote-under-it-first.md),
taken up for the reviewer's findings N-10 and N-11
([spec ADR 0200](../spec/adr/0200-a-voices-call-gas-counts-each-link-past-the-third-on-each-entry-past-the-first.md)).
Their part in #111 is in the table below.

### Changed the contract

| Who | What | Where it landed |
| --- | --- | --- |
| Wieedze, the lead developer, with Claude | Wrote the domain tree, its tests and the launch's rehearsal on 1155, from `GraphDomainScope`, which Wieedze wrote for Mission 10 | [Pull request #110](https://github.com/intuition-box/DAO/pull/110) |
| Jeremie ([jeremie-olivier](https://github.com/jeremie-olivier)) | Leaned with the lead developer, at the meeting of 2026-12-23, toward opening the quests on v3, so that members sign links with a depth from their first signature; decides after reviewing #110 to #113 | [Spec ADR 0158](../spec/adr/0158-the-quests-open-on-the-enforcer-v3.md), proposed |
| chenyiheng162-byte | Found that a delegation the owner's delegation account signs below the manager link with no enforcer, as an agent signer could, would vote again and again on one quest, since the manager link sets no use flag, and proposed the fix: each delegated link records its delegator, and the manager link requires that record ([comment](https://github.com/intuition-box/DAO/pull/100#issuecomment-8006744474), finding I-1) | [`d0a9bb27`](https://github.com/intuition-box/DAO/commit/d0a9bb27), co-written ([spec ADR 0167](../spec/adr/0167-a-delegated-vote-through-the-manager-link-needs-the-enforcer-on-the-link-below-it.md)) |
| axionaut | Reviewed the contract, the deploy script and the storage layout at `a7fad7c9` ([review](https://github.com/intuition-box/DAO/pull/110#pullrequestreview-6513196091)) and raised four points: `_checkedVote` reads the execution and the redeemer at fixed positions of `beforeHook`'s calldata, which no comment or test tied to its signature; `initialize` checked that three of its seven term ids were created, and the other four only against zero; a snapshot root signed on a link at depth 0 is never read; and a vote's gas on a path of eight hops under three links had no measure | [`2005c120`](https://github.com/intuition-box/DAO/commit/2005c120), co-written: `initialize` refuses any of its seven term ids nobody created, `beforeHook`'s NatSpec warns of the two positions and a fuzz test pins the record to the hash of what they hold, the NatSpec of `Terms` says why a root at depth 0 stays allowed, and two tests of the launch suite measure a vote's gas on a fork of 1155 ([spec ADR 0187](../spec/adr/0187-initialize-checks-every-term-id-and-a-link-at-depth-0-may-carry-a-snapshot-root.md)) |
| The `contract-reviewer` agent (Claude) | The reviewer passes of v3, on the domain tree, the upgrade's rehearsal, the launch's rehearsal, the fixes of I-1, the fix of H-1, the fixes of J-2 and J-3, and the 224-byte terms with `initialize`'s seven checks and a vote's gas, and their findings D-1 to D-7, E-1 to E-7, G-1 to G-5, H-1 to H-3, J-1 to J-3 and K-1 and K-2, with their fixes, and N-1 to N-7, with what is done with each; for H-1, a chain a caveat's hook redeems inside another spends the outer chain's record, with two proofs on a fork of 13579 and a fix binding the record to the vote, which ADR 0169 extends to the redeemer; for J-1, the case left to the outer chain's redeemer, and the guard that would close it; for N-4, the order of `initialize`'s seven checks, which no test pinned | [`SECURITY_REVIEW.md`](SECURITY_REVIEW.md), its last sections |

### Changed its tests or its CI

| Who | What | Where it landed |
| --- | --- | --- |
| chenyiheng162-byte | Reviewed the upgrade's rehearsal at `b43a8970` ([comment](https://github.com/intuition-box/DAO/pull/110#issuecomment-8004396732)): it carried no 160-byte link across the upgrade, its check of the links the Safe had not backed skipped itself once they were backed, and it could not run against the implementation that would be deployed. The first point came with tests that run, the third with a proposed fix | [`2c24b51b`](https://github.com/intuition-box/DAO/commit/2c24b51b), co-written: `MainnetLaunch.fork.t.sol` redeems the links the app signs on v3, a delegate who disables their manager link stops a voice signed on 224 bytes, and with `LAUNCH_ENFORCER` and `LAUNCH_DEPLOYER` the suite runs against the deployed contracts ([spec ADR 0163](../spec/adr/0163-the-quests-open-on-a-new-v3-proxy-and-the-v2-proxy-is-retired.md)) |
| chenyiheng162-byte | A workflow that runs the fork suites every night and on demand, once it reaches `main` ([#103](https://github.com/intuition-box/DAO/pull/103), for issue #93): `bun run test:fork` finds every fork suite, those of `contracts/test/fork` included, runs each on its own anvil fork, of 1155 for a suite that reads `INTUITION_MAINNET_RPC`, and tells a failing test from a lost RPC | Merged into `dev` on 2026-12-28 |
| chenyiheng162-byte | Reviewed pull request #111 twice on a fork of 1155 ([comment](https://github.com/intuition-box/DAO/pull/111#issuecomment-8008001844), [review](https://github.com/intuition-box/DAO/pull/111#pullrequestreview-6507300360)). The first found that the gas the app gave a `handleOps` transaction counted neither its data's gas nor what the EntryPoint holds back from the call's limit, so that five relayed voices or six delegated ones in one user operation cast nothing, and asked for a test of a many-voice call. The second found that on v3 the call gas of a vote, fixed by chain, no longer covered a voice on seven entries or a chain of six links. Each came with a fix that ran | [`a5191172`](https://github.com/intuition-box/DAO/commit/a5191172), co-written: the launch suite measures the call gas the app gives a vote, from one link on one entry to two voices of eight links on 32 entries. [`35685cd4`](https://github.com/intuition-box/DAO/commit/35685cd4), co-written: it casts each vote in a `handleOps` transaction of the gas the app gives it, eight owners' voices in one operation included ([spec ADR 0190](../spec/adr/0190-a-votes-call-gas-grows-with-its-links-and-entries-and-the-app-runs-the-vote-under-it-first.md)). [`8e06263c`](https://github.com/intuition-box/DAO/commit/8e06263c): the sender adds the gas of posting a transaction's data, which the first review found the formula did not count ([spec ADR 0202](../spec/adr/0202-the-sender-adds-the-gas-of-posting-a-transactions-data-to-the-gas-the-app-sets.md)); its trailer names only Claude, so the commit that writes this sentence carries their credit |

### Reviewed it, with no change

No one yet.

### Proposed, compared after the deployment

No proposal yet. ADR 0147's rule applies to v3 as it does to v2.

## The enforcer v2

v2 was deployed on 2026-12-23 from commit `80641d26`, and v3 replaces it on a new proxy
([spec ADR 0163](../spec/adr/0163-the-quests-open-on-a-new-v3-proxy-and-the-v2-proxy-is-retired.md)).

### The three contracts

The deployment made three contracts. Only the implementation is this repository's code: the proxy
and the Timelock are OpenZeppelin's, unchanged, which the deploy script sets up and hands to the
DAO's Safe.

| Contract | Address on 1155 | Its code | Shaped by, in the sections below |
| --- | --- | --- | --- |
| The implementation, `QuestVoteEnforcer`: the caveat every Quest delegation runs | `0x07710ab2f3c2Bf0552332c688732482EDf1e6b98` | [`src/QuestVoteEnforcer.sol`](src/QuestVoteEnforcer.sol), on OpenZeppelin Contracts Upgradeable 5.0.2 and MetaMask's Delegation Framework 1.3.0, as [`soldeer.lock`](soldeer.lock) pins them | Wieedze with Claude; AmateurGenius's reviews (#81, #83); Jeremie's decisions on the admin list and the domains ([spec ADRs 0133](../spec/adr/0133-the-daos-safe-owns-the-admin-list.md) and [0134](../spec/adr/0134-the-daos-domains-hang-from-its-triple-by-is-domain-of.md)); chenyiheng162-byte's review; the Trail of Bits passes and the reviewer passes |
| The proxy, an `ERC1967Proxy`: the address every delegation names, which an upgrade keeps | `0x22AD5425b1e64e48D57f869C84b09853c31EdDC6` | OpenZeppelin Contracts 5.0.2, as the Delegation Framework 1.3.0 vendors it. Its upgrade rule, UUPS through the Timelock alone, is in the implementation | Wieedze's proposal ([#60](https://github.com/intuition-box/DAO/pull/60)); AmateurGenius's review of the options ([#82](https://github.com/intuition-box/DAO/pull/82), [spec ADR 0110](../spec/adr/0110-the-enforcer-is-upgradeable-behind-a-timelock.md)) |
| The Timelock, a `TimelockController`: the delay an upgrade waits | `0x834307EAC7E3012e0B8f47200F0c518F69e1B696` | OpenZeppelin Contracts 5.0.2, deployed with a delay of 0, the Safe as its only proposer, canceller and executor, and no admin ([`script/DeployQuestVoteEnforcer.s.sol`](script/DeployQuestVoteEnforcer.s.sol), [spec ADR 0119](../spec/adr/0119-the-deploy-script-hands-the-timelock-and-the-pause-to-the-safe.md)) | AmateurGenius's review of the options (#82, spec ADR 0110); Jeremie's decisions on the Safe and the delay ([spec ADRs 0131](../spec/adr/0131-the-daos-safe-on-intuition-starts-at-one-signature-of-three.md) and [0132](../spec/adr/0132-the-upgrade-delay-starts-at-zero-and-the-safe-raises-it-to-seven-days.md)); chenyiheng162-byte's points on #60; the reviewer's finding A-1, which keeps the raise of the delay until no operation is pending ([spec ADR 0141](../spec/adr/0141-the-safe-raises-the-upgrade-delay-only-once-no-operation-is-pending.md)) |

Most of this work reached the code through reviews and proposals that the lead developer applied.
Git alone does not show it: before this file, 94 commits touched `contracts/`. Wieedze made 92 of
them, co-written with Claude. Jeremie made one, the rename to "delegation account"
([spec ADR 0098](../spec/adr/0098-the-delegation-manager-is-renamed-delegation-account.md)), and
Saulo one, the spelling of a name.

### Changed the contract

| Who | What | Where it landed |
| --- | --- | --- |
| Wieedze, the lead developer, with Claude | Wrote the contract, its deploy scripts and its tests | [Pull request #100](https://github.com/intuition-box/DAO/pull/100) |
| AmateurGenius | Reviewed the options for an upgradeable enforcer ([#82](https://github.com/intuition-box/DAO/pull/82)) | UUPS behind a Timelock the Safe drives ([spec ADR 0110](../spec/adr/0110-the-enforcer-is-upgradeable-behind-a-timelock.md)) |
| AmateurGenius | Compared the predicates between domain levels ([#81](https://github.com/intuition-box/DAO/pull/81)) | `is domain of` and `is subdomain of`, chosen with this comparison at the meeting of 2026-12-22 ([spec ADR 0134](../spec/adr/0134-the-daos-domains-hang-from-its-triple-by-is-domain-of.md)) |
| AmateurGenius | First review of the enforcer and its security review ([#83](https://github.com/intuition-box/DAO/pull/83)) | F2: both dates of a delegated vote come from one admin ([spec ADR 0121](../spec/adr/0121-both-dates-of-a-delegated-vote-come-from-one-admin.md)). F4: only the canonical `DelegationManager` runs the hook ([spec ADR 0122](../spec/adr/0122-only-the-canonical-delegation-manager-runs-the-hook.md)). F3: the framework's caveats bound the manager link ([spec ADR 0130](../spec/adr/0130-the-manager-link-carries-three-of-the-frameworks-caveats.md)). F6: an own vote is on the default curve ([spec ADR 0128](../spec/adr/0128-an-own-vote-is-on-the-default-curve-too.md)) |
| Jeremie ([jeremie-olivier](https://github.com/jeremie-olivier)) | Decided with the lead developer, at the meeting of 2026-12-22: the DAO's Safe at one signature of three, the upgrade delay from 0 to 7 days, the Safe owning the admin list, the domain tree, and the reference pull request | Spec ADRs [0131](../spec/adr/0131-the-daos-safe-on-intuition-starts-at-one-signature-of-three.md), [0132](../spec/adr/0132-the-upgrade-delay-starts-at-zero-and-the-safe-raises-it-to-seven-days.md), [0133](../spec/adr/0133-the-daos-safe-owns-the-admin-list.md), [0134](../spec/adr/0134-the-daos-domains-hang-from-its-triple-by-is-domain-of.md), [0135](../spec/adr/0135-outside-work-on-the-contracts-goes-through-one-reference-pull-request.md) |
| Three passes with Trail of Bits' skills, run by Claude | Maturity and audit readiness, a contract review, and the secure workflow, on 2026-12-22. No critical or high; both mediums fixed | [`audits/2026-12-22.md`](audits/2026-12-22.md); spec ADRs 0128 and 0130 |
| The `contract-reviewer` agent (Claude) | The reviewer passes and their findings, from A-1 to C-4, with their fixes | [`SECURITY_REVIEW.md`](SECURITY_REVIEW.md), its last sections |

### Changed its tests or its CI

| Who | What | Where it landed |
| --- | --- | --- |
| Intellihackz | CI builds and tests `contracts/` on every pull request ([#98](https://github.com/intuition-box/DAO/pull/98), for issue #89) | Merged into `dev` on 2026-12-22 |
| chenyiheng162-byte | Confirmed finding F-3 by running the fork suites: `delegation.fork.test.ts` ran none of its seven tests ([comment](https://github.com/intuition-box/DAO/pull/100#issuecomment-7966598809)) | The suite is removed ([`368171e6`](https://github.com/intuition-box/DAO/commit/368171e6)) |
| axionaut | Removes the same suite in [#84](https://github.com/intuition-box/DAO/pull/84) | `368171e6` does what #84 does |

### Reviewed it, with no change

| Who | What |
| --- | --- |
| chenyiheng162-byte | [Review at `6c0afae0`](https://github.com/intuition-box/DAO/pull/100#pullrequestreview-6469565286): the unit and fork suites, the storage layout check, the deploy script's chain checks, and 21 one-line mutations, all caught. `contracts/src`, `contracts/script` and `contracts/test` are the same at the deployed commit |
| chenyiheng162-byte | [Two points on #60](https://github.com/intuition-box/DAO/pull/60#issuecomment-7983239217): the admin list sits outside the Timelock, which [spec ADR 0133](../spec/adr/0133-the-daos-safe-owns-the-admin-list.md) chose, and the note's lines that #100 made out of date |

### Proposed, compared after the deployment

No proposal lands before the deployment. After it, the proposals for each finding are compared
and the best one lands
([spec ADR 0147](../spec/adr/0147-nobody-takes-a-finding-and-the-best-proposal-lands-after-the-deployment.md)).
A proposal that lands names its author in its commit, with a `Co-authored-by` line, and moves to
the sections above.

| Finding | Who | Proposal |
| --- | --- | --- |
| F-5 | AmateurGenius | [`3d77d518`](https://github.com/AmateurGenius/DAO/commit/3d77d518), [comment](https://github.com/intuition-box/DAO/pull/100#issuecomment-7972609656) |
| C-3 | AmateurGenius | [`d44cadf6`](https://github.com/AmateurGenius/DAO/commit/d44cadf6), [comment](https://github.com/intuition-box/DAO/pull/100#issuecomment-7988060423) |
| U-5 | chenyiheng162-byte | [`b6633c87`](https://github.com/chenyiheng162-byte/DAO/commit/b6633c87433c0d449a4e1a359e721f23291f7cdf), [comment](https://github.com/intuition-box/DAO/pull/100#issuecomment-7974412560) |
| Offsets | chenyiheng162-byte | The diff in [this comment](https://github.com/intuition-box/DAO/pull/100#issuecomment-7974559248) |
