# The enforcer behind a proxy — review and proposal

**Status:** review/proposal, 2026-12-20; **superseded** by ADR 0110 in reference PR #100.
The accepted direction is option C with guards: a UUPS proxy behind a TimelockController, the
DAO Safe as proposer/canceller/executor and pauser. ADR 0132 makes the delay start at 0 and
the Safe raise it to 7 days in production; ADR 0131 starts the Safe at 1-of-3. This note is
kept as the rationale and test template, not as an ADR.

It reviews PR #60, recommends a path, and ships reference tests for the acceptance criteria
(`contracts/test/UpgradeReference.t.sol`, `contracts/test/mocks/ReferenceEnforcer.sol`).

**Details:** `spec/brainstorm/enforcer-behind-a-proxy.md` (PR #60),
`contracts/src/QuestVoteEnforcer.sol`, `contracts/SECURITY_REVIEW.md` (Upgradeability),
ADRs 0005, 0036, 0110, 0131 and 0132.

## Context

Every signed delegation names the enforcer's address. A redeploy therefore forces every
member to re-sign, and breaks chains of voices. The DAO area is expected to grow enforcer
by enforcer (quests, then values, budget lines, members), so a stable address is cheaper
than a signature round per change.

The current contract is fixed: no proxy, no `delegatecall`, no initializer. Its parameters
are immutables: MultiVault, four atom ids, two window offsets. The security review counts
"not upgradeable" among its guarantees. PR #60 proposes a UUPS proxy behind a DAO Safe and
a Timelock, with a delay longer than the delegation window.

## Decision

**Recommended: option C with guards, or option B for the first deployment if the DAO will
not accept upgrade trust.**

- C: UUPS upgradeable proxy. A TimelockController owns the upgrade right; the DAO Safe
  proposes and executes through it. The delay is at least 7 days, longer than the delegation
  window, so a member can revoke before the new code lands. The app shows a queued upgrade.
- B: immutable enforcer with more configurable storage (admins, levels, areas). Re-sign only
  for a logic change; the owner controls config. This avoids giving anyone upgrade rights,
  but it cannot change the enforcement logic without a new address.
- A: keep ADR 0005. Accept a re-sign per change. Simplest trust, highest operational cost.
- D: proxy with owner-wallet upgrades and no delay. Not recommended: one wallet can change
  the rules members rely on.

The choice depends on what changes are expected before mainnet. Decision rule, for the team:

- If the first mainnet deploy only needs the `daoId`/domain work (task #69) and no logic
  change, **B is enough**: `daoId` and the domain levels are configuration, and B holds them
  in storage — no re-sign for those changes. Re-sign only for a logic change.
- If the DAO expects later logic changes (values, budget lines, new predicates), **C is the
  better long-term fit**, but the DAO must accept that upgrades are possible, and must first
  answer the open questions below (signers, threshold, delay).
- Until that answer exists, ship fixed (option A) for the first deploy: a one-time re-sign is
  cheaper than an undecided upgrade trust.

The reference tests in this PR cover **4 of the 6** bullets of the Tests section below against
a minimal upgradeable stand-in: an independent V2 implementation with an identical pinned
layout, a timelock-only `_authorizeUpgrade`, `_disableInitializers` on both implementations,
and raw slot reads proving `_used` and the config survive an upgrade. They pass on this branch
(`forge test --match-path test/UpgradeReference.t.sol`, 5/5). Bullets 1 (a pre-upgrade
delegation still votes) and 6 (semantic diff of old delegations, links, relays, expirations,
caps and domains) need the real implementation; the mock has none of that logic. The real
implementation must pass the same checks, with slot constants or a `forge inspect` snapshot
taken from its own storage layout (the mock's slots are not `QuestVoteEnforcer`'s OZ layout).

## What C requires

1. **Upgrade authority.** `_authorizeUpgrade` only the Timelock (or a role only the Timelock
   holds). The Safe proposes/executes through the Timelock. If the owner or any caller can
   upgrade, the delay is theater.
2. **Storage.** Move the constructor `Config` into `initialize`; immutables cannot be read
   from storage. Use an explicit layout (ERC-7201 or documented slots). `_used` must survive
   upgrades: append-only storage, no packing changes. Add a `forge inspect` storage-layout
   diff in CI and upgrade tests with pre-upgrade delegations.

   The current fixed contract's layout (pinned 2026-12-20, `forge inspect QuestVoteEnforcer
   storage-layout`) is the baseline any upgradeable rewrite must keep readable — at minimum,
   `_used`'s data must migrate or be re-derived, because existing delegations' flags live
   there:

   | Variable  | Type                                                            | Slot |
   |-----------|-----------------------------------------------------------------|------|
   | `_owner`  | `address` (Ownable2Step)                                        | 0    |
   | `_pendingOwner` | `address` (Ownable2Step)                                 | 1    |
   | `_admins` | `mapping(address => bool)`                                      | 2    |
   | `_used`   | `mapping(address => mapping(bytes32 => mapping(bytes32 => bool)))` | 3    |

   `slither-check-upgradeability` on the current source reports exactly one finding,
   `init-missing` ("does not follow a standard initialization schema") — the gap this ADR
   closes if option C is accepted.
3. **Initializer.** `initialize` once, on the proxy and not on the implementation; no
   reinitialer. `_disableInitializers` on the implementation.
4. **Delay and escape.** 7 days proposed. Members can be offline; show the queued upgrade in
   the app, notify them, and define what happens if an upgrade lands during an active
   delegation. Consider a longer delay or a pause/escape.
5. **Safe governance.** Document the signers, threshold, key management, and whether the DAO
   can change them. A team Safe is still team trust. The admin list stays separate and
   `Ownable2Step`; adding/removing a quest admin is not an upgrade.
6. **Semantic continuity.** A proxy keeps the address, not the meaning. Old signatures may
   fail or gain scope if checks change. Require semantic-diff and upgrade tests for every
   changed rule, plus a migration/re-signing analysis. If new logic is needed, B may be the
   safer first deploy.
7. **ADR and review record.** Accept this ADR (or a final decision), add an addendum to
   `SECURITY_REVIEW.md`, and update the deployment manifest/app config.

## Consequences

- Members avoid re-signing for upgrades, but trust the Safe/Timelock instead.
- The enforcer address stays stable; the implementation address is separate. Caveats name
  the proxy address; the manifest must record both.
- A bug in the upgrade path or storage layout can change meaning for existing delegations.
  The delay gives members time to revoke, but offline members are exposed.
- The first mainnet deploy may wait for this decision. Quest 1's delegation window opens
  2026-12-24; the enforcer is needed on mainnet before then if the app is to support
  delegated votes on mainnet.
- If B is chosen, the DAO accepts re-signing for logic changes and avoids upgrade trust.

## Tests

Reference tests for these bullets ship with this note (`test/UpgradeReference.t.sol`, 5/5 on
this branch). Coverage is **4 of 6**: bullets 1 and 6 need the real implementation.

- **Not covered by the mock — needs the real implementation:** upgrade from a proxy with a
  delegation signed before the upgrade; the delegation still votes under the new semantics,
  or reverts with a clear reason.
- **Covered:** `_used` survives the upgrade; a quest already used stays used
  (`test_UsedFlag_SurvivesTheUpgrade`).
- **Covered:** an upgrade from anyone but the Timelock reverts
  (`test_Upgrade_OnlyByTheTimelock`).
- **Covered:** `initialize` cannot run twice, on the proxy or the implementation
  (`test_RevertWhen_InitializeRunsTwiceOnTheProxy`, `test_RevertWhen_InitializeOnTheImplementation`).
- **Covered for the mock:** storage layout is compatible between versions; a layout change
  fails the pinned slot reads (`test_StorageLayout_SlotsPinnedAcrossVersions`). For the real
  contract this needs its own slot constants or a `forge inspect` snapshot; the mock's slots
  are not `QuestVoteEnforcer`'s OZ layout.
- **Not covered by the mock — needs the real implementation:** semantic diff of old
  delegations, manager links, relays, expirations, caps and domains re-checked under the new
  implementation; any new success for an old delegation is a semantic expansion and needs
  decision impact analysis.

## Open questions (before acceptance)

1. C with guards, or B for the first deploy? (decision rule above)
2. Who signs the Safe, at what threshold, and can the DAO change the signers? **Must be
   answered and documented here before acceptance; a team Safe is still team trust.**
3. Is 7 days the right delay, or longer? The delay must exceed the delegation window offsets
   (3 days open / 1 day close) by enough that an offline member can still revoke; quest
   windows vary in length, so the app must show the queued upgrade inside the window too.
4. Does the first mainnet deploy wait for this, or ship fixed and upgrade later (which
   means a one-time re-sign)?
5. Who owns the migration/re-signing runbook if B is chosen?