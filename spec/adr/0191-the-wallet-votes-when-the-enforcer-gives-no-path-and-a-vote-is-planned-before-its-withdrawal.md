# 0191. The wallet votes when the enforcer gives no path, and a vote is planned before its withdrawal

**Status:** Accepted (user, 2026-12-29): the wallet signs the vote when the path cannot be read, and
the stakes are planned before the withdrawal is sent, both proposed by saulodigital in their review
of the stack. How the planner tells the enforcer's answer from a node's failure, where the reason
comes among the others, its sentence and what the panel shows are Claude's, reported to the user
**Date:** 2026-12-29
**Supersedes in part:** 0168 (an enforcer that does not answer `IS_DOMAIN_OF_ID()` is an error: for
the owner's own vote it is now a reason the wallet signs)
**Extends:** 0070 (the cases in which the wallet signs the vote, with one line saying why), 0176 (a
stake is checked against the chain before it is sent)
**Follows:** 0013 and 0052 (a line whose other side the wallet holds is refused, and blocks the own
vote whole), 0059 and 0061 (the carrier's vote), 0154 (every link is given the path up to the DAO),
0161 (no v3 on 13579)
**Details:** `packages/core/src/delegation/own-vote.ts` (`planOwnVote`, `votePathOf`,
`readOwnLines`), `carrier-vote.ts` (`planCarrierVote`) and `read-failure.ts`;
`apps/web/src/voting/use-own-vote.ts` and `stake-distribution.tsx` (`handleSubmit`)

## Context

Since ADR 0154 every link of a chain is given the vote's path up to the DAO, and the app reads that
path on the enforcer (`readVotePath`). The hook of the own vote read it first, together with the
entries, before it knew who would cast the vote. The review of the stack by saulodigital found two
faults that follow from it.

- **Nobody could vote where the enforcer has no tree.** 13579's enforcer predates the tree (ADR
  0161) and reverts on `IS_DOMAIN_OF_ID()`. ADR 0168 made that an error, and its consequences say
  the delegation flows fail there. The read came before the choice between the key and the wallet,
  so the wallet of someone who never delegated was stopped too, though a wallet's own deposit
  needs no path.
- **A vote that changes sides could lose its stake.** The form sent the withdrawals, then planned
  the stakes. A plan that stopped there, for the path, a key to top up, a refused line or a node
  that fails, left the person with the old side withdrawn and nothing on the new one. On 13579 the
  first fault made it certain. It could already happen before, for the other causes.

## Decision

- **The path is read only for a vote the delegation account casts.** `planOwnVote` reads it last of
  its reasons, after the lines, the manager link, the key and the budget. A vote the wallet signs
  for another reason never asks for it.
- **When the enforcer cannot give the path, the wallet signs the vote.** It is one more reason
  beside ADR 0070's, `no-vote-path`, and its line is "The quest’s path to the DAO cannot be read:
  your wallet signs this vote". "Cannot give" means the contract's own answer: a revert, or no
  data at all. A node or a network that fails says nothing of the enforcer, so its error is shown
  as it is and nothing is sent.
- **A carrier's plan reads the path whoever casts its own lines,** since every voice it carries
  gives the path. Without it the wallet signs the carrier's own lines and no carried voice is
  planned, so the form says of none that it waits.
- **A vote's stakes are planned before anything is sent.** The form checks what is held (ADR 0176),
  plans the stakes, and only then sends the withdrawals. A plan that asks for a top-up, names a
  refused line or fails stops there: the panel shows the stake as failed and the withdrawal as not
  sent.
- **The plan is told which sides are withdrawn whole.** A stake that takes the place of the other
  side is planned while that side is still held. The form names the terms it withdraws whole, and
  the planner refuses no line for a stake on one of them (ADRs 0013, 0052). A side withdrawn in
  part still refuses.
- **The plan made before the withdrawals is the one cast after them.** The browser key's own runs
  of the vote, just before it signs (ADRs 0046, 0190), stay the last check.

## Alternatives considered

- **Hand the vote to the wallet on any failed read of the path:** a node's failure would move a
  vote from the voting account's budget to the wallet's own TRUST. Now that nothing is sent before
  the plan, an error costs one more click.
- **Read the path first and catch its failure in the hook:** the path would still be read for votes
  that never use it, and the rule for a contract's answer would live in the app, outside the
  planners the scripts and the tests run.
- **Plan again after the withdrawals:** fresh floors, at the price of every read made twice and of
  a second plan that may differ from the first. A withdrawal changes no vault a stake of the same
  vote is planned on, since the two sides of a claim are two vaults, so the first plan holds for
  as long as the withdrawal takes, within its slippage floor.
- **A reason of its own for each carried voice** when the path cannot be read: the delegate's
  screen would need its words, for voices nobody can cast on that enforcer.
- **Take the enforcer out of 13579's manifest** (the open point of ADR 0168): the wallets would
  vote, with the guard of pull request #139 for a network with no deployment. That stays the
  user's and Jeremie's decision. This ADR makes the own vote work on 13579 under either answer.

## Consequences

- On 13579 every wallet can vote again. An account that is set up there votes from its wallet,
  with the line above. The delegation flows still fail there (ADR 0168).
- `prepare` of `useOwnVote` takes the terms withdrawn whole as a second argument. The planners take
  the path as a value, as the scripts and the fork tests give it, or as a function that reads it.
- The rule for a contract's own answer has its module, `read-failure.ts`.
- The time between the plan and the cast grows by the withdrawal's. A price that moves past the 1%
  floor in between is refused by the key's own run, with the withdrawal already sent. The form
  keeps the vote, so the stake is sent again (ADR 0176).
- Pull request #139 lets the wallet vote where no enforcer is deployed. It and this change return
  the same plan, a vote the wallet signs, from two guards of `prepare` that do not overlap.
- **Open, the user and Jeremie decide:** whether the wallet also signs a vote the enforcer refuses
  before anything is sent, during a pause for one.
