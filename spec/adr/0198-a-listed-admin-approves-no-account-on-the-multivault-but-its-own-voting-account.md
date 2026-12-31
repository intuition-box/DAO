# 0198. A listed admin approves no account on the MultiVault but its own voting account

**Status:** Accepted (user, 2026-12-30). The voting account's exception, the refusal of an
approval for redemptions and the note on an approval taken back are Claude's, within that
decision and reported to the user
**Date:** 2026-12-30
**Follows:** 0012 (a wallet approves its voting account for deposits only), 0130 (the manager
link's three framework caveats), 0139 (the Safe is the enforcer's only admin on 1155), 0150 (a
link of the tree counts only if a listed admin holds it), and finding P-2 of the reviewer's pass
of the whole enforcer v3
**Details:** `packages/core/src/delegation/voting-account.ts` (`readApprovals`),
`packages/core/src/quests/safe-schedule.ts` (`foreignApprovals`),
`packages/core/scripts/schedule-quest-as-safe.ts`, `spec/plan/graph-domains.md` ("The launch on
v3", step 7), `contracts/SECURITY_REVIEW.md` (finding P-2)

## Context

The enforcer reads the shares a listed admin holds as that admin's decision: on a schedule triple
the quest's dates count (`_scheduleDate`), and on a link of the tree the hop counts
(`_validateLink`). It reads `getShares(admin, term, curve)` and cannot tell who deposited them.

On the MultiVault, `approve(sender, approvalType)` lets `sender` act for the caller: deposit for it
(type 1), redeem its shares (type 2) or both (type 3). An account an admin approved for deposits
can therefore deposit the vault's minimum, for the admin, on a `starts_on` triple, an `ends_on`
triple and an `is subdomain of` link it chose. The session it made that way is a scheduled session
of the tree, and every delegation that reaches it gets one more use and one more cap there. An
account approved for redemptions can redeem the admin's shares on a schedule triple, which
withdraws the quest's dates.

That is what a stolen admin key could do, without the key. The approval is one ordinary transaction,
which a script wallet or a staking service may ask for.

The admin's own voting account is the one account the app asks a wallet to approve, for deposits
only (ADR 0012). It deposits under the enforcer and the manager link's caveats (ADR 0130), on an
entry's claim, and the reviewer's probe on a fork of 1155 shows that such a deposit credits
nothing on a link or a schedule triple.

Read on 1155 at block 13,190,015 (2026-12-30): the Safe, the only listed admin, has approved no
account since the vault's first block.

## Decision

- **A listed admin approves no account on the MultiVault but its own voting account, for deposits
  only.** The DAO's Safe, which has no use for a voting account, approves none. The rule is the
  launch's, written in the plan.
- **The scheduling script stops while the Safe breaks the rule.** Before it builds the batch,
  `schedule-quest-as-safe.ts` reads every `ApprovalTypeUpdated` of the vault that names the Safe as
  receiver, from the chain's first block, and keeps the approval in force for each account. It
  stops and names each account that may deposit or redeem for the Safe, other than the address the
  enforcer's `votingAccountOf` gives for the Safe when it is approved for deposits only.
- **An approval taken back is printed, and does not stop the script.** What the account deposited
  while it was approved is still held, so the line asks for a look at what the Safe holds.

## Alternatives considered

- **Have the enforcer read who deposited:** the vault keeps no depositor per share, so the enforcer
  would need its own record of each admin's schedules, written by a call of the admin. That is
  another design of the schedule (ADR 0002), a larger contract and a new source to review, against
  a mistake the admin makes with one transaction of its own.
- **The runbook line alone:** nothing would read the chain before a batch. The script already stops
  on what would make a schedule not count, and this read is one more of those.
- **Stop on any approval the Safe ever gave, taken back or not:** an approval by mistake would stop
  every later batch for good, although the Safe can check what it holds and go on.
- **Refuse the voting account too:** on 13579 an admin is a test wallet that votes through its
  voting account, and the script would refuse it for an approval the app itself asks for.

## Consequences

- The script makes one more read of the vault's logs, from block 0, and one of the enforcer. The
  public RPC of 1155 answers the logs in under a second today. If a node refuses the range, the
  script stops with the node's error and builds no batch.
- The read covers the Safe the script is run for. On an enforcer that lists other admins, their
  approvals are not read. That read belongs with the watch of the enforcer's governance that
  finding R-8 asks for.
- The check is the script's. A batch built by hand in the Safe's interface skips it.
- Run on a fork of 1155 with the Safe impersonated: the script stops when the Safe approves a third
  account for deposits, goes on with the note once the approval is taken back, goes on when the
  Safe approves the address `votingAccountOf` gives it for deposits, and stops when that approval
  becomes one for deposits and redemptions.
- Pull request #113 changes the same script: the two changes meet when it is merged.
