# 0135 — Outside work on the contracts goes through one reference pull request

**Status:** Accepted (user and Jeremie, 2026-12-22)
**Date:** 2026-12-22
**Follows:** 0110 (the upgradeable enforcer), 0126 (deployed by the Foundry script only)
**Details:** the meeting of 2026-12-22 with Jeremie; Mission 11, which brings outside developers to
the DAO

## Context

The enforcer and its proxy are one contract, audited as one, and every signed delegation names the
proxy's address. Outside developers of Mission 11 want to work on it. Separate contracts or rival
versions would each need their own review and audit, and only one of them can be the address
members sign for.

Several of them have already answered an issue on the contracts with a pull request of their own.
Their work has to stay findable once it lands through the reference pull request.

## Decision

- **One reference pull request carries the enforcer and its proxy into `dev`.** The lead developer
  opens it as a draft once the version for mainnet is assembled and passes the Foundry suite.
- **Developers who want to work on the contracts comment on that pull request**, rather than each
  writing a contract of their own. The changes agreed there land in it.
- **The reference pull request is the lead developer's, and it gathers everyone's work.** Its
  description lists each issue labelled `contract` (the enforcer's rules) or `proxy` (its
  upgrades, the Timelock, the pause and the Safe), the pull request that answered it, that pull
  request's author, and what of it landed, by ADR number. Each of those issues points back to the
  reference pull request, and each contributor's pull request gets a comment that points to it
  (the user, 2026-12-22).
- **The Trail of Bits passes land in it** (the user, 2026-12-22, for the stress test of the whole
  system on 2026-12-23): their proof tests become tests of the project in `contracts/test/`, a
  proof that still fails is skipped and names its finding, and the passes' notes sit beside
  `contracts/SECURITY_REVIEW.md`.

## Alternatives considered

- **Each developer's own contract or pull request**: several reviews for one address, and no single
  version to audit.
- **Issues only**: the discussion would sit apart from the code it is about.
- **Two reference pull requests, the proxy first and the rules stacked on it**: each easier to
  review, but the assembly before the launch would take longer. The user chose one pull request,
  its issues told apart by two labels.
- **One label, `contracts`, for every issue**: the user wanted the proxy's issues told apart from
  the rules'.

## Consequences

- Every proposal on the contract is visible in one place, beside the code it would change.
- What lands goes through the lead developer, and the reviews and audits follow one version.
- The repository's default branch is `main` and the reference pull request goes into `dev`, so a
  closing keyword in it links and closes nothing: it mentions the issues, which are closed by hand
  when it is merged, or by the pull request from `dev` to `main`.
- The `contract` label is the former `contracts`, renamed on 2026-12-22 so that one word names one
  idea; its issues kept it. `proxy` was created the same day.
