# Contributing

The intuition.box DAO app is built in the open, and every part of it takes contributions: the
app, the packages, the contracts, the docs. This file says what counts as a contribution, how to
send one, and how it is reviewed.

## Where things go

| What | Where |
|---|---|
| Code, docs, specs, ADRs | this repo, [intuition-box/DAO](https://github.com/intuition-box/DAO) |
| A new quest | a pull request in [intuition-box/quests](https://github.com/intuition-box/quests), one file under `quests/` |
| Questions | the intuition.box Discord |

## What counts

All of these count, and none ranks below the others by default:

- **A pull request** with one concern. A pull request that mixes several topics is sent back to
  be split, whatever its quality.
- **A review.** Reading someone's pull request, running it, and saying what holds and what
  doesn't. A careful review can be worth more than the change it reviews.
- **An issue.** A bug you can reproduce, or a place where you got stuck, with the steps and what
  you expected.
- **An idea.** A proposal in an issue or a discussion: the problem, what you suggest, and why.
  A well-argued idea counts even when someone else builds it.

**Everything is open, the contracts and the delegation and wallet code included.** The core team
writes `contracts/` and the delegation accounts, but reviews, questions, ideas and other
approaches on that code are welcome and count like any other contribution. Fresh eyes on it help.

## Before you start

1. Read [`CLAUDE.md`](CLAUDE.md). It is the standard everyone here follows, people and agents
   alike: the rules that never bend, the stack, the code and UI conventions.
2. Use the glossary's words: [`spec/CONTEXT.md`](spec/CONTEXT.md).
3. Look at [`spec/README.md`](spec/README.md) for the plans, brainstorms and ADRs, so you build on
   what is decided rather than against it.
4. Say what you are taking: comment on the issue, or open one first. Someone else may still try
   another approach to the same thing, and that is welcome: say so on the issue, so everyone can
   compare.

To run the app locally, follow [Run locally](README.md#run-locally) in the README.

## Pull requests

- Branch from `dev` and open the pull request into `dev`. `dev` goes to `main` to release.
- One concern per pull request, small enough to review in one sitting.
- The commit subject names the area, then what changed, with the ADR number when one applies
  (`Profile dashboard: no divider above the card footer`).
- In the description: what changed, why, and how you checked it.
- Before you push, the checks CI runs pass:

  ```sh
  bun run lint
  bun run format:check
  bun run typecheck
  bun run test
  bun run build
  ```

- A change to `contracts/` passes `forge test` from that folder, fork tests included
  (`contracts/.env.example`).
- A change to a flow that sends transactions (vote, delegate, propose, schedule) runs on testnet
  13579 first, through `packages/core/scripts` and the test wallets (see "Test wallets" in
  `CLAUDE.md`).
- A UI change is checked 375 px wide and on desktop, in both themes, and with the keyboard alone.
- A choice someone may question later gets an ADR in `spec/adr/`, numbered in order.
- An ADR takes the next free number when its pull request merges.

## Reviews

Anyone can review any pull request. A useful review:

- says what you ran or read, so the author knows what was checked;
- separates what must change from what is a suggestion;
- points at the line, and proposes a fix when you have one.

## Working with AI

Agent-written code is welcome. Say in the pull request which tool you used and what you checked
yourself. You answer for every line you submit, as if you had typed it. `CLAUDE.md` is written so
that agents can follow it too: point yours at it.

## Security

Do not open a public issue for a vulnerability that could put funds or keys at risk. Message a
maintainer privately on the intuition.box Discord first.

## Mission 11 rewards

[Mission 11](https://github.com/orgs/intuition-box/projects/21?pane=issue&itemId=197391822&issue=intuition-box%7CLiquid-Democracy%7C2)
