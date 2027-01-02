# Intuition Box DAO: glossary

The app where Intuition Box members decide: its values, its members, its budget, and a weekly
quest whose winners they pick, on the Intuition graph. Anyone stakes, and may lend their quest
vote to someone else; members' votes pick the quest winners.

## The DAO

**DAO**: Intuition Box, the organization the app serves. Its atom is `intuition.box`, the object
of every membership, value and budget line claim. The app's name is "Intuition Box DAO".
_Avoid_: platform, Quest (as the app's name).

**Area**: a part of the DAO that members decide, with its own page: quests, values, members,
budget, treasury.
_Avoid_: module, section, initiative (in the app's words).

**Stage**: where something members decide stands, proposed, upcoming, live or ended, in the same
words for every content type. A proposal is a quest in its first stage. A membership goes from
proposed, shown as Nominated, to live, a member. A value and a budget line stay proposed, since
nothing decides on them yet.
_Avoid_: status, phase.

**Value**: something Intuition Box stands for, as the claim `(value, is value of, intuition.box)`
that anyone proposes and stakes FOR or AGAINST.
_Avoid_: principle, rule.

**Budget**: the $10,000 a month the DAO receives, and how it is split.
_Avoid_: funding (for the split), treasury.

**Split**: the parts of the monthly budget. The split today is documented and applied by the
Safes' signers; it is not on-chain.
_Avoid_: allocation, breakdown.

**Budget line**: something the budget should pay for, as the claim
`(budget line, is budget line of, intuition.box)` that anyone proposes and stakes on.
_Avoid_: category, item, proposal (alone).

**Signal**: what members' stakes on budget lines ask for: each line's part of the net support,
shown as a part of the budget. It moves no money.
_Avoid_: vote result, decision, allocation.

**Treasury**: what the DAO holds, in two Safe accounts on Ethereum. Also the name of the Safe
that receives the monthly funding.
_Avoid_: wallet, vault (a vault is an Intuition term's).

**Safe**: one of the DAO's two multisig accounts on Ethereum, Operations and Treasury. A
transfer needs several signers.
_Avoid_: multisig wallet, account (alone: the app's accounts are on Intuition).

**Signer**: an owner of a Safe, shown as an address.
_Avoid_: owner, admin (an admin schedules quests).

**Internal transfer**: a transfer between the DAO's two Safes. It counts neither as money in
nor as money out.
_Avoid_: refill (in the code), self-transfer.

**Home**: the app's first page. To a visitor it says what the DAO is and what its members decide.
With a wallet connected it is theirs, and shows what surrounds them from three heights.
_Avoid_: dashboard (in the app's words), feed, landing page.

**Height**: how far one looks from on the home: You (what is yours and who vouches for you), The DAO
(what members decide, and who they are) and Intuition (the whole network and its community).
_Avoid_: level, tab, zoom.

## Quests

**Quest**: a weekly assignment with a brief and a cash reward shared by three winners.
_Avoid_: challenge, hackathon, bounty.

**Proposal**: a quest on the Intuition.box Quest list that no admin has scheduled yet.
_Avoid_: draft, candidate quest.

**Scheduled domain**: a domain whose `starts_on` and `ends_on` timestamp atoms an admin holds
shares on; its dates open and close its session, and its entries are the votes (ADR 0150). A
scheduled quest is one.
_Avoid_: active domain, round (in the code).

**Scheduled quest**: a quest whose `starts_on` and `ends_on` timestamp atoms an admin holds
shares on; its dates open and close its session. It is a scheduled domain of the quests.
_Avoid_: active quest, live quest.

**Admin**: a wallet in `VITE_QUEST_ADMINS`, also listed in `QuestVoteEnforcer`; it schedules
quests, sets rewards and approves members.
_Avoid_: verifier, moderator.

**Session**: the period between a scheduled domain's start and end, a quest's or any other's,
during which votes on it count (ADR 0150).
_Avoid_: round, phase.

**Delegation window**: from a session's start + 3 days to its end − 1 day, when delegates may
vote.
_Avoid_: phase 2, delegate phase.

**Entry**: a deliverable submitted to a quest, or an item of any scheduled domain, with an
`(entry, best of, scheduled domain)` claim; anyone may submit one.
_Avoid_: submission, project.

## People

**Member**: an account whose `(account, is member of, intuition.box)` claim an admin backs with a
FOR stake; only members' votes pick the winners, and all weigh the same.
_Avoid_: juror, judge.

**Participant**: anyone who votes or submits without being a member; their votes form the
community signal.
_Avoid_: user, visitor, guest.

**Delegate**: a wallet a delegation names; it deposits for the owner, once per quest, within the
delegation's domain and cap.
_Avoid_: representative, proxy.

**Fallback delegate**: a delegate named at onboarding for every quest; optional, members
suggested first.
_Avoid_: default delegate, backup voter.

**Participation**: how many quests an account has voted on; used to rank delegate suggestions
after members.
_Avoid_: reputation, activity score, karma.

## Voting

**Voice**: one wallet's vote on one quest, everything it staked FOR and AGAINST the quest's
entries, weighing 1 whatever the amounts.
_Avoid_: ballot, points, vote weight.

**Members' vote**: what the members' stakes say of a list of claims, one member one vote. Each
member's stakes on the list weigh 1 in all, whatever the amounts, and a claim gets the part of a
vote it holds on average. It picks the quest winners, and stands beside everyone's stakes on the
values.
_Avoid_: members' ranking, members' support.

**Voting account**: the smart account a wallet owns and funds with the TRUST it budgets for its
delegates; it deposits in the wallet's name, so positions and identity stay on the wallet, and
cannot withdraw them. Owners vote directly from the wallet (ADR 0012).
_Avoid_: smart wallet, agent wallet, session account.

**Delegation account**: the multisig a wallet owns beside its voting account, which the wallet and
its browser keys sign for; it signs the wallet's delegations and relays, and casts its votes under
a link from the voting account (ADRs 0032, 0098). The framework's `DelegationManager` is another
contract.
_Avoid_: delegation manager, DM.

**Agent key**: the key of a member's own agent, held in the agent's wallet on the member's
computer. It is the only key that can use the member's ceilings (ADR 0102).
_Avoid_: agent wallet, bot.

**Agent delegation account**: the smart account a wallet owns alone, beside its voting account and its
delegation account, which stands between the wallet and its agent key: the wallet's ceilings name
it, and it gives the agent key its agent links (ADR 0106). 
_Avoid_: agent wallet, agent multisig.

**Agent signer**: the agent key once the member added it to the signers of their delegation
account (ADR 0105). It then signs delegations, relays and votes as a browser key does. It is not
a browser key and is not counted as one.

**Ceiling**: the most a member's agent could ever do for one kind of action, signed once by the
wallet in a terminal: a delegation from the wallet to its agent delegation account, usable by the agent key
only (ADR 0102).
_Avoid_: root delegation, max permission.

**Agent link**: the limits a member's agent works under now: a delegation from the agent delegation account
to the agent key, under a ceiling and never wider, signed by the wallet in the profile
(ADR 0102). The skill calls it the "working link".
_Avoid_: session, sub-delegation.

**Setup code**, **link code**: the two texts that go between a member's agent and their profile:
the setup code holds the signed ceilings, the link code the signed agent links. Neither holds a
key. The agent and the profile hand them over themselves (**hand-over**, ADR 0104); the member
pastes them only when that fails (ADR 0103).

**Hand-over**: how the codes travel without the member: the agent opens the profile with the
setup code in the address and a **return address** on the member's own computer, and the profile
sends the link code there once limits are signed (ADR 0104).

**Self-delegation**: retired by ADR 0012. It was the delegation from a voting account to its own
wallet through which the wallet voted (ADR 0003); owners now vote directly.

**Delegation**: a signed permission from a voting account to a delegate's wallet, with a domain,
a cap per quest and an end a year after it is signed (ADRs 0012, 0205).
_Avoid_: proxy, mandate.

**Quest publisher**: the app server's wallet that shares signed delegations and relays on the
graph, at its cost, and holds a position on each claim while it is live (ADR 0027).
_Avoid_: relayer (a different, later idea), attester (fine in prose).

**Browser key**: a P-256 key a browser keeps, registered as a signer of the wallet's delegation
account; it signs delegations and revocations with no wallet popup (ADRs 0028, 0032).
_Avoid_: session key, embedded wallet.

**Relay**: a delegation a delegate signs with its wallet to pass on a voice it carries.
_Avoid_: sub-delegation (fine in prose), redelegation.

**Domain**: a node of the DAO's tree, read from the graph: the DAO itself (the triple
`(DAO, of, intuition.box)`, the root), a domain hanging from it by `is domain of` (the quests,
later the others), or a subdomain below by `is subdomain of` at any depth (each quest is one).
Only the links an admin holds count. A delegation covers its domain and every domain under it,
within its depth (ADRs 0134, 0150). It names a domain hanging from the DAO or one below it, never
the DAO, which only the manager link names (ADR 0155).
_Avoid_: scope (fine in prose), topic.

**Path**: the domains above a vote's session, nearest first, up to the DAO. Each step up is a
hop, the link between two domains, and names the listed admin who holds it on the default curve.
The redeemer gives the path, and every link of the chain checks it whole (ADRs 0150, 0154). The
enforcer on the quests reads past it (ADR 0157).
_Avoid_: route, branch, chain (a chain is the delegations', leaf to root).

**Timelock**: the OpenZeppelin `TimelockController` through which alone `QuestVoteEnforcer` is
upgraded; an upgrade the Safe queues runs once the Timelock's delay has passed: 0 at the launch,
7 days once the Safe raises it (ADRs 0110, 0132).
_Avoid_: upgrader, proxy admin, governor.

**Pauser**: the account that can pause and unpause every vote made through `QuestVoteEnforcer`
at once, the DAO's Safe on Intuition (ADR 0110).
_Avoid_: guardian, admin (an admin schedules quests).

**Community prediction**: the standings from every wallet's voice when delegations open.
_Avoid_: bet, forecast.

**Community signal**: the standings from every wallet's voice at the end of the session.
_Avoid_: popular vote.

## The app

**Composer**: the one dialog that creates something for the DAO, a quest proposal, a nomination
or an entry. New proposal, the `C` key or a `?new=` link opens it over the current page
(spec/brainstorm/dao-and-content-types.md).
_Avoid_: form, modal, editor.

**Draft**: what was typed in the composer and not published yet, kept in this browser so closing
the composer, or the tab, loses nothing. It is never on the graph, so a proposal is not a draft.
_Avoid_: unsaved changes, local copy.

**View**: the one way the app lists things, in groups, as a list, a board or cards, with the same
controls above it. A page may draw them in its place, as the graph of the delegations. Its search, filters,
groups and order are kept in the page's address, so a link shares it (ADR 0180).
_Avoid_: table, grid, feed.

**Group**: what a view puts together under one bar, which folds. A stage, a day, a month, a person, or how
recent it is (ADR 0180).
_Avoid_: section, category.

**Peek**: a quick look at an item without leaving its view, its page in a panel beside the list. Space opens
it, and `J` and `K` move it from one item to the next (ADR 0173).
_Avoid_: preview, drawer, side panel.

**Activity**: what people did to the things members decide, read from the graph, newest first. A line
is one action, of a person or of a delegate for the owners it carries. The end of a quest is a line
too, with the entries that won it (ADR 0172). The visitor's own is their **History**, a tab of their
profile (ADR 0170).
_Avoid_: log, timeline.

**Inbox**: what happened to what is the visitor's: the quests they vote on, the votes cast for them, the
voices they were given, what they proposed or backed, their membership. It is one line per item, with the
last thing that happened and what they can still do, the newest first. What they have read is kept in
their browser (ADR 0179).
_Avoid_: notifications, alerts, feed.

**Command menu**: the dialog ⌘K (Ctrl K) or Search opens, to go to a page, create something in the
composer or find a quest.
_Avoid_: search bar, spotlight.

**Shortcut**: a key, or `G` and then a letter, that does what a button or a link does. `?` lists them
all. The ones that are a letter or a sign alone, the **single keys**, can be turned off there (ADR 0177).
_Avoid_: hotkey, key binding.
