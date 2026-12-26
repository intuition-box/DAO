# 0121 — Both dates of a delegated vote come from one admin

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Details:** PR #83 (finding 2, medium), `contracts/src/QuestVoteEnforcer.sol` (`_validateWindow`,
`ScheduleAdminsDiffer`), `contracts/test/QuestVoteEnforcer.t.sol`,
`contracts/test/fork/QuestVoteEnforcer.fork.t.sol`, ADRs 0002, 0008, 0011

## Context

A delegated vote carries two witnesses, one for each schedule triple of the quest,
`(quest, starts_on, atom)` and `(quest, ends_on, atom)`. Each witness names a listed admin who
holds shares on its triple (ADRs 0002, 0008). The enforcer checked each witness alone, so a
redeemer could pair one admin's start with another admin's end. That pair opens a window neither
admin set: when two admins hold different schedules of one quest, the first admin's start and
the second admin's later end make one long window, and a time outside both admins' windows falls
inside it. The review of PR #83 found this (finding 2, medium).

On mainnet, two accounts hold both dates of quests 1 and 2:
`0x868fE5943fc9F1f515b72601951eFA20B693Daf0` and `0xf5004d3895b96c4371BB5773732c13ADCB746a19`.
`0x868f…Daf0` holds them on the default curve (1). `0xf500…6a19` holds them on curve 2 only, which
the enforcer does not count: a schedule counts only on the default curve. Read on 2026-12-22 at
block 12834773 with `getShares` on the MultiVault `0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e`
through `https://rpc.intuition.systems/http`. The four schedule triples were found on the indexer
`https://mainnet.intuition.sh/v1/graphql`, and their ids were recomputed on chain.

## Decision

- A delegated vote reverts `ScheduleAdminsDiffer(startsOnAdmin, endsOnAdmin)` unless both
  witnesses name the same account.
- The check comes first in check 5b. It compares the two witnesses before anything is read. Then
  come the start's triple, the end's triple and the window, as before. For each triple, the text
  parses, the atom and the triple exist, the triple is positive, and the admin is listed and
  holds shares on the default curve.
- The owner's path and own votes through the manager link read no witness, as before.
- `Args` keeps its shape: each witness still names its admin.

## Alternatives considered

- **Check each witness alone**, as before: this leaves the finding open.
- **One admin field for both dates in `Args`**: the same rule, but every caller (the app, the
  scripts, the fork suites) would change the args it encodes, two days before mainnet.
- **The latest schedule wins**: the enforcer cannot tell which of a quest's schedules is the
  latest without reading every one, and anyone can create schedule triples.

## Consequences

- A window is always one admin's start and that admin's end. Nothing live breaks on mainnet:
  `0x868f…Daf0` holds both dates of both quests on the default curve.
- The app must take both witnesses from one admin. Today
  `packages/core/src/delegation/delegation-window.ts` takes the first valid candidate of each
  date separately. Once two admins hold a quest's dates on the default curve, it can pair them,
  and the vote reverts.
- A quest whose start one admin holds and whose end another admin holds has no delegation window
  until one admin holds both dates.
- An admin who holds two schedules of one quest can still pair its own start with its own other
  end, as before: that admin set both dates. ADR 0011 has an admin redeem the old schedule when
  it sets a new one.
