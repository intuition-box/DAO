# 0149 — The deployed commit names who shaped the enforcer

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Follows:** 0127 (the manifest records the commit forge deployed from), 0135 (outside work on the
contracts goes through one reference pull request), 0147 (the best proposal lands after the
deployment)
**Details:** `contracts/CONTRIBUTORS.md`; the reference pull request #100

## Context

The lead developer wants anyone to know, from the deployment itself, who shaped the enforcer v2.
Git does not show it: of the 94 commits that touched `contracts/` before the deployment, 92 are
the lead developer's, co-written with Claude, and the other two change only text. The
contributors' work reached the code through reviews, comparisons and proposals that the lead
developer applied, with no `Co-authored-by` line. The only record was the table of the reference
pull request, which anyone with access can edit at any time.

## Decision

- **`contracts/CONTRIBUTORS.md` names who shaped the enforcer v2,** in four parts: who changed the
  contract, who changed its tests or its CI, who reviewed it with no change, and who proposed a
  change that is compared after the deployment. Each line links to the work it credits.
- **The file is committed before the deployment.** The manifest records the commit forge deployed
  from (ADR 0127), so the proxy's address leads to that commit, and the commit holds the file as
  it was written for the deployment.
- **A proposal that lands after the deployment names its author** with a `Co-authored-by` line in
  its commit, and the same change moves it to the file's other sections.

## Alternatives considered

- **The names in the contract's NatSpec**: a comment changes the compiled metadata, so the
  bytecode would no longer be the one the reviews and the fork suites ran, on the day of the
  deployment.
- **The pull request's table alone**: it can change after the deployment, and nothing ties it to
  the deployed commit.
- **Attestations on the Intuition graph**, such as a claim per contribution: it needs an ontology of
  its own and the DAO's agreement, so it waits for a later decision.

## Consequences

- The file records the deployment of 2026-12-23. An upgrade adds its own section, and the file's
  history keeps the earlier one.
- The reference pull request's table keeps the issues' status and points to the file for who
  shaped the code.
