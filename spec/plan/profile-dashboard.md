# Profile dashboard: who controls what

**Status:** decided (user, 2026-12-09), being built. ADRs 0080-0083, 0085.

The top of the profile page shows the wallet's accounts as cards, with the arrows that say who
controls whom. Each card holds the settings of the object it stands for. The page below keeps
"My delegates", "Voices I carry" and "History" as they are, and the setup at the top while the
wallet is not set up. It replaces the "Voting account" card and its "Security" section
(ADR 0070); every action they held moves to the card of the object it acts on.

Source: the 2026-12-09 meeting with Jeremie and his diagram (EOA, browser account and agent account
above a "control" band; voting account, "delegate", delegation account below).

## Layout

```
  Wallet (EOA)        Browser account        Agent account (greyed)
        │  │                 │                       ┆
  ──────┴──┴──── control ────┴───────────────────────┴───────
        ▼                    ▼
  Voting account ──delegate──▶ Delegation account
```

- Wallet → voting account: owner. Wallet → delegation account: signer. Browser account →
  delegation account: signer (one or more keys). Agent → delegation account: dashed, not built.
- Voting account → delegation account: the manager link ("delegate").
- The diagram stops at the delegation account: the delegates are listed in its card.
- On a narrow screen the cards stack in the same order: wallet, browser account, agent, voting
  account, delegation account.

## Cards

A card shows its figures, in the style of the onboarding's delegate cards
(`components/onboarding/DelegateCard.tsx`); "Manage" opens its settings in a modal (ADR 0082). One
modal is open at a time. No divider separates a card's footer ("Manage", "Add") from its body (user, 2026-12-09). Every modal reads the same way (ADR 0087): the card's note, "Details" as a
label/value list, one section per group of actions, then a red "Danger zone" where an action cannot
be undone.

| Card | On the card | In its modal |
|---|---|---|
| Wallet | its name, its address | Details: name, address (explorer link); no setting |
| Voting account | TRUST held, casts covered, low-budget warning | Details: address, budget, per quest, casts left; "Top up"; "Withdraw" |
| Delegation account | delegations given, voices "N passed on · M you cast yourself", its address | Details: address, signers, threshold "1 of N"; "Go to" "My delegates" and "Voices I carry"; Danger zone: revoke everything |
| Browser account | this browser's key (present or missing), its gas | "Add this browser" (the recovery, ADR 0088) first when this browser has no working key: one-sentence alert, the other keys behind "Also remove a key", the re-sign list only when something is to re-sign; Details: this browser's key, its gas, keys; "Top up" the key's gas; "Browser keys": every key of the delegation account, this browser's marked, "Declare lost" on another device's key (ADR 0081); Danger zone: "Remove this browser's key" (ADR 0083) |
| Agent account | greyed, "Add" disabled | none; "Coming soon" on hover and focus |

- "N passed on · M you cast yourself": of the voices the wallet carries, N have a live relay to its
  delegates and M do not. Keeping a voice and casting it yourself is a choice, not a fault: the
  figure is neutral.
- "Revoke everything" sits on the delegation account card: it cuts the manager link, the
  "delegate" arrow. Its copy says when to use it (the wallet no longer knows who controls the
  delegation account); a stolen browser key is answered by "Declare lost".
- The card offers it whenever a manager link of the wallet is live, also when the app reads no
  delegation account for the wallet: a link signed for an earlier version of the app, two live
  links the app accepts, or an accepted link whose delegation account is not deployed. The card
  then asks for attention, says under its title that the app reads none, not that none exists,
  and says that a manager link is still live, and its danger zone says that every live manager
  link the app finds for the wallet is revoked, in one wallet signature and one transaction. With
  a delegation account the app reads, the danger zone adds that a link the app finds signed for
  an earlier version is revoked too, in the same transaction, when one is live (ADRs 0197, 0206,
  0211). The card then asks for attention too, and says that the earlier link's delegates can
  still vote with the member's budget (ADR 0210).
