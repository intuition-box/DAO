# Delegated votes on values and budget lines

Status: brainstorm, 2026-12-22, for issue #96. Compared, and its recommendation was not taken:
on 2026-12-23, ADR 0150 gave every domain the quests' rules. ADRs 0110 to 0139 cited here are on
the branch of PR #100, and 0150 to 0155 on the branch of PR #110. Everything after "Outcome" is
the comparison as it was written, against the enforcer v2.

## Outcome, 2026-12-23

ADR 0150 takes rounds, close to design A below. A round is a node of its own under the area, with
its dates, and its votes are on `(item, best of, round)`. It lists design B, from this note, among
the alternatives considered. Three things the comparison says no longer hold on v3:

| Below | On v3 |
|---|---|
| The manager link stays on the quests level (ADR 0125) | It names the DAO wherever the deployment has a DAO level (ADR 0152) |
| A whole-DAO delegation reaches a new area, and needs a total to hold it back (rules 3 and 6) | The app never signs a delegation on the DAO; a domain added later gets its own delegations (ADR 0155) |
| A claim counts by its predicate, `is value of` or `is budget line of` (rule 5) | It counts by `best of` and the round, and the round by its path to the DAO, read from the graph (ADR 0150) |

Two questions about rounds stay open:

- **Stakes add up over rounds.** The cap is per delegation and round, and a delegate cannot
  withdraw. With a cap of 0.5 TRUST, six rounds can leave 3 TRUST staked for the member until they
  redeem it. Does the app say so when they sign, or offer to withdraw a finished round's stake?
- **What the list shows between rounds.** The pages of values and budget lines read
  `(item, is value of | is budget line of, intuition.box)` (`spec/plan/dao-app.md`, D6, D10). With
  rounds, someone has to say whether they show the last finished round, and what happens to an item
  nobody enters again.

## What is different from a quest

A value or a budget line is the claim `(item, is value of | is budget line of, intuition.box)`.
Staking FOR or AGAINST it is the vote (`spec/plan/dao-app.md`, D6, D7, D10).

| | Quest | Value, budget line |
|---|---|---|
| End | the session's last second | none: the list is read any day |
| What can be voted | entries of a scheduled quest, one quest a week | any claim of that shape, created by anyone |
| Delegate's limit | once per delegation and quest, so cap times quests | nothing to count by |
| Owner's last word | the last day, then a snapshot | to be designed |
| Reading | members, one voice each | values: members, one voice each, or all TRUST; budget: all TRUST |

Two facts hold for both and shape everything below. A delegate only deposits, so it cannot take
back or change what it staked, and the shares stay on the owner's wallet until the owner redeems
them. And revoking stops later votes, not the ones already cast.

## Designs

**A. Rounds.** An admin schedules a review round for each area with `starts_on` and `ends_on` on
the area's atom. Delegates vote inside the quest window of the round, once per delegation and
round, and the result is a snapshot at its end.

**B. Standing votes.** No session. A delegate may back an existing claim at any time outside a
fixed quiet period, once per owner and claim, within a total the owner sets for the area.

**C. No delegated vote.** A delegate recommends, and each owner stakes from their wallet.

| | A. Rounds | B. Standing | C. None |
|---|---|---|---|
| Reuses | window, schedule witnesses, snapshot | caps, chains | everything |
| Admin work | one Safe transaction per area and round (the Safe is the only admin on 1155, ADR 0139) | none | none |
| Positions over time | a new deposit can land every round, on top of the last ones | at most the total | owner's only |
| Absent member | counted | counted | not counted |
| New state on-chain | none | per owner: a flag per claim, a total and a spent count per area | none |

C is safe and leaves the goal unmet. A borrows a session that values do not have: a delegate
still cannot withdraw last round's stake, so rounds add up instead of replacing each other.

## Recommendation of 2026-12-22: B (not taken)

### Rules, and the attack each one stops

| # | Rule | Attack it prevents |
|---|---|---|
| 1 | One delegated deposit per owner and claim, for good, whichever delegate makes it. The flag is keyed by the wallet and the positive triple, so it covers both sides. | The owner withdraws and the stake is put back, by the same delegate or another one, paying fees from the owner's budget each time. |
| 2 | A delegated deposit is refused when the owner holds shares on either side of the claim. | A delegate piles its own weight onto, or changes the size of, a stake the owner placed. |
| 3 | The wallet sets, per area, the total that all delegates together may ever deposit there. Each delegation's cap still bounds each deposit. | A delegate creates many claims and backs each with the full cap until the voting account is empty, earning from any it staked on first, through the entry fee left in the vault. |
| 4 | No delegated deposit in the last 7 days of each 28-day period, counted from a fixed epoch. A decision taken from a list reads it at the period's last block. | A delegate moves the list just before it is read, leaving owners no time to withdraw. |
| 5 | A claim counts for an area only if its id, or its counter id, is that of `(item, the area's predicate, the DAO's atom)`, computed on-chain. | A delegation on values spends on another claim dressed up to look like a value. The app finds the DAO's atom by label (`daoClaimsWhere`), and labels are not unique. |
| 6 | That total is zero until the wallet sets it, so no delegation reaches an area before its owner says so. | A signature given while only quests existed starts spending on the budget. |
| 7 | In the members' reading, a member who holds stake of their own in an area is counted on that stake only. | Each member's stakes are normalized to 1 (`scoreStandings`), so a large delegated deposit on other claims of the area would shrink the member's own choice to almost nothing. |

