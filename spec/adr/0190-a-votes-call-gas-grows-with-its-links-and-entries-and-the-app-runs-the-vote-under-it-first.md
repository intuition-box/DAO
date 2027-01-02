# 0190. A vote's call gas grows with its links and entries, and the app runs the vote under it first

**Status:** Accepted (user, 2026-12-29): the two constants, proposed by chenyiheng162-byte in the
review of #111, and the run under the limit. How that run is made, and its sentence, are Claude's,
reported to the user
**Date:** 2026-12-29
**Supersedes in part:** 0046 (the call gas is 500,000 plus 1,000,000 per chain; a vote is simulated
once, with no gas limit)
**Follows:** 0032 (the browser key sends the delegation account's user operations), 0150 and 0154
(every link of a chain walks the vote's path), and the review of #111 by chenyiheng162-byte
(2026-12-25)
**Details:** `packages/core/src/delegation/vote.ts` (`buildVotesCall`);
`packages/core/src/delegation/redemption.ts` (`simulateRedemption`);
`packages/core/src/delegation/revert-messages.ts` (`CALL_GAS_SHORT_MESSAGE`);
`contracts/test/fork/MainnetLaunch.fork.t.sol`, "A vote's gas on a quest and on the deepest path"

## Context

A vote through the delegation account is a user operation its browser key signs and sends to the
EntryPoint itself (ADR 0032). No bundler estimates its gas, so the app sets it. ADR 0046 gave the
operation's call 500,000 gas plus 1,000,000 per chain, from the stress test on the first enforcer.

On the enforcer v3 every link of a chain walks the vote's path up to the DAO and checks every entry
of the vote (ADRs 0150, 0154). The review of #111 ran the app's scenarios on a fork of 1155 and
found two votes above that limit: a relayed voice on 7 entries used 1,544,766 gas for a limit of
1,500,000, and a chain of six links on one entry needed more than 1,500,000 too.

The simulation of ADR 0046 does not see it: it runs with no gas limit, so it passes. The operation
is then sent, and its call runs out of gas inside `handleOps`, which does not revert. The browser
key pays the transaction, no stake is placed, and the app says only "The account's call reverted".

## Decision

- **The call gas of a vote is 500,000, plus for each voice 1,000,000, 200,000 for each link past
  the third and 110,000 for each entry past the first.** A voice's links count its manager link, so
  a relayed voice has three. A voice that deposits nothing is left out of the call, as before, and
  adds nothing.
- **Before it signs, the app runs the vote twice.** The first run is ADR 0046's: from the
  delegation account, on the DelegationManager, with no gas limit, so that a revert names its
  cause. The second run is made only when the first passes. It is the operation's own call: from
  the EntryPoint, on the delegation account, with the call gas above left once the data's intrinsic
  gas is paid.
- **A vote that fails the second run is not sent.** Nothing is signed, and the member reads "This
  vote is too large to send at once: vote on fewer entries or carry fewer voices." Any revert of
  that run counts, whatever it says, and so does the node's "out of gas": the first run passed, so
  the limit is the only difference. A failure of the node or of the network keeps its own message.
- **The launch's fork suite measures the formula** over what the app can send, and checks the
  second run against the operation.

## Measures

Taken on a fork of 1155 at block 13,158,143, on the enforcer v3 the deploy script deploys on the
fork, for votes on quest 1, two hops below the DAO. Each voice is one `depositBatch`, as the app
sends it, and the first stake on its entries, the costlier one. "Least" is the least call gas limit
under which the operation casts the vote, to 1,000.

| Voices | Links | Entries | Stakes | Least | The app gives |
|---|---|---|---|---|---|
| 1 | 3 | 1 | FOR | 947,265 | 1,500,000 |
| 1 | 4 | 1 | FOR | 1,140,625 | 1,700,000 |
| 1 | 6 | 1 | FOR | 1,527,343 | 2,100,000 |
| 1 | 8 | 1 | FOR | 1,914,062 | 2,500,000 |
| 1 | 8 | 1 | AGAINST | 1,926,757 | 2,500,000 |
| 1 | 3 | 7 | FOR | 1,579,101 | 2,160,000 |
| 1 | 3 | 10 | FOR | 1,894,531 | 2,490,000 |
| 1 | 3 | 32 | FOR | 4,273,437 | 4,910,000 |
| 1 | 3 | 32 | AGAINST | 4,415,038 | 4,910,000 |
| 1 | 8 | 32 | FOR | 5,646,484 | 5,910,000 |
| 2 | 6 | 10 | FOR | 4,650,390 | 5,680,000 |
| 2 | 8 | 32 | FOR | 10,274,413 | 11,320,000 |
| 1 | 8 | 32 | AGAINST | 6,027,343 | 5,910,000 |

Eight links is the longest chain the app builds (`MAX_CHAIN_LENGTH`), and 32 entries the most one
execution names (`MAX_TERMS_PER_CALL`).

- **A link past the third costs about 193,400,** and an entry past the first 105,000 to 112,000.
- **Each link past the third also adds 2,600 to 4,100 for each entry,** which the formula does not
  count. The margin of the first 1,500,000 pays for it, in every case but the last row.
- **A stake AGAINST costs more than a stake FOR:** every link reads the vault once more for each
  entry staked AGAINST.
- **One kind of voice does not fit:** eight links on 27 entries or more, all staked AGAINST. The
  suite pins it at 32 entries. A run of its helpers at the same block, not kept in the suite, placed
  the edge: 5,232,421 for 5,250,000 at 26 entries, 5,365,234 for 5,360,000 at 27.
- **A second voice costs less than the first,** since the first has already read the entries'
  vaults: the second of the two largest adds 4,627,929 where the app gives 5,410,000.
- **The second run needs about 4,000 more gas than the operation** (500,976 for 497,069 on an own
  vote, 5,650,390 for 5,646,484 on the largest voice). It reads the delegation account's code and
  its implementation slot cold, which an operation's validation has already read.
- **On 1155 the node also takes the gas of posting the data out of the gas of a call:**
  `NodeInterface.gasEstimateL1Component` gave 8,345 for an own vote on one entry and 36,756 for the
  largest voice on 2026-12-29, and 0 on 13579.

## Alternatives considered

- **Estimate the gas of each vote** (`eth_estimateGas` of the delegation account's call): the node
  searches for the least gas that passes, to within 1.5%, at the cost of many runs, and the result
  needs a margin of its own. A fixed formula is the same for every member and the fork suite can
  check it.
- **One higher limit for every voice:** simpler, and unused gas costs nothing. The browser key's
  float has to cover the whole gas limit of its transaction at the node's price (`floatCovers`), so
  every vote would need the float of the largest. And a limit set once holds only until a vote
  outgrows it, as ADR 0046's did.
- **Run `handleOps` as a dry run:** the EntryPoint catches the account's failure and returns
  nothing, so the run passes either way (ADR 0046).
- **Put a forwarder at the EntryPoint's address with a state override,** to give the call its exact
  gas and the operation's warm reads: exact, at the price of bytecode written by hand and of an
  override every wallet's node would have to accept. The second run errs by about 4,000 gas, on the
  side of refusing.
- **A third term, for each link past the third on each entry past the first:** it would cover the
  one kind of voice that does not fit. The review proposed two terms, and this record keeps to
  them.

## Consequences

- A vote with more links or more entries gets more call gas, and its transaction a higher gas
  limit, which the browser key's float has to cover at the node's price. The operation still pays
  no fee, so the gas it leaves unused costs nothing.
- Planning a vote costs one more `eth_call` for each plan the chain accepts.
- The second run refuses a little before the chain would: by about 4,000 gas everywhere, and on
  1155 by the gas of posting the data as well. A vote within that distance of its limit is refused
  though it would pass.
- A voice of eight links on 27 entries or more, all staked AGAINST, is refused with its sentence.
  Its carrier casts it on fewer entries: a carried voice repeats the carrier's own lines.
- The measures are taken on quests, two hops below the DAO, the only sessions the app votes on. A
  link costs more on a deeper path, about 258,000 on the deepest (eight hops), where the suite
  measures chains of up to three links. One run at the same block, not kept in the suite: eight
  links fit there on one entry (2,479,491 for 2,500,000) and not on 32 (6,212,890 for 5,910,000).
  The formula is measured again before a session is filed deeper than a quest.
- The gas of the browser key's transaction is still the fixed sum of ADR 0046 and does not count
  the gas of posting its data on 1155: 9,721 for an own vote on one entry and 38,254 for the largest
  voice on 2026-12-29. The fork suite's helpers put the gas that transaction leaves unused at
  427,000 to 463,000, so the parent chain's price would have to rise about 11 times before the
  largest voice's transaction ran short, and about 47 times for the smallest. Counting that gas is
  not decided here.
- ADR 0046's first run, its reasons and its reading of an empty revert stand.