- One user operation of the voting account disables every live link, all or nothing (ADR 0206).
- The control has one place in the modal, kept while the modal is open: a failure stays in view,
  and once the last link is revoked the modal says so, and how to delegate again, and that line
  takes the focus. When the modal then closes and the card holds no button, the focus goes to the
  card (ADRs 0197, 0212). A card's modal opens with the focus on its first control outside the
  danger zone, its close button when the danger zone is all it holds (ADR 0209).

## A wallet not set up

The setup sequence (ADRs 0065, 0070) stays at the top of the page, in a card titled "Setup"
(`AccountSetup`, formerly `VotingAccountSetup`; renamed by the user on 2026-12-09). The diagram shows below it with
the accounts not yet created drawn dashed, "Not set up"; each card fills as its step lands.

"Not set up" is said of an account that doesn't exist, and of nothing else:

- In a browser with no key, the voting account's card shows what it holds, with "Top up" and
  "Withdraw": its wallet alone does both.
- An account that couldn't be read says "Couldn't be read". Nor is the setup offered then, since a
  wallet already set up would be asked to set up again.

A wallet with a live manager link of an earlier version of the app, and no link the app accepts,
reads as not set up. The setup then says that this link no longer counts in the app and stays live
until the member revokes everything on the delegation account card, which it links to, and it
offers no step until then; a run checks it again before its first step (ADRs 0207, 0208). A
wallet whose own link counts is not shown that sentence. The user answered ADR 0197's nine choices
on 2026-12-31 (ADRs 0206 to 0212).

## Done when

- The cards and arrows render for a set-up wallet, a wallet not set up, a browser with no key and a
  delegation account that was taken over, each with a component test.
- Every action of the former "Voting account" and "Security" sections is reachable from a card.
- "Declare lost" removes another device's key and offers the re-signing (ADR 0081), with a service
  test, then a testnet check on two devices.
- "Remove this browser's key" removes it, sends its gas back to the wallet and forgets it
  (ADR 0083), with a service test, then a testnet check.
- A recovery from a removed key still held sends its gas back to the wallet first (ADR 0085), with
  a service and a hook test.
- "Revoke everything" disables every live link the app finds for the wallet, those it accepts and
  those of an earlier version, in one operation, with service, hook and component tests, then a
  testnet check on 13579 with a test wallet whose link was signed for an earlier version (ADRs
  0197, 0206). Checked on 13579 on 2026-12-31: a test wallet's two live links, one with the
  earlier version's terms, disabled in one operation, with one signature and one transaction
  (`0xe5531a4e5a237d1467c04957a27e5ad6f7e2cb2ad7d16b849e089fe9cda30f56`). The same wallet then
  set up again on 13579 on 2026-12-31: the setup found no live link and its voting account's
  deposit approval, read from block 0 (ADRs 0207, 0215), so it funded the budget and signed a new
  manager link. The wallet published the link itself, as the app does when the Quest publisher
  does not answer, and its account links were prepared once the link's calls landed (ADR 0053):
  - `0x556d40db0e06e38604352f72b93923a8311b8cdd5367c8aeb6004462c8eec714`: the budget;
  - `0x5cf0859addb5a5758385c50404f7865d224bcd77b3ca486108a08b215405290d`: the link's atom and
    the wallet's;
  - `0xc46c469c8d983bc9b116a10816709a1a0deeded5cfb66948b02014f75e87221d`: the link's triple;
  - `0x5bc015455d1b6e30f893937a0b7c8cf905f60adcfa88a2a6da7c46603359c179`: the voting account's
    atom, alone;
  - `0xc54ef68cf3e6472fc7b643a22d072978282e8d0d24dbe8c6a792b2bf818649d5`:
    `(wallet, has voting account, VA)`.

  The new link `0x49c920f5b1d9beca69de6301ecf5f520d2d4b541b63a238b74717a11ab6464d9` is live, and
  its triple `0x01f0d8715a7c2aa4bfb89c97eccec7fdf8580174bad4572a150694879626ee91` is served under
  `has delegation account`; the setup has nothing left.
