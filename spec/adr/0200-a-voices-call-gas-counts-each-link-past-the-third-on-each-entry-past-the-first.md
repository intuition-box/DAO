# 0200. A voice's call gas counts each link past the third on each entry past the first

**Status:** Accepted (user, 2026-12-30): a third term, for the voice the two terms of ADR 0190
leave out. Its value, the states it is sized on, that an expiry gets no term of its own and what
the fork suite holds are Claude's, reported to the user
**Date:** 2026-12-30
**Supersedes in part:** 0190 (the call gas of a voice has two terms, and a voice of eight links on
27 entries or more, all staked AGAINST, does not fit and is refused)
**Follows:** 0190 (the formula, its measures, and the third term among its alternatives), and
findings N-10 and N-11 of the reviewer's pass of the gas tests of the launch's fork suite
(`contracts/SECURITY_REVIEW.md`)
**Details:** `packages/core/src/delegation/vote.ts` (`buildVotesCall`);
`contracts/test/fork/MainnetLaunch.fork.t.sol`, "A vote's gas on a quest and on the deepest path";
`contracts/SECURITY_REVIEW.md`, "A third term in a vote's call gas, and the states the suite had
not measured"

## Context

ADR 0190 gives a vote's call 500,000 gas plus, for each voice, 1,000,000, 200,000 for each link
past the third and 110,000 for each entry past the first. Its measures showed that a link past the
third also adds gas for each entry, 2,600 to 4,100, which the two terms do not count. The margin
of a voice's first 1,000,000 paid for it in every measured case but one: a voice of eight links on
27 entries or more, all staked AGAINST. The app refuses that voice before it sends anything, and
ADR 0190 kept to the two terms the review of #111 proposed.

The reviewer's pass of those tests then measured what the suite had left out:

- **An expiry.** The app gives a delegation or a relay an expiry as a second caveat, the
  framework's `TimestampEnforcer`, and accepts one on every link below the manager link. The pages
  sign none today. A link that expires costs 19,700 to 22,500 more, and with an expiry on every
  such link the voice ADR 0190 leaves out stops fitting at 21 entries, not 27 (finding N-10).
- **The costlier stake** is the wallet's first on an entry, not the entry's first (finding N-11).
  The suite's wallets hold no position, so its figures were the costlier ones already.

The suite measures a third state that costs more, which its section of the security log records:
the vault's first deposit of an epoch.

So the app refused more voices than ADR 0190 says. And under two terms the gas a voice has to
spare shrinks as the voice grows: on eight links, each entry costs about 132,000 where the formula
adds 110,000.

## Decision

- **The call gas of a voice gains a third term: 5,000 for each link past the third on each entry
  past the first.** A vote's call gas is 500,000 plus, for each voice, 1,000,000, 200,000 for each
  link past the third, 110,000 for each entry past the first, and 5,000 for each such link on each
  such entry. The largest voice the app builds on a quest, eight links on 32 entries, gets
  6,685,000 where it got 5,910,000.
- **The 200,000 and the 110,000 of ADR 0190 stand.** A voice of three links or fewer, or on one
  entry, gets the gas it got.
- **The term is sized on the costliest voice the suite measures:** eight links, the seven below
  the manager link each carrying an expiry, staked AGAINST on 32 entries, the wallet's first stake
  on each, as the vault's first deposit of an epoch. 5,000 is the least round value with which
  that voice keeps no less gas to spare than the longest chain keeps on one entry, and than the
  shortest chain a carrier passes on keeps on as many entries. Between other voices the spare need
  not grow: on one entry, each link past the third leaves a little less.
- **An expiry gets no term of its own.** The margin of a voice's first 1,000,000 pays for it. The
  suite measures that it does on the shortest chain a carrier passes on and on the longest.
- **A single voice on a quest is no longer refused for its size,** in any state the suite
  measures. The run under the limit and its sentence stand as ADR 0190 decides them, for a vote
  that still fails that run.
- **The launch's fork suite holds the term from below.** The costliest voice fits, and the largest
  voice keeps at least the gas to spare that it keeps on one entry and that three links keep on as
  many entries.

## Measures

Taken as ADR 0190's: on a fork of 1155 at block 13,158,143, on the enforcer v3 the deploy script
deploys on the fork, for a vote of one voice on quest 1, one `depositBatch`, the wallet's first
stake on each entry. "Least" is the least call gas limit under which the operation casts the vote,
to 1,000. "Costliest" is the state the term is sized on: an expiry on every link below the manager
link, the stakes AGAINST, the vault's first deposit of an epoch from a wallet that deposited in an
earlier one.