Rules 1 and 3 are counted on the root link of the chain, the one whose delegator is the
wallet's voting account (the manager link, in every chain the app builds), and keyed by the
wallet. So a relay does not count twice, and a new hash resets nothing: when a delegate moves to
a new account, the app signs the delegation again with a fresh salt (ADR 0038), which would
reset anything keyed by the delegation. Nobody else can use up a member's counts, since a
deposit on a wallet's behalf needs its approval.

### The owner's last word without a session end

Redeeming from the wallet, at any time. It is final for that claim (rule 1), and setting the
area's total to zero stops every delegate there at once. The quiet period (rule 4) leaves every
delegated deposit visible for at least 7 days before a list is read. The price is the vault's
exit fee on what the owner takes back.

### What replaces "once per quest", and how the cap reads

Once per owner and claim (rule 1), and two caps. A delegation keeps one figure, "up to 0.5
TRUST at a time". The member's own setting reads "delegates may put up to 5 TRUST on values, in
total", with what is already spent. A relay runs its parent's checks too, so it can only lower
the first. The total can be raised or lowered at any time; what was spent still counts.

The total is a wallet transaction, not a figure in the manager link. The app signs that link
with no cap (ADR 0073), because changing a signed cap means a new link, which stops the voices
entrusted to the member (ADR 0039).

### Does a delegation on the whole DAO reach a new area by itself?

In scope yes, as the plan of 2026-12-15 says, but it spends nothing until the member sets a
total for that area (rules 3 and 6). Today no chain can vote on a value: the enforcer asks for a
quest's entries, and every chain ends at a manager link on the quests level (ADR 0125).

Two ways to open the root link:

- **Ignore the manager link's domain for areas (recommended).** The wallet's transaction is a
  newer and narrower consent than the link. Nobody signs anything again. Each whole-DAO
  delegation then reaches the area within the total; a member who wants one of them kept to
  quests signs it again on the quests level.
- **Sign a new manager link on the DAO**, as ADR 0125 expects. Every signature keeps the meaning
  it had, but each member signs again, and so do the delegations that depend on the old link
  (ADR 0039).

The first widens what an already signed link allows, which is the point to challenge. Either
way, the app shows which delegations an area's total opens before the member confirms.

## What the enforcer checks, and what only the app checks

| Check | Enforcer | App only |
|---|---|---|
| Claim shape (rule 5), domain is the area or the DAO on every link but the manager link | yes | |
| Once per owner and claim, the wallet's total per area, owner holds neither side, quiet period | yes | |
| Deposit only, receiver is the owner, default curve, cap (as today) | yes | |
| Showing which delegations an area's total opens | | yes |
| Own stake over delegated stake in the members' reading (rule 7) | | yes |
| Showing delegated positions, with a one-step withdraw | | yes |
| Reading a list at the period's last block | | yes |

Rule 7 is a counting rule, so it needs no contract: delegated deposits are told apart from own
ones by their events, as the resolution script already does. A wallet's shares on one term are
fungible, so count as own whatever it holds above what delegates deposited.

### What changes in `QuestVoteEnforcer`

- New settings: the DAO's atom id (`intuition.box`), the two predicate ids and the two area
  atoms (Values, Budget), which sit under the DAO's triple as ADR 0134 draws it.
- `beforeHook` takes a second path when `Args.questId` is an area atom: `entryIds` are the items,
  the schedule witnesses are ignored, rules 1 to 5 apply. The `Args` layout does not change.
- A `setAreaTotal(area, total)` call, for `msg.sender`'s own wallet, and three new mappings
  appended to the storage namespace (ADR 0114): totals and spent amounts by wallet and area,
  flags by wallet and claim. Quest votes keep `used` as today.
- On this path, the manager link's domain is not checked.
- An own vote takes the same path without the delegated rules, so the browser key can vote on
  values too. Today it cannot: the enforcer asks every vote for a quest's entries.

## Trade-offs accepted

- With two delegates, the first to back a claim takes it for that owner (rule 1).
- A delegate cannot change its mind about a claim. Neither can it on a quest today.
- One wallet transaction per area before delegates can act there, with its gas.
- A lifetime total runs out until the member raises it. A total per period would refill, and so
  would let rule 3's attack run for as long as nobody looks.
- The quiet period closes delegated votes a quarter of the time.

## Open points

- A claim made by the delegate itself is still votable, within the total, and several delegates
  share one total. Requiring an admin's stake on a claim would stop it, and would end "anyone
  proposes" for delegated votes.
- The total is per area, not per delegate. A total per delegation would reserve a part for each,
  at the cost of one more transaction per delegation.
- Whether domains below an area are needed here, and how they meet the graph paths of ADR 0120,
  step 2.
- The period and the quiet days are proposals. They should follow how often the Safes' signers
  read the budget.
