# One enforcer behind an upgradeable proxy

Status: brainstorm, 2026-12-15. Owner: Wieedze (Mission 11), to settle with Jeremie **before**
`QuestVoteEnforcer` is deployed on mainnet.
Related: ADR [0005](../adr/0005-quest-vote-enforcer.md) (the enforcer, "not upgradeable"),
[plan/dao-delegation-domain.md](../plan/dao-delegation-domain.md) (the DAO level, a contract change
before mainnet), the call of 2026-12-11 (one enforcer for the whole DAO, a proxy in front).

## Why now

On 2026-12-11 the call settled two things: one enforcer for the whole DAO, quests being one area
of it, and an upgradeable proxy in front of it. ADR 0005 says the opposite on the second point:
the enforcer is not upgradeable. `plan/dao-delegation-domain.md` plans the mainnet deployment of
`QuestVoteEnforcer` right after the 2026-12-15 demo, and says its immutables cannot change after.

A delegation's caveat names the enforcer by its address. Deploying a new enforcer means every
member signs every delegation again. The DAO area grows enforcer by enforcer (values, budget
lines, members later), so without a stable address each new area costs everyone a round of
signatures. Whatever is chosen, it is cheapest to choose it before the first mainnet deployment:
after it, moving behind a proxy is itself a new address.

## What a proxy changes for a member

A signed delegation today means exactly what the deployed code checks, for ever. Behind a proxy it
means what the code checks **until someone upgrades it**. That is the trade: no re-signing, against
trusting whoever can upgrade. The design below is mostly about making that trust small and
visible.

## Options

| Option | Re-sign on a change | Who members trust | Cost |
|---|---|---|---|
| A. Keep ADR 0005: immutable enforcer, a new one per change | yes, every change | nobody, the code is fixed | a signature round per change, `_used` flags start over |
| B. Immutable enforcer, more of it configurable (admins, levels, areas as storage) | only for a logic change | the owner, for config | fewer upgrades, still a re-sign for any new check |
| C. Proxy (ERC-1967, UUPS), upgrade by the DAO's Safe through a timelock | no | the Safe's signers, with a delay to react | upgrade tests, storage layout discipline, a governance setup |
| D. Proxy with upgrades by the owner wallet, no delay | no | one wallet | simplest, and the weakest guarantee |

## Proposal: C, with three guards

1. **Who upgrades.** A `TimelockController` owns the upgrade right; the DAO's Safe proposes and
   executes through it. No single wallet can upgrade.
2. **A delay longer than the time to leave.** An upgrade waits at least 7 days (to settle) after it
   is queued, longer than a quest's delegation window, so a member who disagrees revokes their
   delegations (`disableDelegation`) before the new code runs. The app shows a queued upgrade on
   the delegations page.
3. **The admin list stays separate.** Adding or removing a quest admin stays the owner's call, as
   today (`Ownable2Step`), and is not an upgrade.

## What changes in the code

- `QuestVoteEnforcer` becomes `UUPSUpgradeable` behind an `ERC1967Proxy`, both in OpenZeppelin
  contracts 5, already vendored through the delegation framework. `Ownable2Step` becomes its
  upgradeable form, or an ERC-7201 namespaced storage written by hand (to settle: the upgradeable
  package is not in `remappings.txt` today).
- The constructor's `Config` (MultiVault, the collection, `best of`, `starts_on`, `ends_on`, the
  delegation window) moves to an `initialize` run once by the proxy's deployment; the
  implementation's constructor calls `_disableInitializers`.
- `_used` keeps its shape, in namespaced storage, so a delegation used on a quest stays used across
  an upgrade.
- The DAO level from `plan/dao-delegation-domain.md` (`DAO_ID`) lands in the same first version.

## Tests and review

- The existing suite runs against the proxy, not the bare implementation.
- Upgrade tests: a delegation signed before an upgrade still votes after it; `_used` survives; an
  upgrade from anyone but the timelock reverts; `initialize` cannot run twice, on the proxy or on
  the implementation.
- A storage layout check between versions (`forge inspect … storageLayout`) in CI for
  `contracts/`.
- An addendum to `contracts/SECURITY_REVIEW.md` for the proxy and the upgrade path, and an ADR that
  supersedes ADR 0005's "not upgradeable".

## To settle

1. C or B (or A): does the DAO accept "trust the Safe, with a delay" for not re-signing?
2. The Safe's signers for upgrades, and the delay (7 days proposed).
3. Whether the first mainnet deployment waits for this. Quest 1 opens on 2026-12-21; its
   delegation window opens 3 days later, on 2026-12-24, so the enforcer is needed on mainnet by
   then.