| State | Links | Entries | Stakes | Least | The app gives | To spare |
|---|---|---|---|---|---|---|
| ADR 0190's | 8 | 32 | FOR | 5,646,484 | 6,685,000 | 1,038,516 |
| ADR 0190's | 8 | 32 | AGAINST | 6,027,343 | 6,685,000 | 657,657 |
| Links that expire | 3 | 1 | FOR | 988,281 | 1,500,000 | 511,719 |
| Links that expire | 8 | 1 | FOR | 2,051,757 | 2,500,000 | 448,243 |
| The first deposit of an epoch | 8 | 32 | FOR | 5,718,750 | 6,685,000 | 966,250 |
| Costliest | 8 | 1 | AGAINST | 2,135,741 | 2,500,000 | 364,259 |
| Costliest | 3 | 32 | AGAINST | 4,515,625 | 4,910,000 | 394,375 |
| Costliest | 8 | 32 | AGAINST | 6,247,069 | 6,685,000 | 437,931 |

A run of the suite's helpers at the same block, not kept in the suite, gave the points between, in
the costliest state: 1,065,429 for three links on one entry, 2,267,578 for eight links on 2
entries, 4,124,023 on 16, and 4,825,194 for four links on 32. The app gives them 1,500,000,
2,635,000, 4,525,000 and 5,265,000.

- **In the costliest state an entry past the first costs about 132,600 on eight links and 111,300
  on three,** so each link past the third adds about 4,300 to each entry.
- **A link past the third costs about 346,300 on 32 entries and 214,100 on one,** as means: on
  32 entries the fourth link costs 310,035 and each link past it 355,322 to 355,654 (the
  reviewer's pass of the third term, "The grid", in `contracts/SECURITY_REVIEW.md`).
- **The formula now adds 135,000 for an entry on eight links and 355,000 for a link on 32
  entries.** The largest voice therefore keeps more gas to spare than the two it is compared
  with: 437,931 on eight links and 32 entries, for 364,259 on eight links and one entry and
  394,375 on three links and 32 entries. The spare does not grow with every link: on one entry
  each link past the third leaves about 14,000 less, and on 32 entries each link past the fourth
  leaves 322 to 654 less. The longest chain on one entry is the voice nearest to its limit.
- **With 4,000 the largest voice would keep 282,931, and with 4,500, 360,431:** less than the
  364,259 it keeps on one entry. Run as changes of the suite's copy of the term, each fails the
  suite's comparison. With no third term the suite fails on the largest voice AGAINST, 6,027,343
  for 5,910,000, and on the costliest, 6,247,069 for 5,910,000.
- **A link past the third that expires costs more than the formula adds for it:** about 212,700
  on one entry, and 214,100 in the costliest state, for 200,000. The longest chain, whose seven
  links below the manager link all expire, still has 364,259 to spare.

## Alternatives considered

- **Raise the two terms** to what a link costs on one entry and an entry on eight links, about
  215,000 and 135,000: every voice of three links would then get 25,000 more for each entry than
  it needs, 775,000 on 32 entries, and the browser key's float has to cover the whole gas limit of
  its transaction at the node's price.
- **A term for each link that expires:** exact, but the formula would have to read each link's
  caveats, and the margin already pays for an expiry with 364,259 to spare at the least. The pages
  sign no expiry today.
- **4,000 or 4,500,** nearer the 4,300 measured: the costliest voice fits, but it then keeps
  282,931 or 360,431 to spare, less than the longest chain keeps on one entry, and becomes the
  voice nearest to its limit.
- **Keep refusing the voice,** as ADR 0190 does: the voices refused were more than it recorded,
  from 21 entries once the links expire, and a carrier at the end of a long chain could not repeat
  its own lines on them.
- **Estimate the gas of each vote:** set aside by ADR 0190, for the same reasons.

## Consequences

- A voice of more than three links on more than one entry gets more call gas, up to 775,000 more
  for the largest, and its transaction a higher gas limit, which the browser key's float has to
  cover at the node's price. The operation still pays no fee, so the gas it leaves unused costs
  nothing.
- ADR 0190's consequence that a voice of eight links on 27 entries or more, all staked AGAINST, is
  refused with its sentence no longer holds on a quest.
- The suite's test of the voice that did not fit becomes a test of a voice sent under one step
  less call gas than it needs: the transaction lands, the EntryPoint reports the operation as
  failed, no entry gets a stake and the delegation stays unused. That is what the run under the
  limit spares a member.
- Nothing holds the formula from above: the suite fails when the app gives a voice too little gas,
  never when it gives too much.
- The measures are still taken on quests, two hops below the DAO, the only sessions the app votes
  on. ADR 0190's run on the deepest path, eight hops, needed 6,212,890 for eight links on 32
  entries, which the app's 6,685,000 now covers, and 2,479,491 of 2,500,000 on one entry, which
  leaves 20,509: less than seven expiries cost. The costliest state was not run there. The formula
  is measured again before a session is filed deeper than a quest, as ADR 0190 says.
- The suite's copy of the formula and the app's are two texts. The app's tests pin the app's
  constants, and the suite's comments name them. Nothing fails when only one of the two changes.
- ADR 0190's two runs before signing, what the second run refuses and its sentence stand.
