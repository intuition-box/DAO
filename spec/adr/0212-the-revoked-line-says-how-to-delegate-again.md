# 0212. The "Revoked" line says how to delegate again

**Status:** Accepted (user, 2026-12-31): after "Revoked", one sentence names the next step. Its
words are Claude's, approved by the user the same day
**Date:** 2026-12-31
**Supersedes in part:** 0197 (the "Revoked" line does not name the next step)
**Follows:** 0197 (the line takes the focus of the button it replaced)
**Details:** `apps/web/src/delegation/manager-security.tsx` (`RevokeEverything`)

## Context

Once the last link is revoked, ADR 0197's modal says "Revoked: your delegations and the voices
entrusted to you no longer count." and moves the focus to that line. It does not say what comes
next.

## Decision

- **The line says:** "Revoked: your delegations and the voices entrusted to you no longer count.
  To delegate again, set up again." It keeps the focus.

## Alternatives considered

- **A link to the setup:** the setup shows at the top of the profile once no link is live, and the
  line stands in a modal over it.

## Consequences

- A screen reader reads the next step with the line that takes the focus.
