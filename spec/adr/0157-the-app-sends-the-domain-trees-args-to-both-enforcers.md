# 0157 — The app sends the domain tree's args to both enforcers

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Follows:** 0150 (the args carry a path), 0154 (every link's path reaches the DAO)
**Details:** `contracts/SECURITY_REVIEW.md`, "Reviewer pass of the domain tree", finding D-3;
`spec/plan/graph-domains.md`, "App and scripts"; `contracts/test/fork/UpgradeToDomainTree.fork.t.sol`
(`test_BeforeUpgrade_TheLiveEnforcerVotesWithTheNewArgs`)

## Context

The enforcer v3 reads args that carry the path from the session up to the DAO and an admin for
each hop (ADRs 0150, 0154). Args encoded for the enforcer on the quests revert on it, with a panic
(`Panic(0x41)`) or no data. The plan had the app tell the two versions apart by `IS_DOMAIN_OF_ID()`,
which only v3 answers, and send each its own args. A vote built just before the upgrade and sent
just after it would then fail.

The reviewer pass of the enforcer v3 found that the other direction works (finding D-3,
informational): the enforcer on the quests decodes the new args as its own, since their first
fields are its args' fields, and it ignores the rest. Read on 2026-12-23 with `getArgsInfo`, on the
live proxy of 1155 (`0x22AD5425b1e64e48D57f869C84b09853c31EdDC6`) and on the enforcer of 13579
(`0xEF4bf8cD70729BD1121011D25b58830fD52328C6`), the new args decode to the same quest, entries and
witnesses as the old ones. On a fork of 1155, a delegate's vote and an own vote pass with them on
the live v2.

## Decision

- **The app sends the new args, with the path, to every enforcer.** The enforcer on the quests
  ignores the path; the enforcer on the domain tree walks it.
- **Where the enforcer reads no path, the app still gives one:** from the quest up to the DAO the
  deployment names, or up to the quests where it names none, each hop the first given admin the
  enforcer lists. It reads no shares there.
- **`IS_DOMAIN_OF_ID()` stays the test for what only v3 does:** reading which admin holds each
  link, and signing terms with a depth (ADR 0153).

## Alternatives considered

- **Tell the versions apart and send each its own args** (the plan until this ADR): two encoders,
  and a vote built just before the upgrade fails just after it.

## Consequences

- The upgrade needs no app release at its moment: the app that sends the new args goes live
  before the Safe's batch 2, and the votes it builds pass on either side of the upgrade.
- A page loaded before that release still sends the old args, and its votes revert after the
  upgrade until it reloads.
- Each link's args grow by the path: 320 bytes for a vote on a quest.
- The app's encoder of the old args goes.
