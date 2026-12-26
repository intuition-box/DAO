# 0146 — The raise to seven days keeps the residual of finding C-2

**Status:** Accepted (user, 2026-12-23)
**Date:** 2026-12-23
**Follows:** 0131 (the Safe at one signature of three), 0132 (the delay starts at 0, the Safe
raises it to 7 days), 0141 (the raise refuses while an operation is pending)
**Details:** `contracts/script/RaiseUpgradeDelay.s.sol`; findings C-2 and C-3
(`contracts/SECURITY_REVIEW.md`, "Reviewer pass of the fixes since `4b46ed21`"); issue #101

## Context

`RaiseUpgradeDelay` refuses while an operation the Timelock scheduled is pending, since that
operation keeps the delay it was scheduled with (ADR 0141). The contract review of 2026-12-22
found what this leaves (C-2). The Safe sends the raise as two transactions, its schedule and its
execution. An operation scheduled at delay 0 after the script's last run and before the execution
lands is ready at once, and stays so after the raise. Run again, the script reverts
`DelayAlreadyRaised` before it reads any operation. Members would read seven days of notice while
that upgrade can run at once. It takes one signer acting against the other two, who holds every
power anyway while the delay is 0, since the Safe needs one signature of three (ADR 0131).

The review proposed to send the schedule and the execution as one Safe batch, and to make the
script list, once the raise lands, every pending operation scheduled under seven days. It also
found that a mistyped `RAISE_SALT` becomes 0 without a refusal (C-3), which fails closed.

## Decision

`RaiseUpgradeDelay` stays as it is, and the residual of C-2 is accepted. The lead developer's
reason (2026-12-23): the enforcer has no users yet, and the delay of 0 and the single signature
are there so that the deployment and the upgrades after it move fast.

## Alternatives

- **The review's fix before the deployment**: a change to `contracts/` on the day of the
  launch, for a script that only runs after it.
- **The review's fix now, ahead of the raise that needs it**: nothing needs it before the Safe
  raises the delay. Issue #101 lists C-2 and C-3, and a proposal for either is compared with the
  others after the deployment (ADR 0147).

## Consequences

- Nothing on the branch lists an operation scheduled between the script's last run and the
  raise's execution. The Timelock's `CallScheduled` events show each one, with its delay.
- The residual counts at the raise, which ADR 0132 places once the DAO is active, so when the
  enforcer has users: it is weighed again before the Safe raises the delay.
- In the security review, C-2 is open, its residual accepted by this ADR, and C-3 is open.
