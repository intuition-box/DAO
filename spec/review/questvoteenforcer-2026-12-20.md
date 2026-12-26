# QuestVoteEnforcer review — first pass, 2026-12-20

**Status:** first pass, executed and confirmed on the 2026-12-20 second pass (updated
2026-12-21). Scope: `contracts/src/QuestVoteEnforcer.sol` (lines 260-542),
`contracts/SECURITY_REVIEW.md`, and the existing unit/fork test names.

The suite was run on WSL2 Ubuntu (Foundry 1.11.0 + solc 0.8.23): `forge build` exit 0; 135
unit/invariant passed, 0 failed; the fork suites against the live testnet —
`QuestVoteEnforcer.fork.t.sol` 35/35, `DeployQuestVoteEnforcer.fork.t.sol` 9/9,
`DelegationManager.fork.t.sol` 27/27 — 206 passed, 0 failed, 0 skipped. A Slither 0.11.6
depth pass and a CCIM pass added no new High-or-above finding.

The findings below are **CONFIRMED** (severity marked per finding). F1 is **closed** after
review: the counter-triple is a vote against, and both the resolution script and the app
read it (see #68).

## What the existing review already covers

- L-1: `beforeHook` is public; a direct call can emit `DelegationUsed` with the caller as
  `delegationManager` and chosen wallet/redeemer/hash. Consumers must filter
  `delegationManager == 0xdb9B...7dB3` and pair with `RedeemedDelegation`.
- L-2: stale NatSpec about shared use and the owner path.
- L-3: SDK derivation drift; pin the vectors in an app test.
- I-1/I-2: tests that do not pin the revert reason/hash; invariants do not drive manager
  links.
- Multi-admin schedules: the redeemer may witness any listed admin-held schedule pair, so
  the window is the most permissive pair; the review says this relies on the app redeeming
  old schedule triples on reschedule. There is no on-chain guard.
- Own votes: no window, no cap, no use flag by design (ADR 0033). Late own votes are not in
  the resolution snapshot.

## Confirmed findings (second pass, 2026-12-20)

1. **Counter-triple acceptance vs the app/resolution — CLOSED (not a discrepancy).**
   `_validateEntries` accepts the positive entry triple and its counter-triple
   (`getCounterIdFromTripleId`). The counter-triple is a vote against; both the resolution
   script and the app read it (see #68), so the deposit is counted correctly. Contract
   behavior pinned by `test_Delegate_CounterTripleDepositPassesAndKeepsTheFlag`.

2. **Multi-admin / stale-admin schedule witnesses — CONFIRMED, Low.**
   The contract accepts any listed admin-held start/end pair: two listed admins can mix
   their witnesses and widen the window beyond either one's own schedule. A single admin
   who reschedules and still holds shares on its old date triple can also witness that stale
   date (ADR 0075 reschedule-redeem concern).
   `test_Delegate_MixedAdminWitnessesWidenTheWindow` uses a fresh quest where neither admin
   alone has a passing pair: `admin` holds `[START, START + 2 days]`, `otherAdmin` holds only
   the later end `START + 10 days`, and at `START + 4 days` the own pair reverts, the other
   admin's missing start is refused, and the mixed pair passes. The enforcer in this branch
   is fixed/non-upgradeable, so the mitigation is app-side (ADR 0075 reschedule-redeem);
   further contract work is in reference PR #100 (ADR 0121) and #101. Residual risk: a vote
   can land under a window wider than the quest's canonical schedule — resolution should use
   the canonical schedule atoms, not the witness pair. **Why Low:** the witnesses are listed,
   trusted admins (or one admin's stale held triple), the app-side flow redeems old schedules,
   and resolution can ignore the witness pair; the exposure is a wider window, not a bypass of
   the vote or the cap.

3. **Manager link with `delegate != terms.manager` or `ANY_DELEGATE` (L-1 extension) —
   CONFIRMED, Low (High only if the app can be made to sign such a link).**
   The enforcer cannot see the link's `delegate`; a 128-byte manager link with a
   non-manager delegate, redeemed by a non-manager, takes the delegated path with no use
   flag. Pinned by `test_ManagerLink_DelegatedVotePassesTwiceOnAQuestWithNoFlagNorEvent`.
   The fix belongs in the services step (DelegationManager), not the enforcer.

4. **Direct `beforeHook` calls and the event filter (L-1) — CONFIRMED, Low.**
   `test_DirectCall_EmitsWithCallerAsManager` shows a non-manager caller emitting
   `DelegationUsed` with the caller as `delegationManager`, while the real manager's `_used`
   key is untouched (`test_Delegate_FlagsAreNamespacedByManager`). Resolution must filter
   the canonical manager and pair with `RedeemedDelegation` (feeds #68); a resolution
   pipeline that misses that filter would be a separate Medium app-side defect, not a
   contract finding.

5. **`_used` key is `msg.sender` (manager), not `_delegator` — CONFIRMED correct.**
   The same manager twice on a quest reverts; a different manager or delegation hash is an
   independent namespace (`test_Delegate_FlagsAreNamespacedByManager`,
   `test_Delegate_AnotherDelegationOfTheSameWalletIsIndependent`). The right key for real
   manager redemptions; no change needed.

6. **Own votes bypass window/cap/flag — CONFIRMED by design (ADR 0033).**
   `test_OwnVote_PassesBeforeTheWindowAboveTheCapWithNoFlagNorEvent` and
   `test_OwnVote_RepeatsOnTheSameQuest`: no window, no cap, no flag, no event, repeatable.
   Contract-side note for the app: late own votes are allowed by the contract but are not
   in the resolution snapshot — the UX should not encourage them.

## Test plan

- `forge test` for the unit suite: 135 passed, 0 failed.
- Fork suites with `INTUITION_TESTNET_RPC` and a local anvil fork: 206 passed, 0 failed,
  0 skipped (QuestVoteEnforcer, DeployQuestVoteEnforcer, DelegationManager).
- Added confirmation tests (in this PR): counter-triple deposit; mixed-admin schedule
  witnesses (neither admin alone passes); direct `beforeHook` event filter; manager-link
  double pass. Test names describe the behavior, not the finding number.
- `forge fmt --check`, `forge build`, and Slither 0.11.6 (no new High-or-above).

## Next step

F1 is closed; F3 is confirmed Low (High only if the app can be made to sign such a link).
The remaining work is app-side and tracked in task
#68 (resolution filters and standings) and the services step (manager-link construction).
Further contract review and the remaining findings are in reference PR #100 and #101.
