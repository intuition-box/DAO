# 0197. "Revoke everything" disables every live link the wallet signed from its voting account

**Status:** Accepted (user, 2026-12-29): "Revoke everything" finds every live link of the member,
whatever its terms, and the setup says why it asks for a signature again. Which links count, the
sentences, where the focus goes once a link is revoked, and that the delegation account card
offers the control to a wallet the app reads as not set up are Claude's, reported to the user.
Nine choices are open, for the user: the Decision lists them, with what the app does until each
is answered
**Date:** 2026-12-30
**Extends:** 0039 and 0060 ("revoke everything" disables the manager link)
**Follows:** 0036 (the live manager link names the active delegation account), 0053 (a manager
link is published under `has delegation account`), 0071 (the browser keeps the link it had
signed), 0080 and 0087 (the control sits in the delegation account card's danger zone), 0130 (the
manager link's three framework caveats), 0168 (the app accepts only the 224-byte terms)
**Details:** `packages/core/src/delegation/active-manager.ts` (`liveLinksOf`),
`published-delegations.ts` (`everyManagerLinkReader`);
`apps/web/src/delegation/use-manager-security.ts` (`revokeEverything`, `SecurityView`),
`use-delegation-env.ts` (`everyManagerLink`), `account-setup.tsx`, `manager-security.tsx`
(`RevokeEverything`); `apps/web/src/profile/control-dashboard.tsx`, `account-card.tsx`,
`control-view.ts`

## Context

The app reads a wallet's manager link only when it is one the app signs today: the 224-byte terms,
then the framework's three caveats (ADRs 0130, 0168). `activeManager` drops every other link, and
the setup and "Revoke everything" both asked `activeManager`.

A link signed before those two decisions is still live on chain: the `DelegationManager` has not
disabled it, and the enforcer it names still reads it. The link the tests keep as a reference is
one: signed on 13579 with 128-byte terms and `QuestVoteEnforcer` alone, and not disabled at block
10,584,220 (read on 2026-12-30). It is not alone. On 13579 at block 10,585,144, the manager links
published under the manifest's predicate name 20 wallets, and 19 of them hold one live link of
that shape, which the app reads as no link.

For the app, the wallet of such a link has none. The setup is offered again and gives no reason.
"Revoke everything" is not offered, since the delegation account card shows it only for a
delegation account the app reads. Two live links had the same result: the setup answers them with
"Revoke everything, then set up again", and the card offered no control.

Once the member has signed a new link, "Revoke everything" disables the new one alone and says
that their delegations no longer count. A delegate who holds a delegation under the earlier link
can still vote with the member's budget, from any software that builds the chain.

## Decision

- **"Revoke everything" disables every live link the wallet signed from its voting account,
  whatever its caveats.** A link counts when it is a delegation with no parent (`ROOT_AUTHORITY`)
  whose delegator is the wallet's voting account, when it carries the wallet's signature, and when
  the `DelegationManager` has not disabled it. Its terms, its enforcer and its delegate are not
  read.
- **The candidates are the manager links published for the wallet** under `has delegation
  account`, by the wallet or by the Quest publisher holding a position (ADRs 0027, 0053), before
  the check of their terms and caveats, and the link this browser keeps (ADR 0071).
- **The control is offered whenever one such link is live.** The delegation account card shows it
  in its danger zone also when the app reads no delegation account for the wallet: with a link of
  an earlier version alone, with two live links the app accepts, or with an accepted link whose
  delegation account is not deployed. The card then asks for attention and says: "A manager link
  of your wallet is still live. Revoke everything, then set up again." Its subtitle says "None the
  app reads", not "Not set up", since an account may stand behind the link. The control band says
  of that card: "The app reads no delegation account for your wallet, and a manager link your
  wallet signed is still live. Your wallet can cut it by revoking everything."
- **The danger zone says what it revokes.** With a delegation account the app reads, its text is
  ADR 0087's, and when a link of an earlier version is live too it adds: "Any link signed for an
  earlier version of the app is revoked too: your wallet signs, then sends a transaction, for each
  one." With none it says:
  "Revokes every live manager link your wallet signed: every delegation you gave and the voices
  entrusted to you stop. Your wallet signs, then sends a transaction, for each link."
- **The control has one place in the card's modal, kept while the modal is open.** What it says
  therefore outlives the link. A failure stays in view when the view is read again. Once the last
  link is revoked the modal says "Revoked: your delegations and the voices entrusted to you no
  longer count.", and that line takes the focus of the button it replaced. When the modal then
  closes and the card holds no button any more, the focus goes to the card.
- **The setup says why it asks again.** When a link of an earlier version is live and the wallet
  has no link the app accepts, the setup shows: "Your manager link was signed for an earlier
  version of the app and no longer counts here. It stays live until you revoke everything: do that
  first, then set up again." A wallet whose own link counts is not shown it.
- **Open, for the user,** each with what the app does until it is answered:
  - whether the setup is blocked until the earlier link is revoked: it stays open under that
    sentence;
  - whether the setup offers the control too: the control sits on the delegation account card
    alone, and the sentence names no place;
  - whether one user operation disables every link: one operation per link;
  - where the focus lands when the card's modal opens on the danger zone alone: on "Revoke
    everything";
  - in which order the links are revoked: the reader's, the published rows newest first, then the
    link this browser keeps;
  - whether the card asks for attention when a link of an earlier version is live beside the one
    the app accepts: it does not, and only the danger zone says so;
  - what the card says of an accepted link whose delegation account is not deployed: to revoke
    everything, then set up again;
  - whether the danger zone says "every live manager link your wallet signed", or only the links
    the app finds: it says every;
  - whether the "Revoked" line names the next step: it does not.
- **`activeManager` does not change.** A vote, a delegation and the setup still stand on a link
  the app accepts.

## Alternatives considered

- **Block the setup until the earlier link is revoked,** as two live links block it today: the
  safer order made a rule, at the cost of two more wallet popups for each earlier link before a
  member delegates again.
  The sentence gives that order and leaves the choice to the member. The user decides whether it
  becomes a rule.
- **Put the control in the setup, under the sentence:** the member would not have to look for it,
  and the setup opened from a vote would offer it too. The danger zone would then stand in two
  places, and its text speaks of the delegation account card (ADR 0087). The user decides.
- **One user operation that disables every link,** a batch of the voting account's calls: two
  wallet popups in all whatever the number of links, and all or nothing, so no member is left
  halfway. The user decides.
- **Revoke the earlier links first:** a member who stops halfway keeps a setup that works, but when
  the delegation account is no longer the member's, the case the danger zone is for (ADR 0087),
  the link it stands on is cut last. The user decides.
- **Disable the earlier link inside the setup run:** a step that revokes without the member asking
  for it.
- **Ask each member who holds such a link to revoke before the app changes:** it depends on each
  of them acting in time.
- **Read the earlier terms in the app again:** the enforcer the app speaks to refuses them (ADR
  0186).
- **Check, in the security view, only the links `activeManager` did not accept:** it saves the
  second signature check of the accepted link. The view and "Revoke everything" would then follow
  two rules, and the control could be offered when there is nothing to disable, or the reverse.

## Consequences

- Each security view reads the wallet's published links once more: two more indexer requests, the
  predicate's and the same rows without the check of their terms and caveats, and one more
  `calculateAtomId`, then one signature check and one `disabledDelegations` per candidate. The
  accepted link is checked by `activeManager` and once more here. `profile-rpc-load.test.tsx`
  measures it on its fixture: one profile load sends 39 JSON-RPC calls where it sent 38, in the
  same 17 HTTP requests, and 96 requests where it sent 93 over an unbatched client.
- "Revoke everything" sends one user operation per live link, each with its two wallet popups, as
  it already did for two links. When one fails after another landed, the security view is read
  again at once, so the member sees which link is left. The link this browser keeps is forgotten
  only once every link is revoked. A failure to forget it goes to the app's logger, which prints
  in development only, and stops nothing: the link is disabled, so no reader counts it.
- After it, "your delegations and the voices entrusted to you no longer count" is true of the
  earlier links too.
- A member who set up again over an earlier link is told of it only in the danger zone: the
  setup's sentence is not shown to a wallet whose own link counts, and the card does not ask for
  attention. "Revoke everything" disables both links.
- The earlier links are found under the `has delegation account` predicate the manifest names. A
  manifest that names another predicate hides the links published under the first one.
- Three more live links are not found: one whose row was created by a publisher other than the
  one the manifest names, and not by the wallet; one whose row the Quest publisher created and no
  longer holds a position on (ADR 0027), though the `DelegationManager` has not disabled it; and
  one the indexer does not serve that only another browser keeps (ADR 0071).
- For an accepted link whose delegation account is not deployed, the setup alone would do: it
  deploys the account and signs nothing again. The card still says to revoke first. The setup's
  own order signs the link last, so the app does not build that state.
- A delegation the voting account gave straight to a delegate's wallet, in the model before the
  delegation account (ADR 0047), is not a manager link and is not found here.
