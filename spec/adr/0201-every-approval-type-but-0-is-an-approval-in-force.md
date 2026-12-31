# 0201. Every approval type but 0 is an approval in force

**Status:** Accepted (Claude, 2026-12-30), a correction within ADR 0198 (user) after finding Q-1
of the reviewer's pass of the change; reported to the user
**Date:** 2026-12-30
**Amends:** 0198 (its three approval types, and what the scheduling script stops on)
**Details:** `packages/core/src/delegation/voting-account.ts` (`readApprovals`, `VaultApproval`,
`approvalLabel`), `packages/core/src/quests/safe-schedule.ts` (`foreignApprovals`),
`packages/core/scripts/schedule-quest-as-safe.ts`, `contracts/SECURITY_REVIEW.md` (findings Q-1
to Q-4)

## Context

ADR 0198 names three approval types on the MultiVault: deposits (1), redemptions (2) and both (3).
The vault takes eight. On a fork of 1155 at block 13,198,016, with the Safe impersonated,
`approve(account, type)` passes for every type from 0 to 7 and reverts from 8, and the event
carries the type as given. The reviewer's probe on a fork shows the type read as bits: an account
approved with type 5 or 7 deposits for the Safe, and one approved with type 6 or 7 redeems its
shares. What the third bit allows is not known here: the vault's source was not read.

The app has a word for types 0 to 3 and read every other type as "none". `readApprovals` used
that table, so the scheduling script printed an account the Safe approved with type 5, 6 or 7 as
one whose approval "was taken back", and built the batch. That is the account ADR 0198 means to
stop on.

## Decision

- **`readApprovals` keeps the type as the vault recorded it,** a number, and reads it through no
  table of names.
- **`foreignApprovals` keeps every account whose type in force is not 0,** except the admin's own
  voting account at exactly type 1, deposits only. A type nobody here can explain stops the script
  like the others.
- **`readApprovals` refuses a log it cannot decode,** with an error, since that log could be the
  approval looked for.
- **The script names a type by the app's word when it has one, and by its number otherwise.**

The app's reading of a voting account's own approval does not change: a type above 3 still reads
as "none" there, and the app then asks the wallet for `approve(account, 1)`, which replaces it.

## Alternatives considered

- **Read the type by its bits, deposit and redemption:** it would name types 5 to 7, and would
  pass type 4, whose bit nobody here can explain. Stopping on every type but 0 needs no reading of
  the vault's source.
- **Edit ADR 0198's sentence:** an accepted ADR is not edited.

## Consequences

- Replayed on the fork: a third account approved with any type from 1 to 7 stops the script, and
  type 0 lets it go on with its printed line. The Safe's voting account passes at type 1 and stops
  at types 3 and 5.
- The read finds an approval at the next batch. It prevents nothing: a session an approved account
  made counts from its deposit, and no tool lists what the Safe holds on links and schedule
  triples.
- The read trusts the node it asks. A node that answers an empty or shortened list of logs passes,
  and with `--rpc` on a local fork the read is as old as the fork. A node that refuses the range
  stops the script.
- An approval given after the script's read and before the Safe signs is not seen.
- The read rests on the vault's `ApprovalTypeUpdated` event, and the vault is an upgradeable proxy.
