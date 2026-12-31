# 0203. The enforcer v3 is deployed on 13579 too

**Status:** Accepted (user, 2026-12-31): v3 on 13579, deployed by test account 1 with its domain
tree, the testnet's manifest naming it. The roles test account 1 holds there, the admins listed and
how the transactions are signed are Claude's, reported to the user
**Date:** 2026-12-31
**Supersedes in part:** 0161 (its first point: no v3 on 13579)
**Answers:** the open point of 0168 (deploy v3 on 13579, or take the enforcer out of its manifest)
**Follows:** 0110 (on testnet, which has no Safe, a test wallet holds the Safe's roles), 0138 (on
13579 a test wallet sends the graph script's calls), 0195 (the app asks the enforcer to read the
terms before the wallet signs them), 0196 (the app signs the 224-byte terms only)
**Details:** `packages/core/deployments/13579.json`;
`contracts/script/DeployQuestVoteEnforcer.s.sol`; `packages/core/scripts/setup-enforcer-graph.ts`;
`packages/core/scripts/write-enforcer-manifest.ts`

## Context

ADR 0161 tested the launch on v3 on 1155 alone: the 13579 enforcer is the deployment from before
the proxy, which cannot be upgraded, and the testnet was to have no use once the quests opened.
Since then the app signs the 224-byte terms only (ADR 0196), and asks the enforcer its manifest
names to read them before the wallet signs (ADR 0195). The 13579 enforcer,
`0xEF4bf8cD70729BD1121011D25b58830fD52328C6`, reads the 160-byte terms only: on 2026-12-31 its
`getTermsInfo` of 224 bytes reverted with `InvalidTermsLength(224)`. The app's setup therefore
stops on 13579 before the wallet's popup, with "Delegation is not available on this network yet:
your wallet can still vote", and no delegation flow can run there. ADR 0168 left the choice open.

The app starts on 13579 (`DEFAULT_NETWORK`), and the repository's rule runs a change to a flow that
sends transactions on 13579 first (`CLAUDE.md`, "Checks before pushing").

## Decision

- **v3 on 13579,** on a new proxy, through the deploy script, from the branch that carries the
  app's 224-byte terms.
- **Test account 1** (`trust-testing-account1`, `0x0478C3b20204AB3ab93241dFF3a04fA178Ae0F74`, HD
  index 0) deploys, and stands in for the Safe (ADR 0110): the owner who keeps the admin list, the
  pauser, and the Timelock's only proposer, canceller and executor. The Timelock's delay stays at
  0 there.
- **The admins listed** are the two of the testnet's manifest: test account 1 and Jeremie's admin,
  `0x868fE5943fc9F1f515b72601951eFA20B693Daf0`.
- **The domain tree** is created first by the graph script, which test account 1 runs with
  `--send`: the predicates `of`, `is domain of` and `is subdomain of`, the DAO's triple
  `(DAO, of, intuition.box)`, the quests' domain `(Intuition.box Quest, is domain of, the DAO's
  triple)`, and the claim `(quest, is subdomain of, Intuition.box Quest)` of each quest a listed
  admin scheduled. Creating a triple at its cost gives its creator no shares, so test account 1
  then backs each link of a path, the quests' domain and every claim, with the vault's minimum
  deposit, on the default curve, as the Safe's batch does on 1155 (ADRs 0154, 0163).
- **Every transaction is signed by OWS** at the wallet's own index, without broadcasting; its signer
  is recovered and compared with test account 1 before it is sent (`CLAUDE.md`, "Test wallets").
  Forge sends the deploy script's three transactions to a local relay that has them signed that way,
  so the broadcast record is forge's own. The relay is a one-off tool, not kept in the repository.
- **The manifest** is written by the manifest script from that record and the chain.
- **The whole sequence runs first on a local fork of 13579,** then on 13579.

## Alternatives considered

- **No v3 on 13579 (ADR 0161):** no delegation flow could run in the app on 13579; each would be
  tried first on 1155, with TRUST.
- **The enforcer out of the 13579 manifest (ADR 0168):** the app would offer no delegation on
  13579, and the same consequence.
- **An upgrade of the 13579 enforcer:** it is not behind a proxy.
- **A second test account deploys, so the deployer keeps no role, as on 1155 (ADR 0138):** closer to
  the mainnet launch, which the launch's fork suite already rehearses on a fork of 1155.

## Consequences

- The app's flows that send transactions run on 13579 again before 1155.
- The old enforcer stays on chain. A link signed for it stays live until its wallet revokes
  everything (ADR 0197); the app on this branch names it nowhere.
- A delegated vote on 13579 needs the window of a quest a listed admin scheduled, and no window is
  opened for a test. The setup, the own vote, a delegation and its revocation need none.
- A quest an admin schedules on 13579 later joins the tree once its claim exists and a listed admin
  backs it: the graph script, run again, creates the claim of every scheduled quest that has none.
- The docs' deployment pages name the testnet's new contracts.
