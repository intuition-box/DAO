# 0181. Dates and amounts are written in English

**Status:** Proposed (mrbuho-O with Claude Code, 2026-12-26). The team decides.
**Date:** 2026-12-26
**Details:** `LOCALE` in `apps/web/src/lib/locale.ts`, `apps/web/src/lib/locale.test.ts`

## Context

The app's words are in English only. Its dates and amounts took the browser's language in 22 files, and were fixed
to `en-US` in the treasury, the budget and a few others. In a browser set to Spanish, a quest's page said "Opens
dentro de 3 días", and a claim's stakes read "0,189 FOR, 0,0196 AGAINST". A form that refused a stake said "At least
0,001", next to a field that writes the same amount "0.001".

Nobody saw it in the tests, since CI runs in English. On a computer in Spanish, 37 of the app's tests failed.

## Decision

- **Every date and amount is written in `en-US`**, through one constant, `LOCALE`. It is the spelling `CLAUDE.md`
  asks for in the copy.
- **Only the language is fixed.** Hours and days stay in the visitor's time zone, and a quest's in UTC (ADR 0010).
- **A test reads the source** and fails on a formatter that takes the browser's language.

## Alternatives considered

- **Leave it to the browser.** It suits an app translated into the visitor's language. In this one it mixes two
  languages in one sentence, and "1,500" can mean two amounts.
- **Follow the browser for dates only.** The sentences around them would still be in English.

## Consequences

- A visitor used to 28/12 reads "Dec 28". The month is a word everywhere but in a few tooltips.
- If the app is translated one day, `LOCALE` is the place to change in `apps/web`. `packages/core` cannot import it,
  and names `en-US` itself for the dates in its error messages (`revert-messages.ts`).
