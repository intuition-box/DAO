# 0176. A stake is checked against the chain before it is sent

**Status:** Proposed (Claude, 2026-12-24, asked for by Saulo).
**Date:** 2026-12-24
**Extends:** 0175 (a vote is sent as it is shown, or not at all)
**Details:** `apps/web/src/voting/use-held-check.ts`, `apps/web/src/voting/use-catch-up.ts`,
`apps/web/src/voting/still-syncing.tsx`, `carryOver` in `apps/web/src/voting/plan-vote.ts`,
`settle` in `apps/web/src/intuition/multivault.ts`, `apps/web/src/voting/until-shown.ts`, `keySubmitter` in
`packages/core/src/delegation/user-operation.ts`, `apps/web/src/intuition/use-intuition-query.ts`

## Context

A vote is planned from what the page says is held. With 2 held and 5 typed, it adds 3. The page reads the
indexer, which has a transaction a few seconds after the chain does, and now and then can't be reached.

After a vote landed, the page read everything again. When that failed for seven seconds, or the indexer was more
than a minute behind, the form was back on the holding from before the vote, and offered the stake just made. A
second press made it twice, without even a wallet to approve it when a browser key casts the vote. A page left
open in another tab could do the same.

When a later read failed, most lists also gave way to "couldn't be loaded", and the sliders that were set and not
sent went with them (reported by chenyiheng162-byte on PR 106).

A first version told that a vote had landed by what was held afterwards. Its review, on PR 116, showed what that
misses. A transaction nobody could say had landed was forgotten, and could be sent again. One cancelled in the
wallet, or sent from another account, left the form waiting for a holding that never changed. And a vote the check
had stopped came back with a withdrawal of the stake made in the other tab, on a claim nobody had touched.

The second one followed a vote the browser key sends only once its receipt was read. One request the node refused was
enough to lose it, and the form offered it again, by the wallet too when the voting account held less than the new
total (the same reviewer, on PR 116). It also told accounts apart by how a page writes them. A route has the address in
lower case and a panel beside a list as the wallet gives it, so a claim closed on one was open on the other.

## Decision

- **Nothing is sent from an old holding.** Before the wallet or the browser key is asked, the app reads from the
  chain what the wallet holds on every claim of the form, on both sides: one request for a claim or a short list,
  4 for 250 claims. Any difference stops the vote, which says so and stays in the form. Redeeming a stake is checked
  the same way.
- **A claim is closed from the moment something is sent on it until the page shows it.** The app follows the
  transaction itself: what became of it, then the indexer having it, then the page reading it again. This goes for a
  vote, by the wallet or by the browser key, and for "Redeem now", on every page that shows the claim, and for the
  wallet that signed it alone, however a page writes its address. After 10 seconds the form says why it waits.
- **The page shows it once its lists of the claim say something else than when it was sent, or were read again since.**
  A read that fails is tried every 15 seconds, and a live update can bring the stake before it. A list without the
  claim holds nothing back. A page one left is read anew by whoever comes back to it.
- **A transaction nobody can say has landed keeps its claims closed**, since it still may. The app looks for it every
  15 seconds. One the chain refused, or that was cancelled in the wallet, opens them again.
- **A transaction with no event of the vaults changed nothing**, and opens them again too. An account can refuse a
  vote the browser key sent, its budget spent meanwhile for instance, and the transaction it came in goes through all
  the same. The indexer never has that one, so waiting for it would close the claims for good.
- **The form says which part was sent.** The browser key can cast the voices one carries while the wallet stakes one's
  own part next. When nobody can say the first has landed, one's own stake wasn't sent, and the form says so.
- **A vote being set, or not all of it sent, moves onto what is held now**, in any perspective. A claim nobody touched
  follows its holding, any other keeps the stake set on it, and the total grows only when they no longer fit in it. The
  form shows all there will be on the list, as ADR 0175 has it, and a claim nobody touched is never redeemed nor staked
  on again. "Redeem now" undoes what was set on its claim.
- **Connecting a wallet keeps the vote.** What a visitor saw stays until the claims are read for their account. What one
  account holds is never shown as another's.
- **One's own vote stays one's own.** Another account opens on its own, and taking out the last stake doesn't put
  everyone's vote in its place, which would offer to stake again.
- **A read that fails leaves what was there.** A view says it couldn't be loaded only when it has nothing to show.
  `useIntuitionQuery` decides it, so every view does the same.

The indexer and the chain gave the same shares for 2,420 holdings on testnet and mainnet, 1,913 of them empty
(2026-12-24). So the two are compared to the last share.

## Alternatives considered

- **Telling that a vote landed by what is held**, as the first version did. What is held can change for another
  reason, or not change at all.
- **Keeping what was sent in the form.** It would be forgotten on leaving the page, and a claim is on several: its
  list, its own page and the panel beside the list.
- **Keeping it in the browser's storage**, for a reload to find it. A transaction the wallet dropped would then close
  a claim for good.
- **Showing the holding the chain gives.** The form would be right at once, but not the totals and the activity
  around it. That is two sources to bring together, for a wait that usually takes a few seconds.
- **Reading every holding from the chain.** A list has up to 250 claims, and the RPC limits requests.
- **A condition in each view**, as the report proposed. It keeps the sliders. On the lists, where the error
  happened to take the form away, it would also have offered again the vote that landed.
- **Looking for the transaction that took the place of one sent.** The wallet gives a hash and not its nonce, and
  the node says nothing of a transaction before it is in a block. Counting the wallet's transactions can't tell one
  that was replaced from one that waits behind another.

## Consequences

- A vote waits for the RPC to answer before it is sent. It did already, to know the shares it gets.
- A new form that plans from what is held goes through `useHeldCheck`, and gives `useCatchUp` what it sends.
- A vote a delegate casts for someone changes what they hold. A vote being set on a page that doesn't show it yet
  is stopped too, which is right.
- Intuition's nodes know a transaction once it is in a block, usually within a second. One the wallet dropped, or
  cancelled or sent again at a higher fee before that, can't be told from one still to come. Its claims stay closed
  until the page is reloaded, and the form says so. It should be rare: both networks run Arbitrum Nitro, which keeps no
  transactions waiting for a wallet to replace.
- When a node takes a vote by key and its answer is lost on the way, the app can't tell that it was sent, and says it
  stopped. The check against the chain stops a second one.
- A reload forgets what was sent, and another tab never knew. Until it is in a block the check can't see it either,
  so there it could still be sent twice.
- A second try through the browser key takes the same nonce as one that hasn't landed, so only one of them can.
