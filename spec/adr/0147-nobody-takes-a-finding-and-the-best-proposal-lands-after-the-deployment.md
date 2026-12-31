# 0147 — Nobody takes a finding, and the best proposal lands after the deployment

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Follows:** 0135 (outside work on the contracts goes through one reference pull request)
**Details:** issue #101 (the open findings), the reference pull request #100, where proposals for
F-5, U-5 and the offsets' range check are posted

## Context

ADR 0135 sends outside work on the contracts through the reference pull request: "the changes
agreed there land in it". It says neither when a proposal lands nor what happens when several
contributors answer the same finding. Issue #101 asked each contributor to take one finding by
commenting on the issue: AmateurGenius took F-5, and chenyiheng162-byte took U-5 and the offsets'
range check. A finding someone took looked closed to every other contributor. The enforcer goes to
1155 on 2026-12-23, with the proposals for those three findings still under discussion on #100.

## Decision

- **No contributor's proposal lands in `contracts/` before the deployment.** The enforcer goes to
  1155 as the reviews and the Trail of Bits passes read it.
- **Nobody takes a finding or an issue.** Anyone may propose a fix for any open finding, on the
  reference pull request, and several contributors may propose for the same one.
- **After the deployment, the proposals for each finding are compared, and the best work lands.** A
  change to the enforcer's code reaches the deployed proxy by an upgrade through the Timelock
  (ADR 0110).

The lead developer's reasons (2026-12-23): "we keep our proposals, and will upgrade with theirs if
they hold up"; "no issue is taken: there are contributors, everyone can take the same pull request,
and we will judge the best work".

## Alternatives considered

- **A finding taken by whoever claims it first**, as issue #101 first asked: one contributor works
  on each finding and the others wait, and a claim that goes nowhere holds the finding.
- **Proposals landing before the deployment**: each would change the code the reviews read, hours
  before it goes to 1155.

## Consequences

- Issue #101 lists the open findings without names. The proposals sit on #100, each with its
  author.
- Several contributors may work on one finding, and only one proposal lands for it.
- The comparison waits for the deployment and goes through the lead developer (ADR 0135).
