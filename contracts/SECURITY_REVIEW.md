# QuestVoteEnforcer security review

> NOTE: the sections up to "The upgradeable enforcer and the DAO level" review the enforcer as it
> was before spec ADR 0110: no proxy, settings in immutables, two domain levels, a `beforeHook`
> any caller could run, and schedule witnesses that could name two admins. Where they differ,
> that section describes the enforcer as it is now. Spec ADRs 0128-0130 then removed the owner's
> path, put every vote on the default curve as a deposit, and bounded the manager link with three
> of the framework's caveats; the section "Own votes on the default curve" records that change.
> Spec ADRs 0131-0137 then set the launch: the Safe at one signature of three keeps the admin list
> and pauses, the delay starts at 0, a quest is one of the quests by `is subdomain of`, the ids are
> to be pinned and one launch wallet deploys. The last section records them, with the Trail of Bits
> proofs that became tests. Each earlier statement a later change overturns carries a line saying
> so.

**Scope:** `src/QuestVoteEnforcer.sol`, `src/interfaces/IMultiVault.sol`,
`script/DeployQuestVoteEnforcer.s.sol`
**Date:** 2026-12-06, branch `feat/quest-vote-enforcer` (from `feat/voting-account` `8f67e2f0`)
**Spec:** `spec/plan/quest-delegation.md`; spec ADRs 0002-0005 and 0008
**Toolchain:** solc 0.8.23 (Shanghai bytecode), optimizer 200 runs, `via_ir = false`; Delegation
Framework v1.3.0 (`bfbdf979`, OpenZeppelin 5.0.2 inside it), forge-std 1.11.0
**Reviewed:** 2026-12-06, commit `9f9157c5` (`d3f2cdd0` after the rebase onto `dev` `b6c7fbde`), by the `contract-reviewer` agent (see "Reviewer pass"
at the end: Slither triage, entry points, maturity scorecard, property review, verdict)

`QuestVoteEnforcer` is the caveat every Quest delegation carries: the self-delegation, voice
delegations and relays (see "Shared use across relays"; the self-delegation is retired by spec
ADR 0012, and since spec ADR 0033 the manager link is the root of every chain). Its
state-changing entry points are `beforeHook`, called
by a `DelegationManager` before each execution, and `setAdmin`, called by the owner. It holds no
funds and transfers no value. It replaces the `QuestScope` MVP of closed PR #16 (schedule
registry, per-wallet cast flag); none of that logic remains.

## Threat model checklist

### Reentrancy

External calls, all on `MULTI_VAULT` (immutable), all `view` or `pure` in the interface and
therefore compiled to `STATICCALL`:

| Call | Where |
| --- | --- |
| `calculateTripleId(s, p, o)` | each entry; the collection triple; each schedule triple |
| `getCounterIdFromTripleId(t)` | each entry whose term id is not the positive triple |
| `isTermCreated(t)` | the collection triple; each schedule atom and triple |
| `getBondingCurveConfig()` | delegated executions: the default curve (every vote since spec ADR 0128) |
| `calculateAtomId(data)` | each schedule witness |
| `getVaultType(t)` | each schedule triple (after `isTermCreated`, since it reverts on unknown ids) |
| `getShares(admin, t, curve)` | each schedule triple |

The only write (the use flag) comes after every read, and nothing is called after it. A
`STATICCALL` cannot write state, so a hostile vault could not re-enter with effect. The
execution itself runs after `beforeHook` returns; a redemption (owner path only) pays the
owner's wallet, which could re-enter `redeemDelegations`, but flags only go from false to true,
so a nested execution sees the same or stricter state. `setAdmin` makes no external call. No
`nonReentrant`: clean pass. Since spec ADR 0129 the enforcer accepts no redemption at all: every
execution it lets through is a deposit, which pays the wallet nothing.

### Access control

| Function | Who | Enforcement |
| --- | --- | --- |
| `beforeHook` | anyone | writes only under `msg.sender`: a caller other than the canonical `DelegationManager` writes flags in its own namespace, which nobody reads (unit test `test_Delegate_FlagsAreNamespacedByManager`) |
| `setAdmin` | the owner | `onlyOwner` (OpenZeppelin `Ownable2Step`), `OwnableUnauthorizedAccount` |
| `transferOwnership` / `acceptOwnership` | owner, then the pending owner | two steps; a typo cannot lose the role |
| `renounceOwnership` | nobody | overridden to revert `RenounceDisabled()` (spec ADR 0005) |

Owner versus delegate is `_redeemer == terms.wallet`, where `_redeemer` is the
DelegationManager's `msg.sender` and `wallet` is signed by the delegator. The leaf delegate must
be `msg.sender` (or `ANY_DELEGATE`), so the owner path is reachable only by the wallet itself.
Spec ADR 0129 removed the owner path: a vote is either the own vote (the delegation manager a
manager link names redeems that link, spec ADR 0033) or delegated, and a redeemer equal to the
wallet is delegated like any other.

### Who can set a delegation's use flag (griefing)

The flag is keyed by `(manager, delegationHash, quest)`. Only a successful `redeemDelegations`
through a chain containing that delegation, by its delegate or a sub-delegate it signed a relay
to, can set it: a stranger cannot name someone else's delegation hash in a valid chain. A
failed execution reverts the whole call, flag included (default exec type only). The `QuestScope`
griefing path (a stranger's voting account setting a victim's per-wallet flag) is gone with the
per-wallet flag.

`QuestVoteEnforcer` still does not bind `terms.wallet` to the delegator: any voting account can
sign terms naming someone else's wallet. The vault refuses a deposit whose receiver has not
approved the depositing account (`MultiVault_SenderNotApproved()`), pinned on 13579 by
`test_Fork_RevertWhen_StrangerVotingAccountNamesAnotherWallet`; to check on 1155 before the
mainnet deployment (spec ADR 0005).

### Integer arithmetic

No `unchecked` block, no division. `parseTimestamp` multiplies by 10 at most 12 times: the
result is below 10^12, far from overflow. `start + DELEGATE_OPENS` and
`block.timestamp + DELEGATE_CLOSES` add a value below 10^12 to a `uint64`, in `uint256`: no
overflow. The closing bound is written `now + CLOSES > end`, without subtraction, so an end
earlier than `DELEGATE_CLOSES` cannot underflow (`test_RevertWhen_EndIsBeforeTheClosingOffset`).

### Input validation

- Terms: exactly 96 bytes (`InvalidTermsLength`), decoded as `(address, bytes32, uint256)`.
- Args: `abi.decode(Args)`; malformed args revert in the decoder. Entry count equals the term
  count (`ArgsLengthMismatch`); the term count is 1 to 32 (`TermCountOutOfRange`).
- Every id is recomputed on chain from the args: entry triples (`NotAQuestEntry`), the
  collection triple (`QuestNotInCollection`); the domain is the collection or the quest
  (`QuestNotInDomain`, ADR 0031, no triple read); the
  timestamp atom (`ScheduleAtomMissing`), the schedule triple (`ScheduleTripleMissing`,
  `ScheduleTripleNotPositive`). The witness admin must be listed (`NotAnAdmin`) and hold shares
  on the default curve (`ScheduleNotHeld`).
- Timestamp text: 1-12 bytes, digits only (`InvalidTimestamp`), fuzzed on round trip, on a
  non-digit at any position and on lengths 13-80.
- Mode: single call type, default exec type (`InvalidExecutionMode`). Target: the MultiVault
  (`InvalidTarget`). Selector: the four vote methods (`InvalidMethod`). Receiver: `wallet`
  (`InvalidReceiver`).
- Delegated: deposit only (`DelegateCannotRedeem`), execution value at most `capPerQuest`
  (`CapExceeded`), every paired curve id is the live default (`CurveNotDefault`,
  `CurveCountMismatch`). Since spec ADRs 0128 and 0129 the deposit-only and curve checks apply to
  every vote, own votes included; the cap stays a delegated vote's.
- Constructor: zero vault (`ZeroAddress`), any zero atom id (`ZeroTermId`), more than 16 admins
  (`TooManyAdmins`), a zero or duplicate admin (`ZeroAddress`, `AdminUnchanged`), zero owner
  (`OwnableInvalidOwner`). The offsets are not range-checked in the contract; the deploy script
  fixes them at 3 days / 1 day on every chain (spec ADR 0008).

### Front-running / MEV

- Several sub-delegates of one delegation race on a quest: the first in block order uses it, the
  others revert `DelegationAlreadyUsed` (spec ADR 0004, accepted).
- Anyone can create `(quest, starts_on | ends_on, <time>)` triples at any time. They count only
  when a listed admin holds shares on them, read live; creating a competing triple does nothing.
- Anyone can create `(quest, best of, collection)` or `(quest, best of, <any atom>)`. Neither widens
  a domain (ADR 0031: the domain is compared by id) nor opens a delegated vote: the gate on the
  delegated path is the pair of admin-held schedule triples, so a collection voice reaches exactly
  the quests an admin schedules. Since spec ADR 0134 a quest is one of the quests when
  `(quest, is subdomain of, Intuition.box Quest)` exists, not `best of`; anyone can create that
  triple too, and an admin's dates still decide which quests get a window.
- If a listed admin holds shares on two `starts_on` (or `ends_on`) triples of one quest, the
  redeemer may witness either: the window is the most permissive pair. There is no on-chain
  guard: the enforcer relies on the app (step 3) redeeming the admin's shares from outdated
  schedule triples when a quest is rescheduled (spec ADR 0008).
- `block.timestamp` can drift by seconds; the windows are days (3 days / 1 day on both chains).
- Front-running of carried votes on the same term costs about 1% of shares (spec ADR 0006,
  accepted).

### Signature replay

The enforcer verifies no signature. Each delegation is EIP-712 signed for the
`DelegationManager` domain (chain id + verifying contract) with its own salt; the terms are in
the signed hash and immutable. The args are outside it and fully re-verified on chain.

### Oracles / external data

The MultiVault (immutable) is the only external authority: term ids, existence, vault type,
default curve and admin shares. The admin list is the trusted input:

- **An admin key compromised**: the attacker can create and hold schedule triples with any dates
  on any quest of the collection, opening a delegation window there. Delegates still deposit
  only, only to the owner, only up to their caps, once per quest; owners can withdraw. Removal:
  the owner delists the admin (`setAdmin(admin, false)`), which withdraws every schedule it
  holds from the next vote on (`test_Fork_RevertWhen_ScheduleAdminIsDelisted`).
- **An admin withdraws its shares mid-quest**: the schedule stops counting; delegated votes
  revert `ScheduleNotHeld` until a listed admin holds it again.
- **The owner key compromised**: the attacker can list itself as admin (same as above) and
  delist the real admins (stops delegated voting). No funds are at risk. Ownership cannot be
  renounced.
- **Governance changes the default curve**: delegates must use the new one, and schedules held
  on the old curve stop counting (see "Vault facts relied on"). Since spec ADR 0128 own votes
  must use it too.

### DoS via unbounded loops

Loops: entry triples and curve ids, bounded by the term count (at most `MAX_TERMS_PER_CALL =
32`); timestamp digits, bounded by `MAX_TIMESTAMP_DIGITS = 12`; constructor admins, bounded by
`MAX_INITIAL_ADMINS = 16`. `getArgsInfo` (pure) returns the decoded input: its size is the
caller's.

### Upgradeability

None: no proxy, no `delegatecall`, no initializer. Immutables: vault, four atom ids, two
offsets.

### Events

| State change | Event |
| --- | --- |
| `_used[manager][hash][quest]` false to true | `DelegationUsed(manager, hash, quest, wallet, redeemer)` |
| `_admins[admin]` changed | `AdminSet(admin, listed)`; a no-op change reverts, so every event is a change |
| owner, pending owner | OpenZeppelin `OwnershipTransferStarted`, `OwnershipTransferred` |

The flag is written only after the check that it was false. No silent write.

`beforeHook` is public: anyone can call it directly and, with args that pass the live checks, emit
a `DelegationUsed` whose `delegationManager` topic is their own address and whose `wallet`,
`redeemer` and `delegationHash` they chose. Consumers (the resolution script, ADR 0007) must
filter on `delegationManager == DelegationManager 0xdb9B…7dB3` (indexed) and pair each event with
the `RedeemedDelegation` of the same transaction; an unfiltered event proves nothing (finding L-1).

## Gas

Measured on the fork of 13579 (vault 0x2Ece, `forge test -vvvv` traces, 2026-12-06):

| Path | `beforeHook` gas |
| --- | --- |
| Owner, one deposit (self-delegation) | 23,012 |
| Delegated, one deposit, cold vault reads (first hook in the call) | 107,674 |
| Delegated, one deposit, warm vault reads (later hooks in the same call) | 70,663-70,674 |
| Relay chain: relay link + root link | 107,663 + 70,674 |

The owner row measures the owner's path, which spec ADR 0129 removed; the last section gives the
gas as it is now.

A whole delegated vote (`redeemDelegations`, one deposit) costs about 399,000 gas; a relay chain
about 516,000; a delegate's own voice plus two carried voices in one call about 1,007,000.
Deployment: 2,019,708 gas, 10,652 bytes (`forge test --gas-report` on the fork, 2026-12-06). `setAdmin`: 26,268 gas.

## Tests

| Suite | Tests | How it runs |
| --- | --- | --- |
| `test/QuestVoteEnforcer.t.sol` | 118 (fuzz at 512 runs each) | `forge test` |
| `test/QuestVoteEnforcer.invariant.t.sol` | 6 invariants (128 runs x 128 calls), `afterInvariant` non-vacuity check, + 1 unit | `forge test` |
| `test/fork/QuestVoteEnforcer.fork.t.sol` | 35 | `INTUITION_TESTNET_RPC=<anvil>`; skipped otherwise |
| `test/fork/DeployQuestVoteEnforcer.fork.t.sol` | 9 | same |
| `test/fork/DelegationManager.fork.t.sol` | 23 | same |

Every revert path of the contract has a dedicated `vm.expectRevert` test. `forge coverage`
(unit and invariant suites, 2026-12-08): `src/QuestVoteEnforcer.sol` 100% lines (130/130),
statements (186/186), branches (41/41), functions (19/19). `forge test` compiles with zero warnings.

The fork suite schedules its quests in the past (start 3 days ago, end 2 days ahead), so the
window is open at the fork's own time; `test_Fork_PastStart_DelegateVotesWithoutWarping` votes
without any time travel, and the edge tests warp around it.

## Properties pinned (timestamp parser and window)

Reviewed against the Trail of Bits property-based-testing skill: each property states a rule
over a whole input domain, none restates the implementation, and constraints sit in the input
generation rather than in `vm.assume`. Each was checked to kill a matching mutant (opening edge
`<` to `<=`, closing edge `>` to `>=`, 13-digit bound, digit range to `0x3a`, digit value off by
one), the source restored afterwards.

| Property | Kind | Test |
| --- | --- | --- |
| A 1-12 digit text, leading zeros included, parses to `vm.parseUint` of it | oracle (independent parser) | `testFuzz_ParseTimestamp_MatchesTheDecimalOracle` |
| The result is below 10^length (at most 10^12 - 1: no overflow) | bound | same |
| `parse(toString(x)) == x` for x up to 10^12 - 1; 0 and 999999999999 pinned | roundtrip | `testFuzz_ParseTimestamp_RoundTripsEveryDecimal`, `test_ParseTimestamp_ReadsTheAppFormat` |
| On arbitrary bytes: accepted exactly when 1-12 digits, with the oracle's value; otherwise exactly `InvalidTimestamp(data)` | totality | `testFuzz_ParseTimestamp_IsTotalOnArbitraryBytes` |
| Each of the 246 non-digit bytes is refused, alone and after a digit | exhaustive | `test_ParseTimestamp_RejectsEachOfThe246NonDigits` |
| A non-digit at any position of a valid text is refused | rejection | `testFuzz_RevertWhen_TimestampHasANonDigit` |
| An all-digit text of 13-80 bytes is refused | length bound | `testFuzz_RevertWhen_TimestampIsLongerThanTheBound` |
| Over fuzzed schedules (empty windows, ends before `DELEGATE_CLOSES`), a delegate is accepted exactly on `[start + OPENS, end - CLOSES]`; a refusal is exactly `OutsideDelegationWindow`, never a panic | spec interval | `testFuzz_Window_AcceptsExactlyTheSpecInterval` |
| Opening and closing seconds accepted, the seconds just outside refused | both edges | `testFuzz_Window_BothEdgesAreInclusive` |
| Between two accepted times every time is accepted | interval shape | `testFuzz_Window_IsAnInterval` |
| Shifting the schedule by `d` shifts the accepted times by `d` | translation (monotonic edges) | `testFuzz_Window_MovesWithTheSchedule` |
| No delegated vote outside the window across random call sequences | invariant | `invariant_NoDelegatedVoteOutsideTheWindow` |

## Vault facts relied on

Probed with `cast call` on 2026-12-06, testnet `0x2Ece8D4dEdcB9918A398528f3fa4688b1d2CAB91` and
mainnet `0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e` (the `starts_on` triple
`0x3c8927e7…6391e`, its counter `0x736969e2…7d7a`, the `starts_on` atom):

| Call | Triple | Counter-triple | Atom | Unknown id |
| --- | --- | --- | --- | --- |
| `getVaultType(bytes32) returns (uint8)` | 1 | 2 | 0 | reverts `0xbdd4a699` |
| `isCounterTriple(bytes32)` | false | true | false | false |
| `isTriple(bytes32)` | true | true | false | false |
| `isTermCreated(bytes32)` | true | true | true | false |

`calculateTripleId(s, p, o)` returns the positive triple id. The enforcer recomputes each
schedule triple id itself (positive by construction), checks `isTermCreated`, then requires
`getVaultType == 1` as defense in depth (after `isTermCreated`, since it reverts on unknown ids).
"Held" means `getShares(admin, tripleId, defaultCurveId) > 0` on the default curve read live:
shares on the counter-triple or another curve do not count. The default curve id is 1 on both
chains.

## Shared use across relays

Delegation Framework v1.3.0 `redeemDelegations` computes each link's hash and calls every caveat
of every link with that link's own hash as `_delegationHash`, the redeemer being `msg.sender`;
chains in one call run one after the other (before-hooks, execution, after-hooks). Every Quest
delegation carries `QuestVoteEnforcer`, so the root link (the owner's voice delegation) always
flags `(manager, rootHash, quest)`, whoever redeems. The first delegated vote on a quest, by the
delegate or any sub-delegate, uses the delegation there; every later one reverts
`DelegationAlreadyUsed` on the root, as ADR 0004 states. Pinned on the fork: delegate then
sub-delegate, sub-delegate then delegate, and two chains of one root in one call. A relay's own
flag is set too and binds nothing more.

**Since the delegation manager (2026-12-08, ADR 0033).** The root link of a chain is now the
manager link, which sets no flag. The shared use moves to the first link the owner's DM signs
(the owner's delegation to a delegate's DM): the delegate and every sub-delegate it relays to run
that link's hook with its hash, so a voice is still used once per quest across its relay subtree
(pinned on the fork by `test_Fork_RevertWhen_TheVoiceIsUsedTwiceOnAQuest`).

## Findings and notes

- **Info: scheduling must stake.** A schedule triple created with exactly the triple cost
  leaves its creator with no shares, so it does not count (pinned by
  `test_Fork_RevertWhen_AdminCreatedTheScheduleWithoutStaking`). The app's `ensureTriples`
  sends the bare cost today; step 3 must deposit FOR on each schedule triple.
- **Info: duplicate schedule triples.** See front-running: the redeemer picks among the
  admin-held schedule triples of a quest; the app's rescheduling must clear the old ones.
- **Info: mainnet receiver approval.** The receiver-approval revert of the vault, which stops a
  stranger's account depositing in someone's name, is checked on 13579 only; check on 1155
  before deploying there.
- **Tooling: `forge build` panics** in this worktree (soldeer `hash_folder` cannot walk the
  symlinked `dependencies/`); `forge test` and `forge coverage` compile and run normally. Not a
  code issue; a normal checkout with a real `dependencies/` folder does not hit it.

## Reviewer pass (2026-12-06, commit `9f9157c5` (`d3f2cdd0` after the rebase onto `dev` `b6c7fbde`))

### Runs

| Command | Result |
| --- | --- |
| `forge test --force` | 101 passed, 0 failed, 2 skipped (the two fork suites without RPC); zero compiler warnings |
| `forge coverage --report summary --report lcov` | `src/QuestVoteEnforcer.sol` 100% lines (115/115), statements (163/163), branches (34/34), functions (17/17). `script/DeployQuestVoteEnforcer.s.sol` 0% offline: it is covered by the deploy fork suite only |
| `INTUITION_TESTNET_RPC=<local anvil fork of 13579> forge test --match-path test/fork/QuestVoteEnforcer.fork.t.sol` | 32 passed (anvil forked at block 9,559,020) |
| same, `test/fork/DeployQuestVoteEnforcer.fork.t.sol` | 9 passed |
| `forge test --gas-report` (fork suite) | deployment 2,019,708 gas / 10,652 bytes; `setAdmin` 26,268 |

Every custom error of the contract and the deploy script has at least one dedicated
`vm.expectRevert` test (counted per selector).

### Slither (0.11.5)

Run from `contracts/`: `forge test --force --build-info --match-test none` (since `forge build`
panics on the symlinked `dependencies/`), then
`slither . --ignore-compile --filter-paths "dependencies|test|script"`. A fork run rewrites
`out/build-info` without the `output` key; rebuild before rerunning Slither. 30 results, no high;
the deploy script alone (`--filter-paths "dependencies|test|src"`) has none.

| Detector | Count | Location | Triage |
| --- | --- | --- | --- |
| `uninitialized-local` (medium) | 2 | `_decodeVote` `receiver_` (L369); `beforeHook` `defaultCurveId_` (L285) | False positive. `receiver_` is assigned on both accepted branches and the third reverts. `defaultCurveId_` is read only on the delegated path, which assigns it at L289; the owner path returns at L295 before `_validateWindow`. Since spec ADR 0128 every vote assigns it before any read, and Slither no longer reports it |
| `unused-return` (medium) | 2 | `getBondingCurveConfig()` registry (L289); `_mode.decode()` selector and payload (L347) | False positive. The registry is not needed; the mode selector and payload are ignored as the framework's own `CaveatEnforcer` modifiers ignore them |
| `calls-loop` (low) | 2 | `_validateEntries` (L401-402) | Accepted. View calls to the immutable vault, at most `MAX_TERMS_PER_CALL = 32` iterations; a reverting vault reverts the vote, which is the intended outcome |
| `timestamp` (low) | 1 | `_validateWindow` (L428) | Accepted. Day-scale windows (ADR 0002); seconds of drift do not matter |
| `solc-version` (info) | 1 | `IMultiVault.sol` `>=0.8.23 <0.9.0` | Accepted. `solidity.md`: only code importing the framework's types is pinned to 0.8.23; the interface compiles with 0.8.23 in this unit |
| `naming-convention` (info) | 22 | `_`-prefixed parameters, `UPPER_CASE` immutables | Accepted. The Delegation Framework's style, which `solidity.md` asks this contract to follow |

### Entry points (entry-point-analyzer)

State-changing, externally callable:

| Entry point | Access | Writes |
| --- | --- | --- |
| `beforeHook` | public, permissionless; meant for the `DelegationManager` | `_used[msg.sender][hash][quest]`, namespaced by caller; `DelegationUsed` |
| `setAdmin` | `onlyOwner` | `_admins`; `AdminSet` |
| `transferOwnership` | `onlyOwner` (Ownable2Step) | `_pendingOwner` |
| `acceptOwnership` | pending owner | `_owner`, `_pendingOwner` |
| `renounceOwnership` | nobody (`pure`, always reverts) | none |
| `beforeAllHook`, `afterHook`, `afterAllHook` | public, inherited no-ops | none |

The contract-only intent of `beforeHook` is not enforced by a check but by the storage key: a
direct caller only writes and emits under its own address (Events, L-1). The deploy script's
`run`/`deploy` run off chain and broadcast one creation.

### Properties (property-based-testing)

- **Parser: strong.** `MatchesTheDecimalOracle` uses an independent oracle (`vm.parseUint`), not
  a restatement; `IsTotalOnArbitraryBytes` pins acceptance and the exact error over arbitrary
  bytes; the 246-byte exhaustive test and the round trip close the domain. No `vm.assume`
  anywhere: constraints sit in `bound`. Nothing tautological or vacuous.
- **Window: real.** `AcceptsExactlyTheSpecInterval` writes the spec interval with the
  subtraction on the other side and guards `end < CLOSES` separately, so it is a spec oracle,
  not the contract's expression; it also pins that a refusal is exactly
  `OutsideDelegationWindow`. `BothEdgesAreInclusive` and `MovesWithTheSchedule` (translation)
  are genuine. `IsAnInterval` is implied by the first and only asserts when both probes land in
  the window (roughly one run in ten); harmless, not vacuous.
- **Invariants: real, one gap.** The six ghosts each count an accepted execution that breaks a
  rule. Non-vacuity is shown by `test_HandlerReachesBothPaths` from `setUp`, not by the campaign
  itself, and the handler swallows every revert (0 reverts reported): finding L-3.

### Token integration

`token-integration-analyzer` does not apply: TRUST is the chain's native currency, sent as
`msg.value`; the enforcer holds, transfers and approves no token, and integrates no ERC-20 or
ERC-721.

### Guidelines (guidelines-advisor, secure-workflow-guide)

Design is minimal: one caveat, no funds, no upgrade path, no assembly of its own (ExecutionLib's
is the framework's), immutables for every parameter, inheritance limited to the framework's
`CaveatEnforcer` and OpenZeppelin `Ownable2Step`. Special features: not upgradeable, no ERC to
conform to, no token. Security properties are written down (threat model, "Properties pinned")
and tested by fuzz, invariants and a fork suite against the real `DelegationManager`. Gaps are
operational: no CI job runs `forge test`, coverage or Slither (there is no `.github/workflows`),
and the owner is a single EOA.

### Code maturity scorecard (Trail of Bits, 0-4)

| Category | Rating | Evidence |
| --- | --- | --- |
| Arithmetic | Satisfactory (3) | No `unchecked`, no division; parser bounded to 12 digits; window written without subtraction; fuzzed edges |
| Auditing | Moderate (2) | `DelegationUsed`, `AdminSet`, OZ ownership events on every write; no monitoring or incident-response plan yet; event consumers must filter the manager (L-1) |
| Authentication / access controls | Satisfactory (3) | `Ownable2Step`, renounce disabled, owner and admin compromise documented and tested (delisting); one EOA owner, no multisig |
| Complexity management | Satisfactory (3) | 452 lines, one check per private function, ADR 0005 order documented in NatSpec |
| Decentralization | Moderate (2) | Immutable contract; but the owner alone curates the admin list and an admin can open any quest's window (bounded by caps, deposit-only, owner keeps the last word); users opt out by `disableDelegation` |
| Documentation | Satisfactory (3) | ADRs 0002, 0004, 0005, 0008, the plan, full NatSpec, this review with vault facts |
| Transaction ordering risks | Satisfactory (3) | Only race is first-use among a delegate and its sub-delegates (accepted, ADR 0004); schedules verified live |
| Low-level manipulation | Strong (4) | No assembly, no low-level call, no `delegatecall`; selector extraction documented |
| Testing and verification | Satisfactory (3) | 100% coverage, oracle and totality fuzzing, 6 invariants, 41 fork tests, manual mutants; no CI, no automated mutation testing |

Roadmap before mainnet (with `audit-prep-assistant`): a CI job for `forge test`, coverage and
Slither; the owner as a multisig (a user decision, needs an ADR); the 1155 receiver-approval
check (ADR 0005); the resolution script's manager filter (L-1).

### Findings of this pass

| ID | Severity | Location | Finding | Recommendation |
| --- | --- | --- | --- | --- |
| L-1 | Low | `src/QuestVoteEnforcer.sol:302` | Any caller of `beforeHook` emits a `DelegationUsed` under its own address with values it chose | No contract change. Resolution script (ADR 0007) filters `delegationManager` on the canonical `DelegationManager` and pairs with `RedeemedDelegation`; add one line to the plan's "Results" section |
| L-2 | Low | `test/mocks/MockMultiVault.sol:183`, `:161-215` | The mock reverts with a `require` string, and its functions have `@notice` without `@param` / `@return` (`solidity.md`: custom errors only, full NatSpec) | Replace the `require` with a custom error (for example the vault's `0xbdd4a699` selector as a named error) and add the missing tags |
| L-3 | Low | `test/QuestVoteEnforcer.invariant.t.sol:159-267` | The invariant campaign never proves it reached the delegated path: the handler swallows reverts and non-vacuity is checked only from `setUp` | Add `afterInvariant()` asserting `handler.delegatedVotes() > 0` and `handler.ownerExecutions() > 0` |
| I-1 | Info | repository | No CI runs the contract suite or Slither | Add before mainnet |
| I-2 | Info | `script/DeployQuestVoteEnforcer.s.sol` | 0% in offline coverage; covered by the 9 deploy fork tests | None |

No critical, high or medium finding. The earlier notes (scheduling must stake, duplicate
schedules, mainnet receiver approval, `forge build` panic) stand.

### Verdict

**PASS.** L-1 to L-3 should be fixed; none blocks the merge.

### Fixes after the reviewer pass (2026-12-06)

| Finding | Fix | Commit |
| --- | --- | --- |
| L-1 | `spec/plan/quest-delegation.md`, "Results": the resolution script keeps only `DelegationUsed` events whose indexed `delegationManager` is the canonical `0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3` and matches each to the `RedeemedDelegation` of the same transaction. No contract change. | `51d4df11` |
| L-2 | `MockMultiVault.getVaultType` reverts with the custom error `MultiVaultCore_TermDoesNotExist(bytes32)`, selector `0xbdd4a699` (`cast sig`), the vault's own error; every mock function has `@param` / `@return`. Pinned by `test_Mock_GetVaultTypeRevertsLikeTheVaultOnAnUnknownId` (unit) and `test_Fork_VaultGetVaultTypeRevertsOnAnUnknownId` (the real vault 0x2Ece reverts with the same data). | `54cb6d11` |
| L-3 | `afterInvariant()` asserts every run accepted at least one delegated vote and one owner execution. It failed first (red) with the old handler; the handler now keeps three warps in four inside the window, delists the admin on one call in eight, redeems on one delegated call in eight and draws values up to 1.5 caps (a third above the cap), and `[invariant] depth` is 128. Green on six fuzz seeds (1-6). Note: Foundry replays a persisted invariant counterexample from `cache/invariant/` first; clear it after changing the handler. | `e22b695f` |

After the fixes: `forge test --force` 102 passed, 2 fork suites skipped, 0 warnings; fork suites
33 and 9 passed on anvil, one file at a time; `src/QuestVoteEnforcer.sol` coverage still 100%
(115/115 lines, 163/163 statements, 34/34 branches, 17/17 functions).

## Domain escape fixed (2026-12-08, spec ADR 0031)

- **High, fixed: a quest-scoped delegation could vote on any quest.** `_validateDomain` accepted a
  domain when `(quest, best of, domain)` existed. Anyone can create that triple: a delegate holding
  a voice scoped to quest Q created `(Y, best of, Q)` and voted with it on quest Y, inside Y's
  window and under the cap. Pointed out by Jeremie (PR #27, `spec/brainstorm/popup-free-delegation.md`),
  reproduced red by `test_RevertWhen_DelegateLinksAnotherQuestUnderTheDomain`. Fix: the domain must
  be the collection (depth 0) or equal the quest (depth 1); every other domain reverts
  `QuestNotInDomain`, whatever triples exist (`test_RevertWhen_DomainIsATopicHoldingTheQuest`
  replaces `test_Owner_DomainHoldingTheQuestPasses`, which pinned the hole as a feature). Deeper
  domains will need hops attested by stake, as Mission 10's `GraphDomainScope` does.
- **Deployed code affected.** `0xc57Aa2D55c7633BbE3A7AA8596754AF122fda16D` on 13579 carries the
  old check; it is replaced by a redeployment and the delegations signed against it are signed
  again. The redeploy is deferred by the user (2026-12-08, ADR 0031) to the delegation-manager
  enforcer change, one migration instead of two; until then the 13579 deployment, holding test
  TRUST only, keeps the escape. Nothing is deployed on 1155.
- **Reviewer pass (contract-reviewer, 2026-12-08): PASS.** L-1 fixed: fork tests
  `test_Fork_RevertWhen_QuestDelegationLinksAnotherQuest` and
  `test_Fork_RevertWhen_RelayLinksAnotherQuestUnderItsNarrowedDomain` create the triple on the
  real vault and expect `QuestNotInDomain`. L-2 (app `buildRelay` accepts a non-quest domain under
  a collection parent) left: the profile's domain menu offers only the collection and the app's
  quests, and the enforcer refuses any other domain. L-3 fixed (a hook test stub of the old rule
  removed). I-1 fixed (ADR 0031 gas wording). I-2 fixed (Front-running section above).


## Manager link and own votes (2026-12-08, spec ADRs 0032-0034)

**Change.** Terms of 128 bytes name a `manager` (the owner's delegation manager, DM). Such a link
is valid only when its delegator is the wallet's voting account, recomputed on chain
(`votingAccountOf`: CREATE2 of the SimpleFactory, salt `0x`, the Smart Accounts Kit's
ERC1967Proxy to the canonical HybridDeleGatorImpl, owner = wallet), else
`ManagerLinkNotFromVotingAccount`. Redeemed by the DM it names, it is an own vote: deposits only,
receiver = wallet, entries of the quest, domain; no window, no cap, no use flag. Redeemed through
a longer chain, it checks a delegated vote (window, default curve, its cap as the owner's total
per execution) and sets no use flag: the links above it set theirs. 96-byte terms behave as before.
Since spec ADR 0128 an own vote is also on the default curve.

**Checklist deltas.** Reentrancy: no new external call (`votingAccountOf` is `pure`). Access
control: the manager link binds `terms.wallet` to the delegator for the first time, so a stranger
cannot root a manager link at someone else's wallet (unit fuzz and
`test_Fork_RevertWhen_AnotherVASignsAManagerLinkForMax`). Events: an own vote and a manager link
write nothing, so emit nothing; the flag write and `DelegationUsed` are unchanged. Input
validation: a 128-byte term with a zero manager reverts `ZeroAddress`; any other length reverts
`InvalidTermsLength`.

**Fork results (`test/fork/DelegationManager.fork.t.sol`, anvil fork of 13579, 2026-12-08).**
Voting accounts and DMs (`MultiSigDeleGator`, threshold 1, signers wallet and browser key) are
deployed by the canonical SimpleFactory at their derived addresses; the live 13579 account
`0x09defE204eD525D3F2F2dce7e78C9EEDE8bbf9b2` of `0xb4667140BD5DEAbf77348CBddB7C5F8340198c0C`
matches `votingAccountOf`. The browser key submits its DM's user operations with zero fees: the
DM pays no prefund and holds nothing. Eight owners delegate to Saulo's DM, Saulo relays each to
Z's DM, Z casts the eight voices in one user operation: 4,890,699 gas. A delegation to a DM not
yet deployed works once its owner sets up. Revocation of one delegation by the browser key, of a
relay by its carrier, and of everything by the wallet (disabling the manager link through the VA)
each stop the chains they should and no others.

**Findings.**

- **Medium (design, open): a stolen browser key controls the DM.** With threshold 1 every signer
  acts alone: the key can `removeSigner(wallet)` or `replaceSigner` (pinned by
  `test_Fork_StolenKeyRemovesTheWallet_WalletStillKillsEverything`). The owner's own TRUST stays
  safe: the wallet disables the manager link through the VA, which the key cannot touch, and every
  chain rooted at the owner's VA stops. What the owner cannot take back is the DM itself: its
  address is derived from the wallet with a fixed salt, so voices other people delegated to that
  DM stay usable by the thief (within their caps, domains and windows) until each delegator
  revokes. Mitigation decided (user, 2026-12-08, ADR 0036): versioned DM salts, the active DM
  named by the wallet's live manager link, and the app warning delegators when a delegate moves.
  Delegators' voices given to the taken-over DM stay usable until each delegator revokes (ADR
  0037): the delegator's browser key follows the delegate to its active DM when the app opens,
  revoking the old delegation (ADR 0038).
- **Low (design): a stolen key spends the budget as own votes.** Own votes have no cap and no
  window: the key can deposit the whole VA budget on entries of collection quests, always for the
  wallet (receiver checked; transfers out and redeems refused, pinned by
  `test_Fork_RevertWhen_OwnVoteSendsTheBudgetElsewhere`). The shares are the wallet's, which can
  withdraw them; the loss is the vault's fees and the misplaced votes. Bounded by the budget the
  user chose (ADR 0033). This finding missed one loss, which spec ADR 0128 closed: on a
  progressive curve, after an accomplice bought the same term, the accomplice sold into the price
  the key's deposit raised (Trail of Bits pass of 2026-12-22, M-1; last section).
- **Info: removing a key voids every delegation it signed.** `MultiSigDeleGator` checks ERC-1271
  against its signers at redemption time, so `removeSigner(key)` invalidates the key's
  delegations and relays at once (`test_Fork_RemovingAKeyVoidsTheDelegationsItSigned`). Useful
  against a copied key, but a key rotation means signing every delegation again with the new key.
  The manager link, signed by the wallet through the VA, survives key changes
  (`test_Fork_ANewKeySignsAfterTheWalletAddsIt`).
- **Info: failed user operations do not revert.** The EntryPoint reports `success = false` in
  `UserOperationEvent` and the reason in `UserOperationRevertReason`; the app must read both to
  surface the revert reason (`test_Fork_FailedUserOpIsReportedNotReverted`).
- **Info: the DM salt is not fixed yet.** The fork suite uses a test-only salt; the services step
  fixes it, and it decides the DM address of every wallet.

## Reviewer pass of the manager link (2026-12-08, commits `3b6f1c96`, `334fb971` against `766d80b5`)

**Reviewer:** contract-reviewer agent. Scope: `src/QuestVoteEnforcer.sol` (the manager link, own
votes, `votingAccountOf`), `test/QuestVoteEnforcer.t.sol` and `test/fork/DelegationManager.fork.t.sol`,
against `spec/plan/delegation-account.md` and ADRs 0031-0034.

### Runs

| Command | Result |
| --- | --- |
| `forge test --force` | 125 passed, 0 failed, 3 skipped (the fork suites without RPC); zero compiler warnings |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100% lines (130/130), statements (186/186), branches (41/41), functions (19/19) |
| `INTUITION_TESTNET_RPC=<anvil fork of 13579 at :8571>`, each fork suite | `DelegationManager` 23, `QuestVoteEnforcer` 35, `DeployQuestVoteEnforcer` 9: all pass |
| `forge test --gas-report` (unit) | deployment 2,463,443 gas / 12,688 bytes; `beforeHook` min 29,907, median 43,983, max 137,796; `votingAccountOf` 6,287 |
| fork gas | own vote, two redemptions in one test: 776,038; Z casts 8 relayed voices in one user operation: 4,890,699 |
| Slither 0.11.5 (same command as the 2026-12-06 pass) | 33 results, same detectors and triage as that pass (`uninitialized-local` x2, `unused-return` x2, `calls-loop` x2, `timestamp`, `solc-version`, `naming-convention` x25); nothing new from the change. `defaultCurveId_` is still read only on the delegated path |

The pinned `PROXY_CREATION_CODE` (1,008 bytes) is byte-identical to `ERC1967Proxy.bytecode` in the
installed `@metamask/delegation-abis` 0.11.0 (`dist/index.js`), the version `bun.lock` resolves
for `@metamask/smart-accounts-kit` 0.3.0. The app derives voting accounts with
`Implementation.Hybrid`, `deployParams [owner, [], [], []]`, `deploySalt '0x'`
(`apps/quest/app/lib/delegation/voting-account.ts`), which `votingAccountInitCode` reproduces.
The derivation is anchored by two SDK-computed vectors (unit) and the live 13579 account
`0x09de…f9b2` (fork); the fuzz test of `votingAccountInitCode` only re-checks the CREATE2 formula.

### Threat model deltas

- **Reentrancy:** clean. No new external call; `votingAccountOf` is `pure`. The flag write still
  follows every view call.
- **Access control:** clean. A 128-byte link passes only with `_delegator == votingAccountOf(terms.wallet)`;
  the DelegationManager passes each link's own delegator, and the VA's ERC-1271 accepts only its
  owner, the wallet. A browser key signing as the VA fails ERC-1271; signing as its DM fails
  `ManagerLinkNotFromVotingAccount`; another VA naming Max's wallet fails the recomputation (fork
  tests). A third party reaches the own-vote branch only as `_redeemer == terms.manager`, an
  address the wallet signed into the terms; in a longer chain that redeemer is the leaf delegate,
  so only the owner's own DM gets there, and every other link of that chain (96-byte terms, signed
  by a DM) still runs the full delegated checks and sets its flag.
- **Use twice:** clean. With the manager link unflagged, the once-per-quest rule moves from the
  chain's root to the first DM-signed link above it: Saulo and every sub-delegate of Saulo flag
  `toSaulo`, so a voice is still used once per quest across its relay subtree (fork
  `test_Fork_RevertWhen_TheVoiceIsUsedTwiceOnAQuest`). The manager link redeemed alone by anyone
  other than `terms.manager` repeats without a flag (unit
  `test_ManagerLink_DelegatedVotePassesTwiceOnAQuestWithNoFlagNorEvent`); see L-1.
- **Integer arithmetic:** clean. No new arithmetic.
- **Input validation:** clean. Terms are exactly 96 or 128 bytes; a 128-byte term with a zero
  manager reverts `ZeroAddress`. `terms.manager` is not checked against the wallet's DM: the wallet
  signs it, and a wrong one only gives the owner's own account the delegated path.
- **Front-running / MEV:** clean. Own votes have no window and no order dependence; nothing new.
  The Trail of Bits pass of 2026-12-22 found one dependence, an own vote placed on a progressive
  curve after an accomplice's purchase (M-1), which spec ADR 0128 closed (last section).
- **Signature replay:** clean. The manager link is an ordinary EIP-712 delegation; its revocation
  (`disableDelegation` from the VA) stops own votes and every chain through it (fork).
- **Oracles:** clean. Own votes read no schedule; delegated votes through the manager link read it
  as before.
- **DoS:** clean. No new loop; `votingAccountOf` hashes a fixed 1.2 kB.
- **Upgradeability:** clean. Not upgradeable. The VA is a UUPS proxy the wallet controls; its
  address, which is all the enforcer recomputes, does not change on upgrade or ownership transfer.
- **Events:** clean. Own votes and manager-link uses write nothing and emit nothing; the
  DelegationManager's `RedeemedDelegation` (redeemer = the DM) is what attribution reads.

### Findings of this pass

- **L-1 (Low) `src/QuestVoteEnforcer.sol:358`: an open or mis-addressed manager link is unflagged.**
  The enforcer cannot see a link's `delegate`. If the wallet ever signs a manager link with
  `delegate = ANY_DELEGATE`, or a delegate other than `terms.manager`, that delegate (or anyone)
  redeems it alone on the delegated path: window and manager cap apply, no flag, so it repeats on
  every quest until the budget is spent, always for the wallet. Fix in the services step: the
  manager link is built in one place with `delegate == terms.manager == the wallet's DM`, pinned by
  a vitest; the app refuses to sign anything else.
- **L-2 (Low) stale documentation of shared use.** The contract `@notice`/`@dev`
  (`src/QuestVoteEnforcer.sol:15-25`) still speaks of "the self-delegation" and says a relay chain
  shares "the root's use"; this file's "Shared use across relays" says the root link always flags.
  With the manager link the root sets no flag and the shared use sits on the first DM-signed link.
  The `Args` NatSpec (`:57-58`) says the witnesses are ignored "on the owner's path" only; they are
  ignored on the own-vote path too. Update the comments and the section.
- **L-3 (Low) the derivation can drift with a dependency bump.** `@metamask/smart-accounts-kit`
  0.3.0 takes `@metamask/delegation-abis` `^0.11.0`; a 0.11.x release with other proxy bytecode
  would move the app's new voting accounts away from `votingAccountOf`, and their manager links
  would revert (fail closed, liveness only). Pin the two SDK vectors of
  `test_VotingAccountOf_MatchesTheSmartAccountsKit` in an app vitest of `voting-account.ts` so a
  bump fails CI.
- **I-1 tests that do not pin their reason.** `test_Fork_RevertWhen_ADMDelegatesWithoutAManagerLink`
  uses a bare `vm.expectRevert()`: an enforcer revert would also pass it (the shares assertion
  holds either way). `test_Fork_RevertWhen_TheVoiceIsUsedTwiceOnAQuest` uses
  `expectPartialRevert`, so it does not prove the revert is on `toSaulo`'s hash. Pin the inner
  reason and the hash.
- **I-2 the invariant suite does not drive manager links.** Its handler calls only the 96-byte
  delegated and owner paths. An invariant "a 128-byte link never sets a flag, and its own-vote
  branch is reached only with `redeemer == manager`" would cover sequences the unit tests do not.
  Partly met with spec ADRs 0128-0130 (last section): the handler casts own votes through a
  128-byte link, and two invariants check their rules and that they set no flag. A manager link
  redeemed by anyone but its manager is still pinned by unit tests only.
- **I-3 own votes from a longer chain.** The plan says an own vote "is a chain of one link"; the
  enforcer does not count links. A chain whose leaf delegate is the owner's DM gets the own-vote
  treatment on the manager link while its other links keep every delegated check: harmless, but
  the plan's wording is stronger than the code.
- **Open from the implementer's notes:** the Medium (a stolen browser key keeps the DM, whose
  address is fixed by the wallet) is a design point of ADR 0032, not of this contract. It needs the
  user's decision or written acceptance before the DM salt is fixed in the services step.

### Verdict

PASS for `QuestVoteEnforcer` as changed: no Critical, High or Medium in the contract. L-1 to L-3
are to be fixed in the services step (L-2 before the redeploy of step 6); the design Medium above
is the user's to decide before step 4 fixes the DM salt.

## Testnet deployment and stress test (2026-12-08, spec ADR 0035)

**Deployment.** `0x003f63F50Dc1C1d1FF75345AbC68197502b534Af` on 13579, transaction
`0x69e4710684ee3fc4527c6161d1c137a3975864bdf71cb2cff4d7720fa2436338` (block 9657783, 2,488,001
gas), from commit `d7aba0eb`. Read back on chain: `owner()` = `0x0478…0F74`, `isAdmin` true for
`0x0478…0F74` and `0x868f…Daf0`, `MULTI_VAULT()` = `0x2Ece…AB91`, and `votingAccountOf(0xb466…0c0C)`
= `0x09de…f9b2`, the live voting account the app deployed. Verified on Blockscout (`forge verify-contract`, "Pass - Verified"), confirmed by polling
`/api/v2/smart-contracts/0x003f…34Af` independently: `is_verified: true`, `QuestVoteEnforcer`, solc
`v0.8.23+commit.f704f362`.

**Stress test.** The ten OWS test wallets were onboarded on the delegation manager by script: voting
account at its derived address, `approve(VA, 1)`, a budget, a `MultiSigDeleGator` DM (test salt)
with a throwaway browser key added by the wallet's user operation, the key's gas float, and the
manager link signed by the wallet. Roles: Z = account 1, Saulo = account 2, owners = accounts
3-10. Quests are the existing 13579 quests ("Delegation E2E test quest", Y and Z with an open
window; "Implement a feedback" before its window; "Give actionable feedback" after it). Votes and
revocations are real user operations signed and submitted by the browser keys or the wallets with
zero fees; revert paths are `eth_call` redemptions from the redeeming DM, decoded to the exact error.

| Scenario | Result on 13579 |
| --- | --- |
| Own vote by each of the 10 keys on a quest whose window is closed | 10/10 succeed, shares on each wallet (wallet 9 first hit `MultiVault_HasCounterStake` on an entry where it holds AGAINST, then succeeded on another entry) |
| 8 owners to Saulo, Saulo relays each to Z, Z casts the 8 voices in one user operation | succeeds, 4,063,869 gas (transaction `0xe6f40f53…8b79`), 8/8 owners gain shares |
| Saulo, then Z's relay, reuse a voice on the quest it was used on | `DelegationAlreadyUsed` on the owner-to-Saulo hash |
| The same voice on another quest; a second delegation of the same owner on the same quest | both succeed (the manager link sets no flag) |
| Delegated vote before and after the window | `OutsideDelegationWindow` |
| Above the delegation's cap; above the manager link's cap | `CapExceeded` with each cap |
| A quest-scoped delegation on another quest | `QuestNotInDomain` |
| Browser key signs a manager link as the VA; as its DM; another VA names the wallet | `InvalidERC1271Signature`; `ManagerLinkNotFromVotingAccount` (twice) |
| A DM delegates with no manager link under it | reverts (the DM holds nothing) |
| Another DM redeems the manager link | `InvalidDelegate` |
| Own vote to another receiver, a transfer out, a term outside the quest | `InvalidReceiver`, `InvalidTarget`, `NotAQuestEntry` |
| The delegate disables the delegator's delegation | `InvalidDelegator` |
| Browser key revokes one delegation | Saulo and Z's relay get `CannotUseADisabledDelegation`; the owner's own vote still passes |
| A carrier revokes its relay | Z blocked, Saulo keeps the parent |
| Wallet revokes its manager link through the VA | own vote, Saulo and Z all get `CannotUseADisabledDelegation` |
| Wallet removes the key, then adds it back | the key's delegation fails `InvalidERC1271Signature`, then passes again |
| Browser key removes the wallet from its DM (finding above), then restores it | succeeds both ways: confirms the Medium on the real network |

47/47 checks pass once the counter-stake case is read as the vault's rule.

- **Info (app): counter stake.** The vault refuses a FOR deposit from a wallet that holds AGAINST
  on the same triple, and the reverse (`MultiVault_HasCounterStake`); the own-vote and delegated
  planners must skip or explain such entries.

## The delegate's manager link (2026-12-08, spec ADR 0039)

**Change.** Terms of 160 bytes, `abi.encode(wallet, domainId, capPerQuest, manager, delegateLink)`,
name the hash of the delegate's manager link. When it is non-zero, `beforeHook` first asks the
calling DelegationManager `disabledDelegations(delegateLink)` and reverts `DelegateLinkDisabled`
if true, whoever redeems. 96- and 128-byte terms are unchanged.

**Checklist deltas.** Reentrancy: one new external call, a `view` on `msg.sender` (compiled to
`STATICCALL`), before the only write; a caller other than the canonical DelegationManager can only
answer for its own namespace, and its answer gates nothing on the real one
(`test_DelegateLink_IsReadFromTheCallingManager`). Access control: the hash is chosen and signed by
the delegator; only the delegate's wallet, through its voting account, can disable that link, and a
disabled hash cannot be re-enabled by anyone but its delegator (the voting account). Input
validation: `InvalidTermsLength` for every length other than 96, 128 and 160 (159 and 192 pinned).

**Effect, pinned on the fork.** When a delegate's DM is taken over and the delegate's wallet disables
its manager link, every voice naming that link stops at once: the holder of the DM gets
`DelegateLinkDisabled`, and so does the next delegate of a relay below it, while the delegator's own
vote and its other delegations go on. This closes the exposure ADR 0037 describes for delegations
that carry the link; delegations signed with `delegateLink = 0` (delegate not onboarded) keep it
until the follow (ADR 0038) re-signs them.

**Tests.** Unit: decoding, lengths 159 and 192, live and disabled links, a fuzzed redeemer and time,
zero link, the calling manager, a manager link carrying a disabled link. Fork
(`DelegationManager.fork.t.sol`, 27 tests): linked chain votes, takeover then link disabled, the
relay's delegate disabling its link, the follow after the move. `forge test` with the fork RPC: 205
passed. Coverage of `src/QuestVoteEnforcer.sol`: 134/134 lines, 192/192 statements, 44/44 branches,
19/19 functions.

## Reviewer pass of the delegate link (2026-12-08, commit `7d236242` against `c1e23e59`)

**Reviewer:** contract-reviewer agent. Scope: `src/QuestVoteEnforcer.sol` (160-byte terms,
`getTermsInfo`, the `DelegateLinkDisabled` check in `beforeHook`), `test/QuestVoteEnforcer.t.sol`
and `test/fork/DelegationManager.fork.t.sol`, against ADR 0039 with ADRs 0032-0038 and
`spec/plan/delegation-account.md`. Framework read: `DelegationManager.disableDelegation` and
`enableDelegation` (v1.3.0) are both `onlyDeleGator(_delegation.delegator)`.

### Runs

| Command | Result |
| --- | --- |
| `forge test --no-match-path 'test/fork/*'` | 134 passed, 0 failed; no compiler warning |
| `INTUITION_TESTNET_RPC=<anvil fork of 13579 at :8571> forge test` | 205 passed, 0 failed (`DelegationManager` 27, `QuestVoteEnforcer` fork 35, `DeployQuestVoteEnforcer` 9, unit 127, invariant 7) |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100% lines (134/134), statements (192/192), branches (44/44), functions (19/19) |
| `forge test --gas-report` (unit) | `beforeHook` min 29,885, median 88,599, max 137,853; `getTermsInfo` 804-1,417. The check adds one `STATICCALL` to the already warm caller and one cold `SLOAD` on it, about 2.6k gas per link that names a delegate link (estimate, not isolated by a test); nothing when the link is zero |
| Slither 0.11.5 (command of the 2026-12-06 pass) | 33 results, same detectors and triage as before; nothing on the new call |

### Threat model deltas

- **Reentrancy:** clean. One new external call, `disabledDelegations` on `msg.sender`, declared
  `view` in `IDelegationManager` and compiled to `STATICCALL`: the callee cannot write, so it cannot
  reenter a state change. It runs before the only write (`_used`). A caller without code fails the
  return decoding and reverts its own call.
- **Access control:** clean. Only the delegator of the named link (the delegate's voting account,
  driven by the delegate's wallet through ERC-1271 or a direct call) can disable or re-enable it.
  The delegate's DM cannot make its VA call the DelegationManager: every redemption of the manager
  link runs `_decodeVote`, which allows only the MultiVault as target. A third party cannot disable a
  hash it is not the delegator of (preimage resistance). A delegator naming someone else's link only
  hands that party a stop switch over the delegator's own voice; a carrier naming one on a relay only
  over that relay and what hangs below it, which the carrier can already disable.
- **Non-canonical callers:** clean. `beforeHook` is public; another caller gets its own answer from
  its own `disabledDelegations`, as with the `_used` namespace, and gates nothing the canonical
  DelegationManager redeems (`test_DelegateLink_IsReadFromTheCallingManager`). A fake manager cannot
  execute on a voting account or DM: HybridDeleGator accepts `executeFromExecutor` only from its
  immutable DelegationManager.
- **Integer arithmetic:** clean. No new arithmetic.
- **Input validation:** clean. Terms are exactly 96, 128 or 160 bytes (159 and 192 pinned). The
  128-byte branch now decodes field by field, keeping the address-cleanliness checks of
  `abi.decode` and the `ZeroAddress` on a zero manager. The 160-byte branch decodes the static
  `Terms` struct, whose encoding equals the five-field tuple; a zero manager there means a
  delegation or relay, a non-zero one a manager link with the same `votingAccountOf` check as 128
  bytes (see L-2).
- **Own-vote and manager-link paths:** clean. A 160-byte manager link behaves as a 128-byte one once
  the link check passes: same `ManagerLinkNotFromVotingAccount`, same own-vote branch, no flag. A
  manager link's own delegate is the owner's DM, which has no other manager link to name, so the app
  has no reason to set one; if the wallet does, it can only stop its own DM's votes, and the owner
  still votes from the wallet.
- **Front-running / MEV:** clean. A delegate can disable its link just before a voice is used; that
  is the intended stop and equals refusing to vote. Nothing else depends on order.
- **Signature replay:** clean. `delegateLink` is inside the signed terms, so the delegation hash
  covers it; a new hash means a new signature (the follow, ADR 0038).
- **Oracles:** clean. The DelegationManager's `disabledDelegations` is the only new state read, and
  it is the same state the manager already enforces on every chain.
- **DoS:** clean. No loop; one call per link that names a link. A delegate stopping every voice
  that names its link, relays below included, is the design (ADR 0039), and the follow re-signs.
- **Upgradeability:** clean. Not upgradeable; the DelegationManager is not a proxy.
- **Events:** clean. The check writes nothing; the manager's `DisabledDelegation` and
  `EnabledDelegation` events are what an indexer reads to know a link's state.

### Findings of this pass

- **L-1 (Low) `src/QuestVoteEnforcer.sol:318-323`: stale `beforeHook` NatSpec.** The `@dev` lists the
  checks "in spec ADR 0005 order" without the delegate-link check, and still says "External calls are
  view calls to the immutable MultiVault"; there is now also a view call on `msg.sender`. Add the
  check (after the mode and the terms, before check 1) and the caller read to the `@dev`.
- **L-2 (Low) 160-byte manager links are allowed but only half pinned.** ADR 0039 says 96- and
  128-byte terms keep their meaning; it does not say a manager link may use 160 bytes, while the
  `Terms` NatSpec says "for either". The only unit test of a 160-byte manager link has a disabled
  link and stops at `DelegateLinkDisabled`, so nothing pins that a 160-byte link with
  `manager != 0` from a non-VA delegator reverts `ManagerLinkNotFromVotingAccount`, nor that its own
  vote passes unflagged with a live or zero link (coverage is 100% because the branches are shared
  with 128 bytes). Either add those two tests, or refuse `manager != 0` at 160 bytes; record which in
  the next ADR.
- **I-1 the check fails open on a wrong hash.** The enforcer cannot see that `delegateLink` is the
  delegate's manager link: any hash never disabled, or a typo, silently removes the protection. The
  services step should compute the hash from the delegate's full manager link and check, in a
  vitest, `delegator == votingAccountOf(delegate wallet)`, `delegate == ` the DM this delegation
  names, the caveat's `manager` equal to that DM, and `disabledDelegations(hash) == false` at
  signing time.
- **I-2 a disabled link can be re-enabled.** `enableDelegation` lets the delegate's wallet revive
  its old link, and with it every voice naming it, also at a DM it left after a takeover. Only the
  delegate's wallet can do it; the app's move flow must never call it on a link of a DM it left.
- **I-3 wording.** ADR 0039 says the check "runs before any other check"; in code it follows the
  mode check and the terms decoding, which are input validation. Harmless.
- **I-4 test reasons.** `testFuzz_RevertWhen_DelegateLinkIsDisabled_AnyRedeemer` holds for any time
  because the check precedes the window, which is what it pins. In
  `test_Fork_RevertWhen_TheDelegateDisablesItsManagerLink_VoicesStopAtOnce`, the final
  `assertFalse(_redeemOp(...))` does not pin the reason, but the two pinned `DelegateLinkDisabled`
  reverts before it do.

### Verdict

PASS for `QuestVoteEnforcer` as changed in `7d236242`: no Critical, High or Medium. L-1 and L-2
should be fixed before the 13579 redeploy ADR 0039 calls for; I-1 and I-2 belong to the services
step.

**Fixes after the delegate-link pass (2026-12-08).** Low 1 fixed: `beforeHook`'s `@dev` names the
delegate-link check and the view call on the caller. Low 2 fixed by tests, keeping 160-byte manager
links allowed (ADR 0039's terms carry `manager`): `test_RevertWhen_LinkedManagerLinkIsNotFromTheVotingAccount`
and `test_LinkedManagerLink_OwnVotePassesWithALiveOrZeroLink`. The Info items on a wrong hash and on
`enableDelegation` go to step 4 (plan, step 4 check).

## Testnet redeployment with the delegate link and stress test (2026-12-08, spec ADR 0039)

**Deployment.** `0xEF4bf8cD70729BD1121011D25b58830fD52328C6` on 13579, transaction
`0x1d6dd9eb7ef423675f5c09cc759fba6f3da05564873530083bac028a8267b596` (block 9659862, 2,564,160
gas), from commit `6c10dda4`; read back: owner `0x0478…0F74`, admins `0x0478…0F74` and
`0x868f…Daf0`, `LINKED_TERMS_LENGTH()` = 160. It replaces `0x003f…34Af` in the manifest. Verified on Blockscout
("Pass - Verified"), confirmed by polling `/api/v2/smart-contracts/0xEF4b…28C6`: `is_verified: true`,
solc `v0.8.23+commit.f704f362`.

**Stress test, second run.** The ten OWS wallets re-onboarded on it with DM v1 (salt
`quest.delegation-manager.v1`, ADR 0036) and new manager links; every delegation and relay names
its delegate's manager link. The first run's scenarios (S1-S13) all pass again, wallet 9 voting on
an entry where it holds no AGAINST position. Two new scenarios on the real network:

| Scenario | Result on 13579 |
| --- | --- |
| S14 Saulo's browser key removes Saulo's wallet from its DM; Saulo's wallet disables its manager link | the DM's holder, Z through Saulo's relay, and a real user operation by the thief all hit `DelegateLinkDisabled`; owners keep their own votes |
| S15 Saulo's wallet deploys DM v2 (salt v2), adds a new key, signs a new manager link; owner 4's key revokes the old delegation and signs it to DM v2 naming the new link | Saulo's new key votes owner 4's voice from DM v2, shares on owner 4's wallet |

56/56 checks pass. Z's eight relayed voices in one user operation: 4,072,745 gas.

## Step 4 testnet run (2026-12-08, `apps/quest/scripts/e2e-testnet.ts`)

The step 4 services driven end to end on 13579 against `0xEF4b…28C6`, every call built by
`app/lib/delegation/`, the wallets signing through OWS only, the browser keys throwaway keys
from `createManagerKey`. Parties: A, B, C = wallets 3, 4, 5; D, E, F = wallets 6, 7, 8 (wallet 2,
its DM v1 taken over, and wallet 9, AGAINST on a quest entry, left out). Predicate atoms created
first: `has voting account` `0x91f9…595e` (tx `0x4054fd0c…7497dc`), `has delegation manager`
`0xbc43…7a87` (tx `0x012be3e3…183431`), recorded in `deployments/13579.json`.

**Quests.** By the user's rule the run deposits only on a real quest, named by term id. The
collection's quests on 13579 (indexer, by the manifest's `best of` and collection ids): three
test quests of ours (E2E, Y, Z), two by Jeremie's `0x868f…Daf0`, "Give actionable feedback"
`0x1c60…18f8` (delegation window closed 2026-12-07 23:59:59 UTC) and "Implement a feedback"
`0xc69e…4538` (window 2026-12-12 00:00:00 .. 2026-12-14 23:59:59 UTC), and four unscheduled
proposals with no entry. No real quest has an open window. In the first run below every vote was an
`eth_call` simulation of the DM's redemption on `0xc69e…4538`, entry `0x9fa5…c2de`: nothing was
deposited. The second run casts what the user then approved (see "Second run").

| Step | Outcome on 13579 | Transactions (gas) |
| --- | --- | --- |
| 1 Setup A..F, both popup savers (ADR 0056), fresh key store | pass: 6/6; DMs v1 already deployed by the stress test, so the plan was create key, float, sign `addSigner`, key submits, sign link: 3 popups planned = 3 opened; wallet and key signers, VA approved and funded | float 21,000 each; `addSigner` user op 122,514-122,526 each (A `0x15b094ed…85434b`, B `0x9b88336f…2191aa`, C `0x86218532…72f785`, D `0xed045c55…69af01`, E `0xc82b08ff…ff2c81`, F `0xc1651671…873f76`) |
| 2 Manager links published (wallet as creator), `(wallet, has voting account, VA)` | pass: 6/6; `checkManagerPublication`, `signsForDelegator` and `checkPublicationThroughManager` pass; the indexer's `managerLinkReader` serves each link and `activeManager` picks DM v1 | link atoms 351,097, link triple 526,942, VA atom 328,216, VA triple ~526,940 per wallet (A triple `0xf22a7fbc…a60ddb`) |
| 3 A's own vote through its manager link | blocked (no quest to deposit on): `planOwnVote` = manager, the DM's redemption simulates ok | none |
| 4a A→B delegation, B→C relay (keys sign) | fail in this run, script error: the delegation passes the publisher's checks; the relay was refused `parent-missing` because the run publishes no delegation, which is the publisher's rule. The script now asserts that refusal | none |
| 4b B and C vote A's voice, attribution | blocked: simulation reverts `OutsideDelegationWindow(0xc69e…4538, 1796774400, 1797379199, now)` | none |
| 5 B revokes its relay; B disables its manager link | pass: relay disabled, C's vote `CannotUseADisabledDelegation`; B's link disabled by a wallet-signed HybridDeleGator op, `activeManager` falls back to default, B's vote of A `DelegateLinkDisabled(0x7161…02bc8)` | revoke `0x3a8ed0d1…8082b9` (120,841); disable link `0x83909c76…689a12` (117,241) |
| 6 D loses its key | pass up to the vote: other device's key added, key store cleared, `detectRecovery` no-key, `listManagerKeys` lists both, new key floated, replaceSigner + removeSigner in one wallet-signed op, healthy, old and other keys gone; F's vote under the old signature `InvalidERC1271Signature`; `runResign` keeps the hash with a new signature. F's vote below it: blocked, `OutsideDelegationWindow` (the signature check passed) | addSigner `0x0591561e…16e719` (125,026); float `0xdedd9d07…179918`; recovery `0x08918407…86b8e6` (124,677) |
| 7 B moves to DM v2, A follows | pass up to the vote: v2 `0x4E78…B89A` deployed by the `addSigner` op's initCode, v2 link published, `activeManager` = v2; `planFollow` follows, `runFollow` revokes A→B v1 and re-signs to v2. B v2's vote: blocked, `OutsideDelegationWindow` | initCode + addSigner `0x22517f37…af3428` (370,164); v2 link atoms `0xda28e135…c049e1bfd4`, triple `0xb46d7f20…b53446`; follow revoke `0xbf138a2e…832f7e` (120,865) |

First run: 12 steps pass, 1 failed on the script's own assertion (fixed), 5 blocked by the
delegation window.

### Second run (2026-12-08, user-approved deposits)

The user approved own votes by wallets 3 to 8 on "Implement a feedback" (`0xc69e…4538`, a real
quest of Jeremie's; own votes need no window, ADR 0033), and the delegated scenario on our test
quests, whose windows are open until 2026-12-10 23:59:59 UTC: B's and F's votes on Y
(`0xa825…66d3`, entry A `0xb7f1…95e9`), C's relayed vote on Z (`0x4824…38c8`, entry A
`0x04d8…f165`; one delegation votes once per quest, so C's vote through B's relay of A's
delegation needs another quest than B's), B v2's vote on E2E then Y. Before each deposit the
planners checked counter stakes; no party held the AGAINST side of any entry voted on (indexer
and `getShares`). One vote of `minDeposit` (0.001 tTRUST) each.

| Step | Outcome on 13579 | Transactions (gas) |
| --- | --- | --- |
| 3A-3F Own votes through the DM, FOR on IMPL entry `0x9fa5…c2de` | pass 6/6: `planOwnVote` = manager, simulated, cast by the key; shares on the wallet, the VA's balance down by exactly the vote, none on the VA, `signalCast` = own | A `0xbeab214e641fba186cd0d2d72194256c2e47e27ece96993cfb0bb14de365a240` (378,010); B `0x1d65f158bcaa7a5c44bd4e67fe6e22ff4f9b6f1c68f32db380f18972cfe16963` (378,046); C `0xbdea39ea431385b84270bff7cd373bfdd16810d134df456fbef6f5c1f0db60f6` (378,034); D `0xdb2ce23169138a4d9f9ffc081c893b85daf826a2826b85ae20a1592658a394b1` (378,046); E `0xb46c3a0f7863406d235a6115bd2ec475f4e2ef4b6b6de6e7b22a04233daaa348` (377,986); F `0x95b3376f0ae2697d1241f8882990d17ea503588055e3c271a2c6d3d44016790c` (378,046) |
| 4a A→B delegation (to B's DM v2, the first pair being revoked), B→C relay, both published by their signer's wallet under `delegates to` | pass: delegation passes the publisher's checks; the relay is refused `parent-missing` until its parent is on the graph, then passes | A's delegation atoms `0x0b5a0444…15f474`, triple `0xaffe288b…83d1c0c` (triple id `0x9796…6656`); B's relay atoms `0x2521957a…0090b7`, triple `0x38d7c669…259838` (triple id `0x62d7…aef2`) |
| 4b B votes A's voice on Y; C votes it through B's relay on Z; attribution | pass: shares on A's wallet, none on the delegate's; `signalCast` credits B; `matchDelegatedCasts` credits B on Y and C on Z | B `0x98f6815909fd8d4201bc63bcd369a9794e6b5b022ddcb183c36b9125a79fc7a5` (563,356, 2 links); C `0x31373ccca419e43e490435e81a08cc562bbc268edb92aae58ce8aa39297fcfbd` (725,041, 3 links) |
| 6 F votes D through E's relay below the re-signed delegation, on Y | pass: the relay still holds after the key replacement; shares on D's wallet | `0x5147ca9385cdffa6d22111bc7cfcf556b9f0061edc257dc43c1ccbc00240b1e5` (725,053) |
| 7 B v2 votes A through the followed delegation | the vote landed on E2E (`0x22a42eea5304ceb18c67328aa2a0ca6baa974480bd3f367edeb7bd3546acfa4b`, 563,344, A's shares 9,840,600,000,000,000 → 10,830,600,000,000,000) but the script asserted B held none on the entry, and B holds its own E2E position from the stress test (unchanged by the vote, read at the blocks before and after). The assertion now checks the delegate's shares are unchanged; re-run on Y: pass | `0xa150c087f29fd09e419ca5bd7111b310ad5b89c305bf7fed6ce848f5570250e3` (563,356) |

With the first run's steps 1, 2 and 5 and the second run's 3, 4a, 4b, 6 and 7, every step of the
scenario passes on 13579. The same delegated scenario replays on "Implement a feedback" when its
window opens (2026-12-12 00:00:00 UTC) with `--delegated`; on a single quest C's relayed vote is
then expected to be refused `DelegationAlreadyUsed`, which the script asserts.

## Setup savers on 13579 (2026-12-08, spec ADR 0065)

A fresh wallet set up through `planSetup` with every saver on (`floatFirst`, `deployByInitCode`,
`keyDeploysVotingAccount`, `oneTransfer`), by `apps/quest/scripts/e2e-testnet.ts --setup-fresh=12`
against the enforcer `0xEF4b…28C6`. Wallet: OWS `trust-testing-account12`
`0x23F62e497019A52808BcD932CC69b11b20d993aa` (its own seed, resolved by name), signing through
OWS only; the browser key a throwaway `createManagerKey` key, `0x775B…9E56`. Before the run its
voting account `0x8Bb1F07f872904EFFf1cf893420dE24B37FbeEFe` and DM v1
`0xe64b41fF803a8137dbeF710E4f8AE01f613ef021` had no code.

Planned and run: create key (key), send float and budget (wallet tx), deploy the voting account
(key), forward the budget (key), approve DEPOSIT (wallet tx), sign `addSigner` with initCode
(wallet signature), the key submits it, sign the manager link (wallet signature).
**Popups planned 4, opened 4** (2 wallet transactions, 2 wallet signatures), against 6 with ADR
0056's savers alone.

| Step | Sender (read back with `eth_getTransactionByHash`) | Transaction (gas) |
| --- | --- | --- |
| Float and budget in one transfer | wallet → key | `0x43fb3fdc67cb65310ac47ecf034c52ea234201f9bfa2907faacf2c3781f8cc31` (21,000), block 9664859 |
| Voting account deployed through `SimpleFactory.deploy` | key → `0x69Aa…c77c` | `0xd25d02ebf42698a4df1ed9a9da8e2345d403a962083328555c4dda9e20dcf67a` (186,725), block 9664860 |
| Budget forwarded | key → voting account | `0x90daa37ff203f08a04322797423c37627253c7253f8f8f62d4e8d021665aef3b` (25,933), block 9664862 |
| `approve(VA, DEPOSIT)` | wallet → MultiVault `0x2Ece…AB91` (the manifest's) | `0x186d2ce7cbc66247faee6a73b771106c9423fa8fe9eddd0c3640977515e3284a` (51,291), block 9664864 |
| DM deployed by initCode + `addSigner(key)`, wallet-signed op | key → EntryPoint | `0x6f43c4a03e511a8e28e2f2e712d76ed719e7c0b5acb7ddce7cd536a9be648748` (370,152), block 9664865 |
| Own vote through the manager on Y (`0xa825…66d3`, entry `0xb7f1…95e9`, `minDeposit`) | key → EntryPoint | `0xef95aa8509a9426ed3810f8e93cfa99f816b1ddcf4b5d43cde67cfcc4bab9d52` (417,570), block 9664870 |

Checks, all pass:

- The key-deployed voting account's `owner()` is the wallet `0x23F6…93aa`: the factory deploys
  the same initcode and salt whoever sends it, at the derived address.
- DM v1 deployed, the wallet and the key its signers; DEPOSIT approved; the budget on the
  voting account equals the typed budget; the key keeps a float after paying the deployment, the
  forward and `addSigner`.
- The own vote: `planOwnVote` = manager (the manager link read from the browser's copy, not yet
  published); shares on the wallet; the voting account paid exactly the vote.

The budget sat on the browser key for blocks 9664859 to 9664862 (ADR 0065's accepted tradeoff).

## Scenarios on 13579 (2026-12-08, `apps/quest/scripts/scenarios-testnet.ts`)

The 30 scenarios of `spec/plan/delegation-account-scenarios.md` (A1-E4) ran live on Intuition
testnet 13579, not a fork, through the services of `apps/quest/app/lib/delegation/`. Wallets
2-10 (OWS, HD index = account - 1) signed through OWS; browser keys are throwaway testnet keys
kept outside the repo. Quests: E2E, Y and Z (delegation windows open), IMPL (before the window),
GIVE (after it). Own votes went on IMPL. No schedule triple or quest data was created or moved.
Gas is `gasUsed` from the receipt (callTracer cross-checked); every carried call stayed inside
500k + 1M per chain (ADR 0046). Command:
`bun --env-file=apps/quest/.env scripts/scenarios-testnet.ts [--only=B3,C1] [--dry-run] [--state=<file>]`.

### The two runs step 4 required

| Run | Tx | Gas |
|---|---|---|
| Combined carrier vote (`castCarrierVote`, B3): wallet 8's own line and the voices of wallets 3, 6 and 7, four chains in one user operation, on Z | `0xea205fc4fba050f39f4395e9eb48d2a8da1bd92b28221cd1c20485e1fe6824c3` | 1,814,936 |
| Own vote through the manager (`castOwnVote`, code at or after 0e7fedbf/fb351a64): wallet 3 on IMPL (A1) | `0x2310d91bcc4cc274083fb727fe367715b07ba8de645e0b5c3aa1ab142995e030` | 378,022 |
| Own vote through the manager, wallet 3 again on IMPL (A2) | `0xf1df63fab11e30c9b09ae045dc9342c84f7cbac6ea377b5ad7aed150dd665d7c` | 377,998 |

### Results

All 30 pass. Refusals were read by simulation (`redeemThroughManager` sends nothing on a refusal)
and the decoded reason asserted.

| # | Result | Transactions (gas) | Refusals asserted |
|---|---|---|---|
| A1 | pass | Zet votes `0x4c6efbcc…fae29` (707,941); Saulo revokes the relay `0xbae96fe9…4ca1` (120,889); Saulo votes Y `0x6ea58abf…19fa2` (563,344); Max revokes `0xb2a6638c…a081` (120,853); Max own on IMPL `0x2310d91b…e030` (378,022) | `CannotUseADisabledDelegation` |
| A2 | pass | own on IMPL `0xf1df63fa…5d7c` (377,998) | delegated: `CannotUseADisabledDelegation` |
| A3 | pass | `0xb17a376f…f419` (563,344) | old hash refused |
| B1 | pass | depth 1-5: `0x1d44b375…3dad4` (563,368), `0x6f546247…b0d23` (707,965), `0x6e2f000a…20a79` (852,561), `0x952bb01b…81acb` (997,283), `0x577d0d81…765a6` (1,142,019); two depth-5 chains in one op on Y `0x1499e77b968bae3638effc393dea7ae7f95c4db89c75c01915b7ae9b193f7117` (2,034,429) | |
| B2 | pass | `0x63ffde42…588c` (580,372), `0x0d4edd5a…170e` (563,344), `0x1ea6fa96…aedf` (563,344) | each again: `DelegationAlreadyUsed` |
| B3 | pass | `0xea205fc4…24c3` (1,814,936) | |
| B4 | pass | both paths in one op `0x61b47ab7…3549` (1,029,997) | each path again: `DelegationAlreadyUsed` |
| B5 | pass | cycle redeemed `0xbc22e1c9…6db0` (680,940); `findCycle` flags it | |
| B6 | pass | E2E `0x501e748949f8d5005d63074824aff7ec68dca80de3f2afb86dc0eee769a8659a` (563,380); Z `0xa960175288ffb12b18a9523aa6183e6460c922805e5638ce6d47865ac869d74f` (563,368) | again on each: `DelegationAlreadyUsed` |
| C1 | pass | `0xcf29dc2b…51d5` (563,380) | `DelegationAlreadyUsed` |
| C2 | pass | `0xae173887…2b6f` (563,356) | relay below: `DelegationAlreadyUsed` |
| C3 | pass | at the cap `0x9a3ab894…cfa4` (563,308); relay at its lower cap `0xdd797ba3…5e29` (707,893) | `CapExceeded(cap + 1, cap)` |
| C4 | pass | in domain `0xbd289542…9a67829` (563,382) | `QuestNotInDomain(Z, Y)` (scoped, narrowed, forged widening) |
| C5 | pass | inside on Y `0x6fe561c0…6e4d` (563,344); own on IMPL `0x3ed035cc…d768` (360,898); own on GIVE `0xe6be97b3…75d6aa` (375,621) | `OutsideDelegationWindow` on IMPL (before) and GIVE (after) |
| C6 | pass | before expiry `0x6ca46605…acaa6` (585,977) | after: `TimestampEnforcer:expired-delegation`, relay below too |
| C7 | pass | withdraw `0xaea4f29c…45b3` (94,122); wallet fallback `0x8634b309…b241` (205,122); empty `0x91bfeff3…8181` (77,034); restore `0x3f2989dc…6c7a` (25,933) | more than the budget: `budget-low`, nothing sent |
| C8 | pass | `0x620af67c…f9f3` (563,380) | `MultiVault_HasCounterStake` (simulated, nothing landed) |
| C9 | pass | none | `DelegateCannotRedeem` (delegated and own) |
| D1 | pass | revoke `0x85ee37dc…bd00` (120,865); above it votes `0x9ff3f94a…12f7` (707,965) | below it: `CannotUseADisabledDelegation` |
| D2 | pass | wallet 9 link published (triple `0xf163110c…dd7b`); disable `0x9879ccd0…7e56` (116,833); wallet votes `0x4209afe9…ad4b` (205,134) | chains through it and its DM's own vote: `CannotUseADisabledDelegation` |
| D3 | pass | none | `DelegateLinkDisabled` |
| D4 | pass | zero-link vote `0x774dc00a…d3b8` (560,076); follow revokes `0xc5d64bc6…5b50` (120,481); linked vote `0x0d436f66…ddc5` (563,380) | |
| D5 | pass | recovery `0xd6759a94…934e` (121,769); relay below votes `0x352a41a8…51d7` (707,917) | |
| D6 | pass | recovery `0x381e476e…c1fc2` (121,805); Saulo re-signed votes `0x08f1a9e6…6b05` (563,416) | Pirate: `InvalidERC1271Signature` |
| D7 | pass | takeover `0x4e98ff53…b26b` (84,755); disable v2 link `0xc1efe5eb…0563` (116,857); deploy v3 `0xbd470ff7…61f6` (251,517); addSigner `0xfac9b8d2…bc` (139,590); follow `0x710ce90f…7ce5` (120,853); v3 vote `0x38d925ef…c4c4` (563,392) | thief on wallet 2's own: `CannotUseADisabledDelegation`; on wallet 8's voice: `DelegateLinkDisabled` |
| D8 | pass | second link published (triple `0xbf313208…c5506`); disabled `0xa318d23b…a44d` (117,229) | `activeManager` ambiguous, setup blocked, follow acts on nothing |
| E1 | pass | none | `InvalidERC1271Signature`, `ManagerLinkNotFromVotingAccount`; non-canonical terms revert without a reason |
| E2 | pass | delegate votes `0xbdf1e205…8d46` (563,344); owner withdraws `0xea3de30c…3957` (179,174) | the voting account cannot redeem |
| E3 | pass | four publications (atoms + triple each), triples `0xa5fafd6c…`, `0x7e8aed6d…`, `0xab5038ad…`, `0x9340fba7…` | reader: misnamed refused, orphan relay `parent-missing`, void row `bad-signature` |
| E4 | pass | `0xaf05a4e8…7e22` (756,685) | attribution across v1/v2/v3, an unknown DM, own and delegated in one tx |

Full hashes are in the run's report, `scenarios-testnet` state file `*.report.json`.

### Notes

- C5: the exact first and last second of the window cannot be hit on a live chain, so the
  exact-second boundaries are not proven on 13579; before, inside and after the window are.
- B6 failed on the first pass with HTTP 429 "Bandwidth limit exceeded" from the RPC on
  `eth_sendRawTransaction`, before anything was sent. Environmental, not a finding; the rerun
  passed (hashes above).
- No finding: every refusal carried the reason the spec names.

### Final state (step Z, read only)

| Wallet | Active manager | Notes |
|---|---|---|
| 2 | linked v3 | v1 and v2 taken over (wallet and key no longer signers), v2 link disabled (D7) |
| 3 | linked v1 | budget restored after C7 |
| 4 | linked v2 | v1 and v2 both signed by wallet and key |
| 5, 8 | linked v1 | |
| 6, 7 | linked v1 | new keys after D5/D6; the old ones removed |
| 9 | default v1 | its last link disabled (D2) |
| 10 | linked v1 | its second link (v2) disabled (D8) |

Counter stakes were checked before every vote; C8's opposite-side vote was refused in simulation, so nothing landed.

## Remaining checks on 13579 (2026-12-08, PR #35, `apps/quest/scripts/scenarios-testnet.ts` R1-R5)

What the earlier runs had not proven live, run on Intuition testnet 13579 (not a fork) from
branch `feat/dm-live` (code of `feat/delegation-manager` `7a7548d6`), against the enforcer
`0xEF4b…28C6` and the manifest's MultiVault `0x2Ece…AB91`. Wallets 3-8 (OWS, HD index =
account - 1) and wallet 13 (`trust-testing-account13`, its own seed, resolved by name) signed
through OWS only; browser keys are throwaway testnet keys kept outside the repo. No schedule
triple or quest definition was created or moved (the votes deposited on quest entries). The R steps ask the app's publisher routes first, as
the hooks do, against the app built from `7a7548d6` and served locally on 13579 without
`QUEST_PUBLISHER_WALLET`. Command:
`bun --env-file=apps/quest/.env scripts/scenarios-testnet.ts --state=<file> --only=R1,…,R5 --app=http://localhost:<port>`.

| # | Check | Transactions (gas) | Result |
|---|---|---|---|
| R1 | PR #21 finding 2 (ADR 0069): wallet 3 withdraws its MultiVault approval of its voting account; Saulo (wallet 4) carries fresh delegations of wallets 3, 5 and 6 on Z | `approve(VA, NONE)` `0x29bbe3e7014c23df9a9d4becc0473287d59259f3769f8b79eb5a97d02919c260` (29,333); vote `0x9aa01d222095f4c9f8f54a375a6e0f8e3db83fb8d1720fb15eeead070180015d` (935,022; call 813,302 of 2,500,000); `approve(VA, DEPOSIT)` again `0x9f8488848e232da047c08b1651506ecb6de657d1f4c0e3602cdc9d2eeab2b853` (51,291) | pass: the approval read `none` from the `ApprovalTypeUpdated` logs; wallet 3's voice alone simulated `MultiVault_SenderNotApproved`, nothing sent; `planDelegateVote` left wallet 3 out as `not-approved` and cast wallets 5 and 6 in one operation; wallet 3's shares and budget unchanged; the resolution credits Saulo with wallets 5 and 6 only; after the re-approval the approval reads `deposit` and wallet 3's voice simulates ok |
| R2 | ADR 0073: a fresh setup (wallet 13 `0xdeb3…E135`, VA `0x393b…8953`, DM v1 `0x9506…4142`) with the manager link signed at `capPerQuest = maxUint256`, then an own vote through it on IMPL | float and budget `0xd5e5323b065f3e673624af0ebce4bd9d9cf70883ef09e03203f6063d736c12c5` (21,000); VA deployed by the key `0x27edd4f590ad6830de36a9207792aaaca800c959744cac7df910d6b9dd317ff4` (186,725); budget forwarded `0x8d96e35a184f96d482bf51f91b07606b46237696910791778e1762080024df43` (25,933); approve DEPOSIT `0x6d191bae582b4c780a84efef67ebcfeba79374ccc4a69b8b32dce1a2f7f30491` (51,291); DM by initCode + `addSigner` `0xecdf55c1428759df4ebb8d93434aca864f1be9dae15c15ce8b81205993748c2b` (370,152); link published, atoms `0xbf467a5d334441f0460c6b9434f9251e1ae01e7ac6764c913433c55c65cd73e0` (574,131), triple `0x06be217a7897877102c6115308342e2801d4698697510dc5746095c4fd692ea9` (526,942), `(wallet, has voting account, VA)` `0x6a6513825e3bd6730ae67a5775df0232b57323d89cb9fbfa043005b2c88da36a` (328,216) and `0x100bca171b9e7dff0a556c3ac24a1253ea7080da18e602b421cc820cdb2809a6` (526,942); own vote `0x98260a31bbded296df8dde1ee8607d8e7226b81777509f1ec3b1242373396847` (378,370) | pass: the link's terms decode to `capPerQuest = 2^256 - 1`; `activeManager` reads wallet 13 linked through it; the enforcer accepted the own vote (shares on the wallet, paid by the VA, `signalCast` own) |
| R3 | Step 5 save resume (PR #21 finding 5, `save-resume.ts`): wallet 13 saves wallet 5 at 100 % of a total of 6 votes, then edits to wallets 8 and 7 at 50 % each; the save stops after the revocation and the first signature, then resumes | first save: atoms `0x8c8eff02e12ec8b0bd3e05ce8b91af48a787045660b490a8aa488308250e9000` (351,097), triple `0xf49dc534dffa278d6b2f0004a8f1f65709c4c0f0f7ce6316f92efb448a66bbf5` (526,942); revoke wallet 5's `0xc3cfa1a21d860ee7bc4ff8857e57a6c00e91f5d43869e0b73eeb5e14b7bc61d2` (120,865); wallet 8's published `0x0aec350d561bb89e49708108eca8071fab47c24285b0dffc8facb4cb2bb24083` (351,097), `0x9cb481dd81a325fecfb4cdd5a296bbc78546d022318b61c4d6ef29727d64eafd` (526,942); stop; resume, wallet 7's published `0xc08ce1527b537cf4ce1c4ce08aa8b7c553bd7e15ba5f952152d07ccdca958c00` (351,097), `0xbb241423528237d626e285daa0eb0a16254e94aee08751bb63364f190e824a93` (526,942) | pass: the edit planned 1 revocation and 2 signatures; after the stop, read again from the indexer, `adoptSigned` gave wallet 8's row the delegation the save signed (`0xf911…c3ee`) and wallet 7's none; `planSave` on the adopted rows left exactly one signature (wallet 7), no revocation, no relay; the resume signed only that one; final read: wallets 8 and 7 at 3 votes each, wallet 5's `0x60c2…dac5` disabled |
| R4 | A delegated vote under the uncapped link: wallet 8 votes wallet 13's voice on Y | `0xd4c5cfe6fa4b82770c7522baefd59fdda5fb94ccbbde641205d01b5cadc62462` (580,804; call 484,111 of 1,500,000) | pass: shares on wallet 13, its VA paid the vote, the carrier's positions unchanged; the resolution credits wallet 8 |
| R5 | Recovery from the tick list (ADR 0057) fed by `listSignedByThroughManager`: wallet 13 loses its key, ticks only wallet 8's delegation | new key floated `0x83922b1c036330ed508cedf7bd64909925eed56dfaf16cee42e62a965cad2bab` (21,000); key replaced, wallet-signed `0x55384d87c033fa6a5f6d1fbe8196e58f9d2f19ba105ed338cda98bdf15ca7c42` (111,749); re-signed delegation republished, atoms `0xe9c25272e922a86023022364429b9de183b0183d0549dbffffccf034d3091bc8` (351,097), triple `0x8d2235480d08f69c1a212ff2a09329d4d5915e7cfb2d7947e3a6dbdcc2e1d562` (526,942); wallet 8 votes on Z through it `0xcd4a8ff85f622ccb5654351ea67b58b6349a7a0196d633824c93fa563f434e9a` (580,792) | pass: the list (filtered by the DM, as `resignCandidates` does) holds the three delegations wallet 13 signed; `planResign` over all of them skips wallet 5's as `disabled`; the ticked one re-signed, same hash, new signature; the reader serves it usable to wallet 8 and it votes; the unticked one to wallet 7 fails `verifyManagerChain` with `bad-signature`, the reader finds it unusable and its redemption simulates `InvalidERC1271Signature`, nothing sent |

### The publisher fallback (`askPublisher`, payload v2)

The 13579 manifest names a publisher (`0x0bCA…A234`) but the local server ran without
`QUEST_PUBLISHER_WALLET`, the configuration of today's deployments. Each of the five
publications (the manager link in R2, three delegations in R3, the re-signed one in R5) first
asked `/resources/publish-delegation` with the version-2 payload and the wallet cookie, as the
hooks do: the route answered 503 ("The Quest publisher is not configured on this server."),
`askPublisher` returned `unavailable`, and the wallet published (atoms, then triple, hashes
above). The revocation in R3 asked `/resources/unpublish-delegations`, which answered 503
(`askUnpublish` is fire-and-forget: the 503 is read from the server log). The server log holds
one more 503 on `/resources/publish-delegation`, before the runs: a manual `curl` probe of the
route with the wallet cookie and an empty payload. The
publisher's own publishing path (a configured OWS publisher wallet) was not run: wallet 11 is
reserved for it and does not exist.

### The app on 13579

`bun run build` passed on a `git archive` export of `7a7548d6` with the workspace's
`node_modules` copied in (`VITE_DEPLOY_ENV=development`, the testnet network). Served with
`remix-serve` locally, `curl` returned 200 (after the redirects of `/` → `/app` and
`/app/quest/<id>` → `…/overview`) on `/app`, the quest Y pages (overview, vote, details,
activity), `/app/profile`, `/app/delegations`, `/app/schedule` (with and without `?quest=`),
`/app/members`, `/app/activity`, `/app/proposals` and `/app/vote-list`, without and with the
wallet cookie of wallets 3 and 13. The server log shows no error for these routes (a probe of
`/app/docs`, a route not in this commit, returned 404 and logged the router's no-match error). `curl` reads
the server render only: the hooks that run in the browser after hydration were not exercised by
this check. The server was stopped after the run.

### Not proven on 13579

- The Quest publisher publishing with its own wallet (no publisher wallet exists yet).
- The routes' client-side rendering and hooks in a browser (server render only, above).

## The upgradeable enforcer and the DAO level (2026-12-22, spec ADRs 0110, 0112-0119, 0121-0123)

**Scope:** `src/QuestVoteEnforcer.sol` as a UUPS implementation behind an ERC-1967 proxy, the
7-day `TimelockController`, the Safe's pause, the DAO level, `script/DeployQuestVoteEnforcer.s.sol`
**Branch:** `feat/enforcer-v2` from `3c0bc0d3` (ADR 0110)
**Since spec ADRs 0131-0133:** the delay starts at 0 and the Safe raises it to 7 days, and the
Safe, at one signature of three, also keeps the admin list (last section).
**Toolchain:** solc 0.8.23, optimizer 200 runs, `via_ir = false`; OpenZeppelin Contracts
Upgradeable 5.0.2 (Soldeer), whose `@openzeppelin/contracts` imports resolve to the copy inside
the Delegation Framework v1.3.0; forge 1.7.1; Slither 0.11.5

The enforcer's rules are those of the sections above, with four changes: a delegation's domain
may also be the DAO (ADR 0112); every hook reverts while the Safe has paused it (ADR 0117); only
the DelegationManager of the settings, the canonical v1.3.0 one, runs the hook (ADR 0122); and
both schedule witnesses of a delegated vote name one admin (ADR 0121). The settings that were
immutables are now set once by `initialize`, inside the proxy's deployment, and the
DelegationManager is one of them. Delegations name the proxy. The quests level is the existing
`Intuition.box Quest` atom (ADR 0123), a setting like the others: no code change.

### Threat model checklist (security.md), for this change

**Reentrancy.** The external calls are the MultiVault's views (`isTermCreated`,
`calculateTripleId`, `getCounterIdFromTripleId`, `calculateAtomId`, `getVaultType`, `getShares`,
`getBondingCurveConfig`) and the DelegationManager's `disabledDelegations`, all declared `view` or
`pure`, so compiled as `STATICCALL`; since ADR 0122 the DelegationManager asked is always the
one of the settings, the only caller. `beforeHook` still writes once, the use flag, after every
call. `initialize` reads `isTermCreated` and the DelegationManager's code size before its writes
and runs once. The only `delegatecall` is OpenZeppelin's `ERC1967Utils.upgradeToAndCall`, into
the implementation the Timelock names, after `_authorizeUpgrade`. No value moves.

**Access control.**

| Function | Who | Enforced by |
| --- | --- | --- |
| `initialize` | the proxy's deployment, once | `initializer`; the implementation's constructor runs `_disableInitializers` |
| `beforeHook` | the DelegationManager of the settings only (ADR 0122), inside a redemption | `whenNotPaused` first, then `onlyDelegationManager` (`NotDelegationManager(caller)`), then the checks above |
| `setAdmin` | the owner (the co-founder's wallet, ADR 0005), also while paused | `onlyOwner` |
| `transferOwnership`, `acceptOwnership` | the owner, then the pending owner | `Ownable2StepUpgradeable`; `renounceOwnership` reverts `RenounceDisabled` |
| `pause`, `unpause` | the pauser (the Safe) | `onlyPauser`, `NotThePauser(account)` |
| `upgradeToAndCall` | the Timelock, through the proxy only | `onlyProxy` (`UUPSUnauthorizedCallContext`), `_authorizeUpgrade` (`NotTheTimelock(account)`), the target's `proxiableUUID` |
| Timelock `schedule`, `cancel`, `execute` | the Safe | `PROPOSER_ROLE` (with `CANCELLER_ROLE`) and `EXECUTOR_ROLE`, nobody else |
| Timelock `updateDelay`, `grantRole`, `revokeRole` | the Timelock itself, after its own delay | admin `address(0)`; `TimelockUnauthorizedCaller` |

The owner can neither upgrade nor pause; the Timelock and the pauser have no setter (ADR 0115).
Nor has the DelegationManager: only an upgrade changes it. The first pass's rows for
`beforeHook` ("Access control" and "Entry points": anyone, flags namespaced by caller, unit test
`test_Delegate_FlagsAreNamespacedByManager`) describe the enforcer before ADR 0122; that test is
replaced by the refusal tests listed under "Decided after PR #83".

**Integer arithmetic.** No `unchecked`, no division; the window sums are unchanged. The namespace
slot is a constant, derived offline and pinned by a test.

**Input validation.** `initialize` refuses a zero vault, DelegationManager, Timelock or pauser
(`ZeroAddress`), a DelegationManager with no code (`NoCodeAt`, fuzzed over accounts without
code), a zero DAO, collection, `best of`, `starts_on` or `ends_on` id (`ZeroTermId`), a zero
owner (`OwnableInvalidOwner`), more than 16 admins (`TooManyAdmins`), a zero or repeated admin,
and a DAO or collection that is not a created term (`TermNotCreated`). The offsets stay unchecked
(ADR 0008: 3 days and 1 day, constants of the script). The contract does not check that the DAO
is a triple, nor that the DelegationManager is the canonical one; the deploy script names the
canonical address as a constant and refuses it without code. In `beforeHook`, a delegated vote's
two schedule witnesses must name one account (`ScheduleAdminsDiffer`, ADR 0121), compared before
either is read on the vault; each is then checked as before (listed, holding shares on its
triple, on the default curve). The owner's path and own votes read no witness. Since spec ADR
0129 there is no owner's path: the wallet's vote reads both witnesses, as a delegate's does.

**Front-running / MEV.** The proxy is initialized in its own constructor: no window to initialize
it first. A queued upgrade is public for 7 days (`CallScheduled` on the Timelock); since spec ADR
0132, only once the Safe has raised the delay, and at 0 it lands as soon as it is scheduled. A delegate who
sees a pause in the mempool can still vote before it lands, as at any time in the window; no
order dependency is new.

**Signature replay.** Unchanged. An upgrade keeps the proxy's address, so every signed delegation
stays valid across it: that is the point of ADR 0110, and its cost (below).

**Oracles / external data.** The admins' authority narrows (ADR 0121): a delegated vote's window
is always one listed admin's start and that same admin's end, so two admins' dates can no longer
combine into a window neither of them set. A compromised admin still opens or shifts windows with
a pair of its own (as before), and the owner removes it with `setAdmin(admin, false)`. The Safe
is a new trusted party, within the delay. The DelegationManager of the settings is trusted to
call the hook only inside a redemption it checked (signatures, revocations, the chain's order):
the canonical v1.3.0 contract, the one every delegation's EIP-712 domain names.

**DoS via unbounded loops.** `initialize` loops over at most 16 admins; no other new loop. The
pause is a deliberate stop the Safe controls; votes from the wallet directly stay open.

**Upgradeability.** Now applies; see "Proxy and storage" below.

**Events.** `initialize` emits `Initialized(1)`, `OwnershipTransferred`, `SettingsInitialized`
(whose `Config` now carries the DelegationManager) and one `AdminSet` per admin; `pause` and
`unpause` emit `Paused` and `Unpaused`; an upgrade emits `Upgraded`; the Timelock emits
`CallScheduled`, `CallExecuted`, `Cancelled`, `MinDelayChange` and its role events. `setAdmin`
and the ownership transfer are as before. `DelegationUsed` now comes only from a redemption
through the DelegationManager of the settings, whose address is its `delegationManager` topic:
nobody can emit one with values of their choice by calling the hook directly, which the first
pass's finding L-1 described ("Events" above). Filtering on that topic and pairing each event
with the `RedeemedDelegation` of its transaction stays harmless. No silent write.

### What a compromised Safe can do, and what members do then

- **Pause at once.** Every vote through the enforcer stops: own votes through the manager link,
  delegated votes and relays. No TRUST moves and no rule changes; a vote from the wallet
  directly keeps working. The Safe alone can unpause.
- **Queue an upgrade, visible for 7 days.** (Since spec ADR 0132, once the Safe raises the delay;
  at 0 the upgrade lands at once.) After the delay, a new implementation can change any
  rule. Its worst case is a `beforeHook` that accepts everything. Under a manager link that
  carries the enforcer alone, the redeemer of any live chain
  can then make the voting account execute any call, including calls to itself, which
  `HybridDeleGator` accepts for `transferOwnership`, `addKey` and its own upgrade
  (`onlyEntryPointOrSelf`, framework `DeleGatorCore.sol:106-109,526`,
  `HybridDeleGator.sol:149,242`). Every voting account that has not revoked its manager link can
  be taken over by a redeemer of one of its chains (its own manager, a delegate, a relay), its
  budget with it, and, once the auto-refill of ADR 0012 exists, what the refill lets it pull.
  Positions on the wallet stay out of reach while the voting account is approved for deposits
  only; one approved for both (as the fork fixture is) could have them redeemed back into TRUST
  on the wallet, not taken. Since spec ADR 0130 the manager link also carries three of the
  framework's caveats, which no upgrade changes: through it the voting account calls only the
  MultiVault's `deposit` and `depositBatch` for the owner's wallet. Such a version still lets the
  redeemer deposit the whole budget for the owner, on any term and curve, at any time ("What a
  hostile version can still do", last section).
- **Change the Timelock's delay or roles**: only through the Timelock, so also 7 days ahead and
  visible. The one exception is its own roles, which it can renounce at once (`renounceRole`
  needs no delay): paused, then without its roles, the enforcer stays paused for good. That
  stops delegated voting through it and moves no TRUST; votes from the wallet directly go on.
- **Members react within the 7 days** (since spec ADR 0132, once the Safe raises the delay; at 0
  nothing waits, and only ADR 0130's caveats bound an upgrade): ADR 0110 has the app show a queued upgrade on the
  delegations page; a member
  revokes everything (the voting account disables the manager link, which stops every voice
  through it, ADR 0039) or moves the budget out of the voting account to the wallet. The Safe's
  honest signers can cancel while the threshold is theirs.
- **The 7 days hold only if members see every queued operation**, not only upgrades: every
  `CallScheduled` of the Timelock, `scheduleBatch` decoded, including `updateDelay` and
  `grantRole` on the Timelock itself. A queued `updateDelay(0)` is the first half of an upgrade
  with no delay. ADR 0110's "a queued upgrade" is narrower than this; the app's view needs all of
  them.
- **A lost Safe** (threshold out of reach): nobody can unpause or upgrade. The enforcer stays as
  it is; if it was paused, delegated voting through it stops for good, and the way out is a new
  enforcer with new signatures (ADR 0005's posture).

A compromised owner can still list a rogue admin, which opens or shifts windows (as before); it
cannot upgrade or pause.

### Proxy and storage

- **Implementation.** Its constructor disables initializers; `initialize` on it reverts
  `InvalidInitialization`; it holds no state (layout test). `upgradeToAndCall` on it reverts
  `UUPSUnauthorizedCallContext`, even from the Timelock; `proxiableUUID` answers on it only. No
  `selfdestruct`, no `delegatecall` in the enforcer's own code.
- **A delegation that names the implementation** never votes: its DelegationManager setting is
  zero, so every caller reverts `NotDelegationManager(caller)` before any check, the proxy's
  DelegationManager included (fuzzed over the caller and the execution target). A manifest
  pointing at the implementation fails closed.
- **Upgrade targets.** One without `proxiableUUID` reverts `ERC1967InvalidImplementation`; one
  naming another slot reverts `UUPSUnsupportedProxiableUUID` (both through the real Timelock).
- **Storage.** The enforcer's state is one struct at `erc7201:intuition-box.storage.QuestVoteEnforcer`
  (`0x50f8e1063597247dabef0b58ece0d81fcb066aeac7bef7646176dc0d59b2ba00`, ADR 0114). The
  OpenZeppelin parents keep theirs at their own namespaces (`Ownable` `0x9016…9300`,
  `Ownable2Step` `0x237e…2c00`, `Pausable` `0xcd5e…3300`, `Initializable` `0xf0c5…6a00`). No
  namespace and no ERC-1967 slot falls inside the enforcer's 12 slots, and `CaveatEnforcer`
  declares no storage. `forge inspect QuestVoteEnforcer storageLayout` lists no variable, and
  neither it nor `slither-check-upgradeability` sees inside the struct: a version that swaps
  `timelock` and `pauser` passes both (contract review, below). `storage-layout/check.sh`
  therefore diffs two baselines, the sequential layout (empty) and the struct's members with
  their slots, offsets and types, read through `test/utils/QuestVoteEnforcerLayoutProbe.sol`; the
  swap fails it, an appended member shows as added lines. `test/QuestVoteEnforcer.layout.t.sol`
  reads every member at its offset on the proxy (ADR 0118). The V2 mock inherits V1's layout, so
  the survival tests below cannot catch a layout break; the layout checks do. The
  DelegationManager setting (ADR 0122) is member 11, appended after `used` as the append-only
  rule wants, so no member moved. Since spec ADR 0134 `subdomainOfId` is member 12, appended after
  it in the same way (`dd007b0f`). Nothing was deployed yet, and the struct baseline was
  regenerated in the same commit (`3df3b383`): its diff adds that member, its type and the
  struct's new size (384 bytes), and nothing else. The layout test pins offset 11
  (`test_Layout_DelegationManagerIsAppendedAtOffset11`); its earlier offset assertions are
  unchanged, and its overlap check now covers 12 slots.
- **Survival.** On a V2 mock (`test/mocks/QuestVoteEnforcerV2Mock.sol`) reached through the
  Timelock: the settings, the Timelock, the pauser, the owner, the pending owner, the admins,
  the pause and the use flags survive; `initialize` cannot run again. On the 13579 fork, with
  the real DelegationManager, a delegation signed and used before the upgrade stays used, and one
  signed before votes after it (`test_Fork_Upgrade_ADelegationSignedBeforeVotesAfter`).
- **A version's setup.** OpenZeppelin's `reinitializer` has no access control: a version upgraded
  without its setup in the `upgradeToAndCall` data would let anyone run the setup first and
  choose its values. The V2 mock's `initializeV2` shows the pattern a version follows, a
  `reinitializer(2)` that also refuses any caller but the Timelock, run as the data of the
  scheduled call: it runs there, a stranger is refused (fuzzed), a second run reverts
  `InvalidInitialization`.
- **Value.** TRUST sent with an upgrade reverts: `ERC1967NonPayable` with no setup, and
  `FailedInnerCall` with a setup, which is not payable (both through the real Timelock).
- **Timelock.** Executing before the 7 days reverts `TimelockUnexpectedOperationState`; a shorter
  delay reverts `TimelockInsufficientDelay`; anyone but the Safe gets
  `AccessControlUnauthorizedAccount` (fuzzed); a cancelled upgrade never lands; the delay changes
  only through the Timelock, after the current delay.
- **The deploy script** deploys the implementation, the Timelock (admin `address(0)`, the Safe as
  proposer, canceller and executor) and the proxy with its `initialize` call; the deploying key
  keeps no role (fork test). The DelegationManager is its constant `DELEGATION_MANAGER`, the
  canonical v1.3.0 `0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3`, not an environment variable; the
  script refuses a chain where it has no code (`NoCodeAt`, fork test) and logs it (ADR 0122).
  On 1155 it refuses a Safe address without code (`NoCodeAt`), a
  wallet upgraded with EIP-7702 whatever its delegate answers, since its own key still signs
  alone, an account whose code answers no `getThreshold()` (both `NotASafe`), and a Safe that
  fewer than 2 signers drive (`SafeThresholdTooLow`), then logs the threshold and the signers
  (ADR 0119). Since spec ADR 0131 it checks who signs, not how many: the Safe's owners are the
  three named signers, at any threshold, and it has no module (last section). Only the script
  holds the 7-day delay at deployment (0 since spec ADR 0132): `initialize` accepts any Timelock
  address.

### The DAO level and the pause

- `_validateDomain` keeps the collection check first, then accepts the quest, the collection or
  the DAO, each compared with a setting (ADR 0112). Refused, with tests: the DAO's
  counter-triple, the `intuition.box` atom, a created triple linking the collection or the quest
  to the DAO, and any other id, created or not (fuzzed). A relay naming the DAO under a one-quest
  delegation still meets its parent's check (fork). The invariant suite drives a DAO-scoped
  delegation beside two collection-scoped ones.
- A DAO-level delegation covers whatever the enforcer accepts under `DAO_ID` when it is
  redeemed. After a 7-day upgrade, a later version could extend it to values or budget lines
  with no new signature, and read its `capPerQuest` and per-quest flag in a new way. ADR 0112
  means the DAO level to grow ("values, budget lines and members accept it once their enforcers
  exist"); members should be told so when they sign.
- The pause is OpenZeppelin's `PausableUpgradeable` (ADR 0116), checked first in `beforeHook`
  (ADR 0117), before the caller (ADR 0122): a paused enforcer answers `EnforcedPause` to any
  caller (`test_RevertWhen_PausedBeforeTheCallerIsChecked`). Tests: paused own, delegated and
  wallet-redeemed votes revert `EnforcedPause`
  whatever the hook carries (fuzzed); unpausing lets them through; the use flags stay; only the
  pauser pauses and unpauses; `setAdmin` and upgrades work while paused and an upgrade keeps the
  pause. On the fork: a paused delegated vote, self-delegation (since spec ADR 0129 the wallet
  redeeming a delegation from its voting account, a delegated vote) and manager-link own vote
  revert, the browser key's user operation reports `EnforcedPause`, and a deposit from the wallet
  directly lands. The invariant campaign pauses, unpauses and upgrades at random: no vote passes
  while paused, and no pause or upgrade clears a use flag. Its two implementations share V1's
  code and layout, so that second invariant guards V1's own code; a later version's layout is
  `storage-layout/check.sh`'s to check.

### Slither (0.11.5)

`forge build --force --build-info`, then
`slither . --ignore-compile --filter-paths "dependencies|test|script"`: 40 results, no high.
Rerun after ADRs 0121 and 0122: the one new result is the `DELEGATION_MANAGER()` getter's name.

| Detector | Count | Triage |
| --- | --- | --- |
| `uninitialized-local` (medium) | 2 | False positive, as before (`receiver_`, `defaultCurveId_`) |
| `unused-return` (medium) | 2 | False positive, as before (curve registry, mode selector and payload) |
| `calls-loop` (low) | 2 | Accepted, as before: view calls to the vault of the settings, at most 32 iterations |
| `timestamp` (low) | 1 | Accepted, as before: day-scale windows |
| `assembly` (info) | 1 | Accepted: `_getStorage` sets the namespace's slot, the ERC-7201 idiom OpenZeppelin uses, `memory-safe` |
| `naming-convention` (info) | 32 | Accepted: `_`-prefixed parameters (the framework's style), the getters that keep the immutables' names and `DELEGATION_MANAGER()`, a setting named like them (ADR 0113) |

`slither-check-upgradeability . QuestVoteEnforcer --new-contract-name QuestVoteEnforcerV2Mock
--proxy-name ERC1967Proxy --ignore-compile --foundry-compile-all`: 26 detectors, 2 informational
results, both "needs to be initialized by `initialize`" (for the implementation and the V2 mock):
expected, the proxy's deployment runs it and a V2 must not run it again. The same two after ADRs
0121 and 0122, the appended member unseen as the struct is (below). Nothing on function
shadowing or selector collisions with the proxy. Its variable-order and missing-variable
detectors compare sequential storage, empty here: they cannot see the namespaced struct, which
`storage-layout/check.sh` covers (see "Proxy and storage").

Three tool facts for the next run: crytic-compile skips `test/` and `script/` sources unless
`--foundry-compile-all` is passed, so the V2 mock and the proxy are "not found" without it; the
build info that `forge test --match-test none` writes covers only part of the sources here
(22 of 105), so `forge build --force --build-info` comes first; and `forge inspect … storageLayout`
fails with "storage layout missing from artifact" after a build that did not ask for layouts,
and adding `extra_output = ["storageLayout"]` to `foundry.toml` does not invalidate the cache, so
one `forge build --force` follows that change.

### Gas

`beforeHook` as the DelegationManager pays it (the proxy's frame): before (`3c0bc0d3`, the fixed
enforcer), behind the proxy (ADRs 0110-0119), and now (ADRs 0121, 0122, commit `67b962e0`):

| Path | Before | Proxy | Now |
| --- | --- | --- | --- |
| Unit, owner, one deposit | 15,368 | 29,513 | 31,686 |
| Unit, owner, DAO domain | - | 30,739 | 32,912 |
| Unit, own vote through the manager link | 20,697 | 34,848 | 37,021 |
| Unit, delegated, first use | 84,612 | 105,461 | 107,729 |
| Unit, delegated with a live delegate link | 85,280 | 106,141 | 108,409 |
| Unit, manager-link delegated, twice | 65,434 / 40,934 | 86,583 / 43,583 | 88,851 / 43,851 |
| Unit, domain refused | 14,493 | 30,748 | 32,921 |
| Unit, paused | - | 2,131 | 2,131 |
| Unit, witnesses from two admins refused | - | - | 27,398 |
| Unit, another DelegationManager refused | - | - | 10,854 |
| Fork, owner self-delegation | 26,154 | 35,811 | 37,984 |
| Fork, delegated, cold vault reads | 113,738 | 130,087 | 132,355 |
| Fork, relay chain (relay link + root link) | 113,752 + 74,238 | 130,073 + 76,587 | 132,341 + 76,855 |
| Fork, own vote through the manager link, twice | 32,377 / 18,877 | 42,040 / 20,540 | 44,213 / 20,713 |

The three owner rows measure the owner's path, which spec ADR 0129 removed; the last section
gives the gas as it is now.

Behind the proxy, the cost is the settings read from storage instead of bytecode (a cold `SLOAD`
each, 2,100 gas), the pause flag, and the proxy's `delegatecall`; the first call of a transaction
also pays the cold implementation slot and address. ADR 0122 adds one cold `SLOAD`, the
DelegationManager setting, to the first hook of a transaction (+2,173), and a warm one to each
later hook (+173); ADR 0121's comparison adds 95 to a delegated vote and runs before the window's
vault reads, so a pair from two admins is refused before them. Whole tests on the fork, before
and now: a delegated vote 490,491 → 516,222 (+5.2%), a relay chain 654,491 → 684,804 (+4.6%),
three voices in one call 1,169,348 → 1,207,416 (+3.3%), the DM suite's linked delegation
1,568,514 → 1,613,230 (+2.9%); ADRs 0121 and 0122 account for 0.3% to 0.5% of that. Deployment:
the implementation 3,123,189 gas and 15,481 bytes (was 10,652 bytes at 2026-12-06, 13,040 bytes
at `3c0bc0d3`, 15,299 bytes before ADRs 0121 and 0122), the Timelock 1,432,006, the proxy with
`initialize` (two admins) 396,032, of which the new setting's write is most of the 23,466 added
(execution gas of the deploy script's fork test).

### Tests

| Suite | Tests |
| --- | --- |
| `test/QuestVoteEnforcer.t.sol` | 184 (fuzz at 512 runs) |
| `test/QuestVoteEnforcer.upgrade.t.sol` | 23, with a real `TimelockController` |
| `test/QuestVoteEnforcer.layout.t.sol` | 8 |
| `test/QuestVoteEnforcer.invariant.t.sol` | 8 invariants (128 runs of 256 calls) + 2 unit |
| `test/fork/QuestVoteEnforcer.fork.t.sol` | 47 |
| `test/fork/DeployQuestVoteEnforcer.fork.t.sol` | 24 |
| `test/fork/DelegationManager.fork.t.sol` | 29 |

All pass; the fork suites ran one file at a time against a local anvil fork of 13579. `forge
coverage --no-match-path 'test/fork/*'`: `src/QuestVoteEnforcer.sol` 100% lines (200/200),
statements (258/258), branches (51/51), functions (38/38). `forge build` reports no compiler or
forge-lint warning. `storage-layout/check.sh` passes on the regenerated baseline.

### Findings of this pass

| ID | Severity | Finding | Status |
| --- | --- | --- | --- |
| U-1 | Info | `upgradeToAndCall` is payable, and the proxy could never send back TRUST left in it | Closed: no value can land with this code, pinned by `test_RevertWhen_TheUpgradeCarriesValue` (`ERC1967NonPayable`) and `test_RevertWhen_TheUpgradeAndItsSetupCarryValue`; it reopens only if a version adds a payable function |
| U-2 | Info | A wrong Timelock address at `initialize` can never be corrected: only it could authorize the upgrade that fixes it | The deploy script deploys the Timelock in the same run and logs it; check the log before announcing the proxy |
| U-3 | Info | A lost Safe threshold freezes the enforcer as it is, paused or not | See above; the Safe's signers and threshold are decided before mainnet (ADR 0110) |
| U-4 | Info | `DAO_ID` and `COLLECTION_ID` are inside signed terms: an upgrade that changes either stops the delegations naming the old id | Both ids final at the mainnet deployment (ADR 0112); the collection is the existing `Intuition.box Quest` atom (ADR 0123) |
| U-5 | Low | ADR 0110 requires CI to compare the storage layout between versions, and no CI job runs `forge` at all (`.github/workflows/ci.yml` runs the bun checks only): neither the suites, nor `storage-layout/check.sh`, nor `slither-check-upgradeability` (I-1 of the first pass) | Open: required before the first upgrade, or a written deferral by the user; the commands are ready, the wiring is outside this change's files |

### Decided after PR #83 (spec ADRs 0121-0123, accepted by the user on 2026-12-22)

This pass had left two points open, pending a decision: `beforeHook` accepted any caller, and a
vote could carry schedule witnesses held by two different admins. Both are now closed in the
code. The threat-model items they touch (access control, input validation, oracles, events) are
walked above.

- **Schedule witnesses from two admins** (PR #83 finding 2, medium; ADR 0121). Each witness was
  checked alone, so a redeemer could pair one admin's start with another admin's later end. That
  pair votes in a window neither admin set.
  - *Mitigation.* A delegated vote reverts `ScheduleAdminsDiffer(startsOnAdmin, endsOnAdmin)`
    unless both witnesses name the same account. The comparison runs first in check 5b, before
    either triple is read, and each triple is then checked as before. The owner's path and own
    votes read no witness. Since spec ADR 0129 the wallet's vote is delegated and reads both.
  - *Unit tests.* A mixed pair reverts in both orders, even when each admin holds a valid pair
    of its own (`test_RevertWhen_ScheduleWitnessesNameTwoAdmins`,
    `test_RevertWhen_ScheduleWitnessesNameTwoAdminsTheOtherWayRound`). It also reverts when the
    two admins' dates would open a window neither set
    (`test_RevertWhen_TwoAdminsDatesWouldOpenAWindowNeitherSet`). Each admin's own pair votes
    (`test_Delegate_VotesOnEitherAdminsOwnPair`), and an admin who holds the start but not the
    end is refused (`test_RevertWhen_AdminHoldsTheStartButNotTheEnd`). Two fuzz tests cover any
    two accounts, and one admin's pair against a mixed one. The owner and own votes ignore mixed
    witnesses. Since spec ADR 0129 a mixed pair from the wallet is refused like a delegate's
    (`test_RevertWhen_WalletNamesTwoAdmins`).
  - *Fork test.* A second admin is listed: a mixed pair reverts, then that admin's own pair votes
    (`test_Fork_RevertWhen_ScheduleWitnessesComeFromTwoAdmins`).
  - *Mainnet today.* Nothing breaks. `0x868f…Daf0` holds both dates of quests 1 and 2 on the
    default curve. `0xf500…6a19` holds them on curve 2 only, which the enforcer does not count
    (read on chain, ADR 0121).
  - *Left to the app.* It must take both witnesses from one admin.
    `packages/core/src/delegation/delegation-window.ts` picks the first valid candidate of each
    date separately, so it would pair two admins once two hold a quest's dates on the default
    curve.
- **Any caller of the hook** (PR #83 finding 4; ADR 0122). A caller other than the
  DelegationManager wrote flags under its own address, which nobody read. It could also emit
  `DelegationUsed` events naming real wallets, hashes and quests.
  - *Mitigation.* `beforeHook` reverts `NotDelegationManager(caller)` for any caller but the
    DelegationManager of the settings, after the pause and before anything the hook carries is
    read. `initialize` sets that DelegationManager once and refuses zero or an address without
    code. `DELEGATION_MANAGER()` reads it, and the deploy script names the canonical address.
    The flags keep their key (`msg.sender`, now always that manager), so `isUsed` and
    `DelegationUsed` keep their shape.
  - *Unit tests.* Any other caller is refused, with a vote the manager would pass and with any
    data at all (fuzz). So are another manager with code and the wallet itself, and a paused
    enforcer answers the pause first. `initialize` refuses a zero manager and any account
    without code (fuzz). A zero delegate link calls nothing on the manager, and the
    implementation refuses every caller.
  - *Fork tests.* The enforcer names the canonical manager. A chain signed for a second v1.3.0
    DelegationManager, deployed on the fork, reverts `NotDelegationManager` when that manager
    redeems it (`test_Fork_RevertWhen_AnotherDelegationManagerRedeems`). The deploy script uses
    the constant and refuses a chain without the framework.
- **The quests level** (ADR 0123) needs no code change. `COLLECTION_ID` is the existing
  `Intuition.box Quest` atom: `0x70e9055f0120aafbcea9d002f814de8b2bfdd45440a7b1c4497e8f0d39cb9f6c`
  on 1155, created and an atom, read on chain at block 12834773. The
  `(quest, best of, Intuition.box Quest)` claims of quests 1 and 2 are created triples, so both
  pass the collection check as they are. Since spec ADR 0134 they need
  `(quest, is subdomain of, Intuition.box Quest)` instead, which the graph script creates.

### Contract review of this pass (2026-12-22)

The `contract-reviewer` agent passed the change, report only: no critical, high or medium
finding, five low and seven informational ones, each handled below. It reproduced the test
counts, the coverage, the gas and the Slither triage of that commit (before ADRs 0121 and
0122), and proved two points with throwaway tests outside the repository: a version that swaps
`timelock` and `pauser` passes
`slither-check-upgradeability` and the sequential baseline, then hands the Safe an upgrade with
no delay; and value sent with an upgrade always reverts.

| ID | Severity | Finding | Disposition |
| --- | --- | --- | --- |
| R-1 | Low | The mainnet Safe guard accepted any account with code, a wallet upgraded with EIP-7702 included (ADR 0106): one key could take the pause and the upgrades | Fixed: `getThreshold()` of 2 or more on 1155, and no EIP-7702 designator, which the reviewer's second pass showed passing with a delegate answering 2 (ADR 0119), with fork tests |
| R-2 | Low | Neither `forge inspect` nor `slither-check-upgradeability` sees inside the ERC-7201 struct; only the slot test caught a swap, and the same change could edit it | Fixed: the struct baseline in `check.sh`, append-only in review (ADR 0118). Before the first upgrade, a fork test upgrades the deployed proxy (procedure, step 2) |
| R-3 | Low | The upgrade procedure left a version's `reinitializer` open to anyone between the upgrade and the setup | Fixed: the procedure, and the V2 mock's guarded setup with its tests |
| R-4 | Low | ADR 0110's "CI compares the storage layout between versions" is not met | Open (U-5) |
| R-5 | Low | The NatSpec of `QuestNotInDomain` predated ADR 0112; once on mainnet, fixing it takes an upgrade | Fixed |
| R-6 | Info | U-1 cannot happen with this code | U-1 closed, pinned by two tests |
| R-7 | Info | A compromised Safe's worst case was understated: a version accepting everything takes over every voting account that has not revoked | Fixed in "What a compromised Safe can do" |
| R-8 | Info | The 7 days protect members only if they see every queued Timelock operation, `updateDelay` and `grantRole` included | Documented there; open for the app. Since spec ADR 0132 nothing waits until the Safe raises the delay |
| R-9 | Info | Only the script holds the 7-day delay at deployment: `initialize` accepts any Timelock | Documented; the deployment is broadcast with `--slow` and read back ("Deployment"). The script's delay is 0 since spec ADR 0132 |
| R-10 | Info | The sections before this addendum still say "no proxy" and "immutables" | Fixed: a note at the top |
| R-11 | Info | ADRs 0113-0119 are still "Proposed" | Open: the user accepts them before mainnet |
| R-12 | Info | A DAO-level delegation means what the code accepts when it is redeemed, not when it is signed | Documented in "The DAO level and the pause"; open for the app's copy |

It also found two weak tests, both fixed: the paused user operation now pins `EnforcedPause`
from `UserOperationRevertReason`, and the zero-target implementation test pins its empty revert.
It asked for pause and upgrade actions in the invariant campaign, which now has them.

### Deployment

1. Run `script/DeployQuestVoteEnforcer.s.sol` without `--broadcast` and check its log: the Safe,
   its threshold and signers, the DAO id, the MultiVault, the DelegationManager, the owner and
   the admins.
2. Broadcast with `--broadcast --slow`, so each of the three transactions is sent once the one
   before it is mined.
3. Read back from the chain: the proxy's ERC-1967 implementation slot, its `timelock()`,
   `pauser()`, `owner()`, `DAO_ID()`, `COLLECTION_ID()` (on 1155 the `Intuition.box Quest` atom
   `0x70e9…9f6c`, ADR 0123) and `DELEGATION_MANAGER()` (`0xdb9B…7dB3`, ADR 0122); the
   Timelock's `getMinDelay()` of 7 days (0 since spec ADR 0132, until the Safe raises it), the Safe's proposer, canceller and executor roles, and
   no role for the deployer or `address(0)`. Verify the three contracts on the explorer.

### Upgrade procedure

1. Write the new version: new state is appended to `QuestVoteEnforcerStorage` (ADR 0114), set by a
   `reinitializer(n)` that also refuses any caller but the Timelock, as the V2 mock's
   `initializeV2` does; `_authorizeUpgrade` stays the Timelock's.
2. Check it: `forge test`, `forge coverage`, `storage-layout/check.sh`, whose diff may only add
   members after the last one, the layout test extended to the appended members with its existing
   assertions unchanged, `slither-check-upgradeability` against the live implementation, and the
   fork suites. Before the first upgrade, add a fork test that writes every member on the
   deployed proxy, upgrades it through the Timelock and reads every member back: the mocks share
   V1's layout by construction and cannot catch a layout break.
3. Deploy the implementation (nothing to initialize) and verify it on the explorer.
4. The Safe schedules `upgradeToAndCall(newImplementation, data)` on the Timelock, target the
   proxy, the Timelock's delay (0 at the launch, 7 days once raised, spec ADR 0132), `predecessor` zero, a fresh `salt`, with the version's setup as `data`,
   never as a later call. Members see it for 7 days.
5. After the delay, the Safe executes it; read the ERC-1967 implementation slot
   (`0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc`) and the `Upgraded`
   event. In an emergency, the Safe pauses first, then follows the same steps.

### Verdict

Ready for the testnet rehearsal: the `contract-reviewer` pass found no critical, high or medium
issue, and its findings are fixed or listed above. ADRs 0121-0123, accepted by the user on
2026-12-22, close the two points PR #83 left open and fix the quests level to the existing
`Intuition.box Quest` atom (`0x70e9…9f6c` on 1155, read on chain); the changes they brought have
not had a `contract-reviewer` pass yet. Mainnet also needs the Safe on 1155 with its signers and
a threshold of 2 or more, the final DAO term id, the user's acceptance of ADRs 0113-0119, and the
user's confirmation. Before the first upgrade: the CI job (U-5) and the fork test from the
deployed proxy (R-2).

## Final reviewer pass before the testnet rehearsal (2026-12-22, commit `e7ede859`)

**Reviewed:** 2026-12-22
**Commit:** `e7ede859` on `feat/enforcer-v2`; its contract, script, test and layout sources are
those of `67b962e0`
**Reviewer:** the `contract-reviewer` agent
**Scope:** `src/QuestVoteEnforcer.sol`, `src/interfaces/IMultiVault.sol`,
`script/DeployQuestVoteEnforcer.s.sol`, `storage-layout/`, the suites and their mocks. Since the
previous pass (`c8c4b09b`) the code changed for ADRs 0121 and 0122; ADR 0123 changed none. ADRs
0120 and 0124, on `feat/enforcer-upgradeable`, were read for the threat model.
**Toolchain:** forge 1.7.1, solc 0.8.23, Slither 0.11.5; OpenZeppelin 5.0.2 in both copies

The pass found no critical, high or medium issue: two low findings (F-1, F-2) and three
informational ones (F-3 to F-5), none of which blocks the testnet rehearsal. Every check below ran
and passed, the three fork suites included.

### Runs

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 112 files, no compiler or forge-lint warning |
| `forge test` | 225 pass, 0 fail: `QuestVoteEnforcer.t.sol` 184, `QuestVoteEnforcer.upgrade.t.sol` 23, `QuestVoteEnforcer.layout.t.sol` 8, `QuestVoteEnforcer.invariant.t.sol` 10 (8 invariants at 128 runs of 256 calls, and 2 unit tests); the fork suites skip without an RPC |
| The fork suites, one file at a time, against a local `anvil --fork-url https://testnet.rpc.intuition.systems/http` (block 10,248,563) | `QuestVoteEnforcer.fork.t.sol` 47, `DeployQuestVoteEnforcer.fork.t.sol` 24, `DelegationManager.fork.t.sol` 29: 100 pass, 0 fail |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100% lines (200/200), statements (258/258), branches (51/51), functions (38/38) |
| `storage-layout/check.sh` | Both baselines match, exit 0 |
| `slither . --foundry-compile-all --filter-paths "dependencies\|test\|script"` | 40 results, no high, with the detectors and counts triaged under "Slither (0.11.5)" above |
| `slither-check-upgradeability . QuestVoteEnforcer --proxy-name ERC1967Proxy --foundry-compile-all` | 12 detectors, 1 informational result: the implementation "needs to be initialized by `initialize`" |
| The same, with `--new-contract-name QuestVoteEnforcerV2Mock` | 26 detectors, 2 informational results, that message for each contract; no shadowing and no selector collision |

### Gas

`beforeHook` in the proxy's frame, read from `-vvvv` traces, reproduces the ten unit rows of the
"Now" column above, from 2,131 gas for a paused vote to 108,409 for a live delegate link; the
owner's row is `test_Owner_CounterTriplePasses` (31,686; spec ADR 0129 removed the path, and the
test now runs as `test_Delegate_CounterTriplePasses`). The four whole fork tests that section
cites reproduce too, from 516,222 for a delegated vote to 1,613,230 for the linked delegation of
the DM suite; its fork rows and deployment figures were not traced again. `forge test
--gas-report` (unit suites) puts the implementation's deployment at 3,427,081 gas for 15,737
bytes of init code, and `forge build --sizes` gives 15,481 bytes of runtime code, 9,095 under the
EIP-170 limit. `initialize` costs at most 342,233 gas, `setAdmin` 26,683, `pause` 25,924,
`unpause` 8,761 and `upgradeToAndCall` at most 22,588. On the fork, the deploy script's `run`
costs 5,141,254 gas for its guards and its three deployments.

### Threat model (security.md), on the final code

**Reentrancy: clean.** `beforeHook` calls only `view` and `pure` functions of the MultiVault and
of the settings' DelegationManager, all compiled to `STATICCALL`. Its one write, the use flag,
follows them (`src/QuestVoteEnforcer.sol:636-640`). The only `delegatecall` is OpenZeppelin's
`upgradeToAndCall`, after `_authorizeUpgrade`.

**Access control: clean.** Slither's `vars-and-auth` printer ties `upgradeToAndCall` to the
Timelock, `pause` and `unpause` to the pauser, and `beforeHook` to the settings'
DelegationManager. `setAdmin` and the ownership transfer go through OpenZeppelin's `_checkOwner`.
The three hooks `CaveatEnforcer` leaves empty (`beforeAllHook`, `afterHook`, `afterAllHook`)
write and emit nothing, so they need no guard.

**Integer arithmetic: clean.** No `unchecked`, no division; ADR 0121 adds an address comparison.

**Input validation: clean.** ADR 0121's comparison runs before either witness is read on the vault
(`src/QuestVoteEnforcer.sol:742-744`), and `initialize` refuses a zero or codeless
DelegationManager (`:323-328`). A chain gives each link its own caveat args, which the
delegation's hash does not cover (`CAVEAT_TYPEHASH` is `Caveat(address enforcer,bytes terms)`),
so the manager link and the delegation under it may witness two different admins. Each link still
needs `block.timestamp` inside its own admin's whole window, and the term ids pin one quest for
every link (`_validateEntries`), so ADR 0121 holds link by link.

**Front-running / MEV: clean.** The caller check adds no ordering dependency.

**Signature replay: clean.** The enforcer verifies no signature, and the proxy keeps its address
across upgrades.

**Oracles / external data: unchanged.** One listed admin's start and end bound a delegated vote's
window. A compromised admin, or an owner who lists one, opens or shifts windows and moves no
TRUST, and `setAdmin(admin, false)` removes it.

**DoS via unbounded loops: clean.** The bounds stay 32 term ids, 12 digits and 16 initial admins,
and no loop is new.

**Upgradeability.** The five properties `security.md` names hold:

- `_authorizeUpgrade` passes for the Timelock only (`src/QuestVoteEnforcer.sol:621-623`), and
  `upgradeToAndCall` runs through the proxy only.
  `testFuzz_RevertWhen_UpgradeByAnyoneButTheTimelock`, `test_RevertWhen_TheOwnerUpgrades`,
  `test_RevertWhen_TheSafeUpgradesWithoutTheTimelock` and
  `test_RevertWhen_UpgradeToAndCallRunsOnTheImplementation` pin it.
- `initialize` runs once, inside the proxy's constructor
  (`script/DeployQuestVoteEnforcer.s.sol:147-150`), and never on the implementation, whose
  constructor disables initializers (`src/QuestVoteEnforcer.sol:303-305`). Three tests pin it:
  twice on the proxy, once on the implementation, and again after an upgrade.
- The storage is one ERC-7201 namespace: `cast index-erc7201 intuition-box.storage.QuestVoteEnforcer`
  gives `STORAGE_LOCATION` (`:283`), and the probe lists 12 members at slots 0-11, with
  `delegationManager` at 11. Recomputed, the four OpenZeppelin namespaces and the three ERC-1967
  slots fall outside slots 0-11. The 13579 manifest lists only the fixed enforcer `0xEF4b…28C6` of
  2026-12-08, so the baseline regenerated for ADR 0122 replaced no deployed layout. The rule's
  wording is F-2.
- A delegation signed before an upgrade still votes after it. On the fork,
  `test_Fork_Upgrade_ADelegationSignedBeforeVotesAfter` keeps a used collection voice used across
  the upgrade and votes with a DAO voice signed before it; a unit test does the same.
- With ADR 0124's Safe (2 signatures of 3, no funds), two stolen keys pause at once and queue an
  upgrade that lands 7 days later at the earliest, as "What a compromised Safe can do, and what
  members do then" describes. A module on that Safe needs no key at all (F-1). Since spec ADRs 0131
  and 0132 the Safe is one of three and the delay starts at 0: one stolen key pauses and upgrades at
  once, until the signers raise the threshold and the delay.

**Events: clean.** The use flag pairs with `DelegationUsed` (`src/QuestVoteEnforcer.sol:575-576`),
the admin list with `AdminSet` (`:647-648`) and the settings with `SettingsInitialized` (`:356`).
OpenZeppelin emits `Initialized`, the ownership events, `Paused`, `Unpaused` and `Upgraded`.

### Revert paths

The contract declares 35 custom errors and raises each of them, and every revert site in its own
code has a named test that asserts the selector (F-5 covers two inherited ones). The errors of
ADRs 0121 and 0122 are asserted with their arguments. `ScheduleAdminsDiffer` has 6 assertions:
both orders, the window neither admin set, an end holder who is not listed, and two fuzz tests
over any two accounts. `NotDelegationManager` has 7: any caller (fuzzed, no flag written), any
data (fuzzed), another manager with code, the wallet itself, and 3 on the implementation.
`NoCodeAt` has 2 in `initialize`, one of them fuzzed over accounts without code, and 3 in the
deploy fork suite. The invariant campaign witnesses one admin and always calls as the
DelegationManager, so ADRs 0121 and 0122 rest on those fuzz tests. Neither rule depends on state
carried between calls, which a fuzz over one call covers.

### Maturity scorecard, refreshed (Trail of Bits, 0-4)

The framework caps a category at Moderate while one of its Moderate requirements is unmet.

| Category | Rating | Evidence |
| --- | --- | --- |
| Arithmetic | Satisfactory (3) | As on 2026-12-06: no `unchecked`, no division, the parser bounded to 12 digits, the window written without subtraction, both edges fuzzed |
| Auditing | Moderate (2) | An event for every write, and `DelegationUsed` now comes only from the canonical manager; nothing yet shows members every queued Timelock operation (R-8), and no monitoring plan is written |
| Authentication / access controls | Satisfactory (3) | Upgrades through the Timelock only, the Safe as pauser, the canonical manager as the only caller, each refusal fuzzed; the owner is still one wallet |
| Complexity management | Satisfactory (3) | 775 lines, one check per private function, five parents whose state, where they have any, sits in their own namespaces |
| Decentralization | Moderate (2) | An upgrade needs 2 of 3 Safe signers and 7 days, inside which members can revoke; one wallet, the owner, changes the admin list at any time, which opens or shifts windows and moves no TRUST. Since spec ADRs 0131-0133: one signature of three, a delay of 0 at the launch, and the Safe keeps the admin list |
| Documentation | Satisfactory (3) | ADRs 0110-0124, NatSpec on every external function and event, this record; F-2 is one stale rule, and no `contracts/README` gives the build and the fork setup |
| Transaction ordering risks | Satisfactory (3) | As on 2026-12-06: the first use among a delegate and its sub-delegates is the only race, and schedules are read live |
| Low-level manipulation | Satisfactory (3) | Strong (4) on 2026-12-06: one `memory-safe` assembly line now sets the ERC-7201 slot, OpenZeppelin's idiom, and the layout test reads every member at its slot |
| Testing and verification | Moderate (2) | Satisfactory (3) on 2026-12-06 with the same gap: 325 tests, 100% coverage, 8 invariants and 100 fork tests, and no CI job runs any of them (U-5) |

The average is 2.7 of 4; a CI job for the suites (U-5) lifts testing to Satisfactory.

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| F-1 | Low | `script/DeployQuestVoteEnforcer.s.sol:182-190` (`_checkSafe`) | A Safe v1.4.1 runs any call an enabled module sends through `execTransactionFromModule`, with no signature. A Safe created on 1155 with a module, enabled by the `to` and `data` of its `setup` or later, passes `_checkSafe`, which reads `getThreshold()` only. The log shows its threshold and signers and omits its modules. The module's holder then pauses every vote at once, and schedules and executes upgrades, which still wait 7 days: one party in control, which ADR 0119's guard exists to refuse | On 1155, `_checkSafe` also calls `getModulesPaginated(address(0x1), 1)`, refuses a non-empty page and logs it; or step 3 of "Deployment" reads it before the proxy is announced. Same class as R-1. Whether the three signers are three independent people is the user's check (ADR 0124): no read on chain shows it. Fixed in `a64673cd` (spec ADR 0131): no module, and the owners are the three named signers. The DAO's Safe is a Safe 1.3.0, whose modules work the same |
| F-2 | Low | `src/QuestVoteEnforcer.sol:120-121` and `:125-126`, `storage-layout/check.sh:7-8`, ADR 0114 (line 27), ADR 0118 (line 30), step 2 of "Upgrade procedure" above | The append-only rule says a later version adds members "after `used`", and `delegationManager` now follows `used`, at slot 11. A version that inserts its member between the two moves `delegationManager` to slot 12, which holds zero, so every vote through the enforcer reverts `NotDelegationManager` until a second upgrade, 7 days later. `check.sh` and `test_Layout_DelegationManagerIsAppendedAtOffset11` catch the move, and no CI job runs them (U-5). The NatSpec ships in the verified source, so fixing it after the deployment takes an upgrade | Write "after the last member, `delegationManager` since ADR 0122" in those places before the mainnet deployment; ADRs 0114 and 0118 are still Proposed, so they can change. Fixed in `dd007b0f`: each place says "after the last one" |
| F-3 | Info | `packages/core/scripts/setup-mainnet.ts:395-414`, `packages/core/src/delegation/delegation.fork.test.ts:484-498` | Both still deploy the enforcer with the old constructor's arguments `(config, owner, admins)`, from a `Config` without `delegationManager`. viem 2.58.10's `encodeDeployData` throws `AbiConstructorParamsNotFoundError`, since the implementation's constructor takes none, so `setup-mainnet.ts --with-enforcer` stops at its step 2 and the fork test fails in its setup. Neither would deploy the proxy or the Timelock (ADR 0119's consequence) | Deploy only with `script/DeployQuestVoteEnforcer.s.sol`, and port or remove the enforcer step of both. After the rehearsal, `packages/core/deployments/13579.json` records the proxy, the implementation, the Timelock, the pauser, `DAO_ID` and the DelegationManager |
| F-4 | Info | `packages/core/src/delegation/delegation-window.ts:128-142` | Still the case at `e7ede859`, as "Decided after PR #83" records: the app takes each date's first valid witness on its own. Once two listed admins hold dates of one quest on the default curve, it can pair them, and the vote reverts `ScheduleAdminsDiffer`. It fails closed; the 13579 manifest lists two admins today | Take both witnesses from one admin before the rehearsal, or keep each rehearsal quest's dates with one admin |
| F-5 | Info | `test/QuestVoteEnforcer.t.sol:753-764` (`test_OwnershipTransfersInTwoSteps`, the happy path only) | No test asserts the inherited refusals of `transferOwnership` by anyone but the owner and of `acceptOwnership` by anyone but the pending owner. Both are OpenZeppelin 5.0.2's, unmodified, and they guard the role that keeps the admin list | Two unit tests asserting `OwnableUnauthorizedAccount(caller)`, so a later version that overrides either function cannot drop the check unseen |

Open from earlier passes, unchanged at `e7ede859`: U-5 (Low: `.github/workflows/ci.yml` runs no
`forge`, no `check.sh` and no Slither), R-8 (the app's view of every queued Timelock operation),
R-11 (ADRs 0113-0119 still Proposed) and R-12 (the app's copy for a DAO-level delegation).

### Verdict

**PASS.** This pass covers the code of ADRs 0121 and 0122, which the verdict above left without a
`contract-reviewer` pass, and nothing it found blocks the testnet rehearsal. Before the mainnet
deployment, a change fixes F-1 and F-2 or the user accepts them in writing. F-2 sits in the
contract's NatSpec, so a later fix takes an upgrade, and F-1 is one more read in the script or in
the read-back. Re-reviewing a comment-only fix of F-2 takes `forge build`, `check.sh` and the
diff. Mainnet still needs ADR 0124's Safe, the final DAO term id, the user's acceptance of ADRs
0113-0119 and the user's confirmation.

## Own votes on the default curve, no owner path, the manager link bounded by the framework (2026-12-22, spec ADRs 0128-0130)

**Scope:** `src/QuestVoteEnforcer.sol` (`beforeHook`, `_validateCurves` and their NatSpec), the
unit, invariant and fork suites, `test/mocks/PermissiveEnforcerMock.sol`
**Commits:** `b8209af5` (ADR 0129), `1190023c` (ADR 0128) and `45fff16c` (ADR 0130) on
`feat/enforcer-v2`, measured against `0918330a`, which adds the three ADRs
**Toolchain:** forge 1.7.1, solc 0.8.23, Slither 0.11.5

The user accepted the three ADRs on 2026-12-22, after the Trail of Bits pass of that day and its
findings M-1, M-2 and I-2. Every vote through the enforcer now deposits for the wallet on the
vault's default curve, and a vote is one of two kinds:

- The own vote: the delegation manager that a manager link names redeems that link (ADR 0033).
  It now meets the curve check (ADR 0128), and it still has no window, no cap and no use flag.
- The delegated vote: every other redemption, the owner's wallet included (ADR 0129). It meets
  the cap, the curve, one admin's schedule and the window, and a link other than a manager link
  is used once per quest.

The owner's path, which skipped the curve, the cap, the window and the flag and let the wallet
redeem, is gone. The manager link also carries three of the framework's caveats after
`QuestVoteEnforcer` (ADR 0130), which bound every vote whatever version of the enforcer runs. They
need no contract code, and the fork suites build the link with them. No error, selector, event or
storage member changed, and `storage-layout/check.sh` passes against the committed baselines.

`beforeHook` (`src/QuestVoteEnforcer.sol:537-578`) checks, in this order:

1. The pause, the caller, the mode, a live delegate link, and the execution: the MultiVault as
   target, a vote method, the wallet as receiver, 1 to 32 terms, one entry per term.
2. A manager link's delegator is the wallet's voting account.
3. Every vote deposits: `redeem` and `redeemBatch` revert `DelegateCannotRedeem` whoever redeems.
4. A delegated vote stays under its cap, and every vote is on the default curve, read live.
5. The entries and the domain. The own vote stops here.
6. The schedule and the window; then, on a link other than a manager link, the use flag and
   `DelegationUsed`.

### Threat model checklist (security.md), for this change

**Reentrancy: clean.** No external call is new: the own vote now reads `getBondingCurveConfig`,
a `STATICCALL` that delegated votes already made. The use flag is still the only write, after
every read. Every execution the enforcer accepts is a deposit, which pays the wallet nothing, and
the three stock enforcers' hooks are `pure`.

**Access control: clean.** The own vote needs a 128-byte link from `votingAccountOf(terms.wallet)`
and `terms.manager` as the redeemer. Every other redeemer meets the delegated checks, the wallet
included. `testFuzz_Wallet_HasTheOutcomeOfADelegate` runs one execution under two delegations
with the same terms, one redeemed by the wallet and one by a delegate, at times around the window
and for values up to twice the cap: both get the same outcome and the same revert data. A wallet
that signed a manager link naming itself as the manager would cast own votes from its voting
account, for itself, on the default curve and inside the domain, which it can already do from the
wallet directly. The app builds the link with `delegate == terms.manager`, the wallet's
delegation manager (L-1 of the manager-link pass).

**Integer arithmetic: clean.** Nothing new.

**Input validation: clean.** Every vote is a deposit (`DelegateCannotRedeem(redeemer, wallet)`)
on the vault's live default curve (`CurveNotDefault(curveId, defaultCurveId)`,
`CurveCountMismatch(curves, terms)`), for the wallet, on entries of the quest, inside the domain.
A delegated vote also stays under its cap and inside one admin's window. The own vote's and the
delegated vote's `DelegateCannotRedeem` sites are now one, so the contract raises its 35 errors
from 39 sites, each pinned by a test that asserts its selector.

**Front-running / MEV: one path closed.** In the Trail of Bits pass (M-1), a stolen signer of the
delegation account deposited the owner's budget on a progressive curve after an accomplice bought
the same term, and the accomplice sold into the raised price: 1 TRUST in, 2.635 out of a 5 TRUST
budget. On the fork the same own vote on curve 2 now reverts `CurveNotDefault(2, 1)`, and the
voting account's balance and the wallet's curve-2 shares stay as they were
(`test_Fork_RevertWhen_OwnVoteIsOnAnotherCurve`). Curve 2 is the "Offset Progressive Curve" of the
13579 registry, whose `count()` is 3 (read on 2026-12-22). A stolen signer can still deposit the
owner's budget for the owner on the default curve within the link's domain: the Low of the
manager-link pass, bounded by the budget.

**Signature replay: unchanged.** The three caveats change the manager link's hash, and with it
every delegate link that names it (ADR 0039). Members sign new manager links for v2 anyway, since
the enforcer's address is in their terms.

**Oracles / external data: unchanged.** The own vote reads the default curve live, as a delegated
vote does, so a governance change of the default curve moves own votes too
(`test_OwnVote_FollowsALiveDefaultCurveChange`).

**DoS via unbounded loops: unchanged.** `_validateCurves` now also runs on own votes, over at
most 32 term ids.

**Upgradeability: the worst case narrows**, as the next section shows. The storage layout and the
upgrade path are unchanged.

**Events: unchanged.** `DelegationUsed` keeps its fields, and its `redeemer` is now the owner's
wallet when the wallet redeems a delegation
(`test_Fork_Wallet_VotesInTheWindowAndUsesTheDelegation`). The own vote still writes and emits
nothing. No silent write.

### What a hostile version can still do (ADR 0130)

Every chain ends at a manager link, and the framework runs every caveat of every link on the
execution, so a manager link that carries the four caveats bounds every vote through it. The
three stock enforcers are not behind the proxy, and no upgrade changes them. On 2026-12-22 their
code hashes were the same on 13579 and 1155, and the DM fork suite's `setUp` asserts them on the
fork.

The fork suite upgrades the proxy to `test/mocks/PermissiveEnforcerMock.sol`, whose every hook
passes, then replays M-2 with a delegation from Max to Saulo signed before the upgrade
(`test_Fork_APermissiveVersionCanOnlyDepositForTheOwner`). Saulo approves Max's voting account on
the vault first, so the vault alone would take a deposit in his name:

| Execution that Saulo's delegation manager redeems | Refused by |
| --- | --- |
| The voting account's whole balance sent to Saulo's wallet | `AllowedTargetsEnforcer:target-address-not-allowed` |
| `transferOwnership(saulo)` on the voting account itself | `AllowedTargetsEnforcer:target-address-not-allowed` |
| `redeem` of Max's shares | `AllowedMethodsEnforcer:method-not-allowed` |
| `deposit` or `depositBatch` for Saulo's wallet | `AllowedCalldataEnforcer:invalid-calldata` |
| `deposit` for Max's wallet | nothing: it lands |

After the refusals the voting account keeps its balance and its owner. The control,
`test_Fork_APermissiveVersionDrainsALinkWithoutTheCaveats`, runs the same version under a manager
link that carries the enforcer alone, and the whole balance goes to Saulo's wallet.

Such a version still lets any redeemer of a chain under a live manager link deposit the voting
account's whole balance for the owner, on any term and curve, at any time and as often as the
balance allows. The positions are the wallet's, which can withdraw them, and the loss is the
vault's fees, the price rise a progressive curve hands to an earlier buyer, and the misplaced
votes. `AllowedCalldataEnforcer` pins only the receiver, since `depositBatch` keeps its term ids
and curve ids in arrays that no fixed offset reaches (ADR 0130). Watching the Timelock for 7 days
stays the members' defense against such a version; since spec ADR 0132, those days exist only
once the Safe raises the delay.

The caveats bound only the chains whose manager link carries them. On this branch
`buildManagerLink` (`packages/core/src/delegation/manager-link.ts`) still builds a manager link
with the enforcer alone, `signManagerLink` and `delegateLinkOf` refuse any other, and `linkOwner`
(`packages/core/src/delegation/chain-verification.ts`) accepts only `[QuestVoteEnforcer]` or
`[QuestVoteEnforcer, TimestampEnforcer]`. The control test above therefore describes a manager
link as the app builds it today (see "Open points").

### The invariant campaign

The handler gains an `ownVote` action: the wallet's delegation manager redeems the manager link on
either quest, for up to ten caps, a deposit or a redemption, on the default curve or another, at
any time. Its `delegated` action now draws the wallet among the redeemers, and another curve on
one call in eight. Ten invariants hold over 128 runs of 256 calls, with no revert:

| Invariant | Rule |
| --- | --- |
| `invariant_NoRedemption` (was `NoDelegatedRedemption`) | No redemption is accepted, whoever redeems (ADRs 0033, 0129) |
| `invariant_NoVoteOffTheDefaultCurve` (new) | No vote is accepted on another curve (ADR 0128) |
| `invariant_AnOwnVoteFollowsItsRules` (new) | An own vote is accepted exactly when the enforcer is unpaused and the execution deposits on the default curve |
| `invariant_AnOwnVoteNeverSetsAFlag` (was `OwnerNeverSetsAFlag`) | An own vote sets no use flag (ADR 0033) |
| The other six | As before: one use per delegation and quest; no delegated vote outside the window, above the cap or on an unlisted admin's schedule; no vote while paused; no flag cleared |

`afterInvariant` checks that every run accepted delegated votes and own votes. The handler counts
each own vote whose outcome differs from its rules, and an invariant asserts that the count is
zero. It counts because Foundry treats a failed assertion inside a handler as one more revert
while `fail_on_revert` is off, and the run still passes. A throwaway probe on forge 1.7.1 showed
it: a handler whose every call fails its assertion gives "reverts: 10" over 10 calls and a passing
invariant. The old handler's `assertTrue(accepted, "owner refused")` could therefore never fail a
run (Info, fixed by the count).

I-2 of the manager-link pass is partly met: the campaign casts own votes through a 128-byte link
and checks they set no flag. A manager link redeemed by anyone but its manager is still pinned by
unit tests only (`test_ManagerLink_DelegatedVotePassesTwiceOnAQuestWithNoFlagNorEvent`,
`test_RevertWhen_WalletRedeemsTheManagerLinkBeforeTheWindow`).

### Tests

| Suite | Tests | Against `0918330a` |
| --- | --- | --- |
| `test/QuestVoteEnforcer.t.sol` | 197 (fuzz at 512 runs) | 184 before: 9 removed, 22 added |
| `test/QuestVoteEnforcer.upgrade.t.sol` | 23 | unchanged |
| `test/QuestVoteEnforcer.layout.t.sol` | 8 | unchanged |
| `test/QuestVoteEnforcer.invariant.t.sol` | 10 invariants + 2 unit | 8 invariants before |
| `test/fork/QuestVoteEnforcer.fork.t.sol` | 48 | 47 before: 3 owner tests replaced by 4 |
| `test/fork/DeployQuestVoteEnforcer.fork.t.sol` | 24 | unchanged |
| `test/fork/DelegationManager.fork.t.sol` | 33 | 29 before: 4 added |

The unit tests follow the decisions:

- ADR 0129. The wallet as redeemer votes inside the window and uses the delegation
  (`test_Wallet_VotesInTheWindowAndUsesTheDelegation`). It is refused a second vote on the quest,
  a vote after a delegate used the delegation, a vote outside the window, a vote with no schedule,
  witnesses from two admins, a deposit above the cap or on another curve, and `redeem` and
  `redeemBatch` (`DelegateCannotRedeem(wallet, wallet)`). A manager link that the wallet redeems
  is delegated as well (`test_RevertWhen_WalletRedeemsTheManagerLinkBeforeTheWindow`).
- ADR 0128. An own vote on another curve reverts `CurveNotDefault`, once and fuzzed over every
  other curve id. A batch of two on the default curve passes, a batch with one other curve
  reverts, and so does one with fewer curves than terms (`CurveCountMismatch(1, 2)`). After the
  vault's default moves to curve 2, curve 1 reverts and curve 2 passes.
- The tests of checks 1 to 3 that ran through the owner's path now run through a delegate in the
  window (`test_Delegate_BatchOf32TermsPasses`, `test_Delegate_CounterTriplePasses`, the domain
  and outside-the-quest refusals) or through the manager link
  (`test_OwnVote_DomainEqualToTheQuestPasses`). `test_Owner_DomainEqualToTheDaoPasses` is deleted,
  since `test_OwnVote_DaoDomainPasses` and `test_Delegate_DaoDomainVotesOnceOnEachQuest` cover it.

In the enforcer fork suite, the wallet that redeems a delegation from its voting account votes
inside the window, emits `DelegationUsed` with itself as redeemer and is refused the reuse. It is
also refused after the closing, and refused `redeem` with `DelegateCannotRedeem(wallet, wallet)`
even with the vault approval set to both; from the wallet directly it then votes and withdraws.
Every manager link the DM suite builds or forges carries the four caveats, and
`test_Fork_ManagerLink_CarriesTheFrameworksThreeCaveatsInOrder` checks them byte for byte against
ADR 0130's table.

### Gas

`beforeHook` in the proxy's frame, read from `-vvvv` traces, before (`0918330a`, which matches the
"Now" column of "The upgradeable enforcer and the DAO level") and now (`45fff16c`):

| Path | Before | Now |
| --- | --- | --- |
| Unit, own vote through the manager link | 37,021 | 40,205 |
| Unit, own vote, DAO domain | 39,141 | 42,325 |
| Unit, own vote on a counter-triple | 37,916 | 41,100 |
| Unit, own vote, two terms on the default curve | - | 42,640 |
| Unit, own vote on another curve, refused | - | 30,271 |
| Unit, owner, one deposit | 31,686 | no owner path |
| Unit, owner, DAO domain | 32,912 | no owner path |
| Unit, the wallet's vote, delegated | - | 107,600 |
| Unit, the wallet's redemption, refused | - | 18,300 |
| Unit, delegated, first use | 107,729 | 107,600 |
| Unit, delegated with a live delegate link | 108,409 | 108,280 |
| Unit, manager-link delegated, twice | 88,851 / 43,851 | 88,722 / 43,722 |
| Unit, domain refused | 32,921 | 36,164 |
| Unit, paused | 2,131 | 2,131 |
| Unit, witnesses from two admins refused | 27,398 | 27,271 |
| Unit, another DelegationManager refused | 10,854 | 10,854 |
| Fork, the wallet's vote through a delegation (the owner's path before) | 37,984 | 132,226 |
| Fork, delegated, cold vault reads | 132,355 | 132,226 |
| Fork, relay chain (relay link + root link) | 132,341 + 76,855 | 132,212 + 76,726 |
| Fork, own vote through the manager link, twice | 44,213 / 20,713 | 50,031 / 22,531 |

The own vote's curve read costs 3,184 gas in the unit suite, and 5,818 cold or 1,818 warm on the
fork. A delegated vote costs 129 less without the comparison with the wallet. The domain refusal
now runs as a delegated vote, which reads the curve before the domain.

Whole fork tests, before and now: a delegated vote 516,222 → 516,071, a relay chain 684,804 →
684,546, and three voices in one call 1,207,416 → 1,269,271 (+5.1%), since the delegate's own
voice there now runs as a delegated vote, with its window, schedule reads and flag. Against
`1190023c`, ADR 0130 moves Z's eight relayed voices in one user operation, as the Brief test
measures them around the operation, from 5,037,468 to 5,633,986 (+11.8%). It moves the DM suite's
linked delegation from 1,612,663 to 1,960,875 (+21.6%), a whole test that also counts the suite's
own storage of the longer links in `managerLinkOf`.

The `redeemDelegations` frame of an own vote gives the on-chain cost of the three caveats, against
`1190023c`: 352,482 → 420,667 for the first redemption of a transaction (+68,185) and 162,812 →
223,497 for a later one (+60,685). Of the 60,685, the twelve hook calls spend 21,456 in their own
frames: 3,197, 4,140 and 3,289 in the targets', methods' and calldata enforcers' `beforeHook`, and
1,152, 1,218 and 1,240 in each one's `beforeAllHook`, `afterHook` and `afterAllHook`. The other
39,229 are spent in the DelegationManager's own frame, where it encodes those calls and decodes
and hashes the longer delegation. The first redemption also pays 7,500 for the three enforcers'
cold accounts.

Deployment (`forge test --gas-report`, unit suites): the implementation costs 3,405,019 gas for
15,635 bytes of init code (3,427,081 and 15,737 before), and `forge build --sizes` gives 15,379
bytes of runtime code (15,481 before), 9,197 under the EIP-170 limit. `initialize`, `setAdmin`,
`pause`, `unpause` and `upgradeToAndCall` cost what the final reviewer pass recorded.

### Runs

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 113 files, no compiler or forge-lint warning |
| `forge test` | 240 pass, 0 fail; the 3 fork suites skip without an RPC |
| The fork suites, one file at a time, against a local `anvil --fork-url https://testnet.rpc.intuition.systems/http` (block 10,250,968) | `QuestVoteEnforcer.fork.t.sol` 48, `DeployQuestVoteEnforcer.fork.t.sol` 24, `DelegationManager.fork.t.sol` 33: 105 pass, 0 fail |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100% lines (196/196), statements (252/252), branches (49/49), functions (38/38) |
| `storage-layout/check.sh` | Both baselines match, exit 0 |
| `slither . --foundry-compile-all --filter-paths "dependencies\|test\|script"` | 39 results, no high: `uninitialized-local` 1 (`receiver_`; the `defaultCurveId_` result is gone), `unused-return` 2, `calls-loop` 2, `timestamp` 1, `assembly` 1, `naming-convention` 32, triaged as before |
| `slither-check-upgradeability . QuestVoteEnforcer --proxy-name ERC1967Proxy --foundry-compile-all` | 12 detectors, 1 informational result, as before |
| The same, with `--new-contract-name QuestVoteEnforcerV2Mock` | 26 detectors, 2 informational results, as before |

### Open points

- The app side of ADR 0130, outside `contracts/`: the core builds, signs and verifies manager
  links with the enforcer alone ("What a hostile version can still do"), and the ADR also names
  the publisher (`apps/web/src/delegation/publisher.server.ts`). They must build and accept the
  four caveats, in ADR 0130's order and with its terms, before members sign v2 manager links.
  `packages/core/src/delegation/revert-messages.ts` has no sentence for
  `AllowedCalldataEnforcer:invalid-calldata`.
- No `contract-reviewer` pass has covered this change yet.
- This change touches none of the findings that earlier passes left open: U-5, R-8, R-11, R-12,
  and F-1 to F-5.

## The launch settings, `is subdomain of` and the Trail of Bits proofs (2026-12-22, spec ADRs 0131-0137)

**Scope:** `src/QuestVoteEnforcer.sol` (`Config`, the namespaced struct, `initialize`,
`SUBDOMAIN_OF_ID`, `_validateDomain` and their NatSpec), `script/DeployQuestVoteEnforcer.s.sol`,
`script/RaiseUpgradeDelay.s.sol`, `storage-layout/`, the unit, upgrade, layout and fork suites, and
the new `test/QuestVoteEnforcer.faults.t.sol` and `test/fork/MultiVault.fork.t.sol` with their mocks
**Commits:** `dd007b0f` (ADR 0134), `9d9a66ff` (ADR 0132), `a64673cd` (ADRs 0131, 0133),
`bc0ec0e5`, `1b67b498` and `db0593a9` (ADR 0135), and `7cb78bcc` (NatSpec only) on
`feat/enforcer-v2`, measured against `fbb9bc43`
**Toolchain:** forge 1.7.1, solc 0.8.23, Slither 0.11.5

The enforcer gains one setting, and with it one change in what it accepts: a quest is one of the
quests when `(quest, is subdomain of, collection)` exists (ADR 0134), where the check read
`(quest, best of, collection)`, which a proposal no admin has scheduled also has. The user and
Jeremie set the launch at their meeting of 2026-12-22 (ADRs 0131-0134), and the user accepted ADRs
0135-0137 the same day. Besides ADR 0134, three of them reach this branch:

- The DAO's Safe keeps the admin list (ADR 0133), besides the pause and the Timelock's three roles.
- The Timelock's delay starts at 0, and the Safe raises it to 7 days with two transactions that a
  new script prints (ADR 0132).
- On 1155 the deploy script requires the Safe's signers to be exactly the three named, at any
  threshold, and no module (ADR 0131), where it required a threshold of 2.

ADR 0135 turns the Trail of Bits passes of the day into tests: a fault campaign, a fork suite of
what the MultiVault decides for the enforcer, and one skipped proof per open finding.
`audits/2026-12-22.md` owns the findings and where each one stands. ADRs 0136 (the ids pinned in the
deploy script) and 0137 (one launch wallet in an encrypted keystore) are decided and not built: see
"Open points".

### What changed

**`is subdomain of` (ADR 0134).** `Config` and the namespaced struct gain `subdomainOfId`, appended
after `delegationManager` at slot 12: the struct grows from 384 to 416 bytes, no member moves, and
both baselines in `storage-layout/` carry it. `initialize` refuses a zero id with `ZeroTermId`
(`test_RevertWhen_InitializeSubdomainOfIsZero`), and `SUBDOMAIN_OF_ID()` returns it.
`_validateDomain` computes `calculateTripleId(quest, subdomainOfId, collection)` where it used
`bestOfId`, and still reverts `QuestNotInCollection(quest)`, whose selector is unchanged. The entry
check keeps `best of`: a term that links the entry to the quest by `is subdomain of` is refused
`NotAQuestEntry` (`test_RevertWhen_TermLinksTheEntryBySubdomainOf`). A proposal, `(quest, best of,
collection)` alone, is refused to an own vote (`test_RevertWhen_OwnVoteIsOnAProposal`) and to a
delegated vote, even inside an admin's window; the same delegated vote passes once the subdomain
triple exists (`test_Delegate_AProposalVotesOnlyOnceItIsASubdomainOfTheQuests`, and its fork twin
`test_Fork_AProposalVotesOnlyOnceItIsASubdomainOfTheQuests`). The fork suites create their own `is
subdomain of` fixture atom until the graph script creates the real one. The deploy script reads
`SUBDOMAIN_OF_TERM_ID` and refuses an id that is not an atom
(`test_RevertWhen_SubdomainOfIsNotAnAtom`).

**The delay starts at 0 (ADR 0132).** `UPGRADE_DELAY` is 0, so an upgrade lands in the block the
Safe schedules it (`test_Launch_AnUpgradeLandsAsSoonAsTheSafeSchedulesIt`).
`script/RaiseUpgradeDelay.s.sol` reads `TIMELOCK_ADDRESS` and prints, without sending, the Safe's
two transactions: `schedule` of `updateDelay(7 days)` on the Timelock itself with its current delay,
then `execute`, with the operation id the Timelock records. It refuses a Timelock that already waits
7 days or more (`DelayAlreadyRaised`). The upgrade suite sends the two printed transactions back to
back: the delay becomes 7 days, an upgrade scheduled with less is refused
`TimelockInsufficientDelay`, and one scheduled with 7 days executes only once they have passed
(`test_Launch_TheSafeRaisesTheDelayToSevenDaysThenAnUpgradeWaits`).

**The Safe keeps the admin list (ADR 0133), and its signers are checked on 1155 (ADR 0131).** The
script passes the Safe as `initialize`'s owner, and `ENFORCER_OWNER_ADDRESS` is gone. On 1155,
`_checkSafe` keeps its refusals of an address with no code, a wallet upgraded with EIP-7702 and code
that answers no threshold, and replaces `SafeThresholdTooLow` with two:

- `SafeSignersDiffer(safe, expected, signers)` when the Safe's owners are not exactly
  `SAFE_SIGNER_ADDRESSES`, in any order. Another, an extra or a repeated address is refused, and
  so is an empty list (`test_RevertWhen_TheSafeHasAnotherSignerOnMainnet`,
  `…HasAFourthSignerOnMainnet`, `…TheEnvironmentListsASignerTwiceOnMainnet`,
  `…NoSignerIsGivenOnMainnet`).
- `SafeHasModule(safe, module)` when the first page of `getModulesPaginated` is not empty: a module
  executes through the Safe with no signature (L-1 of pass 3, F-1 of pass 2,
  `test_RevertWhen_TheSafeHasAModuleOnMainnet`).

A Safe at 1 of 3 and one at 2 of 3 both deploy (`test_Deploy_OnMainnetWithTheDaosOneOfThreeSafe`,
`…WithATwoOfThreeSafe`). The script then logs the Safe's threshold, signers, singleton, guard and
fallback handler, read from its storage, for the signers to compare with ADR 0131, which records
the DAO's Safe `0x73AA…9658` as read on 2026-12-22. On testnet, which has no Safe,
`SAFE_SIGNER_ADDRESSES` may stay unset (`test_Deploy_OnTestnetReadsNoSigner`).

No error selector, event or role of the enforcer changed. The contract now has 39 functions in its
coverage report, one more than before: `SUBDOMAIN_OF_ID`.

### Threat model checklist (security.md), for this change

**Reentrancy: clean.** No external call is new: `_validateDomain` makes the same two view calls to
the MultiVault with another predicate id, and the use flag stays the only write, after every read.
`RaiseUpgradeDelay` sends nothing, and the deploy script's new reads of the Safe run before its
first broadcast.

**Access control: the owner is now the Safe.** `setAdmin` and the two-step ownership transfer need a
Safe transaction, where they needed one wallet's signature (pass 1's "Owner", fixed). At 1 of 3
(ADR 0131), one signer's key still holds each of the Safe's powers: the pause, the admin list and,
while the delay is 0, an upgrade in one block. `_authorizeUpgrade` passes for the Timelock only, as
before. The Timelock changes its delay only through itself: the Safe cannot set it directly
(`test_RevertWhen_TheSafeChangesTheDelayDirectly`), and once raised, a shorter delay waits the
current one (`test_Timelock_DelayChangesOnlyAfterTheCurrentDelay`).

**Integer arithmetic: clean.** Nothing new.

**Input validation: one gap stays open.** The new id is checked non-zero by the contract and an atom
by the script, as the others are. On 1155 the script still takes the collection, the DAO and the
predicates from the environment, so a wrong `COLLECTION_TERM_ID` deploys an enforcer for other
quests (L-2, open until ADR 0136 pins them;
`test_OpenFinding_L2_RefusesAnotherCollectionOnMainnet` is skipped until then). The offsets are
still not range-checked in `initialize` (pass 1's "Offsets"); the script passes constants.

**Front-running / MEV: unchanged in kind.** Anyone can create `(quest, is subdomain of,
collection)`, as anyone could create `(quest, best of, collection)`, so anyone can make a proposal
one of the quests. That gives an own vote on it, which is the owner's choice inside its own domain,
and no delegated vote: a delegated vote still needs one listed admin's shares on both dates and the
window, which only an admin opens. ADR 0134 has the app create the triple when an admin schedules
a quest. L-3 is unchanged: an admin holding two schedules of one quest opens the gap between them to
delegates (`test_Fork_OpenFinding_L3_NoDelegatedVoteBetweenTwoSchedulesOfOneAdmin`, skipped).

**Signature replay: unchanged.** No term names the predicate, so no signed delegation changes.

**Oracles / external data: unchanged.** The subdomain triple is read for its existence, as `best of`
was; no shares on it are read. The admins' positions on the schedule triples remain the only
authority.

**DoS via unbounded loops: unchanged.** The script's signer comparison runs over the Safe's owners
and the environment's list, which it compares only at equal lengths.

**Upgradeability: one member appended; the worst case is a fast upgrade.** `subdomainOfId` follows
the append-only rule, `storage-layout/check.sh` passes, and the fault campaign upgrades to a
version that appends one more member and checks every setting and that member across calls
(`invariant_StorageSurvivesUpgrades`). A proxy initialized by an earlier version holds no
`subdomainOfId`: upgraded to this code without a reinitializer, it would read 0 and refuse every vote
with `QuestNotInCollection`, so it fails closed. The rehearsal and the launch both run the deploy
script, which creates a new proxy (ADR 0136). While the delay is 0, a stolen signer key upgrades at once and members get no notice. ADR 0130's
three caveats bound that version: no TRUST leaves a voting account, and every deposit lands on its
owner's wallet ("What a hostile version can still do"). Nothing watches the Timelock yet.

**Events: unchanged.** `initialize` writes `subdomainOfId` with the other settings, under
OpenZeppelin's `Initialized`. No new state-changing function.

### The proofs as tests (ADR 0135)

**The fault campaign** (`test/QuestVoteEnforcer.faults.t.sol`) adapts the campaign that pass 1
wrote after the existing one missed 7 of the 9 bugs it injected. Each call builds one vote: a delegation, a
linked delegation or a manager link, on the DAO, the quests or one quest, FOR or AGAINST, under one
of two admins' schedules, redeemed by the wallet, its delegation manager, a delegate or a
sub-delegate, with at most one of twelve faults. The handler predicts the outcome from the rules,
and ghost counters record every accepted vote that broke one. Other actions warp, list and delist an
admin, disable a delegate link, move the default curve, pause and unpause, and upgrade the proxy, once to
`test/mocks/QuestVoteEnforcerV3Mock.sol`, which appends a member at slot 13, and then to new copies
of the same code. Eight invariants hold over 128 runs of 256 calls:

| Invariant | Rule |
| --- | --- |
| `invariant_EveryVoteIsOnAnEntryOfOneOfTheQuestsInItsDomain` | No accepted vote is outside its domain, on a proposal, for another receiver, or on a term that is not an entry of its quest (ADRs 0005, 0031, 0134) |
| `invariant_EveryVoteDepositsOnTheDefaultCurve` | No redemption and no other curve, whoever redeems (ADRs 0128, 0129) |
| `invariant_DelegatedVotesKeepTheirLimits` | No delegated vote above its cap, on two admins' or an unlisted admin's schedule, or outside the window |
| `invariant_ADisabledDelegateLinkNeverVotes` | ADR 0039 |
| `invariant_AManagerLinkComesOnlyFromTheVotingAccount` | ADR 0033 |
| `invariant_NothingIsAcceptedWhilePaused` | ADR 0110 |
| `invariant_FlagsAreExactlyTheDelegatedUses` | The flags, read through `isUsed` and on the raw slot, are the delegated uses through a delegation, once per quest, never cleared |
| `invariant_StorageSurvivesUpgrades` | Slots 0 to 12 but the two mappings keep their values, and so does the member the V3 mock appends |

`afterInvariant` requires every run to accept delegated votes and own votes. The campaign also
passes with `FOUNDRY_INVARIANT_FAIL_ON_REVERT=true`, with no revert in any action. The campaign's
call metrics first showed a bug in the handler, not the contract: a `vm.prank` placed before
`upgradeToAndCall(address(new QuestVoteEnforcer()), "")` went to the `new`, so every same-code
upgrade reverted `NotTheTimelock` (651 reverts of `govern` in one campaign) and none ran. The handler now deploys first, and
`test_HandlerUpgradesBothWays` checks both upgrades. Four more unit tests keep the handler honest:
a clean vote passes on every path, each fault is refused with its own check's error, an own vote
passes above the cap on either schedule, and a used delegation, a disabled delegate link, a
delisted admin and the pause each refuse with their own error.

**What the MultiVault decides** (`test/fork/MultiVault.fork.t.sol`, ADR 0135). The hook reads a
vote's receiver, term ids and curve ids, and leaves the rest to the vault. Eight fork tests against
13579 pin what it does, listed in `audits/2026-12-22.md`: an exact `msg.value`, no extra curve
ids, the receiver's approval, no redemption for a deposit-only sender, no deposit of zero, and a
batch that may name one term twice.

**The open findings, skipped until fixed.** Each test asserts the fixed behavior and calls
`vm.skip(true, reason)`, so the suites pass while the reason names the finding. Run unskipped on
the fork, each one fails with "next call did not revert as expected", which proves the finding:

| Finding | Test | Fixed by |
| --- | --- | --- |
| L-2 | `test_OpenFinding_L2_RefusesAnotherCollectionOnMainnet` (`DeployQuestVoteEnforcer.fork.t.sol`) | ADR 0136, in the deploy script |
| L-3 | `test_Fork_OpenFinding_L3_NoDelegatedVoteBetweenTwoSchedulesOfOneAdmin` (`DelegationManager.fork.t.sol`) | The app, which redeems the old schedule before staking the new one; no decision yet |
| I-1 | `test_Fork_OpenFinding_I1_OneDelegatedVotePerQuestEvenWithoutTheCaveatOnTheDelegation` (`DelegationManager.fork.t.sol`) | After the launch: a flag on the manager link, no decision yet |

M-1 and M-2 were proven and fixed in the previous section, by
`test_Fork_RevertWhen_OwnVoteIsOnAnotherCurve` and the two permissive-version fork tests.

### Tests

| Suite | Tests | Against `fbb9bc43` |
| --- | --- | --- |
| `test/QuestVoteEnforcer.t.sol` | 201 (fuzz at 512 runs) | 197: 4 added (ADR 0134) |
| `test/QuestVoteEnforcer.upgrade.t.sol` | 29 | 23: 6 added (ADR 0132) |
| `test/QuestVoteEnforcer.layout.t.sol` | 9 | 8: 1 added (slot 12) |
| `test/QuestVoteEnforcer.invariant.t.sol` | 10 invariants + 2 unit | unchanged |
| `test/QuestVoteEnforcer.faults.t.sol` | 8 invariants + 5 unit | new |
| `test/fork/QuestVoteEnforcer.fork.t.sol` | 49 | 48: 1 added (ADR 0134) |
| `test/fork/DeployQuestVoteEnforcer.fork.t.sol` | 31 + 1 skipped | 24: ADRs 0131-0134, and L-2 skipped |
| `test/fork/DelegationManager.fork.t.sol` | 33 + 2 skipped | 33: L-3 and I-1 skipped |
| `test/fork/MultiVault.fork.t.sol` | 8 | new |

### Gas

Not measured again. The domain check now reads `subdomainOfId`, a slot no earlier check of the call
reads, where it read `bestOfId`, which the entry check had already read: an estimated 2,000 gas
more per vote that reaches it (a cold `SLOAD` at 2,100 against a warm one at 100, EIP-2929), own
votes included. The implementation's size changed by the new getter and setting only.

### Runs

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 118 files, no compiler or forge-lint warning |
| `forge test` | 264 pass, 0 fail; the 4 fork suites skip without an RPC |
| The fork suites, one file at a time, against a local `anvil --fork-url https://testnet.rpc.intuition.systems/http` (block 10,255,712) | `QuestVoteEnforcer.fork.t.sol` 49, `DeployQuestVoteEnforcer.fork.t.sol` 31, `DelegationManager.fork.t.sol` 33, `MultiVault.fork.t.sol` 8: 121 pass, 0 fail, 3 skipped (L-2, L-3, I-1) |
| `FOUNDRY_INVARIANT_FAIL_ON_REVERT=true forge test --match-path test/QuestVoteEnforcer.faults.t.sol` | 13 pass; no revert in 8 × 128 × 256 calls |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100% lines (200/200), statements (256/256), branches (49/49), functions (39/39); `script/RaiseUpgradeDelay.s.sol` 100%; the deploy script runs in the fork suites only |
| `storage-layout/check.sh` | Both baselines match, exit 0 |
| `slither . --foundry-compile-all --filter-paths "dependencies\|test\|script"` | 40 results, no high: `naming-convention` 33 (the one new result is `SUBDOMAIN_OF_ID`, named like the other getters of the settings), `uninitialized-local` 1, `unused-return` 2, `calls-loop` 2, `timestamp` 1, `assembly` 1, triaged as before |
| `slither-check-upgradeability . QuestVoteEnforcer --proxy-name ERC1967Proxy --foundry-compile-all` | 12 detectors, 1 informational result, as before |
| The same, with `--new-contract-name QuestVoteEnforcerV2Mock` | 26 detectors, 2 informational results, as before |
| The same, with `--new-contract-name QuestVoteEnforcerV3Mock` (new) | 26 detectors, 2 informational results, both `initialize-function`: the proxy runs `initialize` inside its deployment, and the V3 mock's `initializeV3` runs through `upgradeToAndCall` |

### Open points

- ADR 0136 is not built: the deploy script still takes every id from the environment on 1155 (L-2).
  The ids are pinned once the graph script has created them and the user has reviewed them, first
  on 13579 for the rehearsal, then on 1155.
- ADR 0137 is not built: the deploy script still reads `DEPLOYER_PRIVATE_KEY`, and the graph script
  still signs through OWS.
- `packages/core/scripts/write-enforcer-manifest.ts` (branch `feat/dao-domain-core`) still expects a
  7-day delay; it must follow ADRs 0131-0133 before it writes the 1155 manifest.
- L-3 and I-1 stay open with their skipped proofs; the offsets' range check, F-5, U-5 and R-8 are
  unchanged. Nothing watches the Timelock, the pause or the admin list yet.
- No `contract-reviewer` pass has covered this change yet.

## Reviewer pass of the assembled branch (2026-12-22, commit `ec440a1b`)

**Reviewed:** 2026-12-22
**Commit:** `ec440a1b` on `feat/enforcer-v2` (draft pull request #100); its `contracts/` tree is
that of `73299ed2`, since `ec440a1b` only adds ADR 0138
**Reviewer:** the `contract-reviewer` agent
**Scope:** `git diff 22007787..HEAD -- contracts/` (22 files, ADRs 0128-0130 and 0131-0137):
`src/QuestVoteEnforcer.sol`, read whole, `script/DeployQuestVoteEnforcer.s.sol`,
`script/RaiseUpgradeDelay.s.sol`, `storage-layout/`, the unit, upgrade, layout, invariant and fault
suites, the four fork suites and their mocks, read against ADRs 0121, 0128-0136 and 0138
**Toolchain:** forge 1.7.1, solc 0.8.23, Slither 0.11.5; OpenZeppelin 5.0.2

The pass found no critical or high issue, and nothing to change in `src/`: `beforeHook`,
`_validateDomain`, `initialize` and the namespaced struct do what ADRs 0121, 0128, 0129, 0133 and
0134 say. One medium finding is in the raise of the delay (A-1): an operation the Safe schedules
while the delay is 0 and leaves unexecuted stays executable at once after the raise, so ADR 0132's
"the delay guards itself" holds only for operations scheduled after the raise. The deployment of
2026-12-28 runs at a delay of 0, where A-1 changes nothing; it is fixed or accepted in writing
before the Safe sends the raise. Three low findings: the fault campaign does not hold a delegated
vote to its admin's shares on the default curve, so an enforcer that reads a fixed curve, or no
shares at all, passes it (A-2); L-2's skipped proof accepts any revert (A-3); on 1155 the deploy
script recognizes the Safe by what its code answers, and takes the MultiVault from the environment
(A-4). Three informational ones follow (A-5 to A-7). Every check below ran and passed, and none
changed a file of the branch: the proofs and the mutants ran on copies outside the repository.

### Runs

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 118 files, solc 0.8.23, no compiler or forge-lint warning |
| `forge test` | 264 pass, 0 fail: `QuestVoteEnforcer.t.sol` 201, `QuestVoteEnforcer.upgrade.t.sol` 29, `QuestVoteEnforcer.layout.t.sol` 9, `QuestVoteEnforcer.invariant.t.sol` 12 (10 invariants, 2 unit), `QuestVoteEnforcer.faults.t.sol` 13 (8 invariants, 5 unit); the 4 fork suites skip without an RPC |
| The fork suites, one file at a time, with `INTUITION_TESTNET_RPC=http://127.0.0.1:8545`, a local anvil fork of 13579 (block 10,255,712) | `QuestVoteEnforcer.fork.t.sol` 49, `DeployQuestVoteEnforcer.fork.t.sol` 31 and 1 skipped (L-2), `DelegationManager.fork.t.sol` 33 and 2 skipped (L-3, I-1), `MultiVault.fork.t.sol` 8: 121 pass, 0 fail, 3 skipped |
| `forge coverage --no-match-path 'test/fork/*' --report summary` | `src/QuestVoteEnforcer.sol` 100% lines (200/200), statements (256/256), branches (49/49), functions (39/39); `script/RaiseUpgradeDelay.s.sol` 100% (26/26, 27/27, 1/1, 4/4); the deploy script 0% there, since its suite is a fork suite |
| `storage-layout/check.sh` | Both baselines match, exit 0; `cast index-erc7201 intuition-box.storage.QuestVoteEnforcer` gives `STORAGE_LOCATION` |
| `slither . --foundry-compile-all --filter-paths "dependencies\|test\|script"` | 40 results from 101 detectors on 118 contracts, no high: `naming-convention` 33, `uninitialized-local` 1, `unused-return` 2, `calls-loop` 2, `timestamp` 1, `assembly` 1, triaged as in the previous sections |
| `slither-check-upgradeability . QuestVoteEnforcer --proxy-name ERC1967Proxy --foundry-compile-all` | 12 detectors, 1 informational result (`initialize-function`), exit 0 |
| The same, with `--new-contract-name QuestVoteEnforcerV2Mock` | 26 detectors, 2 informational results, exit 0 |
| The same, with `--new-contract-name QuestVoteEnforcerV3Mock` | 26 detectors, 2 informational results, both `initialize-function`, exit 0 |
| `slither . --print vars-and-auth`, on a copy | `beforeHook` is conditioned on the DelegationManager, `upgradeToAndCall` and `_authorizeUpgrade` on the Timelock, `pause` and `unpause` on the pauser. `setAdmin` and the ownership functions show no condition because OpenZeppelin's `_checkOwner` reads `_msgSender()`, which the printer does not follow; `onlyOwner` guards them |
| `forge test --gas-report --no-match-path 'test/fork/*'`, `forge build --sizes` | 264 pass; the numbers are under "Gas" |
| The three skipped proofs, unskipped on a copy, on the fork | Each fails "next call did not revert as expected" (L-2, L-3, I-1): the three findings are open, and each test fails for its own. A-3 and A-5 cover what two of them would do after a fix |
| Seven mutants of `src/`, on copies | M3 (an own vote skips the curve check), M4 (the domain reads `best of`) and M6 (the owner's path restored) fail the fault campaign. M1 (schedule shares read on curve 1), M2 (no holding check), M5 (no `ScheduleTripleNotPositive`) and M7 (every vote on the DAO domain refused) pass it; M2, M5 and M7 fail unit tests, M1 fails none (A-2) |
| The reviewer's proofs, on a copy | `ReviewerPendingOperation.t.sol`: 3 pass (A-1). `ReviewerScheduleCurve.t.sol`: 2 pass, both fail under M1 and one under M2 (A-2). The fault campaign with A-2's oracle line: 13 pass, and it fails under M1 and under M2 |

### Read against the ADRs

- **`beforeHook`** (`src/QuestVoteEnforcer.sol:554-595`). The pause, then the caller (ADRs 0110,
  0122), then the mode, the terms and the delegate link (ADR 0039), then check 1 (target, method,
  receiver, 1 to 32 terms) and the length of the arguments. A manager link must come from the
  wallet's voting account (ADR 0033), and every redeemer deposits only (ADR 0129). The own vote is a
  manager link redeemed by the manager its terms name; every other redeemer, the wallet included,
  is held to the cap (ADR 0129). The default curve, read live, binds every vote, the own vote
  included (ADR 0128). Then the entries, the domain, and for a delegated vote one admin's schedule
  on that same curve and the window (ADR 0121). The flag is set only through a delegation, never on
  a manager link (ADR 0033). As the ADRs say.
- **`_validateDomain`** (`:744-754`). `(quest, is subdomain of, collection)` must exist, then the
  domain is the quest, the collection or the DAO (ADRs 0112, 0134); both refusals keep their
  selectors. It runs before the own vote returns (A-7).
- **`initialize`** (`:327-373`). It refuses a zero address, a DelegationManager with no code, a
  zero id (the new one included), more than 16 admins, and a DAO or a collection that does not
  exist; OpenZeppelin's `__Ownable_init` refuses a zero owner. It is `initializer`, run inside the
  proxy's deployment, and the implementation's constructor disables initializers.
- **The namespaced struct** (`:134-150`). `subdomainOfId` is appended at offset 12, after
  `delegationManager`; no member moved, and both baselines and
  `test_Layout_SubdomainOfIsAppendedAtOffset12` agree.
- **The deploy script, against ADRs 0131-0133 and 0138.** On 1155 the owners are exactly the three
  signers, at any threshold, with no module (ADR 0131). The Safe is the owner, the pauser and the
  Timelock's only proposer, canceller and executor, and the Timelock has no admin (ADRs 0132,
  0133); the delay is 0 (ADR 0132). For ADR 0138: every check of `deploy` runs before the broadcast
  (`script/DeployQuestVoteEnforcer.s.sol:145-163` against `:167`), and the deploying account keeps
  no role (`:170`, `:172`). `run` still reads `DEPLOYER_PRIVATE_KEY` (`:114`), as known.
- **`RaiseUpgradeDelay`, against ADR 0132.** The two transactions are right when nothing else is
  queued: `schedule` of `updateDelay(7 days)` with the current delay, then `execute`, refused once
  the delay is 7 days. A-1 covers an operation already queued.
- **The fault campaign's oracle.** It judges each accepted vote against the rules and requires every
  run to accept own and delegated votes; it never judges a refusal. Of the rules a delegated vote
  keeps, it models all but one: the witnessed admin's shares on the default curve (A-2).
- **NatSpec and custom errors.** Every external and public function and every event of `src/` and
  of both scripts has NatSpec. No `require` with a string in `src/`, `script/`, the mocks or the
  test utilities, no `TODO` and no `console.log` in `src/`, no em or en dash in the changed
  sources. One statement is wrong: `RaiseUpgradeDelay`'s "From then on every upgrade, and every
  later change of the delay, waits the 7 days" (A-1).

### Threat model (security.md), for this diff

**Reentrancy: clean.** The hook's external calls are `view` calls, compiled as `STATICCALL`, to the
MultiVault (`getBondingCurveConfig`, `calculateTripleId`, `getCounterIdFromTripleId`,
`isTermCreated`, `getVaultType`, `calculateAtomId`, `getShares`) and to the DelegationManager
(`disabledDelegations`); the one write, the flag, follows them (`src/QuestVoteEnforcer.sol:593`).
`RaiseUpgradeDelay` sends nothing, and the deploy script reads everything before its broadcast.

**Access control: as ADRs 0131-0133 say, and one gap in the raise.** `beforeHook` answers the
canonical DelegationManager only; `setAdmin` and the two-step ownership transfer answer the Safe,
and `renounceOwnership` reverts; `pause` and `unpause` answer the pauser, the Safe;
`_authorizeUpgrade` answers the Timelock only, whose only proposer, canceller and executor is the
Safe and which has no admin. At 1 of 3, one signer key holds each of these powers (ADR 0131). An
operation queued before the raise keeps its zero delay after it (A-1).

**Integer arithmetic: clean.** No `unchecked` and no division; the window is written without
subtraction and the parser is bounded; the diff adds no arithmetic.

**Input validation: clean in the contract, two gaps in the deploy script.** `initialize` checks
every id, address and count as listed above, and the hook verifies every witness of `_args` against
the vault. On 1155 the script takes the ids (L-2, known), the Safe and the MultiVault (A-4) from the
environment. The offsets are still not range-checked in `initialize` (known).

**Front-running / MEV: unchanged.** The only order dependence is still the first use among a
delegate and its sub-delegates. Anyone can create `(quest, is subdomain of, collection)`, which
gives no delegated vote without an admin's window. A queued Timelock operation is public, and only
the Safe executes it.

**Signature replay: unchanged.** No new signed payload; ADR 0134 changes no term.

**Oracles / external data: unchanged authority, one untested rule.** The listed admins' shares on
the schedule triples, on the vault's default curve read live (ADR 0121), stay the only authority. A
compromised admin opens or shifts windows and moves no TRUST, and the Safe removes it with
`setAdmin(admin, false)`. No test fails when the shares are read on a fixed curve (A-2).

**DoS via unbounded loops: clean.** The hook's loops are bounded by `MAX_TERMS_PER_CALL` (32),
`initialize`'s by `MAX_INITIAL_ADMINS` (16); the script compares three signers with three.

**Upgradeability: clean in the code, one gap in the raise.** The storage is ERC-7201 and
append-only (`check.sh`, the layout test, both `slither-check-upgradeability` runs); the
constructor disables initializers; `initialize` runs once, inside the proxy's deployment;
`_authorizeUpgrade` and the V3 mock's `reinitializer(3)` pass for the Timelock only; a delegation
signed before an upgrade still votes after it (`invariant_StorageSurvivesUpgrades` and the upgrade
suite). A compromised Safe can do what ADRs 0130-0133 say, bounded by ADR 0130's three caveats,
which the DM fork suite checks byte for byte. A-1 adds that an operation it queued before the raise
skips the 7 days after it.

**Events: every write emits, and one ABI change is unrecorded (A-6).** `SettingsInitialized` in
`initialize`, `AdminSet` in `_setAdmin`, `DelegationUsed` after the flag, and OpenZeppelin's
`Initialized`, `OwnershipTransferStarted`, `OwnershipTransferred`, `Paused`, `Unpaused` and
`Upgraded`. `SettingsInitialized`'s topic changed with `Config`.

### Gas

`forge test --gas-report`, unit suites: the implementation's deployment costs 3,424,069 gas for
15,723 bytes of init code (3,405,019 and 15,635 at ADRs 0128-0130), and `forge build --sizes` gives
15,467 bytes of runtime code (15,379), 9,109 under the EIP-170 limit. In the implementation's frame,
`beforeHook` costs from 1,502 to 151,493 gas, median 37,100, over 150,825 calls; `initialize` at
most 364,768 (342,233 at the final reviewer pass: one more setting, a cold `SSTORE`); `setAdmin` at
most 26,683, `pause` 25,880, `unpause` 8,761; `upgradeToAndCall` at most 42,507, where the V3 mock's
`initializeV3` writes the member it appends. The Timelock's `schedule` costs at most 56,321,
`execute` 66,877, `updateDelay` 21,638.

`beforeHook` in the proxy's frame, from `-vvvv` traces, against the "Now" column of the ADRs
0128-0130 section: an own vote on the DAO domain (`test_OwnVote_DaoDomainPasses`) 42,325 → 44,281,
the wallet's delegated vote (`test_Wallet_VotesInTheWindowAndUsesTheDelegation`) 107,600 → 109,556,
a delegate's first use (`test_Delegate_VotesInTheWindowAndUsesTheDelegation`) 107,600 → 109,556.
Also: an own vote on the quest's domain 42,147, a delegated vote on a counter-triple 110,451, an own
vote on a proposal, refused, 39,562. The 1,956 gas more per vote confirms the previous section's
estimate for the cold `SLOAD` of `subdomainOfId`.

### Code maturity, against the final reviewer pass's scorecard

Decentralization falls from Moderate (2) to Weak (1) for the launch: one signer key of three
upgrades the enforcer in one transaction, with no notice (ADRs 0131, 0132), bounded by ADR 0130. It
returns to Moderate once the Safe has raised the delay, after A-1, and its threshold. Testing stays
Moderate (2): 264 unit and 121 fork tests and two campaigns, but the campaign misses one rule (A-2)
and no CI job runs any suite (U-5). The other ratings are unchanged; the average is 2.6 of 4.

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| A-1 | Medium | `script/RaiseUpgradeDelay.s.sol:7-13` (NatSpec) and `:58-78` (`transactions`); ADR 0132, lines 27-28 ("the delay guards itself"); security.md, "Upgradeability" | OpenZeppelin 5.0.2's `execute` requires only that an operation is ready (its timestamp has passed), and `updateDelay` sets the delay of operations scheduled afterwards, never of those already queued. While the delay is 0, an operation the Safe schedules is ready in the same block, and it stays ready until executed or cancelled. One left queued (a signer schedules and stops, a batch is half sent, a stolen key queues a hostile upgrade or `updateDelay(0)` and waits) still executes at once after the script's two transactions, with `getMinDelay()` reading 7 days, by one signature at 1 of 3. Members who read the delay as 7 days of notice get none. Proven on a copy (`ReviewerPendingOperation.t.sol`): a queued `upgradeToAndCall` to a permissive version lands, and a queued `updateDelay(0)` brings the delay back to 0, both right after the raise; a `cancel` first restores the notice | Before printing the raise, the script lists the Timelock's `CallScheduled` ids with no `CallExecuted` and no `Cancelled` (`vm.eth_getLogs` from the deployment block, or `cast logs`), and refuses while one is queued, or prints a `cancel(id)` for each before `schedule`, in the same Safe batch. Correct the NatSpec; record the rule in a new ADR that amends ADR 0132, and in security.md; R-8's view of the Timelock shows every ready operation never executed. Take the salt as a parameter: with the fixed zero salt, a second raise after a later lowering reverts `TimelockUnexpectedOperationState`. The deployment, at a delay of 0, does not wait for it; the raise does |
| A-2 | Low | `test/QuestVoteEnforcer.faults.t.sol:471` (`_checkThePath`), with `:255-258` (`setCurve`) and `:651` (`_date`); `test/QuestVoteEnforcer.t.sol:1624-1632` | ADR 0121 counts a schedule on the default curve only, and `_scheduleDate` reads the live default (`src/QuestVoteEnforcer.sol:791`). The campaign moves the default to curve 2 on one call in ten while every schedule is held on curve 1, so each delegated vote in that state must be refused `ScheduleNotHeld`; the oracle checks two admins, an unlisted admin, the cap and the window, not the shares. M1, which reads curve 1 whatever the default, passes both campaigns, the 201 unit tests and the 29 upgrade tests; M2, with no holding check, passes both campaigns and fails 3 unit tests; M7, which refuses every vote on the DAO domain, passes the fault campaign, which never judges a refusal. The fork suites never move 13579's default curve. A version that reads a fixed curve would ship unseen and count schedules on a curve governance retired; "The handler predicts the outcome from the rules" says more than the handler does | In `_checkThePath`, count a delegated vote whose witnessed admins do not hold both dates on `_before.defaultCurve` (one line and a helper: the patched campaign passes on this code and fails under M1 and M2 with "two admins or an unlisted one"), and add a fault "a listed admin who holds none of the dates it names". Add the unit pair: the default moved to 2, refused `ScheduleNotHeld` with the schedule on curve 1, accepted with it on curve 2 (both fail under M1). Optionally count the refusals of votes the handler predicts valid |
| A-3 | Low | `test/fork/DeployQuestVoteEnforcer.fork.t.sol:494` (`test_OpenFinding_L2_RefusesAnotherCollectionOnMainnet`) | The proof expects any revert (`vm.expectRevert()`), and the call it guards also carries the suite's fixture DAO and `is subdomain of` ids and the testnet vault, which pinned 1155 values refuse first. Unskipped today it fails for the right reason, since the deployment succeeds. Unskipped after a fix, it passes whether or not the collection is checked: on a copy whose script pins only the DAO id on 1155, it passes with the collection unchecked | Expect the fix's exact revert, its selector with `COLLECTION_TERM_ID` and the id, and give every other setting its pinned 1155 value, with `vm.mockCall` on `isAtom`, `isTermCreated` and `getVaultType` where the testnet fork lacks the term. It is the only bare `vm.expectRevert()` in `test/` |
| A-4 | Low | `script/DeployQuestVoteEnforcer.s.sol:102`, `:117`, `:163`, `:190-192`, `:214-224`; ADR 0136 ("beside the MultiVault and the DelegationManager it already names") | On 1155 the script names the DelegationManager but takes `SAFE_ADDRESS` and `MULTIVAULT_ADDRESS` from the environment, and `_checkSafe` recognizes the Safe by what its code answers (`getThreshold`, `getOwners`, `getModulesPaginated`). A typo holds no code and is refused. But anyone can deploy a Safe proxy listing the three signers on another singleton, or a contract that answers those three calls; given as `SAFE_ADDRESS` (an address-poisoning lookalike of `0x73AA...9658`, a pasted address, a changed `.env`), it passes, and its holder becomes the owner, the pauser and the Timelock's only proposer and executor, upgrading at once while the delay is 0, within ADR 0130's bounds. The singleton, guard and fallback handler that ADR 0131 records are logged after the deployment, never compared. A wrong vault fails closed (`InvalidTarget` at `src/QuestVoteEnforcer.sol:690`, and the manager link's `AllowedTargetsEnforcer`) | On 1155, pin `SAFE_ADDRESS` to `0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658` and `MULTIVAULT_ADDRESS` to `0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e` beside ADR 0136's ids, or compare the singleton (`0xfb1bffC9d739B8D520DaF37dF666da4C687191EA`), the guard (none) and the fallback handler (`0x017062a1dE2FE6b99BE3d9d37841FeD19F573804`) before the broadcast. Same class as L-2: one change closes both |
| A-5 | Info | `test/fork/DelegationManager.fork.t.sol:745-762` (`test_Fork_OpenFinding_L3_NoDelegatedVoteBetweenTwoSchedulesOfOneAdmin`); the L-3 row of "The open findings, skipped until fixed" | The proof expects the enforcer's `OutsideDelegationWindow` while the admin holds both schedules, and its NatSpec and the table name an app fix (redeem the old schedule before staking the new one), which leaves the enforcer accepting that state. Unskipped today it fails for the right reason, but no app fix makes it pass, so it stays skipped once L-3 is fixed | Decide L-3's fix by an ADR. If the app fixes it, its proof goes to the app's tests and this test pins today's acceptance as a documented property; if the enforcer does (a longest session in `_validateWindow`, for example), the test stands |
| A-6 | Info | This file, "The launch settings, `is subdomain of` and the Trail of Bits proofs", "What changed" ("No error selector, event or role of the enforcer changed") | `Config` gained `subdomainOfId`, so `SettingsInitialized`'s topic changed from `0x349f3f96f6e86ec37bf945920364848f39cfc30424cf85abce4336d1e5bbd266` to `0x9c2034bf695b017fcf94ab3e0785aaf3406e823ded12ad4e6bd5b9cbe1ab8081`, and `initialize`'s selector from `0x7c631dca` to `0xdcd2a39f`; `SUBDOMAIN_OF_ID()` is `0xc3c09bd3`. No file in `apps/` or `packages/` on this branch reads them; a manifest writer or an indexer built on the earlier ABI misses the event | `write-enforcer-manifest.ts` (`feat/dao-domain-core`) reads the new ABI, as it already must follow ADRs 0131-0133 |
| A-7 | Info | `src/QuestVoteEnforcer.sol:588-589`; ADR 0134, "Consequences" | ADR 0134 names delegated votes only ("gets no delegated vote"), and `_validateDomain` runs before the own vote returns, so an own vote through the delegation account on a quest without `(quest, is subdomain of, Intuition.box Quest)` is refused `QuestNotInCollection` too (`test_RevertWhen_OwnVoteIsOnAProposal`). The code is the stricter reading; a runbook drawn from the ADR's words would miss it | The graph script creates the claim for both mainnet quests before the first vote through the enforcer, own votes included; the next ADR on domains says so |

Open from earlier passes, unchanged at `ec440a1b`: L-2, L-3 and I-1 with their skipped proofs, the
offsets' range check, F-4, F-5, U-5 and R-8. ADR 0138 superseded ADR 0137 during this pass, and
neither is built: `run` reads `DEPLOYER_PRIVATE_KEY` and broadcasts with it
(`script/DeployQuestVoteEnforcer.s.sol:114`, `:167`), where ADR 0138 broadcasts as the sender that
`--browser` connects.

### Verdict

**PASS** for the deployment of 2026-12-28: no finding is in `src/`, and none changes the code the
deployment ships. A-1 is fixed, or accepted in writing, before the Safe sends the raise of the
delay. A-3 and A-4 belong with ADR 0136's build, which the deployment already waits for; A-2 is a
change to the tests only. Mainnet still needs ADR 0136's pinned ids, ADR 0138's build and the
user's confirmation in the session.

## Reviewer pass of the deploy script's 1155 pins (2026-12-22, commit `4b46ed21`, spec ADR 0140)

**Reviewed:** 2026-12-22
**Commit:** `4b46ed21` on `feat/enforcer-v2`, every line number below at that commit. The branch
has since moved to `9bcdebdb`; the deploy script's only change after `4b46ed21`, in `8b7bbbaf`,
makes one NatSpec line of `UPGRADE_DELAY` two, so the script's lines after 85 move down by one
**Reviewer:** the `contract-reviewer` agent
**Scope:** `git diff 33733561..4b46ed21` (11 files, ADR 0140, ADRs 0138 and 0139 amended):
`script/DeployQuestVoteEnforcer.s.sol`, read whole, `test/DeployQuestVoteEnforcer.t.sol`,
`test/fork/MainnetLaunch.fork.t.sol`, `test/fork/DeployQuestVoteEnforcer.fork.t.sol`, the deleted
`test/mocks/SafeMock.sol`, `.env.example` and `audits/2026-12-22.md`, read against ADRs 0131, 0134,
0136 and 0138-0140; `src/` is unchanged. Every run used a copy of the committed tree
(`git archive 4b46ed21 contracts`)
**Toolchain:** forge, cast and anvil 1.7.1, solc 0.8.23, forge-std 1.11.0, OpenZeppelin 5.0.2

The pins do what ADR 0140 says whenever the EVM runs with chain id 1155: the ten settings, the
Safe and the admin list are compared with the script's constants before any chain read, then the
chain is checked, then the Safe, then the account `--sender` names broadcasts. Each dropped pin,
and the pins moved after the chain reads, fail a test with the exact error. L-2, A-3 and A-4 are
closed, and A-7 is handled in ADR 0139. One low finding is new: `forge script` lets the command
line or the environment set the EVM's chain id, which the script reads to know it is on 1155,
while forge signs for the RPC's chain; a run against 1155 with `EXPECTED_CHAIN_ID` and the EVM's
chain id both set to 13579 skips the pins and the Safe check and deploys with the environment's
settings (B-1, proven on a local fork, fix prototyped). One low finding predates this commit: the
fault campaign's liveness check fails about one run in eight, by chance and not by an enforcer
defect (B-2). Five informational ones follow (B-3 to B-7). No file of the branch changed but this
one: the proofs, the mutants and the local fork ran on copies outside the repository.

### Runs

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 119 files, solc 0.8.23, no compiler or forge-lint warning |
| `forge test`, no RPC | First run: 280 pass, 1 fail, `invariant_FlagsAreExactlyTheDelegatedUses` with "no delegated vote accepted in this run" (B-2). With `cache/invariant` removed: 281 pass, 0 fail, the five fork suites skipped; `DeployQuestVoteEnforcer.t.sol` is 17 of them |
| The fault campaign, 17 runs with an empty failure cache (the first `forge test`, then the suite alone) | 2 fail, 15 pass (B-2). Seed `0xea5ef9ba56e71cb8643d42e63eab9a28255711f8241f76e2d111443880f24074` fails every time; after a failure, the cached shrunk sequence fails every later run (8 of 8) until `cache/invariant` is removed |
| That seed's failing run, replayed call by call with a log per vote, and a model of the handler's state run over the same 257 calls | 36 clean delegated attempts, all refused, each while the model has a path closed; no acceptance in a closed state (B-2) |
| `forge coverage --no-match-path 'test/fork/*' --report summary` | 281 pass; `src/QuestVoteEnforcer.sol` 100% lines (200/200), statements (256/256), branches (49/49), functions (39/39); `script/RaiseUpgradeDelay.s.sol` 100%; the deploy script 27/102 lines and 14/33 branches from the no-fork suite alone |
| `forge coverage --match-contract "DeployQuestVoteEnforcer\|MainnetLaunch"`, both RPCs set | 46 pass; the deploy script 100% lines (102/102), statements (154/154), branches (33/33), functions (9/9) |
| `MainnetLaunch.fork.t.sol`, `INTUITION_MAINNET_RPC=https://rpc.intuition.systems/http` | 11 pass at block 12,848,864, 11 pass at 12,849,610 |
| `DeployQuestVoteEnforcer.fork.t.sol`, `INTUITION_TESTNET_RPC` the public 13579 RPC | 18 pass |
| Both `test_Run_*` tests in one invocation, both RPCs set | 2 pass, three times (B-5) |
| `storage-layout/check.sh` | Both baselines match, exit 0 |
| The deploy script on a local anvil fork of 1155 (block 12,848,864), the Safe impersonated | Before the Safe's graph batch: refused `NotAnAtom("SUBDOMAIN_OF_TERM_ID", 0x8231…2eea)`. After the batch, sent as the Safe: the simulation logs the pinned settings, and `--sender 0xc634…d551 --unlocked --broadcast --slow` creates the implementation, the Timelock and the proxy from the sender at its nonces 2409 to 2411, at the addresses `cast compute-address` gives, each transaction with chain id 1155; the proxy holds the ten pinned settings and the Safe as owner, pauser and only admin, and the deployer is no admin |
| B-1 on the same fork | `EXPECTED_CHAIN_ID=13579` and `FOUNDRY_CHAIN_ID=13579`, 1155 settings in the environment and `SAFE_ADDRESS=0x…bEEF`: the log says "chain id 13579" with no pinned line, forge broadcasts for chain 1155, and the enforcer's owner, pauser and Timelock proposer are `0x…bEEF`, an app admin is listed and the Safe is not. With the prototype fix: refused `WrongChain(1155, 13579)` under `FOUNDRY_CHAIN_ID` and under `--chain 13579`, and the normal simulation completes |
| 24 mutants of the script, on a copy | Under "Do the new tests fail for the right reasons" |
| `forge test --gas-report` on the unit suites, and the broadcast's receipts | Under "Gas" |

### The pinned values, read again on 1155

Read-only calls through the public RPC at block 12,848,864 and at the latest block, and the mainnet
indexer for labels, by term id:

- `eth_chainId` is 1155. The MultiVault `0x6E35…Fe7e` holds code, an ERC-1967 proxy. The
  DelegationManager `0xdb9B…7dB3` answers `NAME` "DelegationManager" and `VERSION` "1.3.0", as on
  13579.
- The collection `0x70e9…9f6c` ("Intuition.box Quest"), `best of` `0xda00…2313`, `starts_on`
  `0x2cb1…8d5c` and `ends_on` `0xe8fc…77d6` are created atoms. The two scheduled quests,
  `0xa9330e88…dc6b` and `0x0ddf18a2…c0a1`, are atoms with `(quest, best of, collection)` created.
- `is subdomain of` `0x8231…2eea` is the vault's `calculateAtomId` of the pinned `ipfs://` URI,
  and the DAO triple `0x4fc0…c6e4` its `calculateTripleId` of `DAO` `0x5dc0…4b52`, the pinned
  `of` atom and `intuition.box` `0x2cf7…f34c`. None of the three is created yet, as ADR 0140
  expects. The five predicate files fetched from IPFS hash to their CIDs (sha256) and hold the
  graph script's names and descriptions.
- The Safe `0x73AA…9658` is a Safe 1.3.0 L2 proxy with owners `0xc634…d551`, `0xF3c0…4109` and
  `0x25d5…2BA8` in the pinned order, threshold 1, nonce 0, no module and no guard, singleton
  `0xfb1b…91EA` and fallback handler `0x0170…3804`. Neither `0x73AA…9658` nor `0x6E35…Fe7e`
  holds code on 13579, and the testnet vault `0x2Ece…AB91` holds none on 1155, so a testnet
  `.env` fails closed on 1155.

### Read against the ADRs

- **What reaches `initialize` on 1155.** Whenever `block.chainid` is 1155, `_checkMainnetSettings`
  (`script/DeployQuestVoteEnforcer.s.sol:281-300`) compares the ten fields of `Config`, the Safe
  and the admin list with the constants (`:184`), whichever caller reaches `deploy`: `run`, a
  `--sig` call or a test. `initialize` takes `(config, safe, timelock, safe, admins)` (`:210-211`),
  and the Timelock is built from constants (`:209`). On `EXPECTED_CHAIN_ID=1155`, `run` reads no
  other variable (`:137-140`); `test_Run_DeploysWithThePinnedSettingsOnly` sets every other one
  wrong and gets the pinned enforcer. The one way past the pins is an EVM chain id that is not the
  RPC's (B-1).
- **The order.** `WrongChain` (`:182`), the pins (`:184`), the vault's code, the five atoms and
  the DAO triple (`:185-196`), the DelegationManager's code (`:198-199`), the Safe (`:202`), then
  the broadcast (`:206`). A wrong setting is named for itself, and the Safe's live state is read
  last before the broadcast. Moving the pins after the chain reads fails 14 tests.
- **`--browser --sender <wallet> --broadcast --slow` on Foundry 1.7.1**, from the sources of
  forge-script 1.7.1 and foundry-wallets 0.1.0, a probe script and the local fork. `run` executes
  with `msg.sender` set to `--sender`, so `vm.startBroadcast(deployer)` records the three
  creations from that wallet. Forge connects the browser wallet before the simulation, refuses to
  broadcast if `--sender` is not the connected account ("No associated wallet for addresses"),
  gives each transaction the RPC's chain id, and the browser signer refuses another sender or
  chain than the wallet's; `--slow` sends one transaction at a time and stops when the account's
  nonce has moved. Without `--sender`, the sender is the connected account. As ADR 0138 intends.
- **What the commit removes.** No guard and no log line: the log gains "settings: pinned for 1155
  in the script" and "deployer (holds no role)". The 14 tests that left the testnet suite with
  `SafeMock` are rerun on the real Safe in `MainnetLaunch.fork.t.sol`, made moot by the pins (the
  environment's signer list, another contract as the Safe) or, for L-2's proof, replaced by an
  exact one. One property lost its only test: the signers in any order (B-4).
- **L-2: closed.** The collection is pinned (`:291`), and
  `test_RevertWhen_TheCollectionIsNotTheMainnetOne` expects `NotTheMainnetValue("COLLECTION_TERM_ID")`;
  it fails once the pin is dropped.
- **A-3: closed.** No bare `vm.expectRevert()` is left in `test/`. Each pin test expects its own
  error, and the no-fork suite shows that the other settings passed by reaching
  `NoCodeAt(0x6E35…Fe7e)`, the first chain read.
- **A-4: closed.** The Safe (`:298`) and the MultiVault (`:286`) are pinned. The Safe's singleton,
  guard and fallback handler are still logged and not compared: its address is pinned, its proxy
  code cannot change, and only its own signers can change those three, who already hold every
  power it has (ADR 0131).
- **A-7: handled in writing.** ADR 0139 now says that a quest takes own votes through the
  delegation account only once its `is subdomain of` claim exists, and that the graph script runs
  on 1155 before the deployment with the app's admins (`--admins`, in
  `packages/core/scripts/setup-enforcer-graph.ts` on `feat/dao-domain-core` at `41d2f1af`), so the
  two scheduled quests are filed. `test_Graph_CreatesThePinnedIds` checks both claims after the
  Safe's batch; no test of this commit casts an own vote on 1155. The ADR was edited in place (B-6).
- **NatSpec and errors.** `NotTheMainnetValue`, the new constants, `mainnetConfig` and
  `mainnetSafeSigners` carry NatSpec, the getters with `@return`; the script reverts with custom
  errors only; no new line passes 120 columns.

### Do the new tests fail for the right reasons

24 mutants of the script on a copy, each against the no-fork suite (17 tests); the five it misses,
also against `MainnetLaunch.fork.t.sol` (11 tests):

| Mutant | `DeployQuestVoteEnforcer.t.sol` | `MainnetLaunch.fork.t.sol` |
| --- | --- | --- |
| Each of the 12 pins dropped: the ten settings, the Safe, the admins | Killed, each by its own test, on the exact error | |
| The admins compared without the length, or by the length alone | Killed | |
| The pins after the chain reads | Killed by 14 tests | |
| The pins on every chain | Killed by `test_Deploy_PinsNothingOnAnotherChain` | |
| Each setting compared with itself | Killed by 14 tests | |
| The pinned `is subdomain of` id off by one digit; the pinned signers reordered | Killed by `test_MainnetSettings_AreTheValuesReadOn1155` | |
| `run` on 1155 reads the environment | Survives | Killed by `test_Run_DeploysWithThePinnedSettingsOnly` |
| No Safe check | Survives | Killed by 6 tests |
| The Safe checked against an empty signer list | Survives | Killed by 6 tests |
| The signers compared in order | Survives | Survives (B-4) |
| `vm.startBroadcast()` with no account | Survives | Survives; under `run` the default broadcaster is `--sender`, so it is the same |

### Threat model (security.md), for this diff

**Reentrancy: clean.** The script reads the vault, the DelegationManager and the Safe with view
calls before the broadcast, and makes three creations inside it. `src/` is unchanged.

**Access control: as ADRs 0131, 0133 and 0139 say on 1155, except under B-1.** The Safe is the
owner, the pauser, the Timelock's only proposer, canceller and executor, and the only admin, and
the deployer keeps no role (`test_Deploy_TheSafeAloneDrivesTheTimelock`). Under B-1 the
environment's `SAFE_ADDRESS` and `QUEST_ADMIN_ADDRESSES` take those places.

**Integer arithmetic: clean.** The diff adds no arithmetic.

**Input validation: every setting pinned on 1155, with one way around.** The twelve values are
compared with constants, then checked on chain; the offsets, the delay and the DelegationManager
are constants on every chain. The gate reads `block.chainid`, which the command line can set
(B-1).

**Front-running / MEV: one griefing path, which fails closed.** Anyone can create an atom labeled
`of` or `is subdomain of` before the Safe's batch is built, and the graph script would reuse it;
the batch would then create other ids than the pins, and the deployment refuse them (B-3). The
three creations carry nothing an observer could take.

**Signature replay: unchanged.** No signed payload. Forge signs each transaction for the RPC's
chain, and the browser wallet for its own.

**Oracles / external data: unchanged.** The listed admin, the Safe alone at the launch, is the
only authority on windows.

**DoS via unbounded loops: clean.** `_sameSigners` compares three signers with three; the pins
are straight-line code.

**Upgradeability: unchanged.** `storage-layout/check.sh` matches both baselines. The delay of 0 and
the Safe as the Timelock's only proposer are constants on 1155 too.

**Events: unchanged.** `src/` emits as before; the script's log gains two lines.

### Gas

`src/` is unchanged, and so is the implementation's deployment, 3,424,069 gas in the unit suites'
report. On the local fork of 1155 the broadcast used 3,424,069 gas for the implementation,
1,586,100 for the TimelockController and 490,569 for the proxy and its `initialize`, 5,500,738 in
all; forge estimated 7,150,958 with its default margin, at a gas price of 0.0134 gwei.

### Code maturity

Unchanged from the previous pass's scorecard. Testing stays Moderate (2): the 1155 path of the
script is now tested in CI and on a fork of 1155 against the real Safe, and the fault campaign is
unreliable (B-2).

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| B-1 | Low | `script/DeployQuestVoteEnforcer.s.sol:137-140` (`run`), `:182`, `:184` and `:202` (`deploy`); ADR 0140, "Decision" ("On 1155 `run()` reads `EXPECTED_CHAIN_ID` and no other variable") | `run` takes the pinned path when `EXPECTED_CHAIN_ID` is 1155, and `deploy` pins and checks the Safe when `block.chainid` is 1155. In `forge script`, `--chain`, `--chain-id` and `FOUNDRY_CHAIN_ID` (which forge also loads from `contracts/.env`), like `chain_id` in `foundry.toml`, set `block.chainid`, while forge signs every transaction for the RPC's `eth_chainId`. With `EXPECTED_CHAIN_ID=13579`, the `.env.example` default, and the EVM's chain id set to 13579, a run against 1155 passes `WrongChain`, skips the pins and `_checkSafe`, and deploys on 1155 with every setting from the environment. The chain checks still run on 1155 and only ask that the vault has code and the terms exist: a testnet `.env` fails closed, since the testnet vault has no code there, but 1155 values pass (three testnet ids are 1155 ids already), and with them any `SAFE_ADDRESS` and `QUEST_ADMIN_ADDRESSES`. On the local fork the bypass deployed an enforcer whose owner, pauser and Timelock proposer is `0x…bEEF`, with an app admin listed and the Safe not one. Only the log tells: "chain id 13579" and no "settings: pinned" line, where forge itself prints "Chain 1155" | First in `deploy`, when a fork is active (`try vm.activeFork()`), compare `block.chainid` with the RPC's chain id (`vm.rpc("eth_chainId", "[]")`) and revert `WrongChain(rpcChainId, block.chainid)` when they differ; the no-fork suite runs with no fork and skips it. Prototyped on a copy: the 17 no-fork, 11 mainnet fork and 18 testnet fork tests pass, and the bypass is refused `WrongChain(1155, 13579)` under `FOUNDRY_CHAIN_ID` and under `--chain 13579`. Pin it on the 1155 fork: `vm.chainId(13579)`, then `deploy(deployer, 13579, …)` expects that error. Until it lands, the runbook passes no `--chain` or `--chain-id`, sets no `FOUNDRY_CHAIN_ID` in the shell or `contracts/.env`, and requires "chain id 1155" and "settings: pinned for 1155 in the script" in the simulation's log before anyone signs. Same class as L-2 and A-4 |
| B-2 | Low | `test/QuestVoteEnforcer.faults.t.sol:708-711` (`afterInvariant`), with `:232-237` (`warp`), `:240-246` (`setAdminListed`), `:250-253` (`disableLink`), `:256-258` (`setCurve`) and `:263-270` (`govern`); `foundry.toml:27-28`. Predates this commit | `afterInvariant` asks every run of 256 calls to accept a delegated vote, but the handler's own actions can keep every delegated path closed for a whole run. The seed above fails: replayed with a log per vote, its run moved the default curve to 2 for calls 2 to 24, disabled link 0 at call 36 and link 1 at call 56 for good, and paused five times over 78 of its 257 calls; its 36 clean delegated attempts were all refused, 16 `EnforcedPause`, 9 `DelegateLinkDisabled`, 5 `ScheduleNotHeld`, 3 `NotAnAdmin`, 3 `OutsideDelegationWindow`. A model of the handler's state over the same calls finds each refusal justified and no acceptance in a closed state: the enforcer is right, and the check passes by chance, failing 2 runs in 17. CI runs the campaign twice per job (`.github/workflows/ci.yml:56-57`), so about one job in five fails on unchanged code, and locally the cached shrunk sequence then fails every run. `foundry.toml`'s comment says every run accepts delegated votes | Judge refusals: for each clean delegated vote the handler predicts the outcome from its ghosts and the state it reads before the hook (pause, listed admin, default curve and the admin's shares, window, link, flag), and an invariant requires that no vote predicted open is refused, A-2's optional last step. `afterInvariant` then requires an accepted delegated vote only of a run with an attempt predicted open. Have `disableLink` replace the disabled link with a fresh hash, so linked delegations keep voting, and correct the comment in `foundry.toml` |
| B-3 | Info | `script/DeployQuestVoteEnforcer.s.sol:102`, `:109-110`; `packages/core/scripts/setup-enforcer-graph.ts` and `findCanonicalAtomByLabel` (`packages/core/src/intuition/atoms.ts`) on `feat/dao-domain-core` at `41d2f1af` | Two pins exist only once the Safe's batch creates them from the data the graph script pins, and the graph script first takes an existing atom with the exact label (`_eq`), pinning only when there is none. Today no atom on 1155 is labeled exactly `of`, `is domain of`, `is subdomain of`, `has voting account` or `has delegation manager` (only `Of`, capitalized). If one appears before the batch is built, or the pin API returns another CID for the same predicate, the batch creates other ids, and the deployment refuses with `NotAnAtom` or `NotATriple`: it fails closed, and the launch waits for new pins | Before the Safe signs the batch, compare the `DAO_TERM_ID` and `SUBDOMAIN_OF_TERM_ID` the graph script prints with the two pins; or, on 1155, have the graph script use the five pinned URIs rather than a label lookup |
| B-4 | Info | `script/DeployQuestVoteEnforcer.s.sol:324-334` (`_sameSigners`) and `:206` | `test_Deploy_OnMainnetTakesTheSignersInAnyOrder` left with `SafeMock`, so nothing tests ADR 0131's "in any order" now: the mutant that compares in order passes both suites. It would refuse the real Safe only if its owner list were reordered (a signer removed and added back), so it fails closed. Nothing tests either that the three contracts come from `deployer`; the mutant with no account behaves the same under `run` | On the 1155 fork, `vm.mockCall` the Safe's `getOwners` with the signers reversed and expect the deployment; check that the implementation is at `vm.computeCreateAddress(deployer, nonce)` |
| B-5 | Info | `test/fork/MainnetLaunch.fork.t.sol:146-158`; `test/fork/DeployQuestVoteEnforcer.fork.t.sol:168-179` | `vm.setEnv` writes the process's environment, which forge's parallel tests share. The two `test_Run_*` tests set `EXPECTED_CHAIN_ID` and nine other variables to different values, so in one invocation with both RPCs set one can read the other's. Three such runs passed; two tests of one suite doing the same collided on a copy (`WrongChain(13579, 1155)`) | Run the fork suites one file at a time, as `.env.example` says, or keep the environment to one of the two tests and have the other call `deploy` |
| B-6 | Info | ADR 0138, line 35; ADR 0139, lines 49-63 ("Consequences"); `.claude/rules/workflow.md`, "Decisions: always an ADR" | The commit changes the text of two accepted ADRs, 0138 (the test key) and 0139 (own votes need the claim; the graph script runs with `--admins`), where the rule says an accepted ADR is never edited and a new one supersedes it. The changes are right, but neither ADR says it was changed, or by which | Restore both texts and carry the two changes in ADR 0140 ("Supersedes in part"), or add an "Amended by 0140" line to each |
| B-7 | Info | `apps/web/content/docs/developers/contracts.mdx:170`, `:194`; `apps/web/content/docs/developers/environment.mdx:83`, `:87` | The developer docs still say the script reads everything from the environment and that `DEPLOYER_PRIVATE_KEY` is kept in `contracts/.env`, and list `DEPLOYER_PRIVATE_KEY` and `ENFORCER_OWNER_ADDRESS`, which no script reads | Align both pages with `.env.example`: on 1155 `EXPECTED_CHAIN_ID` alone, no key, `--sender` with `--browser` |

Open from earlier passes, unchanged at `4b46ed21`: A-1 and A-2, which the branch's later
`8b7bbbaf` (ADR 0141) and `9bcdebdb` address, outside this pass; A-5, A-6, L-3 and I-1 with their
skipped proofs, the offsets' range check, F-4, F-5 and R-8. `9bcdebdb` keeps `afterInvariant` and
the handler's closing actions as they are, so B-2 stands there. U-5 is half met: since
`78f472e5`, which precedes `ec440a1b`, CI's `contracts` job runs `forge build`, `forge test` and
`forge coverage` on every pull request into `dev` and `main` (`.github/workflows/ci.yml:41-57`),
so the previous section's "no CI job runs any suite" was out of date; `storage-layout/check.sh`
and `slither-check-upgradeability` are still not in it.

### Verdict

**PASS** for the deployment of 2026-12-28. On 1155 the pins hold whenever the EVM's chain id is
the RPC's, the order of the checks is right, and every new test fails for its own reason. B-1 is
fixed before the broadcast (a dozen lines and one fork test), or the runbook holds its three
conditions: no `--chain` or `--chain-id`, no `FOUNDRY_CHAIN_ID` in the shell or `contracts/.env`,
and "chain id 1155" with "settings: pinned for 1155 in the script" in the simulation's log before
anyone signs. B-2 changes the campaign only and does not gate the deployment. Mainnet still needs
the Safe's graph batch first, which the script requires (refused before it on the fork), and the
user's confirmation in the session.

## The fixes of the two reviewer passes and the launch on a fork of 1155 (2026-12-22, spec ADRs 0139-0141)

**Scope:** `script/RaiseUpgradeDelay.s.sol`, `script/DeployQuestVoteEnforcer.s.sol`, the unit,
fault, raise and fork suites, `foundry.toml`'s comment, `.env.example`, and the developer docs
`apps/web/content/docs/developers/contracts.mdx` and `environment.mdx`; `src/` is unchanged since
`ec440a1b`
**Commits:** `8fdb551f` and `65532757` (ADR 0139), `8b7bbbaf` and `dada488b` (ADR 0141),
`9bcdebdb`, `4ea60c1a` (ADR 0140), `90b6ede8`, `1d96e353`, `ce171ed3` and `50a4d91e` on
`feat/enforcer-v2`, measured against `4b46ed21`, the commit the last pass read
**Toolchain:** forge, cast and anvil 1.7.1, solc 0.8.23, Slither 0.11.5

Every finding the two reviewer passes of the day asked to fix is fixed, in the scripts and the
tests only. A-1: the raise of the upgrade delay refuses while an operation the Safe scheduled is
pending (ADR 0141). A-2 and B-2: the fault campaign checks the admin's holding on the default
curve, judges every refusal of a vote its state allows, and no longer fails by chance. B-1: the
deploy script refuses an EVM chain id that is not the RPC's, so the 1155 pins hold. B-4: the Safe's
signers in any order and the deployer's three creations have their tests again. B-7: the developer
docs follow the code. Each fix has a test that fails on the mutant it guards against. The launch's
steps also run on a fork of 1155 (ADR 0139). B-3 and B-5 go to the runbook, B-6 and L-3 wait for
the user.

### What changed

| Finding | Commit | Change | Tests that pin it |
| --- | --- | --- | --- |
| A-1 (Medium) | `8b7bbbaf`, `dada488b` (ADR 0141) | `RaiseUpgradeDelay` reads the Timelock's logs from `TIMELOCK_DEPLOYMENT_BLOCK` in queries of `LOG_SPAN` (100,000) blocks, lists each `CallScheduled` id once, and refuses while one is pending (`OperationsPending`, naming each), when the logs miss the Timelock's creation (`LogsMissTheCreation`), and when the salt names an earlier raise (`SaltAlreadyUsed`). `RAISE_SALT` gives the salt, 0 when unset. The NatSpec, `.env.example` and security.md state the rule | The 13 tests of `test/RaiseUpgradeDelay.t.sol`, among them `test_RevertWhen_AnUpgradeScheduledBeforeTheRaiseIsPending`, `test_RevertWhen_ALoweringOfTheDelayScheduledBeforeTheRaiseIsPending`, `test_RevertWhen_TheRaiseIsHalfSent`, `test_RevertWhen_SeveralArePending_EachIsListedOnce`, `test_Raise_PassesOnceThePendingUpgradeIsCancelled` and `test_RevertWhen_TheLogsStartAfterTheTimelocksCreation`; the 4 of `test/fork/RaiseUpgradeDelay.fork.t.sol`, which read the Safe's logs on 1155 across query boundaries |
| A-2 (Low) | `9bcdebdb` (ADR 0121) | The fault campaign counts an accepted delegated vote whose witnessed admin does not hold both dates on the default curve it reads before the hook, and a thirteenth fault names the other admin, who holds none of the dates | `test_RevertWhen_TheDefaultCurveMovesAndTheScheduleStaysOnTheOldOne` and `test_Delegate_VotesOnceTheScheduleIsHeldOnTheNewDefaultCurve`; the campaign's count "dates the admin does not hold on the default curve" |
| B-1 (Low) | `4ea60c1a` (ADR 0140) | On a fork, `deploy` first compares `block.chainid` with the RPC's `eth_chainId`, read with `vm.rpc`, and reverts `WrongChain(rpcChainId, block.chainid)` when they differ. Without a fork nothing can be broadcast, and the check is skipped | `test_RevertWhen_TheEvmChainIdIsNotTheRpcs` on the 1155 fork (`vm.chainId(13579)`, `WrongChain(1155, 13579)`) and on the 13579 fork (`vm.chainId(1155)`, `WrongChain(13579, 1155)`) |
| B-2 (Low) | `90b6ede8` | Before the hook of each clean vote, the handler reads whether its state allows the vote: not paused, then an own vote always, and a delegated vote only with its delegate link live, its use flag unset where it has one, a listed admin holding both dates on the default curve, and the window open. `invariant_EveryVoteTheStateAllowsIsAccepted` requires that no such vote is refused; `afterInvariant` asks a run for an accepted vote only on a path its state opened. `disableLink` may replace a disabled link with a fresh hash, so linked delegations vote again. `foundry.toml`'s comment says so | `invariant_EveryVoteTheStateAllowsIsAccepted`, `test_HandlerReadsTheCurveAndTheWindowBeforeTheHook`, `test_HandlerCountsARefusalOfAVoteTheStateAllows`, `test_HandlerReplacesADisabledLink` |
| B-4 (Info) | `1d96e353` (ADRs 0131, 0138) | Tests only | `test_Deploy_TakesTheSafesSignersInAnyOrder`: on the 1155 fork the real Safe removes a signer and adds it back, which moves it to the head of its list, and the deployment accepts it. `test_Deploy_TheNamedAccountCreatesTheThreeContracts`: the implementation, the Timelock and the proxy sit at the deployer's next three nonces |
| B-7 (Info) | `ce171ed3` | The two developer pages follow the code and `.env.example`: the proxy, the Timelock, the Safe's roles, the six ids, the browser signature through `--sender`, the 1155 pins, the script's refusals and the two suites on 1155. `.env.example` gives the command of the raise's log reader, which forks block 12,848,864 itself and so needs an RPC that has it | `bun run build` passes; the bundle holds the new text and no `DEPLOYER_PRIVATE_KEY` |

**The launch on a fork of 1155 (ADR 0139).** `8fdb551f` moves the delegation suite's accounts and
redemptions to `test/fork/DelegationFork.sol`, which `65532757`'s
`test/fork/MainnetLaunch.fork.t.sol` shares. After the Safe's graph batch and the pinned
deployment, the Safe schedules a quest; a
delegated vote counts the Safe's dates and is refused on an app admin's
(`test_Launch_RevertWhen_ADelegatedVoteNamesAnAppAdminsSchedule`); an own vote needs only the
quest's claim (A-7); the Safe pauses and unpauses every vote; the Safe upgrades through the
Timelock at delay 0 and a delegation signed before still votes; no other account pauses or
upgrades. `50a4d91e` formats the shared base, which came with the delegation suite's layout.

### Threat model checklist (security.md), for this change

`src/` is unchanged: the enforcer's surface, storage and events are those the two passes read.

- **Reentrancy.** No contract changed. `RaiseUpgradeDelay` calls views only (`getMinDelay`,
  `isOperationPending`, `isOperation`, `hashOperation`) and `vm.eth_getLogs`; the deploy script's
  one new call is `vm.rpc("eth_chainId", "[]")`. Clean.
- **Access control.** Unchanged in `src/`. `RaiseUpgradeDelay` sends nothing: the Safe, the
  Timelock's only proposer and executor, signs the two transactions it prints. The deploy script
  broadcasts as the account `--sender` names, which keeps no role (tested). Clean.
- **Integer arithmetic.** `logsOf` adds `LOG_SPAN` to block numbers far from overflow, and
  `_rpcChainId` shifts in one byte per byte of the answer: an answer longer than 32 bytes would lose
  its high bytes rather than revert, and only the RPC forge signs for can give it. No `unchecked`.
  Clean.
- **Input validation.** A `TIMELOCK_DEPLOYMENT_BLOCK` after the Timelock's creation is refused
  (`LogsMissTheCreation`); an earlier one only reads more logs. A used `RAISE_SALT` is refused
  (`SaltAlreadyUsed`). On 1155 the deploy script reads `EXPECTED_CHAIN_ID` alone, and B-1 closes the
  one way to take the 13579 path there. Clean.
- **Front-running.** Only the Safe schedules on the Timelock. An operation a signer schedules after
  the script ran and before the raise executes is one the script did not see: the script runs again
  just before the signers sign (ADR 0141), and a signer acting alone is the compromised Safe
  security.md describes. Documented.
- **Signature replay.** No new signed payload. Clean.
- **Oracles and external data.** The raise trusts its RPC's logs: a node that hides a
  `CallScheduled` log hides a pending operation. The signers run the script against a node they
  trust, as for the deployment, which trusts its RPC the same way. Documented.
- **Unbounded loops.** `logsOf` sends one query per 100,000 blocks, and `scheduledOperations`
  compares each id with those already found, quadratic in the Timelock's few operations; both run
  off chain. Clean.
- **Upgradeability.** Storage unchanged: `storage-layout/check.sh` passes, and
  `slither-check-upgradeability` gives the two expected notes against both later versions. ADR
  0141's rule is now the script's: the raise is refused until each operation the Safe scheduled at
  delay 0 is executed or cancelled. A delegation signed before an upgrade still votes after it, now
  on the 1155 fork too (`test_Launch_TheSafeUpgradesAndADelegationSignedBeforeVotes`). Clean.
- **Events.** No state change in `src/`. Clean.

### Mutants

Each mutant ran on its own copy of `contracts/`, its patch asserted to apply once; the runner is
outside the repository. The first seven ran at `ce171ed3`, the last four when their fix was
written, at its commit.

| Mutant | Guards | Result |
| --- | --- | --- |
| The raise never refuses a pending operation | A-1 | 4 of 13 fail, among them `test_RevertWhen_TheRaiseIsHalfSent`, with `SaltAlreadyUsed` where `OperationsPending` is expected |
| The raise counts the first operation only | A-1 | `test_RevertWhen_SeveralArePending_EachIsListedOnce` fails |
| The raise accepts logs that miss the creation | A-1 | `test_RevertWhen_TheLogsStartAfterTheTimelocksCreation` and `test_Raise_ReadsOnlyTheTimelocksOwnLogs` fail |
| The raise reuses an earlier salt | A-1 | `test_RevertWhen_TheSaltNamesAnEarlierRaise` fails |
| Each log query skips its last block | A-1 | The 13 unit tests pass, since their harness serves the logs; the fork test `test_LogsOf_ReadsALogOnTheLastBlockOfAQuery` fails ("one log: 0 != 1") |
| The enforcer reads curve 1 whatever the default (M1 of A-2) | A-2 | The campaign fails ("dates the admin does not hold on the default curve: 1 != 0"), with `test_HandlerReadsTheCurveAndTheWindowBeforeTheHook`; the unit pair fails |
| No holding check (M2 of A-2) | A-2 | The campaign fails, with 2 handler tests; 4 unit tests fail |
| The DAO domain refused (M7 of A-2) | B-2 | `invariant_EveryVoteTheStateAllowsIsAccepted` fails |
| The window refuses its first second | B-2 | The same invariant fails, and 4 unit tests |
| The Safe's signers compared in order | B-4 | `test_Deploy_TakesTheSafesSignersInAnyOrder` fails |
| `vm.startBroadcast()` with no account | B-4 | `test_Deploy_TheNamedAccountCreatesTheThreeContracts` fails |

### Runs

At `ce171ed3`, and the two suites on the shared base again at `50a4d91e`.

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 122 files, solc 0.8.23, no warning |
| `forge test`, no RPC | 13 suites: 296 pass, 6 skipped (the fork suites) |
| The 13579 fork suites, one file at a time, on a local anvil fork of 13579 at block 10,263,338 | `QuestVoteEnforcer.fork` 49 pass; `DeployQuestVoteEnforcer.fork` 19; `DelegationManager.fork` 33, with the L-3 and I-1 proofs skipped (33 again at `50a4d91e`); `MultiVault.fork` 8 |
| `MainnetLaunch.fork.t.sol`, `INTUITION_MAINNET_RPC=https://rpc.intuition.systems/http`, at its latest block | 23 pass, none skipped, at both commits: the graph does not exist on 1155 yet, and the Safe's nonce is 0 |
| `RaiseUpgradeDelay.fork.t.sol`, the same RPC | 4 pass at block 12,848,864; a local fork started before that block refuses it ("failed to get block number") |
| `forge coverage --no-match-path 'test/fork/*' --report summary` | 296 pass; `src/QuestVoteEnforcer.sol` 100% lines (200/200), statements (256/256), branches (49/49), functions (39/39) |
| `forge coverage --match-contract "DeployQuestVoteEnforcer\|MainnetLaunch"`, both RPCs set | 59 pass; `script/DeployQuestVoteEnforcer.s.sol` 100% lines (109/109), statements (165/165), branches (35/35), functions (10/10) |
| `forge coverage --match-contract RaiseUpgradeDelay`, the 1155 RPC set | 17 pass; `script/RaiseUpgradeDelay.s.sol` 100% lines (81/81), statements (116/116), branches (11/11), functions (10/10) |
| `storage-layout/check.sh` | Both baselines match |
| `forge build --force --build-info`, then `slither . --ignore-compile --filter-paths "dependencies\|test\|script"` | 40 results from 101 detectors on 124 contracts, no high: `naming-convention` 33, `unused-return` 2, `calls-loop` 2, `uninitialized-local` 1, `timestamp` 1, `assembly` 1, the set triaged at `ec440a1b` |
| `slither-check-upgradeability . QuestVoteEnforcer --new-contract-name QuestVoteEnforcerV2Mock` (then `QuestVoteEnforcerV3Mock`) `--proxy-name ERC1967Proxy --ignore-compile --foundry-compile-all` | 26 detectors, 2 informational results each, both "needs to be initialized", as before |
| `forge fmt --check` | Clean on every line changed since `4b46ed21`. Older lines still differ: 5 in `src/QuestVoteEnforcer.sol`, left as they are until after the launch, since any change to the source changes the bytecode's metadata hash, and others in `test/QuestVoteEnforcer.t.sol`, `test/fork/DelegationManager.fork.t.sol`, the deploy script and its 13579 fork suite |
| B-1 when fixed, `forge script` without `--broadcast` on a local fork of 1155 at block 12,848,692 | `FOUNDRY_CHAIN_ID=13579` and `--chain 13579` are both refused `WrongChain(1155, 13579)`; the normal simulation logs "settings: pinned for 1155 in the script"; nothing was broadcast |
| B-2 when fixed | The failing seed `0xea5ef9ba…4074` passes, and so do ten random seeds, 17 tests each |

### Open points

- B-3 goes to the runbook: before the Safe signs the graph batch, the `DAO_TERM_ID` and
  `SUBDOMAIN_OF_TERM_ID` the graph script prints are compared with the deploy script's pins.
- B-5 goes to the runbook: the fork suites run one file at a time, as `.env.example` and the
  developer docs say.
- B-6 waits for the user: ADRs 0138 and 0139 were edited after their acceptance. The recommendation
  is an "Amended by 0140" line on each.
- A-5 and L-3 wait for ADR 0142 (Proposed): the Safe's schedule script redeems the Safe's earlier
  schedule of a quest last, so the Safe never holds two
  (`packages/core/src/quests/safe-schedule.test.ts` on `feat/dao-domain-core`). Once it is
  accepted, the L-3 proof pins today's acceptance, as A-5 asks.
- A-6 waits for the manifest: `questVoteEnforcerAbi` reads `SUBDOMAIN_OF_ID` on
  `feat/dao-domain-core` (`d322f32a`); the manifest writer follows before `1155.json` is written.
- Unchanged: I-1 with its skipped proof, the offsets' range check, F-4, F-5 and R-8. U-5 is still
  half met: CI runs `forge build`, `forge test` and `forge coverage`, and `storage-layout/check.sh`
  and `slither-check-upgradeability` run by hand, as above.
- No `contract-reviewer` pass has covered `4b46ed21..50a4d91e` yet.

## Reviewer pass of the fixes since `4b46ed21` (2026-12-22, commit `384ecdd5`, spec ADRs 0139-0141)

**Reviewed:** 2026-12-22
**Commit:** `384ecdd5` on `feat/enforcer-v2`, every line number below at that commit
**Reviewer:** the `contract-reviewer` agent
**Scope:** `git diff 4b46ed21..384ecdd5 -- contracts apps/web/content/docs/developers` (16 files,
ADRs 0139-0141): `script/RaiseUpgradeDelay.s.sol` and its two suites,
`test/fork/MainnetLaunch.fork.t.sol` and `test/fork/DelegationFork.sol`, read whole; the B-1 lines
of the deploy script; the fault campaign's oracle and handler; the DelegationManager suite's move to
the shared base, test by test; `foundry.toml`, `.env.example` and the two developer pages; the
developer's record above, read as claims to check; ADR 0142 (Proposed), for A-5 and L-3 only.
`src/` has no diff and no commit since `ec440a1b`. Every run used a copy of the committed tree
(`git archive 384ecdd5 contracts`) outside the repository
**Toolchain:** forge, cast and anvil 1.7.1, solc 0.8.23, forge-std 1.11.0, OpenZeppelin 5.0.2,
Slither 0.11.5

The record holds for B-1, B-2, B-4 and B-7: each fix does what it says and fails a test on the
mutant it guards against. A-2 is closed. A-1 is fixed for the case it names, an operation left
pending when the script runs, and the code reads "pending" right, an operation still waiting for
its timestamp included. Two gaps remain in the raise, a step after the deployment, and neither is
in the code the deployment ships. The raise's tests schedule every pending operation with no delay,
so ready: a script that refused ready operations only would pass all 17 of them, and let the raise
land over an upgrade waiting a day, which then runs a day later under a Timelock that reads 7 days
(C-1, proven on a copy). And once the raise lands, the script stops at `DelayAlreadyRaised` before
it reads any operation: an operation scheduled at delay 0 between the script's last run and the
raise, the residual ADR 0141 accepts, stays ready at once after it, and nothing on the branch shows
it (C-2, proven). Two informational findings: a mistyped `RAISE_SALT` becomes 0 without a refusal
(C-3), and the campaign's comment on a replaced link contradicts ADR 0039 (C-4). B-3 and B-6 stay
open, and B-6 recurred. No file of the branch changed but this one: the proofs, the mutants and the
forks ran on copies outside the repository.

### Runs

| Check | Result |
| --- | --- |
| `src/` since `ec440a1b` | No diff, no commit |
| `forge build --force --deny warnings` | 122 files, solc 0.8.23, no compiler or forge-lint warning |
| `forge test`, no RPC | 13 suites: 296 pass, 0 fail, 6 skipped (the fork suites); the raise's unit suite is 13 of them, the deploy script's 17, the fault campaign's 17 |
| The fault campaign alone, 41 runs, each with an empty failure cache: 20 random seeds, B-2's seed `0xea5ef9ba…4074`, 20 more random seeds | 41 pass. At B-2's rate, 2 failures in 17 runs, 40 random passes in a row would come by chance about once in 150 |
| The 13579 fork suites, one file at a time, on a local anvil fork of 13579 at block 10,263,338 | `QuestVoteEnforcer.fork` 49 pass; `DeployQuestVoteEnforcer.fork` 19; `DelegationManager.fork` 33, the L-3 and I-1 proofs skipped; `MultiVault.fork` 8 |
| The two 1155 suites, one file at a time, `INTUITION_MAINNET_RPC=https://rpc.intuition.systems/http` | `MainnetLaunch.fork.t.sol` 23 pass at the latest block, none skipped, since the graph is not created on 1155 yet; `RaiseUpgradeDelay.fork.t.sol` 4 pass |
| `8fdb551f`'s move of the DelegationManager suite to `DelegationFork.sol` | The suite's 35 test names are the same before and after, each moved helper keeps its body, formatting aside, and `_argsWith` now calls `_argsBy` with `admin` |
| `forge coverage --no-match-path 'test/fork/*' --report summary` | `src/QuestVoteEnforcer.sol` 100% lines (200/200), statements (256/256), branches (49/49), functions (39/39) |
| `forge coverage --match-contract RaiseUpgradeDelay`, the 1155 RPC | 17 pass; `script/RaiseUpgradeDelay.s.sol` 100% lines (81/81), statements (116/116), branches (11/11), functions (10/10), the waiting state untested all the same (C-1) |
| `forge coverage --match-contract "DeployQuestVoteEnforcer\|MainnetLaunch" --threads 1`, both RPCs | 59 pass; `script/DeployQuestVoteEnforcer.s.sol` 100% lines (109/109), statements (165/165), branches (35/35), functions (10/10). One thread, since both suites' `test_Run_*` set the same variables (B-5) |
| `storage-layout/check.sh` | Both baselines match, exit 0 |
| `forge build --force --build-info`, then `slither . --ignore-compile --filter-paths "dependencies\|test\|script"` | 40 results from 101 detectors on 124 contracts, the six detectors and counts triaged at `ec440a1b` |
| `slither-check-upgradeability` against `QuestVoteEnforcerV2Mock`, then `QuestVoteEnforcerV3Mock` | 26 detectors, 2 informational results each, both "needs to be initialized" |
| `forge fmt --check` | No difference on a line changed since `4b46ed21`; the older lines the record lists still differ |
| `vm.expectRevert()` with no argument, in `test/` | None |
| The deploy script under `forge script`, without `--broadcast`, sender `0x…dEaD`, against the public 1155 RPC | `FOUNDRY_CHAIN_ID=13579`, and `--chain 13579`: refused `WrongChain(1155, 13579)`. `ETH_RPC_URL` set, `--chain-id 13579` and no `--rpc-url`: forge 1.7.1 creates no fork, the comparison is skipped, and the vault's code check refuses (`NoCodeAt(0x6E35…Fe7e)`). `EXPECTED_CHAIN_ID=1155` alone: refused `NotAnAtom("SUBDOMAIN_OF_TERM_ID", 0x8231…2eea)`, since the graph is not created yet. Nothing was broadcast |
| A probe of `vm.envOr(name, bytes32)` in forge 1.7.1 | The default comes back for `""`, `"not-hex"`, `"1"` and `"0x01"` (C-3) |
| 14 mutants and 3 proofs, on copies | Under "Do the new tests fail for the right reasons" |
| `forge test --gas-report`, no RPC | Under "Gas" |

### Read against the ADRs

- **A-1 and ADR 0141.** `transactions` refuses in this order: a delay of 7 days or more
  (`script/RaiseUpgradeDelay.s.sol:102`), an operation pending (`:104`), the salt used (`:105`).
  `_pendingAmong` (`:187`) asks `isOperationPending`, which OpenZeppelin 5.0.2 answers true for an
  operation waiting for its timestamp and for one ready: an upgrade scheduled with a delay of a day
  while the minimum is 0 is refused, as it must be, since `updateDelay` leaves its day as it is.
  `scheduledOperations` (`:127`) lists each `CallScheduled` id once and refuses logs without the
  creation's `RoleGranted(DEFAULT_ADMIN_ROLE, timelock, …)` (`:205`), and `logsOf` (`:159`) reads
  inclusive queries of 100,000 blocks. Every case ADR 0141 names is refused with its own error. No
  test schedules a pending operation with a delay (C-1), and the residual the ADR accepts in its
  "Consequences" cannot be checked once the raise lands (C-2). The NatSpec's last sentence
  (`:17-18`), "From then on every operation the Safe schedules waits the 7 days", holds for the
  operations scheduled after the raise.
- **B-1 and ADR 0140.** On a fork, `deploy` first compares `block.chainid` with the RPC's
  `eth_chainId` (`script/DeployQuestVoteEnforcer.s.sol:187-192`), then checks `expectedChainId`
  (`:193`), the pins, the chain and the Safe, and broadcasts (`:217`). Without a fork the
  comparison is skipped, and the vault's code check (`:197`) refuses, since an empty EVM holds no
  vault: the skip cannot reach the broadcast. `_rpcChainId` (`:348-353`) decodes the answer
  big-endian. Each direction has its fork test (`test/fork/MainnetLaunch.fork.t.sol:224` and the
  13579 suite's), and `forge script` refuses `FOUNDRY_CHAIN_ID` and `--chain` on 1155.
- **B-2 and ADRs 0039, 0121.** Before the hook of each clean vote, the handler's `_stateAllows`
  answers the checks `beforeHook` makes (`src/QuestVoteEnforcer.sol:554-595`), one for one: the
  pause; then an own vote always; a delegated vote with its delegate link live, its use flag unset
  where it has one, a listed admin holding both dates on the default curve, and the window
  `_validateWindow` bounds (`:761-772`). I found no refusal of a clean vote outside those checks, on
  the implementation or on `QuestVoteEnforcerV3Mock`. `invariant_EveryVoteTheStateAllowsIsAccepted`
  (`test/QuestVoteEnforcer.faults.t.sol:787`) requires that none of those votes is refused, and
  `afterInvariant` (`:794`) asks for an accepted vote only on a path the state opened, as
  `foundry.toml:27-30` now says.
- **B-4 and ADRs 0131, 0138.** `test_Deploy_TakesTheSafesSignersInAnyOrder`
  (`test/fork/MainnetLaunch.fork.t.sol:242`) reorders the real Safe's owners by a removal and an
  addition, and `test_Deploy_TheNamedAccountCreatesTheThreeContracts` (`:255`) finds the three
  contracts at the deployer's next three nonces. Each fails on its mutant.
- **The launch suite and ADR 0139.** After the Safe's graph batch and the pinned deployment, at
  1155's latest block: a delegated vote counts the Safe's schedule (`:331`) and not an app admin's
  (`:350`, `NotAnAdmin`); an unscheduled quest is refused (`:363`); an own vote on a quest the graph
  filed passes (`:378`), and one on a quest not filed is refused `QuestNotInCollection` (`:394`),
  A-7's case; the Safe pauses and unpauses (`:406`), and no other account can (`:422`); the Safe
  upgrades through the Timelock at delay 0 and a delegation signed before votes after (`:435`); no
  other account upgrades (`:465`).
- **The docs (B-7).** `contracts.mdx` and `environment.mdx` follow the scripts and `.env.example`,
  and no page outside the ADRs and the records names `DEPLOYER_PRIVATE_KEY` or
  `ENFORCER_OWNER_ADDRESS`. `contracts.mdx:244`, older than the range, still calls the manifest's
  four ids "the four atom ids the enforcer pins", where the enforcer pins five atoms and the DAO
  triple (A-6).
- **ADR edits (B-6).** `65532757` rewrites the last "Consequences" bullet of ADR 0139, accepted,
  with no line saying so. ADRs 0138 and 0140 are unchanged in the range, and ADR 0141 was written
  accepted in `8b7bbbaf` and is unchanged since.

### Do the new tests fail for the right reasons

14 mutants on copies: five of the raise, six of the enforcer's source and three of the deploy
script; seven are the record's, replayed, and seven are new. Each source mutant ran against the
unit suite and the fault campaign (seed `0x2a`), each script mutant against its unit suite, then
its fork suite when the unit suite missed it.

| Mutant | Guards | Result |
| --- | --- | --- |
| R1: `_pendingAmong` asks `isOperationReady` (`script/RaiseUpgradeDelay.s.sol:195`) | A-1 | Survives the 13 unit tests and the 4 fork tests. Killed by the reviewer's `test_RevertWhen_AnUpgradeWaitsADayWhenTheRaiseIsPrinted` ("next call did not revert as expected"), which passes at `384ecdd5` (C-1) |
| RX1: no `OperationsPending` (the record's) | A-1 | 4 of 13 fail, the half-sent raise with `SaltAlreadyUsed(0x00…00) != OperationsPending([…])`, as recorded |
| R2: the creation recognized by any role the Timelock grants itself | A-1 | Survives. Only a later operation of the Timelock granting itself another role could then pass for the creation, and nothing schedules one. Not a finding |
| R3: `logsOf` loops while `first < toBlock` | A-1 | Survives the unit tests, whose harness serves the logs; killed by the fork test `test_LogsOf_ReadsASingleBlock` ("one log: 0 != 1") |
| RX2: each query ends a block early (the record's) | A-1 | Survives the unit tests; killed by `test_LogsOf_ReadsALogOnTheLastBlockOfAQuery` ("one log: 0 != 1"), as recorded |
| M1: the enforcer reads the admin's shares on curve 1 (the record's) | A-2 | Killed: the campaign ("dates the admin does not hold on the default curve: 1 != 0"), a handler test and the unit pair |
| M2: no holding check (the record's) | A-2 | Killed: the campaign's count, 2 handler tests and 4 unit tests |
| M7: every vote on the DAO domain refused (the record's) | B-2 | Killed: `invariant_EveryVoteTheStateAllowsIsAccepted`, `afterInvariant` and 3 unit tests. At `ec440a1b` it passed the campaign |
| M8: an own vote held to the delegation window | B-2 | Killed: 11 of the campaign's 17 tests and 9 unit tests |
| M10: the use flag keyed by the delegation only, not the quest | B-2 | Killed: `invariant_EveryVoteTheStateAllowsIsAccepted` and 2 unit tests |
| M11: the window refuses its last second | B-2 | Killed: the same invariant and 2 unit tests |
| D1: no comparison with the RPC's chain id | B-1 | Killed on the 13579 fork (`NoCodeAt(0x6E35…Fe7e) != WrongChain(13579, 1155)`) and on the 1155 fork ("next call did not revert as expected": it deploys) |
| D2: the Safe's signers compared in order (the record's) | B-4 | Killed by `test_Deploy_TakesTheSafesSignersInAnyOrder` (`SafeSignersDiffer`) |
| D3: `vm.startBroadcast()` with no account (the record's) | B-4 | Killed by `test_Deploy_TheNamedAccountCreatesTheThreeContracts` |

Three proofs on a copy, in a suite that inherits `test/RaiseUpgradeDelay.t.sol`'s, all three
passing at `384ecdd5`:

- `test_RevertWhen_AnUpgradeWaitsADayWhenTheRaiseIsPrinted`: the Safe schedules an upgrade with a
  delay of a day while the minimum is 0; the upgrade is pending and not ready, and `transactions`
  reverts `OperationsPending([id])`. It fails under R1.
- `test_Consequence_ARaiseOverAWaitingUpgradeGivesOneDayOfNotice`: the raise sent by hand over that
  upgrade, as a script under R1 would allow; `getMinDelay()` reads 7 days, and the upgrade executes
  a day later.
- `test_Residual_AnUpgradeQueuedBetweenTheTwoTransactionsLandsAtOnce`: the script prints the raise,
  the Safe sends the schedule, an upgrade is queued at delay 0, the Safe sends the execution;
  `getMinDelay()` reads 7 days, the script reverts `DelayAlreadyRaised(604800)`, a count of the
  pending operations whose `CallScheduled` carries a delay under 7 days finds the upgrade in the
  logs the script already reads, and the upgrade executes at once.

### Threat model (security.md), for this diff

**Reentrancy: clean.** No contract changed. `RaiseUpgradeDelay` makes view calls on the Timelock and
reads logs with `vm.eth_getLogs`; the deploy script's one new call is `vm.rpc("eth_chainId", "[]")`,
before any broadcast.

**Access control: unchanged in `src/`, and as ADRs 0131, 0133 and 0139 say on 1155.** The launch
suite checks at 1155's latest block that the Safe alone pauses and upgrades. The raise script sends
nothing: the Safe, the Timelock's only proposer, canceller and executor, sends what it prints.

**Integer arithmetic: clean.** `logsOf` adds 100,000 to block numbers, and `_rpcChainId` shifts in
one byte per byte of the answer, which comes from the RPC forge signs for.

**Input validation: one silent default.** A `TIMELOCK_DEPLOYMENT_BLOCK` after the creation is
refused, a used salt is refused, and B-1 closes the chain-id path to the 13579 settings on 1155. A
`RAISE_SALT` forge cannot parse becomes 0 (C-3).

**Front-running / MEV: the raise's residual (C-2).** Only the Safe schedules on the Timelock, and
the Safe takes one signature of three: an operation one signer schedules at delay 0 after the
script's last run and before the raise executes stays ready at once after it. ADR 0141 accepts this
on R-8, a members' view of every queued operation, which is not built, and the script cannot show it
once the raise lands.

**Signature replay: unchanged.** No new signed payload.

**Oracles / external data: the RPC's logs.** The raise trusts the logs its RPC returns: a node that
hides a `CallScheduled` hides a pending operation. The signers run it against a node they trust, as
the record says.

**DoS via unbounded loops: clean.** The loops run off chain: one query per 100,000 blocks, and the
dedup quadratic in the Timelock's few operations.

**Upgradeability: storage unchanged; the raise's rule holds, with C-1 and C-2.**
`storage-layout/check.sh` matches, `slither-check-upgradeability` gives the two expected notes
against both later versions, and a delegation signed before an upgrade votes after it on the 1155
fork too. ADR 0130's three framework caveats on the manager link bound what any version, a version
queued under C-2 included, can make a voting account do.

**Events: unchanged.** `src/` emits as before.

### Gas

`src/` is unchanged, and so is the implementation's deployment: 3,424,069 gas and 15,723 bytes in
the unit suites' report, a runtime of 15,467 bytes, 9,109 under EIP-170. `beforeHook` runs from
1,502 to 151,493 gas, median 37,100, over 162,946 calls. The Timelock's `schedule` and `execute` run
up to 57,651 and 68,079 gas in the suites, and `updateDelay` 21,638. `RaiseUpgradeDelay` runs off
chain.

### Code maturity

Unchanged from the scorecard at `ec440a1b`. Testing stays Moderate (2): the fault campaign now
judges refusals and passed 41 runs in a row, and the launch's steps run on a fork of 1155, but the
check that ends the Safe's instant upgrades has no test of its waiting case (C-1). Decentralization
stays Weak (1) at the launch: one signer of three upgrades at once until the raise, and after it
until a check shows that no operation scheduled at delay 0 is pending (C-2).

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| C-1 | Low | `test/RaiseUpgradeDelay.t.sol` (every pending operation is scheduled with delay 0); `script/RaiseUpgradeDelay.s.sol:187-200` (`_pendingAmong`) | The check is right today: `isOperationPending` counts an operation waiting for its timestamp. But every test schedules its pending operation with no delay, so ready, and R1, which asks `isOperationReady`, passes the 13 unit tests and the 4 fork tests, at 100% coverage. Under it, an upgrade the Safe scheduled with a delay of a day while the minimum is 0 (a signer who wanted members to have a day, or a stolen key that wants the raise to land over it) is not listed, the raise lands, `getMinDelay()` reads 7 days, and the upgrade runs a day later (`test_Consequence_ARaiseOverAWaitingUpgradeGivesOneDayOfNotice`). A refactor that changes the reading passes CI and reopens A-1 | Add the reviewer's `test_RevertWhen_AnUpgradeWaitsADayWhenTheRaiseIsPrinted` to `test/RaiseUpgradeDelay.t.sol`: schedule the upgrade with `1 days` at a minimum of 0, assert it pending and not ready, expect `OperationsPending([id])`. It fails under R1 and passes at `384ecdd5` |
| C-2 | Low | `script/RaiseUpgradeDelay.s.sol:102` (`DelayAlreadyRaised` first) and `:9-18` (NatSpec); ADR 0141, "Decision" ("sends its two transactions back to back") and "Consequences" (R-8) | The script reads the logs up to the block it runs at, and the Safe sends the schedule and the execution as two transactions. An operation scheduled at delay 0 after the script's last run and before the execution lands, between the two transactions or before them, is ready at once and stays so after the raise. Run again, the script reverts `DelayAlreadyRaised(604800)` before it reads any operation, and nothing else on the branch lists pending operations (R-8 is not built): signers and members read 7 days of notice while an upgrade runs at once, on one signature of three. Proven on a copy: the upgrade queued between the two transactions executes at once after the raise, and its `CallScheduled`, in the logs the script already reads, carries a delay of 0. It takes a signer acting against the others, who already holds every power before the raise, so it gates the raise, not the deployment | Make the script usable after the raise: once the delay is raised, list the pending operations whose `CallScheduled` delay is under `RAISED_DELAY` and refuse while one exists, naming each, so that the signers run it right after the execution lands and cancel each one found. Send the schedule and the execution as one Safe batch, as the launch suite describes the Safe's upgrade at delay 0 (`test/fork/MainnetLaunch.fork.t.sol:432-433`), so that nothing lands between them. Record both in a new ADR that amends ADR 0141, which is accepted |
| C-3 | Info | `script/RaiseUpgradeDelay.s.sol:65` (`vm.envOr("RAISE_SALT", bytes32(0))`); `.env.example:103-105`; `apps/web/content/docs/developers/environment.mdx:91` | In forge 1.7.1 `vm.envOr` returns the default for any value it cannot parse as `bytes32`: empty, `not-hex`, `1`, `0x01` (probe). A salt typed short or in decimal becomes 0 without a refusal. The first raise takes 0 anyway; a later one, after a lowering, is refused `SaltAlreadyUsed(0x00…00)`, which names 0 and not the value typed. It fails closed, and the log prints the salt used | Read the variable as a string and parse it with `vm.parseBytes32` when it is set, which reverts on a malformed value; say in `.env.example` that the salt is 32 bytes in hex |
| C-4 | Info | `test/QuestVoteEnforcer.faults.t.sol:261-263` (`disableLink`) and `:936-937` (`test_HandlerReplacesADisabledLink`); the record's B-2 row | The comments say a delegate whose link is disabled "signs a new manager link, so its linked delegations vote again through it". Under ADR 0039 a delegation's terms name the delegate link, and its hash covers its terms: once the link is disabled, no delegation naming it votes again, and the owner signs a new delegation naming the new link. The handler draws the delegation's hash and the link apart (`:384`, `:396`), so after a replacement the same hash votes with other terms, a pair the DelegationManager cannot produce. The oracle stays sound, since it reads the use flag per hash as the enforcer keys it | Reword both comments: the owner signs a new delegation naming the delegate's new link, and the handler keeps its hash, which no check depends on |

### The findings of the two earlier passes

| ID | Status at `384ecdd5` |
| --- | --- |
| A-1 (Medium) | Fixed for the case it names: the raise refuses while an operation the Safe scheduled is pending when the script runs, waiting or ready, and refuses a half-sent raise, logs that miss the creation and a used salt, each tested on its error. Two gaps remain before the Safe sends the raise: C-1 (the waiting case untested) and C-2 (the residual, unchecked after the raise) |
| A-2 (Low) | Closed. The campaign counts a delegated vote accepted on dates the admin does not hold on the default curve, and the unit pair pins the curve's move; M1 and M2 fail on that count |
| A-3 (Low) | Closed at `4b46ed21` and still: no bare `vm.expectRevert()` in `test/` |
| A-4 (Low) | Closed at `4b46ed21` and still: the Safe and the MultiVault pinned, unchanged |
| A-5 (Info) | Open. ADR 0142 (Proposed) answers L-3 in the Safe's schedule script, which redeems the Safe's earlier schedule of a quest, and leaves the enforcer as it is. The L-3 proof still expects `OutsideDelegationWindow` (`test/fork/DelegationManager.fork.t.sol:699`) and stays skipped; once ADR 0142 is accepted it pins today's acceptance. ADR 0142's answer rests on the indexer listing the Safe's earlier schedule, each candidate checked on chain, and on its `--simulate` run |
| A-6 (Info) | Open: the manifest writer and `1155.json` wait on `feat/dao-domain-core`. `contracts.mdx:244` also calls the manifest's four ids "the four atom ids the enforcer pins" |
| A-7 (Info) | Closed: on the 1155 fork, an own vote on a quest the graph filed passes, and one on a quest not filed is refused `QuestNotInCollection` (`test/fork/MainnetLaunch.fork.t.sol:378`, `:394`) |
| B-1 (Low) | Closed. The comparison with the RPC's chain id runs first on a fork, both directions are tested, D1 fails both tests, and `forge script` refuses `FOUNDRY_CHAIN_ID` and `--chain` on 1155. Without a fork nothing reaches the broadcast |
| B-2 (Low) | Closed. 41 campaigns pass with an empty cache, B-2's seed included, and the new invariant kills M7, M8, M10 and M11. The wording of one comment: C-4 |
| B-3 (Info) | Open. The record sends it to "the runbook", and no runbook is on the branch: the comparison of the graph script's `DAO_TERM_ID` and `SUBDOMAIN_OF_TERM_ID` with the pins is written in this file only. It still fails closed |
| B-4 (Info) | Closed: D2 and D3 each fail their test |
| B-5 (Info) | Documented: `.env.example` and `contracts.mdx:158` say one file at a time. The record's combined coverage runs both `test_Run_*` in one invocation, which `--threads 1` makes safe |
| B-6 (Info) | Open, and recurred: `65532757` rewrites ADR 0139's last "Consequences" bullet in place, with no "Amended by" line |
| B-7 (Info) | Closed: both pages follow the scripts and `.env.example`, and only ADRs and records name the retired variables |

Unchanged from earlier passes: L-3 and I-1 with their skipped proofs, the offsets' range check,
F-4, F-5 and R-8; U-5 is half met, as the record says.

### Verdict

**PASS** for the deployment of 2026-12-28. `src/` is the code the earlier passes read, the deploy
script refuses an EVM chain id that is not the RPC's, so the 1155 pins hold, and every fix fails a
test on its mutant. C-1 and C-2 are in the raise, which follows the deployment: before the Safe
sends it, add the waiting case's test, and give the script a check that runs once the raise lands,
or accept the residual again in a new ADR. C-3 and C-4 change no behavior. Mainnet still needs the
Safe's graph batch first (the script refuses before it, `NotAnAtom`), B-3's comparison before the
Safe signs that batch, and the user's confirmation in the session.

## The reviewer's C-1 and C-4, A-6 and B-3 (2026-12-22, after `86d55ce1`)

What was done the same night with the pass above, and where A-6 and B-3 stand. `src/` and both
scripts are unchanged.

### What changed

| Finding | Change | Commit |
| --- | --- | --- |
| C-1 (Low) | `test_RevertWhen_AnUpgradeWaitsADayWhenTheRaiseIsPrinted`, the reviewer's proof: an upgrade scheduled with one day while the minimum is 0 is pending and not ready, and the raise refuses it with `OperationsPending([id])`. Mutant R1, `isOperationReady` in `_pendingAmong`, fails it alone: 13 of 14 pass | `2402e540` |
| C-4 (Info) | The two comments of `test/QuestVoteEnforcer.faults.t.sol` say what the handler models: the linked delegations' terms name the new link and keep their hashes, standing for the delegations the owner signs anew (spec ADR 0039) | `b590a043` |
| A-6 (Info) | The manifest writer, on `feat/dao-domain-core`: `dc66efe2` accepts the launch's delay of 0 or the raised 7 days, flags an owner that is not the pauser, reads `SUBDOMAIN_OF_ID` and records the Timelock's creation block; `2dbf4708` takes each contract's transaction and block from the receipt that created it. `contracts.mdx`: the four ids are four of those the enforcer pins | `1161384e` |
| B-3 (Info) | The runbook is on the branch: `spec/plan/dao-delegation-domain.md`, Mainnet launch. Its step 2 compares the graph script's two ids with the pins before the Safe signs the graph batch | `d7366bb2` |

### The deployment and the manifest, rehearsed on a fork of 1155

On a local anvil fork of 1155 at block 12848692, which holds the Safe's graph batch, the deploy
script was broadcast with `--unlocked --sender 0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551`, the
lead developer's address impersonated. Its log reads what the runbook's step 3 asks for.

Forge 1.7.1 mined the Timelock and the proxy in block 12848694 and wrote their hashes against each
other's entries of `run-latest.json`. The entry `TimelockController`, nonce 2413, carried
`0xa19537d40d7f617769bc833c149249dec239ef576bf91f6cd6e2a3f706118375`, whose receipt created the
proxy. The writer, which read each receipt by its entry's hash, named the Timelock's transaction
as the proxy's. On 1155, where each transaction gets its own block, it would have read the
Timelock's logs from the proxy's block and refused a good deployment. Since `2dbf4708` it pairs
each contract with the receipt that names it, and names that transaction, which created
`0x0099903e9F427bCbB9e46ef947f1C1F1cf51D8Ce` on the fork. The manifest it then printed had no
problem. The Safe's schedule batch for the quest of 2026-12-28 ran as the Safe on that deployment,
and the enforcer reads the schedule.

### Runs

| Run | Result |
| --- | --- |
| `forge test`, no RPC | 297 pass, 6 skipped |
| `forge build --deny warnings` | No warning |
| `forge fmt --check`, the two test files | Clean |
| `test/RaiseUpgradeDelay.t.sol` on mutant R1 | The new test fails, and only it |
| `packages/core` vitest, `feat/dao-domain-core` at `2dbf4708` | 1,093 pass, 74 skipped |

### Open points

- C-2 (Low) and C-3 (Info), before the raise: a check once the raise lands, the raise as one Safe
  batch, and `RAISE_SALT` parsed, which change ADR 0141 and wait for the user's decision.
- B-6 (Info), the edits of accepted ADRs 0138 and 0139: the user's decision.
- A-5 (Info): ADR 0142 is Proposed.
- Unchanged: I-1, the offsets' range check, F-4, F-5, R-8, and U-5 half met.

No `contract-reviewer` pass covers the commits of this section; they change no source, script or
deploy path.

## Corrections to the section above, and the explorer of 1155 (2026-12-22)

- **The rehearsal's broadcast ran without `--slow`.** Forge sent the three creations without
  waiting for each receipt, and the Timelock's and the proxy's reached anvil together, which
  mined both in block 12848694. Forge 1.7.1 then wrote their hashes crosswise. The
  section above says forge mined them; anvil did. The runbook's broadcast uses `--slow`, which was
  not rehearsed.
- **ADR 0127**, Proposed, on `feat/dao-domain-core`, now records the receipt pairing, the two
  alternatives not taken, the accepted delays and the Safe as owner (`29429c8f`). The two delays
  are no longer exported (`15f67c47`).
- **The explorer of 1155.** `explorer.intuition.systems` redirects to
  `intuition.edge.calderaexplorer.xyz`, which serves an Etherscan-compatible API at `/api` and no
  Blockscout `/api/v2`. The check this file used on 13579, `/api/v2/smart-contracts/<address>`,
  does not exist on 1155. Read on 2026-12-22: the verification actions answer (`checkverifystatus`
  gives "Unknown GUID"), `getcontractcreation` names the MultiVault's creation, and
  `getsourcecode` shows none of the MultiVault, its implementation, the Safe's singleton or the
  `DelegationManager` as verified. Sourcify lists neither 1155 nor 13579. The runbook
  (`spec/plan/dao-delegation-domain.md`, Mainnet launch, steps 3 and 4) verifies through
  `--verify` on the broadcast and checks with `getsourcecode`; neither is rehearsed.

security.md asks for a verification on "the Blockscout explorer", confirmed by polling its API:
on 1155 the explorer is Caldera's, with the Etherscan-compatible API above. No `contract-reviewer`
pass covers this section's commits; they change no source, script or deploy path.

## The decisions of 2026-12-23, and the app's side merged into the branch

The deployment on 1155 moved from 2026-12-28 to 2026-12-23, at the lead developer's request. The
verdicts above, each given for the deployment of 2026-12-28, hold for it: `contracts/src` has not
changed since `ec440a1b`, nor `contracts/script` since `384ecdd5`, the commits the passes read.

The lead developer settled the points that waited for a decision, and the branch took in
`feat/dao-domain-core` (merge `d818d092`). No file of `contracts/src`, `contracts/script` or
`contracts/test` changed.

| Point | Where it stands |
| --- | --- |
| C-2 (Low) | Open, its residual accepted (spec ADR 0146): `RaiseUpgradeDelay` stays as it is. Weighed again before the Safe raises the delay, when the enforcer will have users |
| C-3 (Info) | Open; it fails closed (issue #101) |
| B-6 (Info) | Closed by the lead developer: the edits of accepted ADRs 0131, 0134, 0135, 0138 and 0139 stay as they are. What matters is that an ADR keeps its number, so that no contributor's branch needs a rebase. The records above name 0138 and 0139; the edits of 0131, 0134 and 0135 sit in the single commit each has on this branch, since that history was rewritten before it was pushed |
| L-3 (Low) | Answered by spec ADR 0142, now accepted: the Safe, the only admin, keeps one schedule per quest. The contract is unchanged |
| A-5 (Info) | Open. ADR 0142 is accepted, so the L-3 proof is to pin today's acceptance as a documented property; it waits until after the deployment |
| F-3 (Info) | Fixed. `setup-mainnet.ts` no longer deploys the enforcer (`4631cc37`, from the merged branch), and `packages/core/src/delegation/delegation.fork.test.ts` is removed with its mentions in the developer docs, as pull request #84 does (`368171e6`). It deployed the enforcer with the old constructor's arguments, so on this branch its setup failed and none of its seven tests ran. v2's rules are checked by the Foundry fork suites, which deploy the enforcer behind its proxy: `DelegationManager.fork.t.sol` for the window, the cap, relays, revocations, own votes and the browser key, and `QuestVoteEnforcer.fork.t.sol` for the expiry. The TypeScript fork suites of `packages/core` check the app's side against the 13579 manifest's enforcer, `0xEF4b…28C6`, deployed before the proxy. chenyiheng162-byte offered on #103 to port the removed suite behind the proxy; like every proposal, it is weighed after the deployment (spec ADR 0147) |
| Proposals on #100 | None lands before the deployment. After it, the proposals for F-5, U-5 and Offsets, and any other for the same findings, are compared, and the best one lands (spec ADR 0147) |
| ADRs 0111 and 0127 | Accepted by the lead developer: the manifest's fields, and the graph and manifest scripts that steps 2 and 5 of the runbook run |
| Den's interface (ADR 0131) | The Safe's batches go through it. Before each signature, the Safe transaction hash Den shows is compared with the one the Safe's `getTransactionHash` returns for the same batch, and a different one is not signed: by hand at the launch, the check outside the interface that ADR 0131 leaves for later. The graph batch ran through the Safe's `execTransaction` on a fork of 1155 (`spec/plan/dao-delegation-domain.md`, Mainnet launch) |

The merge brings 24 commits of `packages/core`, `apps/web` and `spec/`. Its one conflict, the ADR
index in `spec/README.md`, keeps both sides' rows. The runbook (`spec/plan/dao-delegation-domain.md`,
Mainnet launch) now runs every step from one checkout of `feat/enforcer-v2`.

Checks on the merged branch, 2026-12-23 (Node 26.7.0, Foundry 1.7.1): `bun run lint`,
`typecheck`, `format:check` and `build` pass; `bun run test` passes 1,093 tests of
`packages/core` with 67 skipped (the 8 fork files, without an RPC) and 331 of `apps/web`;
`forge build --deny warnings` passes, and `forge test` passes 297 with 6 skipped. No
`contract-reviewer` pass covers this section's commits; they change no source, script or test of
`contracts/`.

## Reviewer pass of the domain tree, the enforcer v3 (2026-12-23, commit `e1d16fa4`, spec ADRs 0150-0154)

**Reviewed:** 2026-12-23
**Commit:** `e1d16fa4` on `feat/graph-domains`. The commits made during the pass, up to
`48d1c686`, change no line of `src/` or of the suites reviewed here: `71d12264` adds
`test/fork/UpgradeToDomainTree.fork.t.sol` and makes one helper of `test/fork/DelegationFork.sol`
virtual, `cded374d` builds the app's args for either version, `3b968a93` accepts ADR 0155. Every
line number below holds at `48d1c686`
**Reviewer:** the `contract-reviewer` agent
**Scope:** `git diff 80641d26..e1d16fa4 -- contracts` (`80641d26` built the implementation live on
1155, `0x0771…6b98`): `src/QuestVoteEnforcer.sol` read whole; the changes to the unit, layout,
upgrade, invariant and fault suites, to the fork suites and to the layout baseline;
`spec/plan/graph-domains.md` and ADRs 0150 to 0155. `test/fork/UpgradeToDomainTree.fork.t.sol` was
neither read nor run, at the caller's request. Every run used a copy of the tree outside the
repository: `71d12264`'s for the suites, `e1d16fa4`'s for the reviewer's proofs, `80641d26`'s for v2
**Toolchain:** forge, cast and anvil 1.7.1, solc 0.8.23, forge-std 1.11.0, OpenZeppelin 5.0.2,
Slither 0.11.5

The enforcer v3 replaces the three fixed levels (quest, collection, DAO) with a tree read from the
graph. A vote names its session and the path from it up to the DAO; each link of a chain finds its
own domain on that path, within the depth its terms sign (5 for terms signed for v2), and under a
snapshot root each hop below its domain must be a leaf of the root. Every hop is a link the
contract recomputes and a listed admin holds on the default curve. The upgrade appends one member,
`isDomainOfId`, which `initializeDomainTree` sets in the upgrade's own call.

The pass found no critical, high or medium issue, and nothing to change in `src/` before the
upgrade. A redeemer cannot make a link vote outside its domain or beyond its depth on the graph the
admins hold: the reviewer's property test, on random graphs with cycles, links from the DAO and
repeated domains, finds no counterexample in 54,000 cases and fails on each of three mutants. The
hops above the domain, read live under a root, place the domain and widen nothing. The live proxy
is at version 1, so `reinitializer(2)` runs, inside the Timelock's `upgradeToAndCall`, where nobody
can run it first. Two low findings: a link signed for v2 on one quest reaches 5 levels below it
once the upgrade lands, which ADR 0153 does not say (D-1); and no committed test refuses the hop
into a link's domain under a root, so a mutant that skips that proof passes all 348 tests (D-2,
with the test that kills it). Five informational ones: the app can send v3 args to both versions
(D-3), the campaigns test one tree shape (D-4), a change of the default curve has no recovery
runbook (D-5), `initializeDomainTree` takes any created term (D-6), and a fresh deployment leaves
the tree unset (D-7).

### Runs

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 124 files, solc 0.8.23, no compiler or forge-lint warning |
| `forge test`, no RPC | 14 suites: 348 pass, 0 fail, 7 skipped (the fork suites, `UpgradeToDomainTree.fork.t.sol` among them). The unit suite 251, the upgrade suite 25, the layout suite 10, the invariant campaign 12, the fault campaign 19, the deploy script's suite 17, the raise's 14 |
| The 13579 fork suites, one file at a time, on the local anvil fork of 13579 (block 10,293,365) | `QuestVoteEnforcer.fork` 51 pass; `DeployQuestVoteEnforcer.fork` 19; `DelegationManager.fork` 33, the L-3 and I-1 proofs skipped; `MultiVault.fork` 8 |
| The 1155 fork suites, one file at a time, on the local anvil fork of 1155 (block 12,884,881) | `MainnetLaunch.fork` 23 pass, `test_RevertWhen_TheGraphIsNotCreatedYet` skipped since the graph exists at that block; `RaiseUpgradeDelay.fork` 4 pass |
| `forge coverage --no-match-path 'test/fork/*' --report summary` | `src/QuestVoteEnforcer.sol` 100% lines (240/240), statements (319/319), branches (64/64), functions (43/43) |
| The custom errors against the tests | 44 errors, each asserted by its selector in at least one test; 52 revert sites, no `require` |
| `storage-layout/check.sh` | Both baselines match, exit 0. `forge inspect … storageLayout` of `80641d26` and `e1d16fa4`: the namespace gains `isDomainOfId` at member 13, from 416 to 448 bytes, and nothing else moves; neither has sequential state |
| `forge build --force --build-info`, then `slither . --ignore-compile --filter-paths "dependencies\|test\|script"` | 46 results from 101 detectors on 126 contracts, under "Slither" |
| `slither-check-upgradeability` from v2 (`80641d26`'s source, renamed `QuestVoteEnforcerDeployed` to compile beside v3) to v3, then v3 alone | 26 detectors, 4 results; 12 detectors, 1 result; under "Slither" |
| `slither --print vars-and-auth` | `initializeDomainTree` writes the `Initializable` and enforcer namespaces under `msg.sender != $.timelock`; the other rows as at `ec440a1b` |
| `forge build --sizes` | Runtime 18,302 bytes, 6,274 under the EIP-170 limit |
| `forge test --gas-report`, no RPC, and `-vvvv` traces, unit and fork | Under "Gas" |
| The live proxy on 1155, public RPC, read only (block 12,886,634) | Under "The upgrade of the live proxy" |
| Reviewer proofs, on copies, not in the repository | `ReviewerArgsCompat.t.sol` on `80641d26`: v3 args vote on v2 (2 tests, the fuzz at 512 runs). `ReviewerProofs.t.sol` on `e1d16fa4`: v2 args refused on v3 (5,000 runs, and every entry count once), the path's property on random graphs (50,000 fuzz runs and 4,000 fixed seeds), the 8-hop gas. All pass |
| Three mutants of `src/`, on a copy, against the property and against `forge test` | Each fails the property test. The committed tests kill two: the depth one lower (14 failures) and the hops into the DAO left unheld (4). The third, the hop into the domain left unproven under a root, passes all 348 (D-2); the reviewer's `test_RevertWhen_AQuestFiledAfterTheSnapshotIsVotedIn` passes at `e1d16fa4` and fails on it |

### Read against the ADRs

- **ADR 0150.** Each hop's predicate is the contract's choice, `is domain of` toward the DAO and
  `is subdomain of` otherwise (`src/QuestVoteEnforcer.sol:903`), and each link must be held by a
  listed admin on the default curve (`:907-908`), as a schedule is. `COLLECTION_ID()` stays and no
  rule reads it. The new member comes after `subdomainOfId` (`:177`), set once by
  `initializeDomainTree` (`:448-455`).
- **ADR 0151.** Under a root each hop below the domain is verified as a leaf hashed twice, as
  OpenZeppelin's `StandardMerkleTree` hashes one `bytes32` (`:869-874`), with one proof per hop
  (`ProofsMismatch`, `:864`). The test the Mission 11 brief asks for is
  `test_RevertWhen_ADomainAddedAfterTheSnapshotIsVotedIn`; it refuses the lowest hop, and no test
  refuses the hop into the domain itself (D-2).
- **ADR 0153.** Terms of 224 bytes carry `maxDepth`, refused above `MAX_PATH_HOPS` (`:700`); the
  three v2 lengths read `DEFAULT_MAX_DEPTH = 5` and no root (`:715`). What that does to a v2 link
  on one quest: D-1.
- **ADR 0154.** The path ends at the DAO, and is empty only when the session is the DAO
  (`:858-859`); every link checks every hop; the hops above the domain are not proven under a root
  (`:870`). Before `initializeDomainTree` the predicate toward the DAO is zero, no such link
  exists, and no vote under the DAO passes (`test_RevertWhen_TheDomainTreeIsNotInitialized`).
- **ADR 0155**, accepted during the pass. The app signs no delegation or relay on the DAO, and the
  enforcer keeps accepting one signed elsewhere, as the ADR decides: no line of `src/` changes. Its
  reason, a voice reaching domains added later without its owner's say, is what D-1 describes for a
  link signed for v2 on one quest or on the quests.
- **The plan's tests.** Every revert path has its test, the fuzz covers the path's length, its
  end, a domain off the path and the depth, and the invariants hold. The plan's "Upgrade" test,
  from a v2 proxy, has no committed counterpart at `e1d16fa4` (D-4); `71d12264` adds one.

### The path: forged, cyclic, repeated, through the DAO, empty

`_validatePath` (`:854-877`) refuses, in this order, more than 8 hops (`PathTooLong`), a path that
does not end at the DAO or is empty while the session is not the DAO (`PathEndMismatch`), another
count of hop admins (`HopAdminsMismatch`), a domain that is neither the session nor on the path
(`DomainNotOnPath`), a session deeper than the link's depth (`SessionTooDeep`), and under a root
another count of proofs than that depth (`ProofsMismatch`). Then it walks the path from the session
up, and `_validateLink` (`:896-909`) recomputes each hop: the redeemer names domains and admins,
never a link id or a predicate.

- **A forged path.** Each hop must be created, reported by the vault as a positive triple, and held
  by its listed admin on the default curve. A link an outsider created or holds, or one held on
  another curve only, is refused.
- **Cycles and self-loops.** They are links like any other, valid only while an admin holds them.
  The path is a list of at most 8 hops that the redeemer gives, so nothing loops: a cycle only
  lengthens a walk.
- **A domain repeated on the path.** The depth is its first place (`_depthOf`, `:882-889`), and
  every hop up to it is checked, and proven under a root. A later occurrence adds hops above the
  domain only.
- **The DAO in the middle.** A hop out of the DAO needs `(DAO, is subdomain of, X)` held by a
  listed admin: only the admins can make one.
- **An empty path.** Accepted only when the session is the DAO: no link is read, the depth is 0 for
  a link on the DAO, and any other domain is refused. An own vote on `(entry, best of, DAO)` passes
  so (`test_Path_IsEmptyWhenTheSessionIsTheDao`); a delegated one also needs an admin's schedule of
  the DAO.
- **Two links, two paths.** Each link of a chain reads its own args, so a redeemer may give each
  link another path, but each must hold for its link, and the execution's term ids pin one session
  for all of them (`_validateEntries`, `:829-843`). A voice reaches no further than its narrowest
  link.

An accepted vote so proves that the hops up to the domain are a walk of `depth` admin-held links,
leaves of the root under one, from the session to the domain: the session lies at most `maxDepth`
links below the domain on the graph the admins hold, and the domain reaches the DAO on it. The
reviewer's property test checks exactly this. It builds a random graph of six nodes, the DAO among
them, in which each ordered pair, self-loops included, is absent, created by anyone, held by an
unlisted account, held on another curve, a decoy on the other predicate, typed a counter-triple, or
held by the admin, each link in the snapshot or not. It draws the session, the domain (on the path
or anywhere, an id off the graph included), the depth (0 to 8), a root or none, an own or a
delegated vote, a random walk with forged hops then most often the climb to the DAO, hop admins
with a stranger now and then, and proofs. When the vote passes, the session must lie within the
depth below the domain by breadth-first search over the admin-held links (the snapshot's, under a
root), and the domain must reach the DAO; and whenever that holds within 8 hops, the shortest
witness must pass. Over 4,000 fixed seeds, 594 random paths passed: 301 with a repeated node, 185
with the DAO before the end, 55 empty, 228 under a root, 147 own votes and 463 with hops above the
domain; 1,717 witnesses passed. 50,000 fuzz runs pass as well. The test fails on each of three
mutants: the depth one lower (`return i_;` at `:886`), the last hop below the domain left unproven
(`i_ + 1 < depth_` at `:870`), and the hops into the DAO left unheld (`:908`). The committed tests
kill the first and the third, not the second (D-2).

So no: a redeemer cannot make a link vote outside its domain or beyond its depth. Both are measured
on the graph the admins hold, which is the design (ADR 0150), and what the admins can do with that
graph is the subject of the section after next.

### The hops above the domain, read live under a root

Under a root the hops below the domain must be leaves, and the hops above it are read on the live
tree. The hops above decide where the domain hangs, not what lies below it: every session a vote
can name is reached from the domain through proven leaves, whatever the path does above. A link
added after the signature, above the domain or beside it, adds no session below it, and a domain
the admins move votes where it now hangs, as long as its new links are held (ADR 0154). The root
fixes links, not holders: a leaf an admin stops holding stops the votes through it
(`test_RevertWhen_ALinkOfTheSnapshotIsNoLongerHeld`). A link of depth 0 under a root proves
nothing, since nothing lies below its domain. An inner node cannot pass for a leaf: a leaf hashes
32 bytes and a node 64, and the contract hashes the link id it computed, not a value the redeemer
gives. Nothing opens, and the property test's 228 passing votes under a root, with their hops above
the domain, agree.

### What a compromised admin can do with the tree, and what the Safe does then

This extends "An admin key compromised" in the first section's "Oracles / external data". Today the
Safe is the only listed admin (one `AdminSet`, at block 12,880,864), and it is also the owner, the
pauser and the Timelock's proposer: a stolen admin key is a stolen signer key of the Safe, one of
three, with every power "What a compromised Safe can do" lists, the instant upgrade included. The
tree's powers matter on their own once another admin is listed. A listed admin's key can:

- **Attach a session anywhere.** Hold `(X, is subdomain of, D)` for any domain D, or
  `(X, is domain of, DAO)`, and schedule X. From the next vote on, every live-tree delegation whose
  domain lies within its depth above X covers X: a new session, so one more use and one more cap
  for each of them, once per session the admin files. A delegate or a relay must still redeem.
  Every deposit goes to the owner's wallet, on the default curve, on `(entry, best of, X)`, where an
  accomplice who holds the vault first takes part of the entry fees; the owner can withdraw the
  rest. In v2 anyone could file a quest under the collection, and an admin's schedule opened it to
  the collection's and the DAO's links; v3 lets only admins file, and extends the reach to every
  domain, one-quest links included (D-1). A session hung right under the DAO is reached only by
  the manager links, which are their owners' own votes, and by delegations on the DAO, which the
  app no longer signs (ADR 0155).
- **Shorten a distance.** The depth is counted on the admin-held graph of the vote's block: a
  shortcut link brings any session within any live-tree delegation's depth. Only a snapshot root
  fixes what a delegation reaches.
- **Detach.** Stop holding links it alone holds: every vote under them stops, own votes included,
  which is new in v3, until a listed admin holds them again. No TRUST moves.
- **Add cycles.** `(DAO, is subdomain of, X)` and self-loops are accepted links, and only lengthen
  walks (the property test above).

It cannot move TRUST other than by a deposit for the owner on the default curve (the receiver
check, and the manager link's three framework caveats, ADR 0130); pass a cap or use a delegation
twice in a session; revive a revoked delegation; reach past a root; make an unlisted account's
links count (`NotAnAdmin`); or upgrade, pause or change the admin list.

The Safe pauses at once if budgets are being drawn, then delists the admin with
`setAdmin(admin, false)`, which withdraws every link and schedule it holds from the next vote on
(`test_RevertWhen_TheLinksAdminWasRemoved`). In the same batch the Safe holds the legitimate links
that admin alone held, or the votes under them stay stopped; then it unpauses. Members revoke the
delegations they no longer trust, or the manager link (ADR 0039), and vote from the wallet directly
meanwhile. They see an attachment only if the app shows the tree's links and their holders, the
tree explorer of the Mission 11 screens, not built yet.

### The upgrade of the live proxy

Read on 1155 at block 12,886,634, from the public RPC, read only, and the same on the local fork at
block 12,884,881:

| Read | Value |
| --- | --- |
| `Initializable` slot `0xf0c5…6a00` | 1: version 1, not initializing, so `reinitializer(2)` runs |
| ERC-1967 implementation slot | `0x0771…6b98`. Its runtime is the v2 build of `80641d26` (15,467 bytes) once the UUPS `__self` immutable (three copies of its own address) is zeroed, the metadata hash included |
| Namespace members 0 to 12 | The manifest's settings, roles and admin list; member 13 zero |
| `getMinDelay()` of the Timelock, `paused()`, `owner()`, `isAdmin(Safe)` | 0, false, the Safe, true; one `AdminSet` since the deployment, and no `DelegationUsed` |
| `is domain of`, `0x53ad…1f83` | A created atom, `ipfs://bafkreidg…2ujda`, the data `test/fork/MainnetLaunch.fork.t.sol:52` names; `calculateTripleId(collection, is domain of, DAO)` is the runbook's `0x5cb0…b5b0` |
| The runbook's three links | Created, vault type 1; the Safe holds 0 shares on each, on curve 1, the vault's default |

- **The reinitializer runs in the upgrade's call, and only there.** The Timelock calls
  `upgradeToAndCall(new implementation, initializeDomainTree(is domain of))`: `_authorizeUpgrade`
  passes for the Timelock only (`:743-745`), the implementation is set, and the setup runs by
  `delegatecall` in the same call with `msg.sender` still the Timelock, which its own check asks
  (`:450`). Nobody can run it first: v2 has no such function and no fallback, and on v3 it is the
  Timelock's alone (`testFuzz_RevertWhen_InitializeDomainTreeByAnyoneButTheTimelock`). It runs once
  (`test_RevertWhen_InitializeDomainTreeRunsTwice`), never on the implementation
  (`test_RevertWhen_InitializeDomainTreeRunsOnTheImplementation`), and lands with the upgrade
  (`test_InitializeDomainTree_RunsInTheUpgradesOwnCall`). At version 2, `initialize` stays refused.
- **The layout.** Member 13 is appended and nothing moves. The flags v2 wrote keep their slots and
  their keys, since v2's quest id is v3's session id.
- **Links signed for v2.** The three v2 lengths still decode, with depth 5 and no root, so every
  link signed before the upgrade votes after it (`test_Depth_ShorterTermsReachFiveLevels`,
  `test_Depth_ShorterManagerTermsReachFiveLevelsForTheOwnVote`). What they reach: D-1.
- **Args encoded for v2, after the upgrade.** v3 reads seven head words where v2 wrote four, so the
  fifth word, v2's entry count, becomes the path's offset: the decoder reverts with `Panic(0x41)`
  for 1 to 31 entries and with no data for 32 (the reviewer's proof, every count, own and
  delegated). The revert comes from `getArgsInfo` (`:668`), which is pure, after view calls only:
  no deposit, no flag. The user operation fails (`UserOperationEvent.success` false), its key pays
  the gas, and the member votes again with v3 args. The failure mode is safe. It is also avoidable:
  v2 decodes v3 args, whose first four head words are v2's, and votes on them, own and delegated
  (the reviewer's proof on `80641d26`). The app can send v3 args to both versions at once, and keep
  its version switch for the 224-byte terms only, which v2 refuses with `InvalidTermsLength(224)`
  (D-3). `cded374d` builds the switch the plan describes, v3 args where the enforcer answers
  `IS_DOMAIN_OF_ID()`, and its message says the own, carrier and delegate votes do not pass the
  path yet. Until the release that passes it is live, every vote through a delegation account
  fails from the upgrade on, closed as above, and members vote from the wallet directly.
- **The Safe's two batches.** Batch 1 holds the three links on curve 1 and changes nothing for v2,
  which reads no link. Were batch 2, the upgrade, to land first, every vote under the DAO, own votes
  included, would revert `LinkNotHeld` until batch 1 lands: closed, no TRUST at risk, and no vote.
  Batch 1 goes first, as the runbook orders.

### The default curve

ADR 0154 ("Consequences") and the plan ("Limits") say it plainly: if the vault's default curve
changes, no vote on a session under the DAO passes, own votes included, until the admins hold the
links on the new curve. That is clear enough on the effect. Two points are left out. The change is
not new in kind: in v2 it already stopped every vote until the app deposited on the new curve, and
every delegated vote until the admins held the schedules on it (first section); v3 adds the own
vote to what the admins' positions gate, and the positions to hold again grow with the tree. And
nothing says who notices the change, which Intuition's governance can make at any block with no
event from the enforcer, nor what the Safe sends then: the vault's minimum on every link of the
tree, from the DAO down, and on every live schedule, on the new curve. Until then members vote
from the wallet directly (D-5).

### Threat model (security.md), for this diff

- **Reentrancy: clean.** The new external calls are four view calls per hop to the vault of the
  settings, `calculateTripleId`, `isTermCreated`, `getVaultType` and `getShares` (`:904-908`), made
  as `STATICCALL`; none goes to an address the redeemer names. The one write, the flag, still
  follows every call (`:689`). `initializeDomainTree` reads `isTermCreated` before it writes.
- **Access control: clean.** `initializeDomainTree` is `reinitializer(2)` and the Timelock's
  (`:448-450`); nothing else is new, and the printer's table agrees.
- **Integer arithmetic: clean.** No `unchecked`. `hops_ - 1` runs only when `hops_` is not 0
  (`:858`), `i_ + 1` is at most 8 (`:886`), and the depth comparison has no arithmetic.
- **Input validation: clean.** The path, its admins and its proofs as above; a signed depth above
  8 is refused (`InvalidMaxDepth`, `:700`); `initializeDomainTree` refuses a zero or uncreated id,
  and takes any created term (D-6).
- **Front-running / MEV: clean.** A vote reads the tree of its block, so order decides only whether
  it lands before or after an admin attaches, detaches or moves a domain. Nothing else depends on
  order. The Safe's batches: above.
- **Signature replay: clean.** The depth and the root are in the signed terms; the path, the hop
  admins and the proofs are args, outside the signature and verified on chain. Terms of 224 bytes
  and terms of 160 are two different signed delegations.
- **Oracles / external data.** The admins' positions on links join their positions on schedules as
  the trusted input: the section on a compromised admin above.
- **DoS via unbounded loops: clean.** The path loop and `_depthOf` are bounded by
  `MAX_PATH_HOPS = 8`, checked first (`:856`). Each proof's length is the redeemer's, and only its
  own call pays for it; the outer array is checked against the depth before any proof is read
  (`:864`).
- **Upgradeability: clean.** Above, and `slither-check-upgradeability` under "Slither".
- **Events: clean.** `initializeDomainTree` emits `DomainTreeInitialized` and OpenZeppelin's
  `Initialized(2)`; `beforeHook` still writes only the flag, with `DelegationUsed`. No silent write.

### Slither

| Detector | Count (at `ec440a1b`) | Triage |
| --- | --- | --- |
| `naming-convention` (info) | 35 (33) | Accepted: the two new results are `initializeDomainTree`'s `_isDomainOfId` and `IS_DOMAIN_OF_ID()`, named like the other settings (ADR 0113) |
| `calls-loop` (low) | 6 (2) | Accepted: the four new results are `_validateLink`'s view calls (`:904-908`), in the path loop bounded by `MAX_PATH_HOPS`, to the vault of the settings; a revert there refuses the vote, which is the intent |
| `unused-return`, `uninitialized-local`, `timestamp`, `assembly` | 2, 1, 1, 1 | As triaged before: the curve registry and the mode's selector; `receiver_` (`:798`), assigned on both accepted branches; the window; the namespace's slot |
| `slither-check-upgradeability`, v2 to v3 | 4 | Twice "needs to be initialized" (info). `multiple-new-reinitializers` names `initialize` and `initializeDomainTree`: `initialize` counts as new only because the rename changed the name of its `Config` type; it ran at version 1 on the proxy and stays refused. The variable checks find no ordinary state variable to compare: the namespace is `check.sh`'s and the layout test's |
| `slither-check-upgradeability`, v3 alone | 1 | "Needs to be initialized" (info) |

### Gas

`beforeHook` in the proxy's frame, from `-vvvv` traces. The unit rows run on the mock vault, against
the rows recorded at `ec440a1b` for v2, whose `src/` is `80641d26`'s. In the uncooled 8-hop row the
links are written in the test itself, so their slots read warm; the cooled rows make every account
cold first (`vm.cool`), as a new transaction finds them.

| Path | v2 | v3 |
| --- | --- | --- |
| Unit, a delegate's first use, a quest (2 hops) | 109,556 | 132,541 |
| Unit, the wallet's delegated vote, a quest | 109,556 | 132,541 |
| Unit, delegated on a counter-triple | 110,451 | 133,435 |
| Unit, own vote, DAO domain, a quest (2 hops) | 44,281 | 67,281 |
| Unit, own vote on the quest's domain | 42,147 | 66,953 |
| Unit, delegated, 224-byte terms on the DAO, depth 5 | - | 132,959 |
| Unit, own vote, 224-byte manager terms, depth 8 | - | 67,382 |
| Unit, delegated under a root, 2 hops, two proofs of 2 | - | 133,824 |
| Unit, own vote, 8 hops, links warm | - | 87,849 |
| Unit, 8 hops cooled: own vote / delegated / delegated under a root, eight proofs of 3 | - | 134,349 / 199,914 / 215,928 |
| Unit, refused: the tree not set / an empty path off the DAO / an unlisted hop admin | - | 33,392 / 31,474 / 41,903 |
| Fork of 13579, a one-quest delegation's vote | 134,168 | 164,001 |
| Fork, the wallet's delegated vote: delegation link + manager link | 134,182 + 52,043 | 164,205 + 68,066 |
| Fork, a DAO delegation on two quests | 136,302 / 96,802 | 164,329 / 116,829 |
| Fork, own vote through the manager link, twice | 51,987 / 22,487 | 84,021 / 38,521 |

The fork rows ran both versions on the same local fork, `80641d26`'s suites for v2. A hop read cold
costs about 11,200 gas on the mock and about 15,000 on the fork, where its four calls alone take
1,103, 6,055, 3,718 and 3,275. A quest vote pays about 23,000 more than in v2 on the mock and
30,000 on the fork. An 8-hop vote pays about 67,000 more than a quest vote on the mock, and by the
same count about 90,000 on the fork, which has no 8-hop test: near 255,000 for a delegation link's
frame and 175,000 for an own vote. Every link of a chain pays its path, as the plan says: a
delegated vote checks it on the delegation and again on the manager link.

`forge test --gas-report`, unit suites: the implementation's deployment costs 4,037,243 gas for
18,558 bytes of init code (3,424,069 and 15,723 at v2), and its runtime is 18,302 bytes (15,467),
6,274 under EIP-170. In the implementation's frame `beforeHook` runs from 1,524 to 197,048 gas,
median 43,006, over 172,192 calls; `initializeDomainTree` costs at most 39,951, `upgradeToAndCall`
49,965, `initialize` 364,746 and `setAdmin` 26,705.

### Code maturity

Unchanged from the scorecard at `ec440a1b`, with two remarks. Testing stays Moderate (2): every new
check has its revert test, and its fuzz where it takes a number, and coverage is 100%, but one
mutant of the proof loop passes every committed test (D-2) and both campaigns run on one tree shape
(D-4). Decentralization stays Weak (1) at the launch, and the tree
gives a listed admin one more power, what a live-tree delegation reaches; today that admin is the
Safe.

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| D-1 | Low | `src/QuestVoteEnforcer.sol:703-715` (the three v2 lengths read `DEFAULT_MAX_DEPTH`) and `:330`; ADR 0153, "Decision" (third bullet) and "Consequences"; v2's rule at `80641d26:contracts/src/QuestVoteEnforcer.sol:751-753` | v2 let a link on one quest vote in that quest only, and a link on the collection in the quests filed under it. After the upgrade both read depth 5: a member who delegated Quest #1 alone now delegates every session a listed admin files up to 5 levels below Quest #1, each with one more use and one more cap, as many as the admin files, whether the admin files rounds under a quest in good faith or holds a stolen key. The deposits still go to the owner's wallet, on the default curve. ADR 0153 says a v2 link reads depth 5 "as if signed with it", and its consequences name the manager link only: nothing tells a member whose v2 link names one quest. ADR 0155, accepted during this pass, keeps the app from signing on the DAO for the same reason, a voice reaching domains added later without its owner's say. On 1155 no `DelegationUsed` exists yet, and members sign v2 links from 2026-12-23 until the upgrade | Before the upgrade, choose in a new ADR that supersedes ADR 0153 in part: accept it in writing, the app showing each v2 link's reach as "5 levels below" its domain; or read a v2 delegation's or relay's depth from its domain, 0 on a quest, 1 on the collection, 2 on the DAO, which keeps a quest link on its quest and a collection link on the sessions filed under the collection, as in v2, and keep 5 for manager links (a change to `getTermsInfo`, with a test per domain). Settled in spec ADR 0156: accepted in writing (user, 2026-12-23), the enforcer unchanged, the app showing "5 levels below"; nothing is filed under a quest for now |
| D-2 | Low | `src/QuestVoteEnforcer.sol:869-874` (the proof of each hop with `i_ < depth_`); `test/QuestVoteEnforcer.t.sol:1909-2025` (the snapshot tests) | No committed test refuses the hop into a link's domain under a root, the last hop below it: in every test that expects `LinkNotInSnapshot`, the link outside the root sits further down. The mutant `snapshot_ && i_ + 1 < depth_` at `:870`, which skips that hop's proof, passes all 348 tests of `forge test`, and no fork suite uses a root. Under it, a delegation on the quests signed with a root votes in a quest filed under the quests after the signature, the case ADR 0151 exists to refuse, and a delegation on the DAO in a domain hung from the DAO after it. A refactor of the proof loop that made this mistake would pass CI | Add the reviewer's `test_RevertWhen_AQuestFiledAfterTheSnapshotIsVotedIn` to `test/QuestVoteEnforcer.t.sol`: under the root of the two quests' links, on terms on the quests with depth 5, a quest an admin files and schedules under the quests afterwards is refused `LinkNotInSnapshot(its link, root)`, and the same vote on the live tree passes. It passes at `e1d16fa4` and fails on the mutant. Fixed in `9f17e58e`: the test is in the suite, and it is the only one of 252 that fails on the mutant |
| D-3 | Info | `src/QuestVoteEnforcer.sol:668` and `:721-723`; `spec/plan/graph-domains.md:136-138` (the app sends v2 args until the enforcer answers `IS_DOMAIN_OF_ID()`, built in `cded374d`); `packages/core/src/delegation/revert-messages.ts` | Args encoded for v2 revert on v3: `Panic(0x41)` for 1 to 31 entries, no data for 32. A user operation built before the upgrade that lands after it fails, with no deposit and no flag, and its key pays the gas; `revertMessage` has a sentence for neither revert at `48d1c686`, so nothing tells the member to vote again | Send v3 args to both versions now: v2 decodes them and votes (the reviewer's proof on `80641d26`). Keep the switch for the 224-byte terms only. Give `Panic(0x41)` and an empty revert from the enforcer a "try again" sentence in `revertMessage`. Settled in spec ADR 0157 (user, 2026-12-23): the app sends the new args to both versions; `getArgsInfo` on the live 1155 proxy and on the 13579 enforcer decodes them as the old ones, and `test_BeforeUpgrade_TheLiveEnforcerVotesWithTheNewArgs` votes with them on a fork of 1155. No sentence is needed: the release sends no v2 args, and a sentence it added could not reach a page loaded before it, whose votes pass again once it reloads (ADR 0157, "Consequences") |
| D-4 | Info | `test/QuestVoteEnforcer.faults.t.sol:627-629` and `test/QuestVoteEnforcer.invariant.t.sol:272-274` (the path is `[collection, DAO]`, or `[collection]` as a fault); `spec/plan/graph-domains.md:148-149` | Both campaigns vote on the fixture tree only: no cycle, self-loop, link from the DAO, repeated domain, root, or path of more than two hops, and no committed test ties a passing vote to the graph the admins hold: of the reviewer's three mutants, the committed tests kill two (D-2 is the third). The plan's "Upgrade" test, from a v2 proxy, has no committed counterpart at `e1d16fa4`; `71d12264` adds `test/fork/UpgradeToDomainTree.fork.t.sol`, not reviewed here | Add the property to the suite: random graphs with cycles, links from the DAO, decoys and roots, random walks, and the checks by breadth-first search, soundness and completeness (the reviewer's `ReviewerProofs.t.sol` is one way to write it). Review `UpgradeToDomainTree.fork.t.sol` before the upgrade |
| D-5 | Info | ADR 0154, "Consequences" (`spec/adr/0154-every-links-path-reaches-the-dao.md:45-47`); `spec/plan/graph-domains.md:118-120` | What a change of the default curve does is written; how it is noticed and undone is not. Intuition's governance can change it at any block, and from then every vote through the enforcer stops, own votes included, until the Safe holds every link of the tree and every live schedule on the new curve | Write the recovery into the plan's runbook: who watches `getBondingCurveConfig`, and the Safe's batch, the vault's minimum on each link from the DAO down and on each live schedule, on the new curve. Give `LinkNotHeld` on an own vote its sentence in the app |
| D-6 | Info | `src/QuestVoteEnforcer.sol:448-455` | `initializeDomainTree` takes any created term: a triple id, or the `is subdomain of` id, passes. The tree then fails closed, no vote under the DAO passes, and since version 2 runs once, only an upgrade with a setup at version 3 can set the right id. The runbook pins `0x53ad…1f83`, checked above, and Den's hash check covers the batch | No change needed with the runbook's checks. A later version could also refuse a term whose vault type is not an atom's (`getVaultType` is 0 for an atom), which still cannot tell a wrong atom |
| D-7 | Info | `script/DeployQuestVoteEnforcer.s.sol:177-246` (unchanged: `initialize` only); `src/QuestVoteEnforcer.sol:444-446` | A proxy deployed from this branch's script has no `is domain of` until the Safe calls `initializeDomainTree` through the Timelock, and the script neither does it nor prints it: votes under the DAO fail closed until then. A later version's setup at version 3, run first on a fresh proxy, would lock `initializeDomainTree` out for good | Print the next step in the script's log, or schedule it there; record in the next version's ADR that a fresh proxy runs each setup in its version's order |

The findings left open by earlier passes, L-3, I-1, F-4, F-5, U-5, R-8, A-5, C-2 and C-3, are
untouched by this change.

### Verdict

**PASS** for the upgrade of the 1155 proxy to the implementation built from `e1d16fa4`, whose
`src/` is `48d1c686`'s: no critical, high or medium issue, and `src/` needs no change for it.
Before the Safe's batches: settle D-1 in writing, since members sign v2 links until the upgrade;
add D-2's test, which pins a property the snapshot root exists for; review
`UpgradeToDomainTree.fork.t.sol`; have the app's release that sends v3 args live before batch 2;
send batch 1 before batch 2, each after Den's hash check; and the user's confirmation in the
session, as every mainnet write needs. D-3 to D-7 change no behavior of the contract.

### Review of `UpgradeToDomainTree.fork.t.sol`

**Reviewed:** 2026-12-23
**Commit:** `409b26d0` on `feat/graph-domains` (pull request #110); this subsection is uncommitted.
The file last changed in `b43a8970`, and no line of `src/` or `script/` changed since `48d1c686`,
the source the domain tree pass read
**Reviewer:** the `contract-reviewer` agent
**Scope:** `test/fork/UpgradeToDomainTree.fork.t.sol`, read whole, with the helpers of
`test/fork/DelegationFork.sol` it calls, against `spec/plan/graph-domains.md` ("The launch on v3")
and ADRs 0154 to 0161. The runs and the mutants used copies of the tree outside the repository and
a local anvil fork of 1155 at block 12,895,476; nothing was broadcast
**Toolchain:** forge, cast and anvil 1.7.1, solc 0.8.23

The file rehearses the upgrade itself, on the live proxy, Timelock, Safe, vault and links, in the
plan's order, and its eight tests fail for the reasons they name: each of six mutants of the
upgrade's mechanics fails at least one of them. It does not rehearse the launch as ADRs 0158 and
0159 now set it. Every vote after the upgrade runs under a 128-byte manager link read at depth 5,
and its only 224-byte links are delegations on the DAO, which the app never signs (ADR 0155). No
fork suite, on 1155 or 13579, redeems a 224-byte manager link, a delegation on every quest at depth
8 or on one quest at depth 0, a relay with a depth, or a carrier's vote through delegation accounts
(ADR 0059; the 13579 suite's three voices in one call, `QuestVoteEnforcer.fork.t.sol:974-988`, are
96-byte links a wallet redeems), and this file never refuses a vote outside the window. A v3 that
refuses depth 8, one that reads a 224-byte manager link as a delegation, and one with no delegation
window each pass all eight tests (E-1, medium). One low finding on stale comments (E-2), one on
batch 2's bytes (E-3), four informational (E-4 to E-7).

**Runs.**

| Check | Result |
| --- | --- |
| `forge build --deny warnings` | No warning |
| The file on the public RPC of 1155, as given (latest block) | 8 pass |
| The file on the local anvil fork, block 12,895,476 | 8 pass |
| `forge test`, no RPC | 14 suites: 349 pass, 0 fail, 7 skipped (the fork suites); the unit suite 252, with D-2's test |
| `forge coverage --no-match-path 'test/fork/*' --report summary` | `src/QuestVoteEnforcer.sol` 100% lines (240/240), statements (319/319), branches (64/64), functions (43/43) |
| Read on 1155, block 12,895,476 | The proxy runs `0x0771…6b98` at version 1, unpaused. The Timelock's delay is 0; its only `RoleGranted` events (block 12,880,858) give the Safe the proposer, executor and canceller roles, none open, and nothing was ever scheduled. The Safe (1.3.0, 1 of 3) holds 4.1 TRUST and no share on the three links. Word 4 of `getGeneralConfig()`, the minimum the file reads, is 0.01 TRUST: batch 1 costs 0.03. The Safe deposited nothing since the graph batch (block 12,877,096): neither quest is scheduled yet |
| Gas, `-vvvv` traces and `--gas-report` on the fork | Batch 1's deposits 178,909, 110,009 and 110,009; batch 2's `schedule` 31,335 and `execute` 58,954, `initializeDomainTree` 46,283 of it; the Safe's own cost on top. `beforeHook` in the proxy's frame from 13,214 to 163,956 over 12 calls |

**The batches and the pranks.** setUp checks the live proxy's implementation, version, Timelock,
owner and admin, and recomputes the three links and `is domain of` on the chain (`:85-99`).
`_backTheLinks` (`:121-129`), then `_scheduleTheUpgrade` and `_executeTheUpgrade` (`:142-152`), send
the plan's calls in its order: the vault's minimum on each link, then
`upgradeToAndCall(v3, initializeDomainTree(0x53ad…1f83))` at delay 0, with no predecessor and no
salt. The Timelock still checks its roles, so the file shows the Safe holds them. The reinitializer
runs in the upgrade's call (`DomainTreeInitialized`, version 2) and never again, not even from the
Timelock. The pranks:

- `vm.prank(SAFE)` before each deposit of batch 1 and each Timelock call of batch 2: fine. What is
  under test is what the Safe's address holds, roles and links, not the Safe's signature, which
  Den's hash check and the runbook's `execTransaction` run of the graph batch cover. Batch 2's own
  bytes are never run (E-3).
- `vm.prank(SAFE)` in `_scheduleBy` and `_linkBy`, and the fixture creator's: fixtures, fine.
- `vm.prank(TIMELOCK)` before the second `initializeDomainTree` (`:264`): fine. It stands for a
  later Timelock operation, the one caller the function's own check lets through.
- `vm.prank(dm)` in `_redeemAs`: fine. It skips only the delegation account's user-operation
  signature; every delegation's signature is checked for real (ERC-1271 on the voting account and
  on the delegation account), and three votes go through the EntryPoint with the browser key.
- `vm.deal(SAFE, SAFE.balance + 10 ether)` (`:104`): the one thing the fork makes easier. At this
  block the Safe holds 4.1 TRUST for batch 1's 0.03, so it hides nothing today (E-6).

There is no `vm.store`, `vm.etch`, `vm.mockCall` or `vm.warp`. Two things are not the real chain's:
the implementation is the fork's `new QuestVoteEnforcer()` (`:115`), not the one step 1 deploys
(E-3), and before batch 2 nothing pins on the live v2 that only the Timelock upgrades it (E-4).

**Do the tests fail for the right reason.** Each expected revert of a vote names its error and its
arguments, and comes from the leaf link, whose hook the DelegationManager runs first; the bare
`expectRevert()` (`:238`) stands for v2's missing `IS_DOMAIN_OF_ID()`, which reverts with no data.
Mutants of `src/`, on a copy:

| Mutant | The eight tests |
| --- | --- |
| `initializeDomainTree` without `reinitializer(2)` (`:448`) | 2 fail: `RevertWhen_TheTreeIsSetAgain`, and `SetsTheTreeAndKeepsEverySetting` at version 1 |
| `isDomainOfId` moved before `delegationManager` (`:173-177`) | 6 fail (`NotDelegationManager`, "a setting moved") |
| `initializeDomainTree` writes `subdomainOfId` (`:453`) | 5 fail |
| The use flag not read (`:760`) | 1 fails: `ADelegationSignedBeforeVotesAfterAndItsUseStays`, on the flag v2 wrote |
| A hop's holder not read (`:908`) | 1 fails: `RevertWhen_TheSafeHasNotBackedTheLinks` |
| The depth one lower (`:886`, `return i_;`) | 1 fails: `ADomainAddedAfterwardsVotesByTheSameRules` |
| Depth 8 refused (`:700`, `>=` for `>`) | All 8 pass; the unit suite fails `test_Depth_TheMostReachesEightLevels` |
| A 224-byte manager link read as a delegation (`manager` zeroed after `:699`) | All 8 pass; the unit suite fails 3 tests |
| No delegation window (`:687` removed) | All 8 pass; the unit suite fails 9 tests, and the 13579 fork suites hold window refusals (`DelegationManager.fork.t.sol:366-371`) |

The last three are E-1. With `_upgrade()` emptied in the file, five tests fail and
`ADelegationSignedBeforeVotesAfterAndItsUseStays` still passes (E-5). The share count asserted after
the expected panic (`:340`) holds by construction of a revert; it is harmless.

**What the file covers, and what the launch still needs.** It covers batch 1 then batch 2 on the
live addresses, and the refusal of every vote, own votes included, when batch 2 comes first
(`LinkNotHeld`); the settings, roles, admin and use flags kept across the upgrade; the new args on
the live v2 (ADR 0157) and the old args refused on v3; a 96-byte delegation on the quests signed
before the upgrade voting after it, and refused in a domain beside the quests (`DomainNotOnPath`);
an own vote under the 128-byte manager link; 224-byte delegations on the DAO at depths 1 and 2, in
a domain the Safe adds afterwards (`SessionTooDeep(2, 1)`). Missing, each link encoded as
`abi.encode(QuestVoteEnforcer.Terms)` and naming the delegate's manager link, as `delegations.ts`
names it today (ADR 0039):

1. **The manager link at depth 8.** After both batches, the owner's browser key votes on quests 1
   and 2 under a 224-byte manager link on the DAO at depth 8, outside the window too, and no flag is
   set. The same link reverts `InvalidTermsLength(224)` on the v2 proxy before batch 2, and votes
   once batch 2 lands, with no new signature.
2. **Every quest at depth 8.** A delegation on the collection at depth 8, under that link, votes
   once on quest 1 and once on quest 2 in the window; a second vote on quest 1 reverts
   `DelegationAlreadyUsed`; a vote in a domain hung beside the quests reverts
   `DomainNotOnPath(collection)`.
3. **One quest at depth 0.** A delegation on quest 1 at depth 0 votes on quest 1, and reverts
   `DomainNotOnPath(quest 1)` on quest 2 and `SessionTooDeep(1, 0)` on a session the Safe files under
   quest 1.
4. **Relays.** The delegate of 2 relays at depth 0 on quest 1 to a third member, who votes on quest
   1 and is refused on quest 2; a relay at depth 8 under the delegation of 3 is refused under quest
   1 by that delegation's `SessionTooDeep(1, 0)`: the narrowest link (ADR 0153).
5. **A carrier's vote** (ADR 0059). One user operation of the delegate's key with two contexts, its
   own manager link alone and the owner's chain of 2, on quest 1 in the window: shares on both
   wallets, the delegation's flag set, neither manager link's.
6. **The window and step 6** (ADRs 0160, 0161). The delegation of 2 reverts `OutsideDelegationWindow`
   one second before start + 3 days and one second after end − 1 day, while the own vote of 1 passes
   at both times. Before the Safe schedules a quest, the same vote, its witnesses naming the Safe and
   the dates the scheduling batch will use, reverts with the window check's own error
   (`ScheduleAtomMissing` or `ScheduleTripleMissing`): the expected revert of step 6's live
   simulation. setUp schedules both quests, so this needs a session of its own.
7. **The wrong order, undone.** In `RevertWhen_TheSafeHasNotBackedTheLinks`, `_backTheLinks()` after
   the refusal, and the same own vote passes: the plan's "until batch 1 lands".
8. **Only the Timelock, before batch 2** (E-4). On the live v2, `upgradeToAndCall` from the Safe and
   from an outsider reverts `NotTheTimelock`, and `initializeDomainTree` reverts; on the new
   implementation, `InvalidInitialization`.
9. **The deployed implementation** (E-3). Once step 1 is done, the suite upgrades to its address,
   after asserting its runtime is the build's with the `__self` immutable masked.

Tests 1 to 6 are E-1's fix; 7 to 9 are recommended before batch 2. A link signed for v2 on one
quest (ADR 0156) stays untested on a fork; no member is to sign one (ADR 0158).

**Against the plan and ADRs 0154 to 0161.**

- Every manager link after the upgrade is 128 bytes (`_managerQve`, `:166-168`), while the plan's
  step 5 has the app sign 224-byte terms from the upgrade on and step 6 checks an own vote under
  them (ADRs 0158, 0159): E-1.
- The new delegation of `AnOwnVoteAndANewDelegationVoteOnTheQuests` (`:356`) and the 224-byte ones
  of `ADomainAddedAfterwardsVotesByTheSameRules` (`:386-387`) name the DAO, which ADR 0155 says the
  app never signs. The enforcer accepts them, as ADR 0155 decides, so the tests are right about the
  enforcer; they rehearse a shape the launch does not use, in place of ADR 0159's: E-1.
- `V2Args`'s comment (`:53-54`) has the app send the old args until the enforcer answers
  `IS_DOMAIN_OF_ID()`, which ADR 0157 replaced, and the contract's NatSpec (`:26-32`) cites the
  plan's "Testnet and mainnet", which `409b26d0` renamed "The launch on v3": E-2.
- setUp schedules both quests before batch 1 (`:111-112`), where the plan's step 7 schedules them
  after the upgrade. Both versions read a schedule alike, so no outcome changes, but step 6's
  state, a quest with no schedule, cannot be shown (missing test 6).
- The rest agrees: batch 1 before batch 2, delay 0 asserted before the schedule (`:143`), the
  reinitializer in the upgrade's call, the args of ADR 0157 on both versions, depth 5 for a link
  signed for v2 (ADRs 0153, 0156), no 13579 step (ADR 0161). Outside the file, the plan's "Tests"
  still asks for the upgrade "the same on 13579" (`spec/plan/graph-domains.md`, the **Fork** line),
  which ADR 0161 drops. ADR 0162, committed in `e3ae0d14` during this review with no change under
  `contracts/`, lets a chain mix the layouts: the file's 224-byte delegations under a 128-byte
  manager link (`:345-364`, `:383-410`) are such chains, and on 1155 no member signs a shorter
  layout, since the app goes live after the upgrade (the plan's last paragraph of "The launch on
  v3"), so it asks for no further test. The domain tree pass asked for the release that sends v3
  args to be live before batch 2; the plan now releases the app after the upgrade (step 5), which
  is safe while no member has signed on 1155 (ADR 0158), since no vote goes through a delegation
  account before then.

**Threat model (security.md).** No contract changed (`git diff 48d1c686..409b26d0 --
contracts/src contracts/script` is empty), so the domain tree pass's checklist holds. For what this
file rehearses:

- Reentrancy: clean. The upgrade's setup makes one view call, `isTermCreated`, before its write.
- Access control: the upgrade and the reinitializer go through the Timelock, which the Safe alone
  drives; pinned after the upgrade, not before it (E-4).
- Integer arithmetic, input validation, signature replay, DoS: unchanged, pinned by the unit suite;
  the file adds no contract.
- Front-running / MEV: clean. Batch 2 schedules and executes in one Safe transaction, the Safe the
  only proposer and executor, so nobody runs the operation between its two calls.
- Oracles: the links batch 1 backs join the schedules as the admins' input; `LinkNotHeld` pins it.
- Upgradeability: the layout, settings, roles and v2's flags pinned on the live proxy (the layout
  mutants above); the deployed implementation is not rehearsed (E-3).
- Events: `Upgraded`, then `DomainTreeInitialized`, asserted on the proxy.

**Findings.**

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| E-1 | Medium | `test/fork/UpgradeToDomainTree.fork.t.sol:166-168` (`_managerQve`, 128 bytes), `:172-198` (`_delegateWithDepth`, used on the DAO only), `:345-364`, `:383-410`; `test/fork/DelegationFork.sol:206-208` (`_qve`, 96 bytes); ADRs 0158 to 0161; the plan's "The launch on v3", steps 5, 6 and 8 | From the upgrade on, members sign only 224-byte links: the manager link at depth 8, delegations and relays on every quest at 8 and on one quest at 0. The file redeems none of them, nor a relay, nor a carrier's vote, and no delegated vote meets the window; no other fork suite signs 224 bytes. So the launch's only rehearsal (ADR 0161) passes whole under a v3 that refuses depth 8, which would refuse every link the app signs at 8 and, with the manager link, every vote through a delegation account; under one that reads a 224-byte manager link as a delegation, which would make every own vote capped, once per quest and inside the window; and under one with no window, which would let delegates vote at any time. The unit suite kills all three, on the mock vault with the hook called directly, and the 13579 fork suites, which run this branch's code behind a fresh proxy with links of the v2 lengths, kill the third. On 1155, through the DelegationManager, the EntryPoint and the accounts, nothing kills any of them before batch 2 lands. Step 6's live own vote and simulated delegated vote would, on the upgraded proxy and after the app went live in step 5; the first relay and carrier's vote are sent live in the first window, where ADR 0161 answers a defect with new signatures from the members it touches | Add missing tests 1 to 6 to this file, the terms encoded as `abi.encode(QuestVoteEnforcer.Terms)` the way #112 will sign them. Or accept in writing, in an ADR, that the launch's links are rehearsed by the unit suite and step 6's live checks only |
| E-2 | Low | `:26-32` (the contract's NatSpec), `:53-54` (`V2Args`) | The NatSpec cites the plan's "Testnet and mainnet", renamed "The launch on v3" in `409b26d0`, and ADRs 0150 to 0154 only. `V2Args` says the app sends the old args "until the enforcer answers `IS_DOMAIN_OF_ID()`": ADR 0157 has the app send the new args to both versions and drops the old encoder, and `b43a8970` changed the test below the comment, not the comment. A reader of the rehearsal takes the comment's word for what the app sends | Cite "The launch on v3" and ADRs 0154 to 0161; say on `V2Args` that only a page loaded before the release of ADR 0157 still sends them (code.md, "Comments") |
| E-3 | Low | `:115` (`new QuestVoteEnforcer()`), `:133-152` (batch 2's calls under `vm.prank(SAFE)`); finding D-6 | The Safe will sign batch 2 with the address step 1 deploys and the `is domain of` id typed into it; the file upgrades to its own build and never produces the bytes the Safe signs. Den's hash check shows that Den sends what the signer built, not that it is right. An implementation from another commit or other settings goes live as it is; a wrong created term is accepted as `is domain of` (D-6), and since version 2 runs once, only another upgrade with a version-3 setup corrects it. The delay is 0, so the Safe can upgrade again at once; no TRUST is at risk, and every vote under the DAO fails closed meanwhile | Once step 1 is done, take the implementation from an environment variable, assert its runtime is `type(QuestVoteEnforcer).runtimeCode` with the `__self` immutable masked, and upgrade to it (missing test 9). Log batch 2's two calls as the Safe signs them, for the signer to compare with Den's; or send the batch through `execTransaction`, as the runbook did for the graph batch |
| E-4 | Info | `:235-267` | The file pins the reinitializer in the upgrade's call and its refusal afterwards. Before batch 2 it pins nothing of the live v2's guard: the Safe calling the proxy directly, or an outsider calling `upgradeToAndCall(v3, initializeDomainTree(another id))`. That rests on v2's suites at `80641d26` and the runtime match read in the domain tree pass; `MainnetLaunch.fork.t.sol` now deploys this branch's code behind a fresh proxy, so no suite on this branch runs the live guard | Missing test 8 |
| E-5 | Info | `:298-325` | With `_upgrade()` emptied, `ADelegationSignedBeforeVotesAfterAndItsUseStays` passes: v2 votes with the new args (ADR 0157) and refuses the second vote with the same `DelegationAlreadyUsed(bytes32,bytes32)` selector. Five other tests catch an upgrade that does not land, so the suite holds; this test alone does not show that v3 reads the flag v2 wrote | End `_upgrade()` with `assertEq(_implementation(), implementation)`, so every test after it runs on v3 |
| E-6 | Info | `:104` | The deal pays batch 1 and the fixtures alike, so the rehearsal never shows that the Safe can pay batch 1. At block 12,895,476 it holds 4.1 TRUST for 0.03 | In setUp, before the deal, assert the Safe's balance covers three times the vault's minimum; or deal only the fixtures' costs |
| E-7 | Info | `:87`; `contracts/.env.example:18-31` | setUp asserts the v2 implementation, so once batch 2 lands the file fails on a fork of the latest block; `.env.example` lists the two other 1155 suites, not this one | Document its run there, with `INTUITION_MAINNET_FORK_BLOCK` before batch 2 once it lands; or skip the batches when the proxy already runs the deployed v3, so the vote tests check the live state of step 6 |

**Verdict.** **FAIL** for the file as the rehearsal of the launch. Its eight tests are sound, each
fails for the reason it names, and the upgrade's mechanics run on the live addresses in the plan's
order. The links members sign from the first signature, the relays, the carrier's vote and the
window do not, and three mutants that break them pass the whole file (E-1). To pass: missing tests
1 to 6, or E-1 accepted in writing in an ADR; and E-2's comments. Before batch 2, also E-3's run on
the deployed implementation. E-4 to E-7 change no outcome. The last condition of the domain tree
pass is not met yet.

## The launch rehearsal on a new proxy (2026-12-23, spec ADR 0163)

**Commit:** on `feat/graph-domains`, after `10d07bd2`. `src/` and `script/` are unchanged since
`48d1c686`, the source the domain tree pass read
**Scope:** `test/fork/MainnetLaunch.fork.t.sol` and `contracts/.env.example`;
`test/fork/UpgradeToDomainTree.fork.t.sol` removed
**Toolchain:** forge, cast and anvil 1.7.1, solc 0.8.23

ADR 0163 opens the quests on a new v3 proxy, which the deploy script deploys as it deployed v2. The
v2 proxy is not upgraded, so the upgrade rehearsal goes with the upgrade. `MainnetLaunch.fork.t.sol`
is now the launch's rehearsal. It redeems the links the app signs on v3. With `LAUNCH_ENFORCER` and
`LAUNCH_DEPLOYER` set, it also runs on the deployed contracts before the Safe's batch. The
`contract-reviewer` has not reviewed this change yet.

**What the suite checks.**

- **setUp.** It sends the graph batch when the fork predates it. With `LAUNCH_ENFORCER`, it requires
  code at the proxy, the tree not set yet (the Safe's batch has not landed) and `LAUNCH_DEPLOYER`.
  Once the graph exists, the Safe's own balance must cover three times the vault's minimum (E-6).
- **The Safe's batch.** Its five calls are built in one place, `_theSafesBatch`, and sent as the
  Safe. `test_Batch_TheSafesCallsBackTheLinksAndSetTheTree` prints them (`-vv`) for the signers to
  compare with Den's (E-3).
- **The deployed contracts,** in `test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins`, which
  runs with `LAUNCH_ENFORCER` only (E-3, missing test 9):
  - the proxy's runtime is `type(ERC1967Proxy).runtimeCode`, the Timelock's
    `type(TimelockController).runtimeCode`, and the implementation's this build's, with its
    `__self` immutable set to its own address;
  - the settings are `mainnetConfig()`;
  - the Safe is the owner, the pauser, the only admin and the holder of the Timelock's three
    roles; no owner is pending and the enforcer is not paused;
  - the tree is not set, the proxy is at version 1, and the implementation's initializers are
    disabled;
  - the deploying wallet holds no role.
- **The tree is set through the Timelock only, and once.** The Safe or the deploying wallet calling
  the proxy reverts `NotTheTimelock`. The implementation reverts `InvalidInitialization`, and so
  does a second operation through the Timelock (E-4, missing test 8). The Safe calling
  `upgradeToAndCall` directly reverts `NotTheTimelock`.
- **The links of ADR 0159,** each `abi.encode(Terms)` naming the delegate's manager link
  (missing tests 1 to 6, E-1):
  - the manager link on the DAO at depth 8: own votes on both quests, twice on quest 1 before its
    window opens, never marked used, while a delegated vote at that moment reverts
    `OutsideDelegationWindow`;
  - every quest at depth 8: one vote per quest, then `DelegationAlreadyUsed`;
  - one quest at depth 0: `DomainNotOnPath(quest 1)` on quest 2, `SessionTooDeep(1, 0)` under
    quest 1;
  - relays: a relay at depth 0 votes, and one at depth 8 under the one-quest voice is refused on
    quest 2 and under quest 1;
  - a carrier's vote: one user operation with two contexts, shares on both wallets, and only the
    voice marked used;
  - the window to the second: both edges pass, one second outside reverts, and own votes pass;
  - a domain the Safe files under the DAO after the deployment.
- **Step 6's expected revert.** Before any schedule, a delegated vote reverts `ScheduleAtomMissing`
  (missing test 6).
- **The wrong order, undone.** With the tree set first, a vote reverts `LinkNotHeld`. Once the Safe
  backs the links, the same own vote passes (missing test 7).
- **A disabled manager link.** A delegate that disables its manager link stops the voice it
  carries, cast by itself or through the relay it signed (`DelegateLinkDisabled`).
  chenyiheng162-byte's review of the upgrade rehearsal asked for this test on the 160-byte layout.

**Runs.**

| Check | Result |
| --- | --- |
| `forge build --deny warnings` | No warning |
| `forge test`, no RPC | 13 suites: 349 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage --no-match-path 'test/fork/*' --report summary` | `src/QuestVoteEnforcer.sol` 100% lines (240/240), statements (319/319), branches (64/64), functions (43/43) |
| The suite on a local anvil fork of 1155, block 12,897,732 | 34 pass. 2 skipped: the deployed mode without `LAUNCH_ENFORCER`, and the deployment before the graph, which exists |
| The deployed mode: v3 deployed by the script on that fork from anvil's first account, nothing sent to 1155 | 35 pass, 1 skipped (the graph exists) |
| The code check, mutated: one metadata byte of the deployed implementation flipped on the fork, then a block mined | `test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins` fails: "the implementation is not this build's". Without the mined block, forge reads the fork's last block and the test passes. A fork taken after the real deployment involves no `anvil_setCode` |
| E-1's three mutants, on copies outside the repository | Depth 8 refused: 17 of 34 fail. A 224-byte manager link read as a delegation: 7 fail. No delegation window: 5 fail |

**The findings of the upgrade rehearsal's review, after ADR 0163.**

| ID | Now |
| --- | --- |
| E-1 | Answered: missing tests 1 to 6 above, and the three mutants fail the suite |
| E-2 | Closed with the file |
| E-3 | Answered: the deployed mode, and the batch printed from the one place that builds it |
| E-4 | Answered on the new proxy (missing test 8); the v2 proxy is not upgraded |
| E-5 | Closed with the file: no upgrade lands |
| E-6 | Answered in setUp |
| E-7 | Answered in `contracts/.env.example` |

**Open.**

- The `contract-reviewer`'s pass on this rehearsal.
- The Den batch file for the Safe's batch, built from `_theSafesBatch`'s calls, with its hash
  check.

## Reviewer pass of the launch rehearsal on a new proxy (2026-12-23, commit `2c24b51b`, spec ADR 0163)

**Reviewed:** 2026-12-23
**Commit:** `2c24b51b` on `feat/graph-domains` (pull request #110); this section is uncommitted. No
line of `src/` or `script/` changed since `48d1c686`, the source the domain tree pass read
**Reviewer:** the `contract-reviewer` agent
**Scope:** `test/fork/MainnetLaunch.fork.t.sol`, read whole, with the helpers of
`test/fork/DelegationFork.sol`, `contracts/.env.example` and the section above, against ADR 0163 and
the plan's "The launch on v3" (`spec/plan/graph-domains.md`, as committed). The runs and the
mutants used copies of `contracts/` outside the repository, the local anvil fork of 1155 at block
12,897,732, and for the deployed mode a private anvil forked from it, stopped afterwards. Nothing
was sent to 1155 or 13579
**Toolchain:** forge, cast and anvil 1.7.1, solc 0.8.23, Slither 0.11.5

The rehearsal answers E-1. The links the app signs on v3 vote on a fork of 1155 through the
DelegationManager, the EntryPoint and the accounts, and the three mutants that passed the upgrade
rehearsal fail 17, 7 and 5 of its 34 tests, as the section above reports. Every test fails for the
reason it names, and the deployed mode's code check is tight: one flipped metadata byte, or a build
of a mutant, fails it. The Safe's batch is the plan's step 3, call for call. Two gaps remain before
the Safe signs. The deployed mode shows that the Safe holds its roles, not that it alone holds
them: a deployment that also makes another account an admin and gives it every role on the
Timelock passes the whole suite (G-1, medium). And the suite prints the batch's five calls, not the
transaction the signers sign or its hash (G-2, low). Three informational findings (G-3 to G-5).

### Runs

The commands, from a copy of `contracts/` (the deployed mode's addresses are the private fork's):

```sh
forge build --force --deny warnings
forge test
forge coverage --no-match-path 'test/fork/*' --report summary --report lcov
forge test --gas-report
INTUITION_MAINNET_RPC=http://127.0.0.1:8573 forge test --match-path test/fork/MainnetLaunch.fork.t.sol --gas-report
storage-layout/check.sh
forge build --force --build-info && slither . --ignore-compile --filter-paths "dependencies|test|script"
INTUITION_MAINNET_RPC=http://127.0.0.1:8573 forge test --match-path test/fork/MainnetLaunch.fork.t.sol -vv
anvil --fork-url http://127.0.0.1:8573 --port 8591 --chain-id 1155 --gas-limit 30000000
EXPECTED_CHAIN_ID=1155 FOUNDRY_BROADCAST=<scratch folder> forge script \
  script/DeployQuestVoteEnforcer.s.sol:DeployQuestVoteEnforcer --rpc-url http://127.0.0.1:8591 \
  --broadcast --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
LAUNCH_ENFORCER=0x5FC8d32690cc91D4c39d9d3abcBD16989F875707 \
  LAUNCH_DEPLOYER=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 \
  INTUITION_MAINNET_RPC=http://127.0.0.1:8591 \
  forge test --match-path test/fork/MainnetLaunch.fork.t.sol -vv
```

Each experiment on the private fork ran from an `evm_snapshot` and ended with its `evm_revert`.

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 123 files, no warning |
| `forge test`, no RPC | 13 suites: 349 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage` | `src/QuestVoteEnforcer.sol` 100% lines (240/240), statements (319/319), branches (64/64), functions (43/43) |
| `storage-layout/check.sh` | Both baselines match |
| Slither | 46 results, the domain tree pass's, detector for detector: 35 `naming-convention`, 6 `calls-loop`, 2 `unused-return`, 1 each of `uninitialized-local`, `timestamp` and `assembly` |
| The suite on the local fork, block 12,897,732 | 34 pass, 2 skipped (the deployed mode, and the deployment before the graph) |
| The deployed mode: the script's deployment on the private fork from anvil's first account, then the suite | 35 pass, 1 skipped (the graph exists). The script estimates 7,948,040 gas for its three transactions |
| The same with `LAUNCH_DEPLOYER=0x000000000000000000000000000000000000dEaD` | The four tests that read it pass (G-1) |
| One byte of the deployed implementation's metadata hash flipped (`anvil_setCode`, then `evm_mine`) | 34 pass, 1 fails: "the implementation is not this build's" |
| A deployment from a copy of the script that also lists `0x00000000000000000000000000000000DeaDBeef` as an admin and gives it the Timelock's four roles, read back on the fork | 35 pass, 1 skipped (G-1) |
| A deployment of a build without the cap check (`src/QuestVoteEnforcer.sol:679` removed), checked by the unmutated suite | 34 pass, 1 fails: the code check alone |
| The code check run from a copy in another folder than the one that deployed | Passes: the metadata does not depend on the checkout's folder |
| The reviewer's proof, outside the repository: the Safe's batch as one `execTransaction` to MultiSendCallOnly, from the Safe's own balance, on the local fork and in the deployed mode | Passes: the Safe's nonce goes from 1 to 2, it pays exactly three minimums, the tree is set, and an own vote through the browser key passes. 459,324 gas |
| The reviewer's relay proof, on the local fork | Passes (G-4) |

### The upgrade rehearsal's findings and missing tests, after ADR 0163

| Item | Now | Where |
| --- | --- | --- |
| E-1 | Answered | Missing tests 1 to 6 below; the three mutants fail the suite (17, 7 and 5 of 34, reproduced) |
| E-2 | Moot | The file is removed |
| E-3 | Answered for the code and the calls, not for the roles or the transaction the Safe signs | `:836-864`, `:866-894`; G-1, G-2 |
| E-4 | Answered on the new proxy; moot for v2, which is not upgraded | `:813-829`, `:899-919` |
| E-5 | Moot | No upgrade lands |
| E-6 | Answered | `:149-152`; the reviewer's proof pays the batch from the Safe's own balance |
| E-7 | Answered | `contracts/.env.example` |
| 1. The manager link at depth 8 | Answered; its v2 half is moot | `TheManagerLinkVotesOnEveryQuestAtAnyTime` (`:927-949`); `AnOwnVoteOnAQuestTheGraphFiled` (`:702-714`), through the EntryPoint |
| 2. Every quest at depth 8 | Answered | `ADelegationOnEveryQuestVotesOncePerQuest` (`:953-969`); `DomainNotOnPath(collection)` at `:1101` |
| 3. One quest at depth 0 | Answered | `ADelegationOnOneQuestVotesThereOnly` (`:973-990`) |
| 4. Relays | Answered in part | `ARelayVotesWithinTheVoiceItPassesOn` (`:995-1018`) asserts the relay's use, not the voice's, and its refusals come from the voice's terms (G-4) |
| 5. A carrier's vote | Answered | `ACarriersVoteCastsItsOwnVoteAndTheVoiceItCarries` (`:1024-1046`) |
| 6. The window and step 6 | Answered | `TheWindowToTheSecond` (`:1051-1081`); `:675-697`. Step 6 can stop at a third error the suite does not name (G-5) |
| 7. The wrong order, undone | Answered | `RevertWhen_TheSafeHoldsNoLinkYet` (`:736-751`) |
| 8. Only the Timelock | Answered on the new proxy; moot for v2 | `:813-829`, `:899-919` |
| 9. The deployed implementation | Answered for the code, not for the roles | `:836-864`; G-1 |

### Do the tests fail for the right reason

- **The expected reverts.** The file holds 33, each with its error's full arguments. Three name no
  arguments, `InvalidInitialization` (`:909`, `:916`) and `EnforcedPause` (`:761`), errors that
  take none. No bare `expectRevert()`.
- **The mutants.** Each one the suite kills fails with the error its test names (below).
- **The code check** (`:841-843`). `type(C).runtimeCode` compiles only for a contract without
  immutables, so the proxy's and the Timelock's comparisons are exact bytes. `_builtImplementationAt`
  (`:297-315`) deploys the build, writes `at` over each 20-byte copy of the build's own address,
  the UUPS `__self` immutable, and requires at least one. The check fails on a flipped metadata
  byte and on a mutant's build, and passes from another folder. It runs from the deployed commit:
  another `src/`, `dependencies/` or `foundry.toml` fails it.
- **The pranks.**
  - `vm.prank(SAFE)` before each call of the batch (`:283`) shows what the Safe's address holds and
    what each call does. It does not run the Safe's transaction, its delegatecall into
    MultiSendCallOnly or its signature; the reviewer's proof runs them (G-2).
  - `vm.prank(dm)` in `_redeemAs` skips only the delegation account's user-operation signature.
    Every delegation's signature is checked, and the own vote (`:702-714`), the delegated vote
    (`:643-659`) and the carrier's vote go through the EntryPoint with the browser key.
  - `vm.prank(address(timelock))` before `implementation.initializeDomainTree` (`:908`): the
    reinitializer runs before the caller check (`src/QuestVoteEnforcer.sol:448-450`), so only
    disabled initializers give `InvalidInitialization`. Without them the implementation, whose
    Timelock is zero, would revert `NotTheTimelock`.
- **The deals.** `vm.deal(fixtures, 10 ether)` (`:221`) and `vm.deal(APP_ADMIN, 1 ether)` (`:664`)
  pay fixtures the launch does not create. `vm.deal(SAFE, SAFE.balance + 10 ether)` (`:153`) comes
  after the assert that the Safe pays its batch (`:149-152`) and pays the tests' schedules. At
  block 12,897,732 the Safe holds 4.099999999987 TRUST. Its batch costs 0.03. Scheduling quests 1
  and 2 the way the fixtures do (`DelegationFork.sol:184-194`: two atoms, two triples and two
  deposits of 0.01 per quest) costs at most 0.840000000012 at the vault's current costs. The deal
  hides nothing today, and the reviewer's proof takes it back before paying from the real balance.
  `vm.etch(SAFE, …)` (`:612-631`) serves the script's refusals only.

### Mutants

Each a one-line change of `src/QuestVoteEnforcer.sol` on a copy, run against the launch suite's 34
tests on the local fork; the other suites ran where the launch suite kills nothing.

| Mutant | The launch suite | Elsewhere |
| --- | --- | --- |
| Depth 8 refused (`:700`, `>=` for `>`) | 17 fail (`InvalidMaxDepth(8, 8)` and the votes under it) | |
| A 224-byte manager link read as a delegation (`manager` zeroed after `:699`) | 7 fail | |
| No delegation window (`:687` removed) | 5 fail | |
| The window opens one second late (`:924`, `<=` for `<`) | 9 fail: each delegated vote of `_launch` runs at start + 3 days exactly | |
| The window closes one second early (`:924`, `>=` for `>`) | 1 fails: `TheWindowToTheSecond`, `OutsideDelegationWindow` at the closing second | |
| A 224-byte link's `delegateLink` zeroed after `:699` | 1 fails: `RevertWhen_TheDelegateDisabledItsManagerLink` | |
| A 224-byte link's cap set to the maximum after `:699` | 0 fail | Unit: 3 fail (`test_GetTermsInfo_DecodesTreeTerms`, `testFuzz_GetTermsInfo_RoundTripsTreeTerms`, the cap invariant) |
| A 224-byte link's depth read as 5 | 2 fail (one quest, the relay) | |
| A manager link marked used under a delegation (`:688` removed) | 1 fails: the carrier's, "the owner's link is used" | |
| The use flag not read (`:760` removed) | 1 fails: `ADelegationOnEveryQuestVotesOncePerQuest` | |
| `initializeDomainTree` open to anyone (`:450` removed) | 1 fails: `Batch_RevertWhen_TheTreeIsSetOutsideTheTimelockOrTwice` | |
| `_authorizeUpgrade` open (`:744` removed) | 1 fails: `RevertWhen_AnotherAccountUpgrades` | |
| A hop's holder not read (`:908` removed) | 1 fails: `RevertWhen_TheSafeHoldsNoLinkYet` | |
| Any redeemer of a manager link casts an own vote (`:678`, `managerLink_` alone) | 0 fail | Unit: 5 fail (`test_RevertWhen_WalletRedeemsTheManagerLinkBeforeTheWindow` among them) |
| The depth one lower (`:886`, `return i_;`) | 2 fail (one quest, the relay) | |
| No cap check (`:679` removed) | 0 fail | Unit: 6 fail (`testFuzz_RevertWhen_DelegateDepositsAboveTheCap` among them); the 13579 fork suites refuse caps through the framework (`DelegationManager.fork.t.sol:358,363`, `QuestVoteEnforcer.fork.t.sol:910,1012`) |
| An own vote returns before its path (`:684` and `:685` swapped) | 2 fail (`RevertWhen_AnOwnVoteIsOnAQuestNotFiled`, `RevertWhen_TheSafeHoldsNoLinkYet`) | |

No mutant survives the repository's suites. The three that survive the launch suite are G-4.

### The Safe's batch, against the plan and ADR 0163

The deployed mode printed five calls, decoded with `cast`:

- calls 1 to 3: `deposit(0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658, link, 1, 0)` on the vault,
  each with the vault's minimum, `1e16`, on `0x5cb0…b5b0`, `0xbf29…dfb5` and `0xded1…a263`, in
  that order;
- call 4: `schedule(proxy, 0, initializeDomainTree(0x53ad…1f83), 0, 0, 0)` on the new Timelock,
  value 0;
- call 5: `execute(proxy, 0, the same data, 0, 0)` on it, value 0.

These are step 3's first two bullets and ADR 0163's batch, and `_theTreesLinks` and `_isDomainOf`
recompute the four ids on chain and assert them against the plan's (`:232-249`). The batch leaves
out the optional pause of v2 (G-3). Sent as the Safe sends it, one `execTransaction` to
MultiSendCallOnly with operation 1, it runs from the Safe's own balance (the reviewer's proof:
459,324 gas, the deposits 116,809, 110,009 and 110,009, `schedule` 28,238, `execute` 39,049).

What the signers check before they sign in Den:

1. The deployed mode passes, 35 tests and 1 skipped, from a checkout of the reviewed commit (its
   `src/`, `dependencies/` and `foundry.toml` as deployed), on a fork taken after the deployment
   and before the batch, preferably on another machine than the one that deployed.
2. Until G-1 is fixed, on the explorer: the new Timelock's constructor arguments (delay 0, the
   Safe alone as proposer and executor, no admin) and its `RoleGranted` events; the proxy's
   `AdminSet` events, the Safe alone; and the Timelock the proxy names is not v2's
   `0x834307EAC7E3012e0B8f47200F0c518F69e1B696`.
3. The transaction's outer fields: `to` MultiSendCallOnly
   `0xA1dabEF33b3B82c7814B6D82A79e50F4AC44102B`, the contract the graph batch used (on 1155 only
   the EIP-155 deployments of Safe 1.3.0's batch contracts hold code); operation 1; value 0;
   `safeTxGas`, `baseGas` and `gasPrice` 0; `gasToken` and `refundReceiver` zero; the nonce, the
   Safe's next, 1 at block 12,897,732. If Den proposes MultiSend
   `0x998739BFdAAdde7C933B942a68053933098f9EDa` instead, each inner operation byte is 0.
4. The five inner calls in the printed order, each with the printed `to`, value (`1e16` on the
   deposits, 0 on the Timelock's calls) and data.
5. The `safeTxHash`, computed apart from Den (G-2), equal to Den's and to the signing device's.
6. After the batch: `IS_DOMAIN_OF_ID()` returns `0x53ad…1f83`, the Safe holds shares on the three
   links, and the Timelock reports the operation done. `RaiseUpgradeDelay.s.sol` takes its Timelock
   from `TIMELOCK_ADDRESS` and `TIMELOCK_DEPLOYMENT_BLOCK`, so its run names the new Timelock and
   its creation block.

### Threat model (security.md), for this change

- **Reentrancy:** clean. No line of `src/` changed. The batch calls the vault's `deposit` and the
  Timelock's `schedule` and `execute`; `initializeDomainTree` makes one view call,
  `isTermCreated`, before its write (`src/QuestVoteEnforcer.sol:452-453`).
- **Access control:** on the new proxy, `initializeDomainTree` and `upgradeToAndCall` pass for the
  Timelock only and `pause` for the Safe only, each pinned (`:754-778`, `:813-829`, `:899-919`).
  That the Safe alone holds the admin flag and the Timelock's roles is not shown (G-1).
- **Integer arithmetic:** unchanged. The batch's values are the vault's minimum, read at the fork's
  block.
- **Input validation:** the four ids the batch names are recomputed on chain and asserted against
  the plan's (`:232-249`), which keeps D-6 covered.
- **Front-running / MEV:** clean, under G-1's condition. The batch is one transaction that
  schedules and executes the operation, with the Safe the only proposer and executor, so nobody
  executes or cancels it in between, provided nobody else holds a Timelock role. The deposits name
  `minShares` 0 on 0.01 TRUST each: a sandwich gains nothing, and any share counts
  (`src/QuestVoteEnforcer.sol:908`).
- **Signature replay:** the Safe's transaction is bound to its nonce and its EIP-712 domain, the
  chain id and the Safe's address. The delegations' protection is unchanged: the framework's domain
  and each delegation's salt.
- **Oracles:** the Safe's shares on the three links join its schedules as the only admin input
  the enforcer reads; `LinkNotHeld` (`:736-751`) and the schedule refusals (`:662-697`) are pinned. An extra
  admin would be a second input (G-1).
- **DoS:** unchanged. A depth-8 link runs within `MAX_PATH_HOPS`, and `beforeHook` takes at most
  183,880 gas on the fork.
- **Upgradeability:** the storage baselines match; `initialize` runs in the proxy's deployment and
  the implementation's initializers are disabled (`:852-853`); the tree's reinitializer runs once,
  through the Timelock (`:899-919`); a delegation signed before an upgrade votes after it
  (`TheSafeUpgradesAndADelegationSignedBeforeVotes`, `:783-809`), the rule ADR 0163 applies from
  the new proxy's first upgrade. What a compromised Safe can do is the domain tree pass's. The v2
  proxy and Timelock stay deployed, at delay 0 and with the Safe's roles, and the app names neither
  (ADR 0163).
- **Events:** unchanged. The launch suite reads the batch's effects (`:885-893`), not its events;
  the unit suite pins `DomainTreeInitialized` (`test/QuestVoteEnforcer.t.sol:634`).

### Gas

`forge test --gas-report`, the unit suites: the implementation's deployment costs 4,037,243 gas and
its runtime is 18,302 bytes, 6,274 under EIP-170; `beforeHook` runs from 1,524 to 197,048, median
42,487, over 178,323 calls, and `initializeDomainTree` costs at most 39,951. The launch suite on the
local fork: `beforeHook` in the implementation's frame from 3,524 to 183,880, median 83,579, over
54 calls; `initialize` 334,321; `initializeDomainTree` at most 48,283; the Timelock's `schedule` at
most 56,606 and `execute` at most 93,933. The script estimates 7,948,040 gas for its three
transactions, and the Safe's batch through `execTransaction` takes 459,324.

### Code maturity

Not scored again: `src/` did not change since the domain tree pass's remarks. The launch suite adds
evidence to Testing, the links, the batch and the deployed contracts on a fork of 1155. G-1 bears on
Decentralization: at the launch the Safe is to hold every power alone, which the deployed mode does
not show yet.

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| G-1 | Medium | `test/fork/MainnetLaunch.fork.t.sol:836-864`, the roles at `:845-863`; `:139-141` (`LAUNCH_DEPLOYER` read, never tied to the deployment); the NatSpec at `:833-835` ("the Safe alone in every role") and the section above ("the only admin"); ADR 0163 and the plan's step 1 ("the Safe its owner, pauser and only admin") | The deployed mode asks about named accounts only: the Safe holds the admin flag and the Timelock's three roles, the deploying wallet and `address(0)` hold none. It never asks whether anyone else does. Neither OpenZeppelin's `TimelockController` 5.0.2 nor the enforcer's admin mapping can be enumerated, and the test reads no log. A deployment that also lists another account as an admin and gives it the Timelock's four roles passes the suite (35 pass, 1 skipped), reproduced on the private fork. A `LAUNCH_DEPLOYER` that is not the deployer passes every check that reads it. A proxy set up with v2's Timelock, the same runtime bytes, at delay 0 and with the Safe's three roles, would pass too (inferred from the runtimes, not deployed). An extra proposer and executor upgrades the proxy at once to any implementation, bounded only by the manager link's three framework caveats (ADR 0130); an extra canceller cancels the Safe's operations, the delay's raise included (ADR 0141); an extra admin files domains under the DAO and opens windows (`src/QuestVoteEnforcer.sol:907`, `:945`). The Safe can revoke a role through the Timelock, which the extra proposer can outrun at delay 0, so the clean exit is a new deployment before any member signs, which step 2 exists to trigger | In `test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins`, read every log of the Timelock and of the proxy from the deployment's block with `vm.eth_getLogs`, as `script/RaiseUpgradeDelay.s.sol` does. Require four `RoleGranted`, the admin role to the Timelock and the proposer, canceller and executor roles to the Safe, one `MinDelayChange(0, 0)`, and no `RoleRevoked` or `CallScheduled`; every `AdminSet` naming the Safe, and no `OwnershipTransferStarted`. A log check alone passes on v2's Timelock too, whose grants give the Safe the same three roles, so also tie the addresses to the deploying wallet: `vm.computeCreateAddress(LAUNCH_DEPLOYER, n)`, `n + 1` and `n + 2` are the implementation, the Timelock and the proxy (`script/DeployQuestVoteEnforcer.s.sol:218-224`). Document the deployment's block and nonce in `contracts/.env.example`. Or accept in writing, in an ADR, that the signers read these events and the Timelock's constructor arguments on the explorer before they sign (step 2 of the checklist above) |
| G-2 | Low | `:866-894` (the calls printed), `:274-292` (each call under `vm.prank(SAFE)`); the plan's step 3 ("after Den's hash check"); the section above, "Open" | The signers sign one hash: `execTransaction` to MultiSendCallOnly with operation 1, the five calls packed, the gas fields, the refund and the nonce. The suite prints the five calls only, so nothing it outputs lets a signer recompute that hash, or see a wrong `to` or `operation` under a view that decodes the right calls. A delegatecall into another contract runs with the Safe's storage and balance, and at 1 of 3 (ADR 0131) one signature executes it. Nor does the suite run the batch as the Safe will, through the delegatecall, the values paid from the Safe's balance | Add a test that packs `_theSafesBatch` into the MultiSend payload, computes `getTransactionHash(0xA1dabEF33b3B82c7814B6D82A79e50F4AC44102B, 0, payload, 1, 0, 0, 0, address(0), address(0), nonce)` at the Safe's nonce, prints the payload and the hash, and executes it with a signer's pre-validated signature from the Safe's own balance, as the reviewer's proof does. The signers compare that hash with Den's and with their device's |
| G-3 | Info | `:251-272` (`_theSafesBatch`); ADR 0163 ("The batch may also pause the v2 proxy"); the plan's step 3, third bullet | If the user chooses the pause when the batch is prepared, Den's batch holds six calls and the suite's five: the printed calls and G-2's hash differ from Den's, and nothing rehearses v3's votes with v2 paused | Add `pause()` on `0x22AD5425b1e64e48D57f869C84b09853c31EdDC6` behind a flag such as `LAUNCH_PAUSE_V2`, documented in `contracts/.env.example`, with a test that v2 then refuses with `EnforcedPause` and v3's votes pass |
| G-4 | Info | `:995-1018`; the own vote and the cap (`src/QuestVoteEnforcer.sol:678-679`) | The launch suite refuses no vote over its cap, treats no redeemer of a manager link other than its delegation account as a delegate (ADR 0129), and asserts neither the voice's use after its relay votes (a delegate and its relays share one use per quest, security.md "Front-running / MEV") nor a relay refused by its own terms. Three mutants pass its 34 tests. The unit suite kills each, with 3, 5 and 6 tests, and the 13579 fork suites refuse caps through the framework. The reviewer's relay proof, a relay on quest 1 at depth 0 under a voice on every quest at depth 8, shows the voice used, the delegate's own vote under it then refused `DelegationAlreadyUsed(voice, quest 1)`, and the relay refused on quest 2 by its own `DomainNotOnPath(quest 1)` | Add a delegated vote at `CAP + 1` that reverts `CapExceeded(CAP + 1, CAP)`; add the relay proof's assertions to the relay test |
| G-5 | Info | `:673-682` (the NatSpec names a missing date atom as step 6's state); the plan's step 6; `src/QuestVoteEnforcer.sol:941-947` | Live, before the Safe schedules, a delegated vote whose witnesses name the Safe and the scheduling batch's dates stops at `ScheduleAtomMissing` if nobody created the date atoms, at `ScheduleTripleMissing` if they exist (`:693` pins it), or at `ScheduleNotHeld(triple, Safe)` if another account, such as the app's admin, created the schedule triples. The suite pins the first two. Whoever runs step 6 from the NatSpec may take a correct stop for a fault, or the plan's "stops at the window check" for any revert | Name the three errors, and only them, in step 6 and in the test's NatSpec; pin the third with a vote after `APP_ADMIN` schedules quest 1, its witnesses naming the Safe |

The findings left open by earlier passes are untouched by this change, except E-1 to E-7 above.

### Verdict

**FAIL** for the rehearsal as the check that the plan's step 2 and ADR 0163 rely on before the
Safe's batch. Its tests are sound, each fails for the reason it names, E-1 and the missing tests are
answered or moot, and the batch is the plan's. The deployed mode does not show that the Safe alone
holds the powers ADR 0163 gives it (G-1). To pass: G-1 fixed, or accepted in writing in an ADR with
the explorer reads of the checklist above as its check. Before the Safe signs: G-2's hash, computed
apart from Den, and the user's confirmation in the session, as every mainnet write needs. G-3
matters only if the user chooses the pause; G-4 and G-5 change no outcome. With ADR 0163 the domain
tree pass's conditions on the upgrade's two batches come down to these: D-1 and D-2 are settled,
this suite replaces the upgrade rehearsal, and the app goes live after the batch (the plan's
step 5).

## The fixes of the launch rehearsal's G-1 to G-5, I-1, and `is domain of` set by `initialize` (2026-12-23, spec ADRs 0165-0167)

**Commit:** on `feat/graph-domains`, after `2c24b51b`
**Scope:** `src/QuestVoteEnforcer.sol`, `script/DeployQuestVoteEnforcer.s.sol`, every test that
builds a `Config`, `test/QuestVoteEnforcer.t.sol`, `test/QuestVoteEnforcer.faults.t.sol`,
`test/QuestVoteEnforcer.layout.t.sol`, the two upgrade mocks,
`test/fork/MainnetLaunch.fork.t.sol`, `test/fork/DelegationManager.fork.t.sol`,
`storage-layout/QuestVoteEnforcerStorage.json`, `contracts/.env.example`
**Toolchain:** forge, cast and anvil 1.7.1, solc 0.8.23, Slither 0.11.5

Three changes, each with its ADR. The `contract-reviewer` has not reviewed them yet.

- **`is domain of` set by `initialize` (ADR 0166).** `Config.isDomainOfId` joins the settings;
  `initialize` refuses zero and an uncreated id. `initializeDomainTree`, `DOMAIN_TREE_VERSION` and
  `DomainTreeInitialized` are removed. The deploy script pins `MAINNET_IS_DOMAIN_OF_ID` on 1155 and
  reads `IS_DOMAIN_OF_TERM_ID`, an atom, elsewhere. The Safe's batch is three deposits, with the
  optional pause of v2.
- **I-1 fixed (ADR 0167), proposed by chenyiheng162-byte.** A delegated link records its delegator
  in `checkedLink[DelegationManager][delegator]` beside its use flag. The manager link, redeemed by
  a delegate, requires the record of its delegation account and deletes it, or reverts
  `DelegationWithoutEnforcer`. `afterHook` deletes the record of its own delegator. The member is
  appended at offset 14.
- **G-1 to G-5,** in the launch rehearsal (below).

### Threat model (security.md)

- **Reentrancy:** clean. `_consumeCheckedLink` and `afterHook` make no external call. `initialize`
  adds one view call, `isTermCreated(isDomainOfId)`, before its writes.
- **Access control:** `afterHook` is open to any caller and writes only under `msg.sender`, so a
  caller deletes only records kept under its own address; `beforeHook` writes a record only for the
  DelegationManager it names (the caller check comes first). A record is set by a link its
  delegator signed, so nobody else can set the record a manager link needs. `initialize` runs once
  (`initializer`), on the proxy only.
- **Integer arithmetic:** nothing new.
- **Input validation:** `isDomainOfId` must be non-zero and created, like the other ids; the deploy
  script also requires an atom and, on 1155, the pinned id.
- **Front-running / MEV:** unchanged. A record lives inside one batch item of one redemption: the
  framework runs a chain's `beforeHook`s, its execution, then its `afterHook`s before the next
  item, so a record cannot pass from one chain to another.
- **Signature replay:** unchanged.
- **Oracles:** unchanged.
- **DoS:** no loop; `afterHook` costs at most 6,534 gas in the unit suites.
- **Upgradeability:** `checkedLink` appended at offset 14, the baseline updated and
  `storage-layout/check.sh` passing; `isDomainOfId` stays at offset 13. The proxy stays at version
  1 after the launch; the upgrade mocks use `reinitializer(2)` and `reinitializer(3)` again.
- **Events:** the record's write comes with `DelegationUsed`. The manager link's deletion and
  `afterHook`'s emit nothing: a record never survives its redemption, so off-chain readers have
  nothing to follow (ADR 0167 records the exception).

### The launch rehearsal's findings

| Finding | Now | Where |
| --- | --- | --- |
| G-1 | Fixed | `test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins`: `_assertCreatedInARow` ties the implementation, the Timelock and the proxy to `LAUNCH_DEPLOYER`'s nonces n to n + 2; `_assertTheTimelocksLogs` requires exactly the constructor's five logs (four `RoleGranted`, the admin role to the Timelock and three roles to the Safe, then `MinDelayChange(0, 0)`); `_assertTheProxysLogs` requires one `Upgraded`, to the implementation, every `AdminSet` naming the Safe and no `OwnershipTransferStarted`. Logs read from `LAUNCH_DEPLOY_BLOCK` with the delay script's `logsOf` |
| G-2 | Fixed | `test_Batch_TheSafesTransactionAndItsHash` prints the transaction's fields, its data and its `safeTxHash`, then runs it as the Safe does: `execTransaction` to MultiSendCallOnly with operation 1, a signer's approval, from the Safe's own balance |
| G-3 | Fixed | `LAUNCH_PAUSE_V2` adds `pause()` on the v2 proxy as the batch's fourth call; `test_Batch_ThePauseOfV2StopsV2Only`: v2 refuses with `EnforcedPause`, v3's own vote passes |
| G-4 | Fixed | `test_Launch_RevertWhen_ADelegatedVoteExceedsItsCap` (`CapExceeded(CAP + 1, CAP)`, then the cap passes); the relay test asserts the voice's use; `test_Launch_ARelayUsesTheVoiceAndIsBoundByItsOwnTerms`, the reviewer's proof; `test_Launch_RevertWhen_ADelegationCarriesNoEnforcer` |
| G-5 | Fixed | The step 6 NatSpec and the plan name the three errors; `test_Launch_RevertWhen_TheScheduleIsAnotherAccounts` pins `ScheduleNotHeld(start triple, Safe)` |
| I-1 | Fixed (ADR 0167) | `test_Fork_RevertWhen_ADelegationBelowTheManagerLinkCarriesNoEnforcer` and `test_Fork_RevertWhen_ABareChainRidesAnEnforcedOneInTheSameCall` on 13579; `test_Launch_RevertWhen_ADelegationCarriesNoEnforcer` on 1155; eight unit tests and the layout test of offset 14; the fault `Unenforced` and the invariant `invariant_TheManagerLinkVotesOnlyAboveAnEnforcedLink` |

The Safe's batch no longer depends on the deployment: its three deposits name the vault, the Safe
and the links. At the Safe's nonce 1, with the vault's minimum at `1e16` and the default curve 1,
its `safeTxHash` is `0x08c065821650e1c7d96b2ed6e2583c5844312e20a950c1e69ca4c13c3b3b67e1`, and
`0x7ffdc24e4e70eb28ba88c2b476ff4cef8000bfc07207610d78ea97cd3b690728` with the pause of v2, the
same in the deployed mode and on the suite's own deployment. Another nonce or minimum gives
another hash: the signers compare the one the suite prints on the day.

### Runs

| Check | Result |
| --- | --- |
| `forge build --deny warnings` | No warning |
| `forge test`, no RPC | 13 suites: 353 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100% lines (243/243), statements (321/321), branches (63/63), functions (44/44) |
| `storage-layout/check.sh` | Both baselines match, `checkedLink` appended at slot 14 |
| Slither | 46 results, the detectors and counts of the last pass: 35 `naming-convention`, 6 `calls-loop`, 2 `unused-return`, 1 each of `uninitialized-local`, `timestamp` and `assembly` |
| `MainnetLaunch.fork.t.sol` on the local fork of 1155, block 12,897,732 | 40 pass, 2 skipped (the deployed mode, the deployment before the graph); the same with `LAUNCH_PAUSE_V2=true` for the batch's tests |
| The deployed mode: the script's deployment on a private fork of it, from anvil's first account (block 12,897,733, nonces 3 to 5), then the suite | 41 pass, 1 skipped (the graph exists) |
| The same after the Safe lists `0x…DeaDBeef` as an admin | The deployed test fails: "an admin other than the Safe was set" |
| The same after the Safe grants `0x…DeaDBeef` the proposer role through the Timelock | The deployed test fails: "the Timelock emitted other logs than its constructor's: 8 != 5" |
| The same with `LAUNCH_DEPLOYER=0x…dEaD` | The deployed test fails: "LAUNCH_DEPLOYER did not create the implementation" |
| The 13579 fork suites on a local fork of 13579, block 10,307,089 | `DelegationManager` 35 pass, 1 skipped (L-3); `QuestVoteEnforcer` 51 pass; `DeployQuestVoteEnforcer` 20 pass; `MultiVault` 8 pass |
| `RaiseUpgradeDelay.fork.t.sol` on the local fork of 1155 | 4 pass |

### Mutants

Each a one-line change of `src/QuestVoteEnforcer.sol` on a copy outside the repository.

| Mutant | Killed by |
| --- | --- |
| Any redeemer of a manager link casts an own vote (`ownVote_ = managerLink_`), which passed the launch suite before | The launch suite: `RevertWhen_ADelegationCarriesNoEnforcer` |
| No cap check, which passed the launch suite before | The launch suite: `RevertWhen_ADelegatedVoteExceedsItsCap` |
| The manager link does not check the record | The launch suite: `RevertWhen_ADelegationCarriesNoEnforcer` |
| `afterHook` deletes nothing | 4 tests of the unit and fault suites, among them the invariant "a record outlived its redemption" |
| A delegated link writes no record | 4 tests of the unit and fault suites |

### Gas

The unit suites: the implementation's deployment costs 4,007,430 gas and its runtime is 18,420
bytes, 6,156 under EIP-170; `beforeHook` runs from 1,524 to 219,357, median 42,598; `afterHook`
from 1,734 to 6,534; `initialize` at most 390,360. The launch suite on the local fork:
`beforeHook` from 3,524 to 206,189, median 83,579; `afterHook` at most 3,734.

## Reviewer pass of the fixes of G-1 to G-5, I-1 and `is domain of` (2026-12-24, commit `dc9dbb5d`, spec ADRs 0165-0167)

**Reviewed:** 2026-12-24
**Commit:** `dc9dbb5d` on `feat/graph-domains` (pull request #110); this section is uncommitted.
`src/` changed in `07f6d28d` and `d0a9bb27`, `script/` in `07f6d28d`, the launch suite in those two
and `0d88250e`; `23f6e5a6` and `dc9dbb5d` change documents only
**Reviewer:** the `contract-reviewer` agent
**Scope:** the diff `2c24b51b..dc9dbb5d` under `contracts/`, read whole, against ADRs 0165 to 0167,
the section above and the framework's `DelegationManager.redeemDelegations` (v1.3.0); the app's
side where the record meets it (`chain-verification.ts`, `delegations.ts`, `manager-link.ts`,
`vote.ts`, `carrier-vote.ts`, `agent-permissions.ts` in `packages/core/src/delegation/`). The
build, the tests and the coverage ran in the repository; the gas reports, the mutants, the proofs
and Slither on copies outside it; the deployed mode on a private anvil forked from the local fork of 1155 at
block 12,897,732, stopped afterwards. Nothing was sent to 1155 or 13579
**Toolchain:** forge, cast and anvil 1.7.1, solc 0.8.23, Slither 0.11.5

G-1 to G-5 are fixed. The deployed mode now ties the three contracts to the deploying wallet's
nonces and reads every log of the Timelock and of the proxy since the deployment: each mutant of
the deployed state that gives another account a power fails it, and so does G-1's own deployment,
which passed the whole suite at `2c24b51b`. The `safeTxHash` the suite prints is the Safe's own and
the one recomputed apart. `is domain of` set by `initialize` is pinned and refused when zero,
uncreated or, on 1155, not the pin. The I-1 fix holds for every chain the DelegationManager redeems
after another, batches, relays, chains of one link and every flow the app signs included, and its
seven mutants are killed. It does not hold for a chain redeemed from inside another: the
framework's `redeemDelegations` has no reentrancy guard, so a caveat's hook can redeem a second
chain while the first one's record is live, and the second chain spends it (H-1, low). Two
informational findings (H-2, H-3).

### Runs

```sh
forge build --force --deny warnings
forge test
forge coverage --no-match-path 'test/fork/*' --report summary --report lcov
forge test --no-match-path 'test/fork/*' --gas-report
storage-layout/check.sh
forge build --force --build-info && slither . --ignore-compile --filter-paths "dependencies|test|script"
slither-check-upgradeability . QuestVoteEnforcer --proxy-name ERC1967Proxy --foundry-compile-all
slither-check-upgradeability . QuestVoteEnforcer --new-contract-name QuestVoteEnforcerV3Mock --foundry-compile-all
INTUITION_MAINNET_RPC=http://127.0.0.1:8573 forge test --match-path test/fork/MainnetLaunch.fork.t.sol --gas-report
LAUNCH_PAUSE_V2=true INTUITION_MAINNET_RPC=http://127.0.0.1:8573 forge test --match-path test/fork/MainnetLaunch.fork.t.sol
INTUITION_MAINNET_RPC=http://127.0.0.1:8573 forge test --match-path test/fork/RaiseUpgradeDelay.fork.t.sol
INTUITION_TESTNET_RPC=http://127.0.0.1:8574 forge test --match-path 'test/fork/*.t.sol' \
  --no-match-path test/fork/MainnetLaunch.fork.t.sol
anvil --fork-url http://127.0.0.1:8573 --fork-block-number 12897732 --port 8595 --chain-id 1155 --gas-limit 30000000
EXPECTED_CHAIN_ID=1155 FOUNDRY_BROADCAST=<scratch folder> forge script \
  script/DeployQuestVoteEnforcer.s.sol:DeployQuestVoteEnforcer --rpc-url http://127.0.0.1:8595 \
  --broadcast --unlocked --sender 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266
LAUNCH_ENFORCER=0x5FC8d32690cc91D4c39d9d3abcBD16989F875707 \
  LAUNCH_DEPLOYER=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 LAUNCH_DEPLOY_BLOCK=12897733 \
  INTUITION_MAINNET_RPC=http://127.0.0.1:8595 \
  forge test --match-path test/fork/MainnetLaunch.fork.t.sol -vv
```

Each experiment on the private fork ran from an `evm_snapshot` and ended with its `evm_revert`.

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 123 files, no warning |
| `forge test`, no RPC | 13 suites: 353 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage` | `src/QuestVoteEnforcer.sol` 100% lines (243/243), statements (321/321), branches (63/63), functions (44/44) |
| `storage-layout/check.sh` | Both baselines match. Since `2c24b51b` the namespaced baseline only adds: `checkedLink` at slot 14, the struct from 448 to 480 bytes |
| Slither | 46 results, the last pass's detector for detector: 35 `naming-convention`, 6 `calls-loop`, 2 `unused-return`, 1 each of `uninitialized-local`, `timestamp` and `assembly`. None on the record |
| `slither-check-upgradeability`, behind `ERC1967Proxy`, then against `QuestVoteEnforcerV3Mock` | 1 and 2 findings, each "needs to be initialized by `initialize`", expected: `initialize` runs in the proxy's constructor. No variable missing, moved or retyped |
| `MainnetLaunch.fork.t.sol` on the local fork of 1155, block 12,897,732 | 40 pass, 2 skipped (the deployed mode, the deployment before the graph); the same with `LAUNCH_PAUSE_V2=true` |
| The deployed mode: the script's deployment on the private fork from anvil's first account, then the suite | Block 12,897,733, nonces 3 to 5, as the suite prints; 41 pass, 1 skipped (the graph exists), and the same with `LAUNCH_PAUSE_V2=true`. The three creations cost 4,007,430, 1,586,100 and 518,141 gas; the script estimated 7,945,172 |
| The same on a second anvil forked from the private one after the deployment, so the deployment's logs come from upstream as on a fork of 1155 taken after the real one | The deployed test passes |
| The `safeTxHash` at the Safe's nonce 1 | `0x08c065821650e1c7d96b2ed6e2583c5844312e20a950c1e69ca4c13c3b3b67e1`, and `0x7ffdc24e4e70eb28ba88c2b476ff4cef8000bfc07207610d78ea97cd3b690728` with the pause of v2, in the deployed mode as on the suite's own deployment: equal to the Safe's `getTransactionHash` and to the reviewer's recomputation with `cast` from Safe 1.3.0's EIP-712 types. The 740-byte `multiSend` data decodes to three calls, operation 0, each to the vault with `1e16`: `deposit(Safe, link, 1, 0)` on `0x5cb0…b5b0`, `0xbf29…dfb5` and `0xded1…a263` |
| `MAINNET_IS_DOMAIN_OF_ID`, recomputed on the local fork | `calculateAtomId("ipfs://bafkreidg67wcvkabnlpfjring3nriq6uiipg44da55qotuqe5gqjf2ujda")` is `0x53ad…1f83`, the pin; `isAtom` and `isTermCreated` true |
| The 13579 fork suites on the local fork of 13579, block 10,307,089 | `DelegationManager` 35 pass, 1 skipped (L-3); `QuestVoteEnforcer` 51 pass; `DeployQuestVoteEnforcer` 20 pass; `MultiVault` 8 pass |
| `RaiseUpgradeDelay.fork.t.sol` on the local fork of 1155 | 4 pass |
| The reviewer's two proofs of H-1, on the local fork of 13579 | Both pass on `dc9dbb5d`. On a copy with H-1's fix, both are refused with `DelegationWithoutEnforcer(max's delegation account)` |

### G-1 to G-5

| Finding | Now | Evidence |
| --- | --- | --- |
| G-1 | Fixed | `_assertCreatedInARow` (`test/fork/MainnetLaunch.fork.t.sol:1005-1016`) ties the implementation, the Timelock and the proxy to `LAUNCH_DEPLOYER`'s nonces n to n + 2; `_assertTheTimelocksLogs` (`:1027-1038`) requires exactly the constructor's five logs; `_assertTheProxysLogs` (`:1048-1068`) one `Upgraded`, to the implementation, every `AdminSet` naming the Safe and no `OwnershipTransferStarted`; `contracts/.env.example` documents `LAUNCH_DEPLOY_BLOCK`. The deployed-state mutants below |
| G-2 | Fixed | `test_Batch_TheSafesTransactionAndItsHash` (`:1101`) prints the transaction's fields, its data and its hash and runs it as the Safe does; the hash recomputed apart (Runs) |
| G-3 | Fixed | `LAUNCH_PAUSE_V2` adds the pause as the fourth call; `test_Batch_ThePauseOfV2StopsV2Only` (`:1141`); 41 pass with it in the deployed mode |
| G-4 | Fixed | `test_Launch_RevertWhen_ADelegatedVoteExceedsItsCap` (`:810`), `test_Launch_RevertWhen_ADelegationCarriesNoEnforcer` (`:826`), `test_Launch_ARelayUsesTheVoiceAndIsBoundByItsOwnTerms` (`:1261`). The three mutants that passed the launch suite at `2c24b51b` each fail one of its tests now (Mutants) |
| G-5 | Fixed | The test's step 6 NatSpec and the plan's step 6 name `ScheduleAtomMissing`, `ScheduleTripleMissing` and `ScheduleNotHeld`; `test_Launch_RevertWhen_TheScheduleIsAnotherAccounts` (`:796`) pins `ScheduleNotHeld(start triple, Safe)` |

### I-1, read against the framework

The DelegationManager runs each batch item in turn: the `beforeHook`s from the leaf to the root,
the execution on the root delegator, then the `afterHook`s from the root to the leaf
(`dependencies/delegation-framework-1.3.0/src/DelegationManager.sol:207-290`). The cases the
caller named:

- **Batches.** A record is written and cleared inside its item: the enforced link's `afterHook`
  clears it before the next item's hooks run, so a bare chain finds none in a later item and none
  yet in an earlier one (`test_Fork_RevertWhen_ABareChainRidesAnEnforcedOneInTheSameCall`).
  `beforeAllHook` and `afterAllHook` run outside every record's life.
- **Relays and `ANY_DELEGATE`.** Only a link the delegation account signed, carrying the enforcer,
  writes that account's record: the hook receives the link's delegator, whose signature the
  DelegationManager checked. Another account's relay writes its own record, which the manager link
  does not read (`test_RevertWhen_TheEnforcedLinkIsNotTheDelegationAccountsOwn`). An open delegate
  changes who redeems, not who signed.
- **The manager link redeemed by the wallet.** Its delegate is the delegation account, so the
  wallet redeems it only as the leaf delegate of a longer chain; it is then a delegate (ADR 0129)
  and needs an enforced link of the account below. No app flow does it: owners vote from the wallet
  (ADR 0012), own votes go through the delegation account (`vote.ts`).
- **Chains of one link.** The manager link alone, redeemed by its delegation account, is an own vote
  and needs no record (`test_OwnVote_NeedsNoEnforcedLinkBelow`, the fork suites' own votes). Any
  other redeemer of it alone, which only a mis-signed or open manager link allows, is refused.
- **A reverted item.** Its record reverts with it.
- **Another DelegationManager.** `beforeHook` passes for the configured one only, so no other caller
  writes a record; `afterHook` deletes only under its caller
  (`testFuzz_AfterHook_ByAnotherCallerClearsNoRecord`).
- **The app's flows.** The own vote is the manager link alone; a delegated vote is the owner's
  delegation account's enforced link to the delegate's over the manager link; a relay adds an
  enforced link above; a carrier's own vote and each voice it carries are separate items of one
  `redeemDelegations` (`vote.ts:275-311`). Each passes in the 13579 suites and the launch suite.
  The app's delegations name no manager (`delegations.ts:144`), its manager link names its
  delegation account (`manager-link.ts:197`), and it accepts only `[QuestVoteEnforcer]` or
  `[QuestVoteEnforcer, TimestampEnforcer]` on a link (`chain-verification.ts:107-128`). The
  agent's ceilings and links are rooted at the wallet and carry framework caveats only
  (`agent-permissions.ts:268-290`, `:452-475`): the enforcer is not on them.
- **A chain redeemed inside another.** Not covered (H-1).

The record is per account, as ADR 0167 says: where the account signs two links of one chain, the
deeper one satisfies the manager link, and each is flagged once per quest.

### Mutants

The deployed state, on the private fork after the script's deployment, each from a snapshot, then
the unmutated suite with `LAUNCH_ENFORCER`, `LAUNCH_DEPLOYER` and `LAUNCH_DEPLOY_BLOCK`:

| State | The deployed test |
| --- | --- |
| As deployed | Passes |
| `LAUNCH_DEPLOYER=0x…dEaD` | Fails: "LAUNCH_DEPLOYER did not create the implementation" |
| `LAUNCH_DEPLOY_BLOCK` one block after the deployment | Fails: "the Timelock emitted other logs than its constructor's: 0 != 5" |
| `LAUNCH_DEPLOY_BLOCK` 733 blocks before it | Passes: the wider range reads the same logs |
| The Safe lists `0x…DeaDBeef` as an admin | Fails: "an admin other than the Safe was set" |
| The same, then delists it | Fails: the same |
| The Safe grants `0x…DeaDBeef` the proposer role through the Timelock | Fails: "8 != 5" |
| A canceller granted, then revoked | Fails: "11 != 5" |
| `transferOwnership` started | Fails: "an owner is pending" |
| The list sent to another account and back | Fails: "a transfer of the list started" |
| An upgrade to its own implementation through the Timelock | Fails: "7 != 5" |
| A pause, then an unpause | Passes: nothing lasting changed |
| G-1's deployment: a copy of the script that also makes `0x…DeaDBeef` the Timelock's admin, a proposer and an executor, and lists it as an admin (nonces 6 to 8) | 40 pass, 1 fails: "the Timelock emitted other logs than its constructor's: 9 != 5" |
| An implementation and a proxy that names v2's Timelock `0x8343…B696` | Fails: "LAUNCH_DEPLOYER did not create the implementation" (H-3) |

The source, each a one-line change of `src/QuestVoteEnforcer.sol` on a copy, run against the unit
suites, the launch suite and the 13579 fork suites:

| Mutant | Unit | Launch | 13579 |
| --- | --- | --- | --- |
| The manager link checks no record (`:687` removed) | 6, the invariant `TheManagerLinkVotesOnlyAboveAnEnforcedLink` among them | 1, `RevertWhen_ADelegationCarriesNoEnforcer` | 2, `RevertWhen_ADelegationBelowTheManagerLinkCarriesNoEnforcer`, `RevertWhen_ABareChainRidesAnEnforcedOneInTheSameCall` |
| The record checked, not deleted (`:787` removed) | 1, `RevertWhen_TheRecordOfAnEnforcedLinkIsUsedTwice` | 0 | 0 |
| `afterHook` deletes nothing (`:704` removed) | 4: the invariant, `HandlerRefusesEachFaultByItsOwnCheck`, the layout test, `RevertWhen_TheRecordWasClearedByAfterHook` | 0 | 0 |
| A delegated link writes no record (`:778` removed) | 4 | 12 | 13 |
| The manager link reads its own delegator's record (`:687`, `_delegator`) | 9 | 12 | 15 |
| The record checked before the window (`:687` above `:685`) | 2: `RevertWhen_ManagerLinkDelegatedVoteIsBeforeTheWindow`, `RevertWhen_WalletRedeemsTheManagerLinkBeforeTheWindow` | 0 | 0 |
| `afterHook` clears its redeemer's record (`:700`) | 3: the invariant, the layout test, `RevertWhen_TheRecordWasClearedByAfterHook` | 0 | 0 |
| G-4's: any redeemer of a manager link casts an own vote (`:676`, `managerLink_` alone) | | 1, `RevertWhen_ADelegationCarriesNoEnforcer` | |
| G-4's: no cap check (`:677` removed) | | 1, `RevertWhen_ADelegatedVoteExceedsItsCap` | |
| G-4's: a 224-byte link's cap read as the maximum (after `:713`) | | 1, `RevertWhen_ADelegatedVoteExceedsItsCap` | |

No mutant survives the repository's suites.

### Threat model (security.md), for this change

- **Reentrancy:** the new code makes no external call: the record's write, `_consumeCheckedLink`
  and `afterHook` touch storage only, and `initialize` adds one view call, `isTermCreated`, before
  its writes. The framework is reentrant: `redeemDelegations` has `whenNotPaused` and no guard
  (`DelegationManager.sol:126-133`), and every caveat hook is an external call made between a
  record's write and its deletion. A redemption started from one spends a live record (H-1).
- **Access control:** `beforeHook` passes for the configured DelegationManager only, which alone
  writes records; `afterHook` is open and deletes only under its caller; a record is written for a
  link its delegator signed. `initialize` runs once, in the proxy's constructor, and the
  implementation's initializers are disabled. The deployed mode now shows that the Safe alone holds
  the admin flag, the list, the pause and the Timelock's roles (G-1).
- **Integer arithmetic:** nothing new, no `unchecked`.
- **Input validation:** `isDomainOfId` non-zero and created
  (`test_RevertWhen_InitializeIsDomainOfIsZero`,
  `testFuzz_RevertWhen_InitializeIsDomainOfIsAnyUncreatedTerm`); the script requires an atom
  (`script/DeployQuestVoteEnforcer.s.sol:208`) and on 1155 the pin (`:315`), recomputed above.
- **Front-running / MEV:** the batch is three deposits of `1e16` with `minShares` 0 in one Safe
  transaction, and no Timelock operation: a sandwich gains nothing, nothing waits to be executed.
  The record passes between no two batch items, but the section above's "a record cannot pass from
  one chain to another" holds only for chains redeemed one after another (H-1).
- **Signature replay:** the Safe's transaction is bound to its nonce and its EIP-712 domain, the
  chain id and the Safe's address, recomputed apart. The delegations' protection is unchanged.
- **Oracles:** unchanged: the Safe's schedules and its shares on the tree's links, and G-1's log
  check shows no other admin at the deployment.
- **DoS:** no loop added. `afterHook` costs at most 6,534 gas, and each enforced link one slot write
  its `afterHook` deletes.
- **Upgradeability:** `checkedLink` appended at offset 14, `storage-layout/check.sh` passing, and
  `slither-check-upgradeability` reporting only the initializer note, behind `ERC1967Proxy` and
  against `QuestVoteEnforcerV3Mock`. The mocks still model upgrades: V2 with `reinitializer(2)` in
  the upgrade suite, V3 with `reinitializer(3)` appending at offset 15, which the fault handler's
  `govern` reaches mid-sequence under `invariant_StorageSurvivesUpgrades`. A record is zero at rest,
  so no upgrade meets one. H-1's fix changes the member's value type, possible while no proxy runs
  v3.
- **Events:** the record's write comes with `DelegationUsed`; its deletions emit nothing, ADR 0167's
  exception, which the rules' text does not name yet (H-2).

### Gas

`forge test --gas-report`, the unit suites: the implementation's deployment costs 4,007,430 gas and
its runtime is 18,420 bytes, 6,156 under EIP-170; `beforeHook` runs from 1,524 to 219,357, median
42,315, over 187,169 calls; `afterHook` from 1,734 to 6,534, median 3,734; `initialize` at most
390,360; `upgradeToAndCall` at most 42,436. The launch suite on the local fork: `beforeHook` from
3,524 to 206,189, median 83,579, over 70 calls; `afterHook` at most 3,734; `initialize` 359,267.

### Code maturity

Not scored again. The record adds state shared between the hooks of one chain, which rests on two
properties of the framework: the order of the hooks, which ADR 0167 records, and that no chain
runs inside another, which `redeemDelegations` does not give (H-1). Testing gains eight unit tests,
a fault and an invariant, three fork tests and seven killed mutants.

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| H-1 | Low | `src/QuestVoteEnforcer.sol:778` (the record is `true`), `:784-788` (`_consumeCheckedLink` takes any record of the account), `:700-705` (`afterHook` clears it after the chain's execution); `DelegationManager.sol:126-133` (`redeemDelegations`, no reentrancy guard); ADR 0167, Consequences ("A delegation the delegation account signs without the enforcer casts no delegated vote"); the section above, Front-running ("a record cannot pass from one chain to another") | A record lives from the `beforeHook` of the enforced link that writes it to that link's `afterHook`, after the chain's execution. Each caveat hook the DelegationManager calls in between, later on the same link or on a link nearer the root, is an external call, and `redeemDelegations` takes no reentrancy guard. A chain redeemed from such a hook, whose manager link names the same delegation account, finds the outer link's record and spends it, though no enforced link of its own checked its vote; the outer chain, whose manager link is another account's or an own vote, never needed it. So a bare delegation of the account (I-1's premise: the agent signer, a stolen browser key) votes through the owner's manager link once per use of an enforced link of that account in a chain carrying such a hook: on any quest of the manager link's domain inside the window, up to the manager link's cap, flagged nowhere. The reviewer's proofs on the 13579 fork, both passing on `dc9dbb5d`: max's delegation account signs a bare delegation to a hook contract and relays saulo's voice to saulo's delegation account. With the hook on saulo's voice, after the enforcer, two redemptions of the relay, on quests 1 and 2, each cast a nested 0.1 TRUST vote on quest 2 from max's voting account, the bare delegation never flagged, and a third stops at the relay's own flag. With the hook on max's own relay and a voice the app signs, one redemption of the relay on quest 1 casts the same nested vote on quest 2, the relay unflagged there. The deposits land on max's wallet, which keeps the shares and can withdraw them: the harm is a vote cast in the owner's name on entries the holder of the bare delegation picks. It needs a second signature outside the app, on a link with another caveat than the enforcer and the timestamp, which the app's chain verification refuses (`chain-verification.ts:107-128`), so it is narrower than I-1, which the audit of 2026-12-22 rated informational | Bind the record to the vote the enforced link checked: type the member's value `bytes32`, write `keccak256(_executionCalldata)` in place of `true` (`:778`), and in `_consumeCheckedLink` require the manager link's own `keccak256(_executionCalldata)` (`:786`). Every hook of one chain receives the same execution, so no honest chain changes; a nested chain for another wallet, quest, entry or amount never matches, and a byte-identical nested vote needs a second enforced link of the account, checked against that vote. Passing the hash from `beforeHook` as an argument does not compile under `via_ir = false` ("Stack too deep"); the reviewer's copy read it from `beforeHook`'s calldata in a private helper. That copy refuses both proofs with `DelegationWithoutEnforcer(max's delegation account)`, passes the 13579 fork suites (114 pass, 2 skipped) and the launch suite (40 pass, 2 skipped), and fails two unit tests whose handler writes a record as `1` (`test_HandlerAcceptsACleanVoteOnEveryPath`, `invariant_EveryVoteTheStateAllowsIsAccepted`), which must write the vote's hash. `storage-layout/check.sh` then reports the value type at slot 14, the slot and size unchanged: regenerate the baseline while no proxy runs v3 (the manifests name v2 on 1155 and the earlier enforcer on 13579). Add the two proofs as a fork test. Or accept the residual in a new ADR, ADR 0167 staying unedited, and correct the section above's claim |
| H-2 | Info | `.claude/rules/security.md` ("Events": every state change emits an event); `.claude/rules/solidity.md` ("Events on every state change"); ADR 0167, Consequences | ADR 0167 records that the record's deletions emit nothing, an exception to both rules, but neither rule names it, and the rules index has a rule change in its file with its ADR. A review that applies the rule as written flags `afterHook` and `_consumeCheckedLink` as silent writes | Name the exception in both rule files, with the ADR's number: storage written and deleted inside one redemption, its write paired with `DelegationUsed` |
| H-3 | Info | `test/fork/MainnetLaunch.fork.t.sol:1005-1016` (`_assertCreatedInARow`) | The loop runs while `n + 3 <= next`, so an implementation the deployer created with fewer than two creations after it, as with a proxy that names v2's Timelock, is never found: the test fails, as it must, but says "LAUNCH_DEPLOYER did not create the implementation", which sends whoever runs it to the wrong address (reproduced) | Loop over every nonce below `next`; once the implementation is found, require `n + 2 < next` with a message naming the missing Timelock and proxy |

The findings left open by earlier passes are untouched by this change, except G-1 to G-5 and I-1
above.

### Verdict

**PASS** for the contract changes of `2c24b51b..dc9dbb5d`. G-1 to G-5 are fixed, each fix checked
by mutants of the deployed state or of the source; `is domain of` set by `initialize` is pinned and
refused when zero or uncreated; the I-1 fix holds for every chain redeemed after another, every app
flow passes, and its seven mutants are killed. H-1 is low: it reopens I-1 only for a chain redeemed
from inside another, needs a second signature outside the app, and leaves the deposits on the
owner's wallet. It should be fixed before the deployment, while the member's type can still change,
or accepted in a new ADR with the claims corrected. H-2 and H-3 change no outcome. ADR 0165, on
which the proof of the deployment rests, is still proposed. Before the Safe signs: the deployed
mode passes from the reviewed commit on a fork taken after the deployment, the `safeTxHash` it
prints at the Safe's nonce matches Den's and the signing device's, and the user confirms the write
in the session, as every mainnet write needs.

## The fixes of H-1 and H-3 (2026-12-24, spec ADR 0169)

**Commit:** on `feat/graph-domains` after `483895c6` (pull request #110)
**Author:** Claude, for the lead developer; ADR 0169 is proposed, the lead developer decides

H-1 is fixed by binding the record to its redemption: a delegated link writes
`keccak256(abi.encodePacked(_redeemer, _executionCalldata))` under its delegator, and the manager
link, redeemed by a delegate, requires the hash of its own redeemer and execution (ADR 0169). The
reviewer's fix hashed the execution alone. A fork test of a voice that comes back to its owner's
delegation account and goes on (max to saulo, back to max, then to z) shows a byte-identical nested
vote still passing with it; the redeemer closes it, since a chain a hook redeems has the hook's
contract, or whoever it calls, as its redeemer. H-3 is fixed: `_assertCreatedInARow` looks at every
nonce below the deployer's and names a missing Timelock and proxy. H-2 is left to the lead
developer, whose rule files it would change.

### Changes

- `src/QuestVoteEnforcer.sol`: `checkedLink` maps each delegation account to a `bytes32`;
  `_useDelegation` writes `_checkedVote()`, `_consumeCheckedLink` requires it, and `_checkedVote`
  hashes `beforeHook`'s redeemer (the seventh head word, at byte 196) and execution (its offset the
  fourth head word, at byte 100), read from the calldata the decoder validated.
- Tests written first, each seen failing on `483895c6` for its reason ("next call did not revert as
  expected"): `testFuzz_RevertWhen_TheRecordIsForAnotherVote` and
  `testFuzz_RevertWhen_TheRecordIsForAnotherRedeemer` (unit);
  `test_Fork_RevertWhen_AChainRedeemedInsideAnotherSpendsItsRecord`,
  `test_Fork_RevertWhen_AChainRedeemedInsideTheAccountsOwnRelaySpendsItsRecord` (the reviewer's
  two proofs, now refused) and `test_Fork_RevertWhen_AChainRedeemedInsideACycleRepeatsItsVote`
  (13579 fork, with `test/mocks/NestingEnforcerMock.sol`, a caveat whose hook redeems a chain).
- `_hookChildFor` gives the unit suite's child hook its redeemer:
  `test_ManagerLink_DelegatedVotePassesTwiceOnAQuestWithNoFlagNorEvent` ran the link below with
  one redeemer and the manager link with another, which no redemption does.
- The fault handler writes the vote's hash as the record, in place of `1`.
- `storage-layout/QuestVoteEnforcerStorage.json` regenerated: `checkedLink` stays at slot 14,
  typed `mapping(address => mapping(address => bytes32))`.
- `test/fork/MainnetLaunch.fork.t.sol`: H-3's fix; its header and `contracts/.env.example` run the
  deployed mode on a fork taken before the Safe's batch.

### Runs

| Check | Result |
| --- | --- |
| `forge build --deny warnings` | no warning |
| `forge test`, no RPC | 355 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100%: lines 250/250, statements 328/328, branches 63/63, functions 45/45 |
| `storage-layout/check.sh` | matches, after the regeneration above |
| Slither | 47 results: the last pass's 46 and one `assembly`, `_checkedVote` |
| The 13579 fork suites, local fork at block 10,307,089 | 117 pass, 2 skipped: `DelegationManager` 38 and 1 skipped (L-3), `QuestVoteEnforcer` 51, `DeployQuestVoteEnforcer` 20, `MultiVault` 8 |
| `MainnetLaunch.fork.t.sol`, local fork of 1155 at block 12,897,732 | 40 pass, 2 skipped; the same with `LAUNCH_PAUSE_V2=true` |
| `RaiseUpgradeDelay.fork.t.sol` | 4 pass |
| The deployed mode: the script's deployment on a private fork of that fork, from anvil's first account, at block 12,897,733 and nonces 3 to 5 | 41 pass, 1 skipped (the graph exists), with and without `LAUNCH_PAUSE_V2`; the `safeTxHash` unchanged, `0x08c0…67e1` and `0x7ffd…0728`. `LAUNCH_DEPLOYER=0x…dEaD` fails "LAUNCH_DEPLOYER did not create the implementation"; the deployer's nonce set back to 4 fails "the deployer did not create a Timelock and a proxy after the implementation: 5 >= 4" (H-3) |
| Mutants of `_checkedVote` | The execution alone: the cycle fork test and the redeemer unit test fail. The redeemer alone: the vote unit test fails |
| Gas, unit suites | deployment 4,016,920 (+9,490), runtime 18,464 bytes (+44, 6,112 under EIP-170); `beforeHook` 1,524 to 219,569, median 42,474; `afterHook` at most 6,525 |

### Open

- [ ] The `contract-reviewer`'s pass on this fix.
- [ ] H-2, for the lead developer: name ADR 0167's exception in the "Events" rules.

## Reviewer pass of the fixes of H-1 and H-3 (2026-12-24, commit `c441340a`, spec ADR 0169)

**Reviewed:** 2026-12-24
**Commit:** `c441340a` on `feat/graph-domains` (pull request #110); this section is uncommitted.
`src/` changed in `c441340a`, the launch suite in `120b0193`
**Reviewer:** the `contract-reviewer` agent
**Scope:** the diff `483895c6..c441340a` under `contracts/`, read whole, against ADR 0169 (proposed),
ADR 0167, the section above and the framework's `DelegationManager.redeemDelegations` (v1.3.0); on
the app's side, in `packages/core/src/delegation/`, who redeems (`vote.ts`, `redemption.ts`), which
chains the app accepts (`chain-verification.ts`, `published-delegations.ts`, `carried-voices.ts`)
and the cycle warning (`cycles.ts`). The build, the tests, the coverage, the layout check and the
gas report ran in the repository; Slither, the mutants and the reviewer's probes on a copy outside
it. The fork suites ran against the two local anvil forks, of 13579 at block 10,307,089 and of 1155
at block 12,897,732, which were left running. Every run in the repository named the fork variables
(`INTUITION_*`, `LAUNCH_*`) on its command line, empty where unused; the runs on the copy named the
two RPC variables, none of the others being set in the shell. Neither the worktree's `contracts/`
nor the copy has a `.env`. Nothing was sent to 1155 or 13579
**Toolchain:** forge, cast and anvil 1.7.1, solc 0.8.23, Slither 0.11.5

H-1 is fixed. A delegated link now records `keccak256(abi.encodePacked(redeemer, execution))`, and
a chain redeemed from a caveat's hook has the hook's contract, or the account the hook makes
redeem, as its redeemer, so it finds no record of the outer chain's. The two proofs, the cycle and
the two unit fuzz tests fail on `483895c6` for the missing revert and pass now, and the cycle also
defeats the execution alone, as ADR 0169 says. A record can still be spent by a chain nested inside
the one that wrote it when the outer chain's redeemer itself redeems it with the same execution.
The reviewer's probe shows it in a chain that passes the owner's delegation account twice, where
the redeemer casts its vote twice on one quest, each vote the one an enforced link of the account
checked and flagged. It takes four signatures the app never makes, two of them by the owner's
delegation account (J-1, informational; ADR 0169 names the case, but neither the cycle it needs nor
how many votes it gives). `_checkedVote` hashes exactly the bytes the decoder validated, and the
fault handler pins its hash to the Solidity encoding. Only `checkedLink`'s value type changed, at
slot 14, while no proxy runs v3. H-3 is fixed. Two comments still describe the record as before
(J-2, low), and no test named for H-1 varies the vote's call data (J-3, informational).

### Runs

```sh
forge build --force --deny warnings
forge test
forge coverage --no-match-path 'test/fork/*' --report summary --report lcov
forge test --no-match-path 'test/fork/*' --gas-report
storage-layout/check.sh
INTUITION_TESTNET_RPC=http://127.0.0.1:8574 forge test --match-path 'test/fork/*.t.sol' \
  --no-match-path test/fork/MainnetLaunch.fork.t.sol
INTUITION_MAINNET_RPC=http://127.0.0.1:8573 forge test --match-path test/fork/MainnetLaunch.fork.t.sol
LAUNCH_PAUSE_V2=true INTUITION_MAINNET_RPC=http://127.0.0.1:8573 \
  forge test --match-path test/fork/MainnetLaunch.fork.t.sol
forge build --force --build-info && slither . --ignore-compile --filter-paths "dependencies|test|script"
slither-check-upgradeability . QuestVoteEnforcer --proxy-name ERC1967Proxy --foundry-compile-all
slither-check-upgradeability . QuestVoteEnforcer --new-contract-name QuestVoteEnforcerV3Mock --foundry-compile-all
```

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 124 files, no warning |
| `forge test`, no RPC | 13 suites: 355 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage` | `src/QuestVoteEnforcer.sol` 100% lines (250/250), statements (328/328), branches (63/63), functions (45/45) |
| `storage-layout/check.sh` | Both baselines match; against `483895c6`, one member's value type changes (Storage) |
| Slither | 47 results: 35 `naming-convention`, 6 `calls-loop`, 2 `unused-return`, 2 `assembly` (`_getStorage` and `_checkedVote`), 1 `uninitialized-local`, 1 `timestamp`. The last pass's 46, detector for detector, and `_checkedVote` |
| `slither-check-upgradeability`, behind `ERC1967Proxy`, then against `QuestVoteEnforcerV3Mock` | 1 and 2 findings, each "needs to be initialized by `initialize`", expected: `initialize` runs in the proxy's constructor. No variable missing, moved or retyped; its variable checks do not see the ERC-7201 namespace, which `check.sh` covers |
| The 13579 fork suites, local fork at block 10,307,089 | 117 pass, 2 skipped: `DelegationManager` 38 and 1 skipped (L-3), `QuestVoteEnforcer` 51, `DeployQuestVoteEnforcer` 20, `MultiVault` 8; `RaiseUpgradeDelay` skips with no 1155 RPC |
| `MainnetLaunch.fork.t.sol`, local fork of 1155 at block 12,897,732 | 40 pass, 2 skipped (the deployed mode, the deployment before the graph); the same with `LAUNCH_PAUSE_V2=true` |
| The new tests on `483895c6`'s source, the tests of `c441340a` | `testFuzz_RevertWhen_TheRecordIsForAnotherVote`, `testFuzz_RevertWhen_TheRecordIsForAnotherRedeemer`, `test_Fork_RevertWhen_AChainRedeemedInsideAnotherSpendsItsRecord`, `test_Fork_RevertWhen_AChainRedeemedInsideTheAccountsOwnRelaySpendsItsRecord` and `test_Fork_RevertWhen_AChainRedeemedInsideACycleRepeatsItsVote` fail, each "next call did not revert as expected"; `test_ManagerLink_DelegatedVotePassesTwiceOnAQuestWithNoFlagNorEvent`, as changed, passes |
| v2 on the local fork of 1155 | The manifest's proxy `0x22AD…dDC6` runs implementation `0x0771…6b98`, whose code is not this build's, and slot 14 of its namespace is zero; the 13579 manifest names the earlier enforcer. v3 goes on a new proxy (ADR 0163), so no record exists to migrate |
| The reviewer's probes of J-1, on the copy and the local fork of 13579 | 6 pass, in a suite of 44 that inherits the 38 fork tests of `DelegationManager` (H-1, below) |
| The reviewer's probe of H-3, on the copy and the local fork of 1155 | 6 cases (H-3, below) |
| Mutants of the fix | 7, each killed (Tests, below) |
| Gas, unit suites | Gas, below |

### H-1, read against the framework

The DelegationManager gives every hook of one batch item the same `_executionCallDatas[i]` and its
own `msg.sender` as the redeemer (`DelegationManager.sol:229-273`), so every chain writes and reads
one hash. The app redeems from the delegate's delegation account in that account's own user
operation (`vote.ts:263-311`), so its flows are unchanged, as the fork suites show.

- **A chain the hook redeems.** Its redeemer is the hook's contract, or the account the hook makes
  redeem, never the outer chain's unless that account is the outer redeemer itself: refused,
  whatever it votes (`testFuzz_RevertWhen_TheRecordIsForAnotherRedeemer`, the three fork tests).
- **A chain that casts another vote.** Refused (`testFuzz_RevertWhen_TheRecordIsForAnotherVote`):
  the execution names the wallet, the term ids, which pin the session, the curve and the amount.
- **A chain the outer redeemer redeems.** A delegation account calls the DelegationManager only in
  a user operation its signer signs, never one inside another since the EntryPoint's `handleOps` is
  `nonReentrant`, or as the root delegator of a chain it signed, through `executeFromExecutor`
  (`DeleGatorCore.sol:160-166`, `:222`; `EntryPoint.sol:174-177`). Either takes the outer
  redeemer's own signature. With a root delegation of its account to a hook, the hook between two
  enforced links of the owner's account, and a delegation without the enforcer that the owner's
  account signed to it (I-1's premise), the outer redeemer redeems a nested chain with its own
  redeemer and the same execution, and the hash matches (J-1, probe 1).
- **How many votes.** Each spend deletes a record that a flagged enforced link of the account wrote
  for that redeemer and execution, so a second spend needs a second write, and a nested spend leaves
  the outer manager link a record only when a later write follows it, in a chain that passes the
  account twice (probes 1, 3 and 6). In the chains the app signs, the link just below the manager
  link is the account's enforced link, since the manager link names the account as its delegate, so
  the account's last write comes right before the manager link. On one quest, in one redemption, the
  votes through the account's manager link number at most the account's enforced links flagged on
  that quest, each vote the one such a link checked.
- **A record that outlives its chain.** None: every enforced link's afterHook deletes its account's
  record before its redemption returns, a nested one before the outer one goes on. A record of one
  wallet cannot serve another wallet's manager link: the execution names the receiver, which every
  link checks against its terms.
- **A nested chain that makes the outer one revert.** It can, when it runs between the account's
  last write and the manager link and clears the record: by spending it, redeemed by the outer
  redeemer with the same execution (probe 6), or through an enforced link of the account of its own,
  which overwrites the record and deletes it before the nested chain returns (probe 5). In the chains
  the app signs, that takes a hook after the enforcer on the link just below the manager link, which
  the account signs, or before the enforcer on the manager link, which the wallet signs. A hook
  anywhere else runs before a later write restores the record (probe 4). It hurts only redemptions
  through the link that carries the hook, whose signer chose the hook and could make them revert
  with any caveat, and leaves nothing behind: the whole redemption reverts. The app signs no such
  hook and refuses a chain with one: below the root, `[QuestVoteEnforcer]` or `[QuestVoteEnforcer,
  TimestampEnforcer]`, at the root the enforcer first, then the framework's three
  (`chain-verification.ts:282-316`).
- **Batches, `beforeAllHook`, `afterAllHook`.** Unchanged: a record lives inside one batch item.

The reviewer's probes, through the canonical DelegationManager on the local fork of 13579 (a test
contract inheriting the fork suite, on the copy):

| Probe | Result |
| --- | --- |
| 1. max delegates to z; z relays max's voice back to max with a second caveat whose hook redeems a root delegation z's delegation account signed to it, so that z's account redeems a delegation max's account signed to z's account with no caveat, over max's manager link, with the chain's own execution; max relays the returning voice to z. z redeems that chain on quest 1 | Passes, and max's voting account pays 0.2 TRUST, two votes of 0.1: the trace shows the hook redeeming z's root delegation, z's account redeeming the bare chain as its redeemer, then the outer chain's deposit. The three enforced links are flagged, the bare delegation is not; a second redemption of the chain on quest 1 is refused with `DelegationAlreadyUsed` |
| 2. The chain of probe 1, the hook unarmed | One vote of 0.1 TRUST |
| 3. One enforced link of max's account, max to saulo, saulo's relay to z carrying the hook | `DelegationWithoutEnforcer(max's account)` from the nested chain, which the hook lets revert: the hook runs before that link writes its record |
| 4. The chain of probe 1, the hook redeeming, as itself, an enforced delegation of max's account on quest 2 | Two votes, each through an enforced link of its own, each flagged: the nested chain's afterHook clears max's record, the link nearer the root writes it again |
| 5. The hook after the enforcer on max's own delegation to z, just below the manager link, redeeming an enforced delegation of max's account | `DelegationWithoutEnforcer(max's account)`, nothing paid |
| 6. The same hook making z's account redeem the bare chain with the outer execution, as in probe 1 | `DelegationWithoutEnforcer(max's account)`, nothing paid. The trace shows the nested chain passing max's manager link and depositing, then the outer manager link reverting: the nested chain spent the only record |

### `_checkedVote`

- **Offsets.** `beforeHook(bytes,bytes,bytes32,bytes,bytes32,address,address)` has seven head words
  from byte 4: the execution's offset is the fourth, at byte 100, the redeemer the seventh, at byte
  196, and the offset counts from byte 4, which the helper adds. The proxy's `delegatecall` keeps the
  calldata, and `_consumeCheckedLink` and `_useDelegation`, the helper's only callers, are called
  from `beforeHook` alone (`:691`, `:694`).
- **The decoder.** solc 0.8.23 decodes every parameter when `beforeHook` is entered, before its
  modifiers: the offset and the length below 2^64, the bytes inside the calldata, the address with
  its upper bits clean. The helper reads the same offset and length words the decoder read, so it
  hashes exactly `_executionCalldata`, whatever the encoding, and its two additions cannot overflow.
- **`memory-safe`.** It writes 20 bytes and the execution at the free memory pointer without moving
  it, memory the Solidity documentation lets a memory-safe block use as scratch; neither call site,
  a storage assignment and a comparison, has anything pending there. With `via_ir = false` the
  annotation changes no code.
- **The hash.** `mstore` puts the redeemer in the first 20 bytes, `calldatacopy` the execution from
  byte 20, and the hash covers 20 bytes and the length: `keccak256(abi.encodePacked(_redeemer,
  _executionCalldata))`. The fault handler writes its records with that Solidity expression
  (`test/QuestVoteEnforcer.faults.t.sol:551-553`) and its clean delegated votes through the manager
  link pass, so the assembly matches it; the write and the check are the same helper in two hooks of
  one item. No input hashes to zero, so an absent record never matches.

### Tests

- **The unit fuzz tests** (`test/QuestVoteEnforcer.t.sol:3053-3071`). Each writes the record of a
  child link redeemed by `delegate` for `STAKE`, then runs the manager link with another stake, 1 to
  `CAP`, or another redeemer, any but `delegate` and the account, whose redemption is an own vote,
  and expects `DelegationWithoutEnforcer(account)`. Both fail on `483895c6` for the missing revert.
- **`_hookChildFor`** (`:3110-3115`). `test_ManagerLink_DelegatedVotePassesTwiceOnAQuestWithNoFlagNorEvent`
  (`:2998`) ran its second child hook for `delegate` and the manager link for `stranger`, which no
  redemption does; it now gives both `stranger`. It still checks two delegated votes through the
  manager link on one quest with no flag and no event, and it passes on `483895c6` too: the change
  weakens nothing.
- **The fork tests** (`test/fork/DelegationManager.fork.t.sol:745-814`). Each fails on `483895c6` for
  the missing revert; the cycle also fails with the execution alone (M1). The two proofs cannot tell
  the redeemer from the execution: each nested chain differs in both.
- **Mutants**, each a change of `src/QuestVoteEnforcer.sol` on the copy, against the unit suites, the
  13579 fork suites and the launch suite. The fault suite's invariant campaigns are random, so how
  many of its invariants fail moves from run to run; its `test_HandlerAcceptsACleanVoteOnEveryPath`
  fails every time.

| Mutant | Unit | 13579 | Launch |
| --- | --- | --- | --- |
| M1 the execution alone, the reviewer's fix | The redeemer fuzz test; the fault suite: `test_HandlerAcceptsACleanVoteOnEveryPath` and 2 to 10 invariants | 1: the cycle | 0 |
| M2 the redeemer alone | The vote fuzz test; the fault suite, as M1 | 0 | 0 |
| M3 the redeemer, the target and the value, no call data | The fault suite alone: the handler test and 5 to 10 invariants | 0 | 0 |
| M4 the execution's last word (`minShares`) dropped | The fault suite alone, as M3 | 0 | 0 |
| M5 the delegator's word read as the redeemer | 14 | 14 | 12 |
| M6 any record serves, ADR 0167's check | 2: both fuzz tests | 3: the two proofs and the cycle | 0 |
| M7 the record not deleted on use | 1: `test_RevertWhen_TheRecordOfAnEnforcedLinkIsUsedTwice` | 0 | 0 |

No mutant survives. M3 and M4 fail only the fault suite, whose records repeat the formula (J-3).

### Storage

`storage-layout/check.sh` passes. Against `483895c6`, the namespaced baseline changes one member:
`checkedLink`, still at slot 14 and offset 0, from `mapping(address => mapping(address => bool))` to
`mapping(address => mapping(address => bytes32))`, with the new value type's entry. The other 15
members keep their slots, offsets and types, the struct stays 480 bytes, and the sequential baseline
is unchanged. `QuestVoteEnforcerV3Mock` inherits the struct, so its appended member stays at offset
15, and the layout test still writes and clears a record at the mapping's slot. The type change is
possible only because no proxy runs v3 (Runs); from the deployment on, member 14 stays `bytes32`.

### H-3

`_assertCreatedInARow` (`test/fork/MainnetLaunch.fork.t.sol:1006-1018`) looks at every nonce below
the deployer's, and once the implementation is found requires `n + 2 < next`, in `uint256`, before
the two equalities. The reviewer's probe calls it on crafted nonces of a fresh account:

| Case | Result |
| --- | --- |
| The implementation, the Timelock and the proxy at nonces 3 to 5, the next nonce 6 | Passes |
| The same at nonces 0 to 2, the next nonce 3 | Passes |
| The implementation at nonce 3, the next nonce 4, v2's Timelock and proxy | "the deployer did not create a Timelock and a proxy after the implementation: 5 >= 4"; the old loop, `n + 3 <= next`, never reached nonce 3 and said "LAUNCH_DEPLOYER did not create the implementation" |
| One creation after the implementation, the next nonce 5 | "...: 5 >= 5" |
| Three nonces used, v2's Timelock | "the deployer did not create the Timelock next: 0xEFe3…20aD != 0x8343…B696" |
| An implementation another account created | "LAUNCH_DEPLOYER did not create the implementation" |

The suite's header and `contracts/.env.example` now ask for a fork taken before the Safe's batch,
which the suite assumes: it computes the batch's `safeTxHash` at the Safe's nonce on the fork
(`:332-334`) and runs the batch there.

### Threat model (security.md), for this change

- **Reentrancy:** the new code makes no external call. The framework stays reentrant
  (`DelegationManager.sol:126-133`); the record now binds the redeemer and the execution, so a chain
  a hook redeems cannot spend it, and the outer redeemer itself can only repeat a vote an enforced
  link of the account checked and flagged (J-1).
- **Access control:** unchanged. Only the configured DelegationManager reaches `_useDelegation` and
  `_consumeCheckedLink`; `afterHook` deletes under its caller only.
- **Integer arithmetic:** the helper's additions take values the decoder bounded below 2^64; no
  `unchecked`.
- **Input validation:** the helper relies on the decoder's checks of `_executionCalldata` and
  `_redeemer` (above); `_redeemer` comes from the DelegationManager, never from the redeemer's args.
- **Front-running / MEV:** unchanged: a record lives inside one redemption, so no order between
  transactions touches it.
- **Signature replay:** unchanged.
- **Oracles:** unchanged.
- **DoS:** no loop. The helper hashes 20 bytes and the execution, which the redeemer chose and pays
  for. A hook clears a record the outer chain still needs only from a link between the account's
  last write and the manager link, whose signer could make the redemption revert anyway: in the
  chains the app signs, the link just below the manager link or the manager link itself, both signed
  by the owner's side (probes 5 and 6).
- **Upgradeability:** member 14's value type changes, its slot and size unchanged, while no proxy
  runs v3; `check.sh` passes on the regenerated baseline, and `slither-check-upgradeability` reports
  only its `initialize` notes. A later version keeps `bytes32` at offset 14; the upgrade suite's V3
  mock still appends at offset 15.
- **Events:** unchanged: the record's write comes with `DelegationUsed`, its deletions emit nothing,
  ADR 0167's exception, which H-2 leaves to the lead developer.

### Gas

`forge test --gas-report`, the unit suites: the implementation's deployment costs 4,016,920 gas,
9,490 more than at the last pass, and its runtime is 18,464 bytes, 44 more, 6,112 under EIP-170;
`beforeHook` runs from 1,524 to 219,569, median 43,053, over 187,948 calls; `afterHook` from 1,625
to 6,525, median 3,725. These match the section above but for `beforeHook`'s median, 42,474 there,
which moves with the fuzzed calls.

### Code maturity

Not scored again. Binding the record to the redeemer and the execution removes, for every nested
chain but one the outer redeemer itself redeems, the assumption H-1 found false: that no chain runs
inside another. Testing gains two unit fuzz tests, three fork tests and a mock, and the seven mutants
above are killed.

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| J-1 | Info | `src/QuestVoteEnforcer.sol:783` (the write), `:793` (the check), `:804-813` (`_checkedVote`); `DelegationManager.sol:126-133` (`redeemDelegations`, no reentrancy guard); ADR 0169, Consequences (first item) and Alternatives considered (the guard) | A nested chain spends a record when its redeemer and execution are the outer chain's: the outer redeemer itself redeems it, from a hook it can reach, through a root delegation of its own delegation account (`executeFromExecutor`), with the same execution. Each spend deletes the record and the outer manager link needs a later write, so it pays off only in a chain that passes the owner's delegation account twice. Probe 1: max delegates to z; z relays max's voice back to max with a hook; max relays the returning voice to z; max's account has also signed z's account a delegation with no caveat (I-1's premise: an agent signer, a stolen key). One redemption by z casts z's vote on quest 1 twice, 0.1 TRUST each from max's voting account, where the flags allow one, since every chain of these delegations passes max's first delegation to z; the three enforced links are flagged once, the bare delegation is not, and a second redemption is refused. ADR 0167's "a delegation the delegation account signs without the enforcer casts no delegated vote" still fails there, as ADR 0169's first consequence admits. The bound: on one quest, one vote per enforced link of the account in the redemption, each the vote that link checked for that redeemer, so inside its caps, domain and window, the shares on max's wallet. It takes four signatures the app never makes: max's account's bare delegation and its relay of a voice whose chain carries a hook, which the app refuses (`chain-verification.ts:282-316`, through `carried-voices.ts` and `published-delegations.ts`), and z's hooked relay and root delegation; the app also warns before a delegation closes a cycle (`cycles.ts`). A voice weighs 1 whatever the amounts, so the second deposit adds TRUST, not weight | None required. While ADR 0169 is proposed, state in its first consequence the cycle the repeat needs and this bound. Its third alternative's reason, that "a hook sees one link, not the chain", does not settle the guard: the DelegationManager calls every caveat's `beforeAllHook` before the first `beforeHook` of the call and every `afterAllHook` after the last `afterHook` (`DelegationManager.sol:207-227`, `:275-296`). So the enforcer could set a flag for its DelegationManager in `beforeHook`, clear it in `afterAllHook`, and refuse a `beforeAllHook` that arrives while the flag is set, at a storage write and its deletion per redemption, since 0.8.23 has no transient storage. That guard would close J-1, and refuse every nested redemption through the enforcer, which the app never makes; the lead developer decides |
| J-2 | Low | `src/QuestVoteEnforcer.sol:286-290` (`DelegationWithoutEnforcer`), `:785-790` (`_consumeCheckedLink`'s `@dev`) | The error's NatSpec says it fires when "no delegation its delegation account signed ran this enforcer earlier in the redemption". Since ADR 0169 it also fires when one did, for another redeemer or vote, or when a nested chain spent or cleared its record (probes 5 and 6). NatSpec is the ABI's documentation (`solidity.md`), and whoever decodes the revert of the H-1 proofs reads a cause that is not theirs. The `@dev` says a chain redeemed from a hook "has the hook's contract as its redeemer, or casts another vote", which J-1's chain, redeemed by the outer redeemer with the same vote, contradicts | Add to the error's `@notice`: "or one ran it for another redeemer or vote, or a chain nested inside the redemption used its record (spec ADR 0169, finding H-1)". In the `@dev`, name the account the hook makes redeem, and the outer redeemer with the same vote as the one case the record serves (J-1). A comment changes the build's metadata, so before the deployment, with the rehearsal run again on the new build |
| J-3 | Info | `test/QuestVoteEnforcer.t.sol:3053-3060` (`testFuzz_RevertWhen_TheRecordIsForAnotherVote`) | The vote fuzz test varies the stake only, the fork proofs vary the redeemer and the execution at once, and the cycle keeps the execution. A `_checkedVote` that hashes the redeemer, the target and the value without the call data (M3), or drops the execution's last word (M4), passes every test named for H-1 and fails only the fault suite, whose records repeat the formula: changed together, a nested vote by the outer redeemer for other entries or another quest would pass the suites | Add a unit test whose manager link casts the same stake for the same redeemer on another entry of the quest, or on another quest, expecting `DelegationWithoutEnforcer` |

The findings left open by earlier passes are untouched by this change, except H-1 and H-3 above;
H-2 stays with the lead developer.

### Verdict

**PASS** for the contract changes of `483895c6..c441340a`. H-1 is fixed for every chain a caveat's
hook redeems, the cycle included, and its five tests fail on `483895c6` for the missing revert;
`_checkedVote` reads the bytes the decoder validated and matches the Solidity encoding; the layout
changes only member 14's value type, while no proxy runs v3; H-3 is fixed. Every count matches the
author's, but for `beforeHook`'s median gas, which moves with the fuzzed calls. J-1 is the residual
ADR 0169 names, bounded by the account's enforced links in the redemption, and needs four signatures
the app never makes, two by the owner's delegation account; its cycle and bound should be written
into ADR 0169 while it is proposed, or the case closed by a guard on `beforeAllHook`, `beforeHook`
and `afterAllHook`; the lead developer decides. J-2 should be fixed before the deployment; J-3 is
optional. Before the Safe signs, the section above's conditions stand: the deployed mode passes from
the reviewed commit on a fork taken after the deployment and before the Safe's batch, the
`safeTxHash` it prints at the Safe's nonce matches Den's and the signing device's, and the user
confirms the write in the session, as every mainnet write needs.

## The fixes of J-2 and J-3 (2026-12-24, spec ADR 0169)

**Commit:** on `feat/graph-domains` after `c82c1001` (pull request #110)
**Author:** Claude, for the lead developer; ADR 0169 is proposed, the lead developer decides

J-2 and J-3 are fixed. J-1 is written into ADR 0169, still proposed: the cycle the repeat needs,
its bound, the four signatures it takes, and the guard on `beforeAllHook`, `beforeHook` and
`afterAllHook` that would close it. The ADR leaves the guard out for now, since J-1 needs the
owner's own keys outside the app, and those keys already spend the voting account's budget through
delegations that carry the enforcer; the lead developer decides.

### Changes

- `src/QuestVoteEnforcer.sol`, comments only. `DelegationWithoutEnforcer`'s `@notice` names its
  causes since ADR 0169: no enforced link of the account ran, one ran for another redeemer or vote,
  or a chain redeemed inside the redemption used, replaced or cleared its record.
  `_consumeCheckedLink`'s `@dev` names the account a hook makes redeem, and the one case the outer
  chain's record serves (J-1).
- `test/QuestVoteEnforcer.t.sol`: `test_RevertWhen_TheRecordIsForTheSameStakeOnAnotherEntry`, the
  same stake and redeemer on another entry of the quest, and
  `testFuzz_RevertWhen_TheRecordIsForAnotherMinimumOfShares`, the same vote with another last word.
  Both pass on the fix. On copies, the reviewer's M3 (the redeemer, the target and the value, no
  call data) fails both, and M4 (the execution's last word dropped) fails the second.
- `spec/adr/0169-the-record-holds-the-redeemer-and-the-vote-its-link-checked.md`: J-1 in the
  consequences, and the guard among the alternatives, with the reviewer's correction of its reason.

### Runs, on this build

| Check | Result |
| --- | --- |
| `forge build --deny warnings` | no warning |
| `forge test`, no RPC | 357 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100%: lines 250/250, statements 328/328, branches 63/63, functions 45/45 |
| `storage-layout/check.sh` | matches |
| The 13579 fork suites, suite by suite, local fork at block 10,307,089 | 117 pass, 1 skipped: `DelegationManager` 38 and 1 skipped (L-3), `QuestVoteEnforcer` 51, `DeployQuestVoteEnforcer` 20, `MultiVault` 8. Run together with `RaiseUpgradeDelay`, a suite of 1155 that skips without its RPC, as in the two sections above: 117 pass, 2 skipped |
| `MainnetLaunch.fork.t.sol`, local fork of 1155 at block 12,897,732 | 40 pass, 2 skipped; the same with `LAUNCH_PAUSE_V2=true` |
| `RaiseUpgradeDelay.fork.t.sol` | 4 pass |
| The deployed mode: the script's deployment of this build on a private fork of that fork, from anvil's first account, at block 12,897,733 and nonces 3 to 5 | 41 pass, 1 skipped (the graph exists), with and without `LAUNCH_PAUSE_V2`; the `safeTxHash` unchanged, `0x08c0…67e1` and `0x7ffd…0728` |
| Slither | not run again: `src/` changes in comments only |

### Open

- [ ] The lead developer's decisions on ADR 0169 and on J-1's guard.
- [ ] H-2, for the lead developer: name ADR 0167's exception in the "Events" rules.

## Corrections to the sizes of the last passes, and `beforeHook`'s comment (2026-12-24, spec ADR 0169)

**Commit:** on `feat/graph-domains` after `9bf5eeac` (pull request #110)
**Author:** Claude, for the lead developer, from the `task-verifier`'s check of the task

- **The runtime sizes were the init code's.** The gas report's "Deployment Size" is the size of
  the init code, not of the runtime.
  - "Reviewer pass of the fixes of G-1 to G-5, I-1 and `is domain of`" gives a runtime of 18,420
    bytes, 6,156 under EIP-170. At `dc9dbb5d` the runtime is 18,164 bytes, 6,412 under the
    limit (the `task-verifier`'s build), and 18,420 is the init code.
  - "The fixes of H-1 and H-3" and its reviewer pass give 18,464 bytes, 6,112 under the limit.
    The runtime is 18,208 bytes, 6,368 under it (`forge build --sizes`), and 18,464 is the init
    code.
  - The growth, 44 bytes, holds for both. ADR 0169, still proposed, now gives the runtime.
- **`beforeHook`'s `@dev`**, comments only. The line `c441340a` left at 126 columns is rewrapped,
  and the refusal it describes names J-1's case, as `_consumeCheckedLink`'s `@dev` does since
  `9bf5eeac`.
- **The index and the plan** mark ADR 0169 as proposed and give J-1's case. The plan's "Open"
  lists the record with J-1's guard, and the rules on events (H-2).

### Runs, on this build

| Check | Result |
| --- | --- |
| `forge build --deny warnings` | no warning |
| `forge build --sizes` | `QuestVoteEnforcer`: runtime 18,208 bytes, 6,368 under EIP-170; init code 18,464 |
| `forge test`, no RPC | 357 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100%: lines 250/250, statements 328/328, branches 63/63, functions 45/45 |
| `storage-layout/check.sh` | matches |
| The 13579 fork suites, suite by suite, local fork at block 10,307,089 | 117 pass, 1 skipped (L-3) |
| `MainnetLaunch.fork.t.sol`, local fork of 1155 at block 12,897,732 | 40 pass, 2 skipped; the same with `LAUNCH_PAUSE_V2=true` |
| `RaiseUpgradeDelay.fork.t.sol` | 4 pass |
| The deployed mode: the script's deployment of this build on a private fork of that fork, from anvil's first account, at block 12,897,733 and nonces 3 to 5 | 41 pass, 1 skipped (the graph exists), with and without `LAUNCH_PAUSE_V2`; the `safeTxHash` unchanged, `0x08c0…67e1` and `0x7ffd…0728` |

A private fork created again at the same block needs `--no-storage-caching` for the deployed
mode. Forge's RPC cache, keyed by the chain and the block, serves the earlier fork's code at the
implementation's address, and the code check then fails on the metadata hash alone. That is what
the first run of this build did.

### Open

- [ ] The `contract-reviewer`'s pass of `c82c1001` to this commit.
- [ ] The lead developer's decisions on ADR 0169 and J-1's guard, and H-2.

## Reviewer pass of the fixes of J-2 and J-3 (2026-12-24, commit `680d016a`, spec ADR 0169)

**Reviewed:** 2026-12-24
**Commit:** `680d016a` on `feat/graph-domains` (pull request #110); this section is uncommitted.
`src/` changed in comments only, in `9bf5eeac` and `680d016a`; the unit tests in `9bf5eeac`
**Reviewer:** the `contract-reviewer` agent
**Scope:** the diff `c82c1001..680d016a`, read whole: `src/QuestVoteEnforcer.sol`,
`test/QuestVoteEnforcer.t.sol`, ADR 0169, `spec/README.md`, `spec/plan/graph-domains.md`,
`CONTRIBUTORS.md` and the two sections above; ADR 0169's reason for leaving the guard out, against
the app's chain check, relay plan and save flow (`chain-verification.ts`, `relay-plan.ts`,
`use-my-delegations.ts`). Git was used to read only (`log`, `diff`, `show`, `blame`). The build,
the tests, the coverage, the gas report, the layout check and the fork suites ran in the
repository; the mutants, Slither, the sizes of `dc9dbb5d` and the reviewer's probe on copies
outside it. The fork suites ran against the three local anvils, left running: 13579 at block
10,307,089, 1155 at block 12,897,732, and the private fork of the latter at block 12,897,733,
which holds the script's deployment of this build. Every fork run passed `--no-storage-caching`
and named the fork variables on its command line, empty where unused. The deployed mode's
variables were read from the private fork: the three creations of block 12,897,733 come from
anvil's first account at nonces 3 to 5. No transaction was sent to any chain; neither the
worktree's `contracts/` nor the copies have a `.env`
**Toolchain:** forge 1.7.1, solc 0.8.23, Slither 0.11.5

J-2 and J-3 are fixed, and ADR 0169 records J-1. The source changes in comments only: without its
metadata, this build's runtime is `c441340a`'s, byte for byte, 18,208 bytes each. The three
comments name every cause of `DelegationWithoutEnforcer`, J-1's case included. The two new tests
fail for the right reason: M3 fails both, M4 the second, and the seven mutants stay killed. ADR
0169's reason for leaving the guard out holds. Every shape of J-1 the reviewer built takes two
signatures of the owner's delegation account that the app never makes, and those keys can already
sign as many enforced delegations as the budget pays for, each voting inside the same caps, domain
and window. The size corrections are right, and the error was mine: my last two passes took the
gas report's "Deployment Size", the init code, for the runtime. The deployed mode passes on the
private fork against this build. Two informational findings: the ADR gives the reasons of its
example only for J-1's four signatures, and the cycle itself takes a relay the app never makes
(K-1); the plan's status leaves out ADR 0158 among its proposed ADRs (K-2).

### Runs

```sh
forge build --force --deny warnings
forge build --sizes
forge test
forge coverage --no-match-path 'test/fork/*' --report summary --report lcov
forge test --no-match-path 'test/fork/*' --gas-report
storage-layout/check.sh
INTUITION_TESTNET_RPC=http://127.0.0.1:8574 forge test --no-storage-caching \
  --match-path 'test/fork/*.t.sol' --no-match-path test/fork/MainnetLaunch.fork.t.sol
INTUITION_MAINNET_RPC=http://127.0.0.1:8573 forge test --no-storage-caching \
  --match-path test/fork/MainnetLaunch.fork.t.sol            # and with LAUNCH_PAUSE_V2=true
INTUITION_MAINNET_RPC=http://127.0.0.1:8573 forge test --no-storage-caching \
  --match-path test/fork/RaiseUpgradeDelay.fork.t.sol
LAUNCH_ENFORCER=0x5FC8d32690cc91D4c39d9d3abcBD16989F875707 \
  LAUNCH_DEPLOYER=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 LAUNCH_DEPLOY_BLOCK=12897733 \
  INTUITION_MAINNET_RPC=http://127.0.0.1:8595 forge test --no-storage-caching \
  --match-path test/fork/MainnetLaunch.fork.t.sol -vv        # and with LAUNCH_PAUSE_V2=true
forge build --force --build-info && slither . --ignore-compile --filter-paths "dependencies|test|script"
```

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 124 files, no warning |
| `forge build --sizes` | `QuestVoteEnforcer`: runtime 18,208 bytes, 6,368 under EIP-170; init code 18,464, 30,688 under its limit |
| `dc9dbb5d`'s source, built on a copy | Runtime 18,164 bytes, 6,412 under EIP-170; init code 18,420 |
| This build's runtime against `c441340a`'s, the metadata stripped | Identical, 18,208 bytes each; the 53 bytes of metadata differ |
| The implementation on the private fork, nonce 3 of anvil's first account | 18,208 bytes of code |
| `forge test`, no RPC | 13 suites: 357 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage` | `src/QuestVoteEnforcer.sol` 100% lines (250/250), statements (328/328), branches (63/63), functions (45/45) |
| `storage-layout/check.sh` | Both baselines match |
| Slither, this source on a copy | 47 results: 35 `naming-convention`, 6 `calls-loop`, 2 `unused-return`, 2 `assembly`, 1 `uninitialized-local`, 1 `timestamp`; the last pass's, detector for detector |
| The 13579 fork suites, local fork at block 10,307,089 | 117 pass, 2 skipped: `DelegationManager` 38 and 1 skipped (L-3), `QuestVoteEnforcer` 51, `DeployQuestVoteEnforcer` 20, `MultiVault` 8; `RaiseUpgradeDelay` skips with no 1155 RPC |
| `MainnetLaunch.fork.t.sol`, local fork of 1155 at block 12,897,732 | 40 pass, 2 skipped; the same with `LAUNCH_PAUSE_V2=true` |
| `RaiseUpgradeDelay.fork.t.sol`, the same fork | 4 pass |
| The deployed mode, the private fork at block 12,897,733 | 41 pass, 1 skipped (the graph exists), with and without `LAUNCH_PAUSE_V2`; `test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins` passes; the `safeTxHash` is `0x08c065821650e1c7d96b2ed6e2583c5844312e20a950c1e69ca4c13c3b3b67e1`, and `0x7ffdc24e4e70eb28ba88c2b476ff4cef8000bfc07207610d78ea97cd3b690728` with the pause of v2, as recorded since the launch's rehearsal |
| Mutants of the fix, unit suites | 7, each killed (J-3, below) |
| The reviewer's probe 7, on a copy and the local fork of 13579 | 2 pass (K-1, below) |

### J-2, the comments

- **`DelegationWithoutEnforcer`** (`src/QuestVoteEnforcer.sol:286-292`) now names its causes: no
  enforced link of the account ran, one ran for another redeemer or vote, or a chain redeemed
  inside the redemption used, replaced or cleared its record. These are the causes the H-1 proofs
  and probes 5 and 6 of the last pass hit. A second chain of the same call reads as "none ran it",
  as `_consumeCheckedLink` puts it.
- **`_consumeCheckedLink`'s `@dev`** (`:789-794`) names the account a hook makes redeem, and the
  one case the outer chain's record serves: that account is the outer redeemer and casts the vote
  the outer link checked (J-1).
- **`beforeHook`'s `@dev`** (`:635-647`), in `680d016a`: the refusal names J-1's case in the same
  words.

The three are accurate, and no line of code changed (Runs). A comment changes the metadata hash, so
the deployed mode had to run again on this build, as J-2 asked: it passes.

### J-3, the tests

`test_RevertWhen_TheRecordIsForTheSameStakeOnAnotherEntry` (`test/QuestVoteEnforcer.t.sol:3073-3080`)
writes the record for `delegate`, `STAKE` and entry A, then runs the manager link for `delegate`,
`STAKE` and entry B. `testFuzz_RevertWhen_TheRecordIsForAnotherMinimumOfShares` (`:3082-3091`) does
the same with entry A and any minimum of shares but 0. Each execution differs from the record's in
its call data alone: the same target, `_exec` with the vault, and the same value. Both pass on the
fix and expect `DelegationWithoutEnforcer(dm)` in full. Under M3 both fail, and under M4 the second
fails, each with "next call did not revert as expected"; under M4 the first passes, as it should,
since M4 still hashes the term id.

The mutants of the last pass, against this build's unit suites, the failing tests read from forge's
JSON report. The 13579 and launch columns of the last pass stand: neither those suites nor the code
changed.

| Mutant | Unit suites at `680d016a` | The new tests |
| --- | --- | --- |
| M1 the execution alone | 4: the redeemer fuzz test; the fault suite's `test_HandlerAcceptsACleanVoteOnEveryPath` and 2 invariants | pass |
| M2 the redeemer alone | 6: the vote fuzz test, both new tests; the fault suite, as M1 | both fail |
| M3 the redeemer, the target and the value, no call data | 5: both new tests; the fault suite, as M1 | both fail |
| M4 the execution's last word dropped | 4: the minimum of shares; the fault suite, as M1 | the second fails |
| M5 the delegator's word read as the redeemer | 8 | pass |
| M6 any record serves, ADR 0167's check | 4: the three fuzz tests on the record and the other entry | both fail |
| M7 the record not deleted on use | 1: `test_RevertWhen_TheRecordOfAnEnforcedLinkIsUsedTwice` | pass |

M3 and M4 now fail tests named for the finding, not only the fault suite: J-3 is closed.

### J-1 in ADR 0169, and its reason for leaving the guard out

ADR 0169 records J-1 as the last pass found it: the cycle, the bound, four signatures the app never
makes, the consequence of ADR 0167 that fails there, and the guard among the alternatives, with its
reason corrected. It leaves the guard out because J-1 needs the owner's own keys outside the app,
and those keys already spend the voting account's budget through delegations that carry the
enforcer. Both premises hold.

- **J-1 needs the owner's keys outside the app.** In every shape the reviewer built, the owner's
  delegation account signs two delegations the app never makes. The first is the delegation with
  no caveat: a nested chain needs it to pass the manager link unflagged, since an enforced link of
  the account there either flags itself, a vote of its own, or is already flagged and reverts. The
  second is its own link of the cycle on the leaf side of the hook, which carries the hook or
  relays a chain that does; the app's chain check refuses both (`chain-verification.ts:282-316`).
  The cycle also takes a relay back to the owner's delegation account, which the app never signs
  (K-1), and the outer redeemer signs the root delegation to the hook: four is the least.
- **Those keys already spend the budget.** A signer of the owner's delegation account (the wallet,
  a browser key, the agent signer) signs on chain whatever delegation it likes, the account's
  threshold being 1. Each enforced delegation it signs to an account it controls casts one vote
  per quest through the manager link, inside the manager link's cap, its domain and the window, and
  it can sign as many as the voting account's budget pays for. J-1's repeats stay inside the same
  caps, domain and window, so they add no spending power; without those keys, there is no J-1.
- **What J-1 changes is how the repeat shows.** The repeated vote goes through a delegation that is
  never flagged and emits no `DelegationUsed`; the deposit and the nested chain's
  `RedeemedDelegation` events are on chain. A voice weighs 1, so the standings do not change.

So the reason holds while every signer of the delegation account can sign any delegation on
chain. A later version that limits one signer on chain, an agent signer for instance, would make
J-1 a way around that limit, and the guard should then be reconsidered. The decision is the lead
developer's.

### The sizes

The correction is right, and the error was mine: my passes of the fixes of G-1 to G-5 and of H-1
gave the gas report's "Deployment Size" as the runtime. That column is the init code: 18,464
bytes for this build, as `forge build --sizes` gives it, whose runtime is 18,208 bytes, 6,368
under EIP-170, the size of the implementation the script deployed on the private fork. Built on a
copy, `dc9dbb5d`'s source gives a runtime of 18,164 bytes and an init code of 18,420. The 44 bytes
of growth hold for both. ADR 0169 and the correction section above now give the runtime.

### `680d016a`'s other changes

- **`beforeHook`'s `@dev`** is rewrapped: the longest line this range adds to `src/` has 102
  columns. The 126-column line came in `c441340a`, and my last pass did not flag it. Four older
  lines pass 120 columns, untouched since earlier passes: the proxy's creation code as a hex
  literal (`:358`), the namespace's formula (`:369`) and two lines of code (`:600`, `:668`).
- **The index and the plan** mark ADR 0169 as proposed and give J-1's case, and the plan's "Open"
  lists the record with J-1's guard, and H-2. The plan's status leaves out ADR 0158 (K-2).
- **`CONTRIBUTORS.md`** names J-1 to J-3 in the reviewer's row.

### Threat model (security.md), for this change

- **Reentrancy, access control, integer arithmetic, input validation, front-running and MEV,
  signature replay, oracles, DoS:** unchanged. The runtime without its metadata is `c441340a`'s,
  byte for byte, so every item of the last pass stands, J-1 with it.
- **Upgradeability:** no storage change; `check.sh` matches both baselines. The new metadata hash
  is the build the deployed mode checks, and it passes on the private fork.
- **Events:** unchanged; H-2 stays with the lead developer.

### Gas

`forge test --gas-report`, the unit suites: the deployment costs 4,016,920 gas, as at the last
pass, for 18,464 bytes of init code; `beforeHook` runs from 1,524 to 219,569, median 42,439, over
185,028 calls; `afterHook` from 1,625 to 6,525, median 3,725. Only `beforeHook`'s median moves, with
the fuzzed calls.

### Code maturity

Not scored again. Testing gains two unit tests that tie the record to the vote's call data, and M3
and M4 now fail tests named for the finding.

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| K-1 | Info | ADR 0169, Consequences, J-1's second item (lines 75-77); the last pass's J-1, which says the app "warns before a delegation closes a cycle" | No failure beyond J-1's. The ADR counts four signatures the app never makes, which is the least in every shape the reviewer built, but it gives the reasons of its example only: a relay over a hooked chain, and z's hooked relay. Probe 7, on the local fork of 13579, moves the hook to max's own relay after the enforcer and gives z's relay back to max the enforcer alone. One redemption by z still votes twice, 0.2 TRUST from max's voting account, every enforced link flagged once, and the same chain unarmed votes once. z's relay back is still outside the app: the relay plan passes no voice to its owner or to a wallet already in its chain (`relay-plan.ts:105-110`, ADR 0017), and the app refuses a delegation of the owner's that would close a loop (`use-my-delegations.ts:661-667`); my last pass was wrong to say it warns. In general, the owner's delegation account signs the delegation with no caveat and its own link of the cycle, which carries the hook or relays a chain that does. A relay back to the owner's delegation account closes the cycle, which the app never signs; if the account signs it to itself, the app's chain check refuses it (`chain-verification.ts:385`). The outer redeemer signs the root delegation | Optional, while ADR 0169 is proposed: give these general reasons in J-1's second item, and say that the cycle itself takes a relay the app never makes |
| K-2 | Info | `spec/plan/graph-domains.md:3-5` (the status) | The status reads "ADRs 0150 to 0163, 0165 to 0169, of which 0165 and 0169 are proposed", while the index lists ADR 0158 as proposed too, as the status's next sentence does. A reader of the first sentence alone takes 0158 as accepted | "of which 0158, 0165 and 0169 are proposed" |

J-2 and J-3 are closed. J-1 is recorded in ADR 0169 and stays with the lead developer, as H-2 does;
the other findings of earlier passes are untouched.

### Verdict

**PASS** for `c82c1001..680d016a`. J-2's comments name every cause of the revert and J-1's case;
J-3's tests fail for the right reason under M3 and M4; the code is `c441340a`'s but for the metadata
hash, and the deployed mode passes against this build on the private fork. ADR 0169 records J-1,
and its reason for leaving the guard out holds: J-1 takes two signatures of the owner's delegation
account that the app never makes, and those keys already spend the budget through enforced
delegations, inside the same caps, domain and window. The size corrections are right. K-1 and K-2
are optional. Before the Safe signs, the conditions of the passes above stand: the deployed mode
passes from the reviewed commit on a fork taken after the real deployment and before the Safe's
batch, with `--no-storage-caching` wherever a private fork was created again at the same block,
the `safeTxHash` it prints at the Safe's nonce matches Den's and the signing device's, and the user
confirms the write in the session, as every mainnet write needs.

## The fixes of K-1 and K-2 (2026-12-24, spec ADR 0169)

**Commit:** on `feat/graph-domains` after `7a3678a5` (pull request #110)
**Author:** Claude, for the lead developer; ADR 0169 is proposed, the lead developer decides

- **K-1.** ADR 0169 gives J-1's general reasons. The owner's delegation account signs two links
  the app never makes: a delegation with no caveat, and its own link of the cycle, which carries
  the hook or relays a chain that does. The redeemer signs a root delegation of its own account.
  The voice's way back to its owner takes a relay the app never signs, and the app refuses a
  delegation of the owner that would close a loop. The ADR adds the reviewer's two other points:
  the repeat is flagged nowhere and emits no `DelegationUsed`, and a later version that limits
  one of the account's signers on chain brings the guard back.
- **K-2.** The plan's status names 0158, 0165 and 0169 as the proposed ADRs.

No `contract-reviewer` pass covers this section's commit: it changes no source, test, script or
deploy path.

## v3 reads only the 224-byte terms, and `initialize` checks its seven term ids (2026-12-29, spec ADRs 0186, 0187)

**Commit:** `b3fe614d` and the commit after it on `feat/graph-domains` (pull request #110)
**Author:** Claude, for the lead developer, who accepted both ADRs on 2026-12-29; ADR 0187 answers
axionaut's review of pull request #110 (2026-12-26)

Two changes to the contract before its first deployment. `b3fe614d` removes the three shorter terms
the enforcer v2 read, so v3 decodes one layout (ADR 0186). The commit after it takes the four
points of axionaut's review (ADR 0187): `initialize` checks that each of its seven term ids is a
created term, a test pins the two calldata positions `_checkedVote` reads and `beforeHook`'s
NatSpec warns about them, the NatSpec of `Terms` says what a snapshot root covers on a vote in the
link's own domain, and a vote's gas on the deepest path is measured and kept by two tests of the
launch suite. The storage does not change, and neither does the Safe's batch.

### Changes

- `src/QuestVoteEnforcer.sol`, `b3fe614d`: `getTermsInfo` reverts `InvalidTermsLength` for every
  length but `TREE_TERMS_LENGTH`, 224 bytes. `TERMS_LENGTH`, `MANAGER_TERMS_LENGTH`,
  `LINKED_TERMS_LENGTH` and `DEFAULT_MAX_DEPTH` are gone, with the 128-byte layout's check that a
  manager link names a manager. Every link signs its depth, still refused above `MAX_PATH_HOPS`.
  The suites sign 224-byte terms at depth 5, what the shorter terms read, so each test keeps its
  meaning.
- `src/QuestVoteEnforcer.sol`, the commit after: `initialize` reverts `TermNotCreated` for the
  first of its seven term ids the vault does not hold, read in this order: the DAO, the
  collection, `is domain of`, `best of`, `is subdomain of`, `starts_on`, `ends_on`. It checked the
  first three. One private helper, `_requireCreated`, holds the check. Comments:
  `TermNotCreated`, `initialize`'s `_config`, `Terms`' `snapshotRoot` and `beforeHook`'s `@dev`.
- `test/QuestVoteEnforcer.t.sol`, six tests:
  `test_RevertWhen_InitializeAPredicateIsNotCreated`,
  `testFuzz_RevertWhen_InitializeAPredicateIsAnyUncreatedTerm`,
  `testFuzz_TheRecordIsTheHashOfTheRedeemerAndTheExecution`,
  `testFuzz_Snapshot_NoHopIsProvenOnTheLinksOwnDomain`,
  `test_RevertWhen_AVoteInTheLinksOwnDomainCarriesAProof` and
  `test_RevertWhen_ALinkAboveADomainSignedAtDepthZeroIsNoLongerHeld`.
- The six unit suites that initialize the enforcer create the four predicates on their mock vault
  first. The deploy script's unit suite initializes none.
- `test/fork/DelegationFork.sol`: `_opUnder` and `_redeemOpUnder` send a user operation under the
  verification and call gas limits they are given. `_opResult` and `_redeemOpResult` call them
  with the limits they had, 500,000 and 15,000,000.
- `test/fork/MainnetLaunch.fork.t.sol`: `test_Launch_AVoteOnAQuestFitsTheGasTheAppGivesIt` and
  `test_Launch_AVoteOnTheDeepestPathFitsTheGasTheAppGivesIt` ("Gas" below).
- `packages/core/src/delegation/revert-messages.ts`: `TermNotCreated`'s sentence names the term by
  its id and no longer lists three kinds of term.

### Do the tests fail for the right reason

- The two `initialize` tests failed on `b3fe614d`'s contract with "next call did not revert as
  expected", then passed with the checks.
- With the checks and before their mock vault held the predicates, the five other unit suites that
  initialize the enforcer stopped in `setUp` on `TermNotCreated` of `best of`'s id, the first of
  the four that `initialize` reads.
- `testFuzz_TheRecordIsTheHashOfTheRedeemerAndTheExecution` passes on `b3fe614d`: it pins what
  ADR 0169 built. It runs `beforeHook` under `vm.record()` and requires one written slot to hold
  `keccak256(abi.encodePacked(redeemer, execution))` for a fuzzed redeemer, stake and minimum of
  shares. M7 and M8 below show it fails when either position moves.
- The three snapshot tests pass on `b3fe614d` too: they pin a behavior the NatSpec now states. M9
  and M10 show they fail when a proof is asked, or the root read, for a hop above the domain.
- The `TermNotCreated` test of `revert-messages.test.ts` failed first on the old sentence.

### Mutants

Each on a copy of this build, the seven unit suites run in full (358 tests). The contract in the
tree was compared with its copy after the runs.

| Mutant | Killed by |
| --- | --- |
| M1 to M4: one of the four new checks removed (`best of`, `is subdomain of`, `starts_on`, `ends_on`) | `test_RevertWhen_InitializeAPredicateIsNotCreated` and `testFuzz_RevertWhen_InitializeAPredicateIsAnyUncreatedTerm`, each time |
| M5: `best of` checked with the collection's id | the same two |
| M6: `_requireCreated` reads the vault and never reverts | the same two, and the four tests of the DAO, the collection and `is domain of` that ADRs 0112 and 0166 brought |
| M7: `_checkedVote` reads the redeemer one word early, where the delegator is | `testFuzz_TheRecordIsTheHashOfTheRedeemerAndTheExecution`, five older tests and the fault campaign's invariant |
| M8: `_checkedVote` reads the execution's offset two words early, where the args' offset is | `testFuzz_TheRecordIsTheHashOfTheRedeemerAndTheExecution`, `testFuzz_RevertWhen_TheRecordIsForAnotherVote`, `testFuzz_RevertWhen_TheRecordIsForAnotherMinimumOfShares`, and an invariant of each campaign |
| M9: a proof asked for every hop of the path, not for the hops below the domain | `testFuzz_Snapshot_NoHopIsProvenOnTheLinksOwnDomain`, `test_RevertWhen_AVoteInTheLinksOwnDomainCarriesAProof`, `test_RevertWhen_ALinkAboveADomainSignedAtDepthZeroIsNoLongerHeld` and three older snapshot tests |
| M10: the root read for every hop | `testFuzz_Snapshot_NoHopIsProvenOnTheLinksOwnDomain` and `test_Snapshot_TheHopsAboveTheDomainCountOnTheLiveTree` |

### Threat model (security.md), for these changes

- **Reentrancy:** `initialize` makes four more calls to the vault it was given, each a view
  (`isTermCreated`, a `STATICCALL`), before it writes anything, and `initializer` lets it run once.
  The hooks make no new call. `getTermsInfo` stays pure.
- **Access control:** unchanged. `initialize` runs inside the proxy's deployment (ADR 0115).
- **Integer arithmetic:** none added. `getTermsInfo` loses the default depth, and still refuses a
  depth above `MAX_PATH_HOPS`.
- **Input validation:** stricter on both counts. A setting that names a term nobody created stops
  the deployment, where before four of the seven passed with any non-zero id. Terms of any length
  but 224 bytes are refused, where before three shorter lengths read at a depth the signer had not
  chosen.
- **Front-running / MEV:** creating a term is open to anyone, so `isTermCreated` proves that the id
  exists, not who made it or what it means. The ids come from the deploy script, which pins them
  for 1155 and reads each as an atom or a triple; nothing here depends on an order of transactions.
- **Signature replay:** unchanged. A delegation names its enforcer's address, so no link signed
  for the v2 proxy reaches v3, whatever its terms' length.
- **Oracles:** unchanged.
- **DoS:** `initialize` makes seven calls, a constant. The loop over a vote's path is bounded by
  `MAX_PATH_HOPS`, and its cost is now measured ("Gas").
- **Upgradeability:** no state variable is added, moved or retyped: `storage-layout/check.sh`
  matches both baselines, and the removed constants lived in the code. An upgrade does not run
  `initialize` again, so the new checks bear on a deployment only; v3 goes on a new proxy
  (ADR 0163). `beforeHook`'s `@dev` now tells whoever writes a later version that its signature
  fixes what `_checkedVote` hashes.
- **Events:** no state write is added.

### Gas

A vote's call gas, measured by the two launch tests on a fork of 1155: the least `callGasLimit`, to
the nearest 1,000, under which the vote's user operation succeeds with the app's verification limit
(300,000), found by halving between a limit that fails and one that passes. Each call of the test
runs as its own transaction (`isolate`), so the first read of an account or a slot costs what it
costs on chain. Each vote deposits on one entry.

| Vote | On a quest, 2 hops | On the deepest path, 8 hops | The app gives |
| --- | --- | --- | --- |
| The owner's own, 1 link | 490,234 | 604,491 | 1,500,000 |
| A delegated vote, 2 links | 746,093 | 924,804 | 1,500,000 |
| A relayed vote, 3 links | 938,476 | 1,180,663 | 1,500,000 |
| Two relayed voices in one user operation, 3 links each | 1,670,898 | 2,107,421 | 2,500,000 |

The limit a vote needs is more than the gas its call uses, since each nested call keeps a 64th of
what is left. Without `isolate` the relayed vote read 735,351 and 928,710, which is why the tests
set it. The tests fail if one of these votes needs more than the app gives, 500,000 and 1,000,000
per chain (`packages/core/src/delegation/vote.ts`); they skip under `forge coverage`, whose build is
not the code a deployment runs.

- Each further link costs more than the last, since it walks the whole path again: the third link
  costs 192,383 on a quest and 255,859 on the deepest path. A second chain costs 732,422 and
  926,758, under the 1,000,000 the app adds for it.
- The measure stops at three links and one entry. Extended at the third link's cost, a chain of
  six links on a quest needs about 1,516,000 and a chain of five on the deepest path about
  1,692,000, both above the 1,500,000 the app gives. chenyiheng162-byte's review of pull request
  #111 (2026-12-25) measured the same on a quest: six links fail with one entry, and one relayed
  voice fails with seven entries. The contract bounds the path, not the chain's length or the
  number of entries, which the redeemer chooses and pays for. The app's limit must count the
  links and the entries: that change is the app's, on #111.

`forge test --gas-report`, the unit suites: the implementation's deployment costs 3,870,474 gas for
17,787 bytes of init code, against 3,903,825 and 17,941 at `b3fe614d`. `initialize` costs at most
403,121, 12,783 more, for four more reads of the mock vault. `beforeHook` runs from 1,502 to
219,533, as at `b3fe614d`, and `afterHook` from 1,603 to 6,503.

### Runs, on this build

| Check | Result |
| --- | --- |
| `forge build --deny warnings` | no warning |
| `forge build --sizes` | `QuestVoteEnforcer`: runtime 17,531 bytes, 7,045 under EIP-170; init code 17,787. At `b3fe614d`, 17,685 and 17,941; at `d31fe807`, 18,208 and 18,464 |
| `forge test`, no RPC | 358 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage --no-match-path 'test/fork/*'` | `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46 |
| `storage-layout/check.sh` | matches |
| `slither-check-upgradeability`, behind `ERC1967Proxy`, then against `QuestVoteEnforcerV3Mock` | 1 and 2 findings, each "needs to be initialized by `initialize`", expected: `initialize` runs in the proxy's constructor |
| Slither | 47 results, as at the last pass: 35 `naming-convention`, 6 `calls-loop`, 2 `unused-return`, 2 `assembly`, 1 `uninitialized-local`, 1 `timestamp`. With the seven checks written out in `initialize`, a 48th, `cyclomatic-complexity` at 13, and 780 more bytes of runtime: the reason for the helper |
| The 13579 fork suites | `MultiVault` 8 and `DeployQuestVoteEnforcer` 20 on the public node, at about block 10,550,772; `QuestVoteEnforcer` 51, `DelegationManager` 38 and 1 skipped (L-3) on a local fork at block 10,551,305. On the public node these two failed 4 and 18 tests, each on the node's HTTP 429, "Bandwidth limit exceeded" |
| `MainnetLaunch.fork.t.sol`, the public node of 1155, at about block 13,154,618 | 42 pass, 2 skipped (`LAUNCH_ENFORCER` is not set; the graph exists) |
| `RaiseUpgradeDelay.fork.t.sol` | 4 pass |
| The Safe's batch, read from the launch suite | the `safeTxHash` unchanged at the Safe's nonce 1: `0x08c0…67e1`, and `0x7ffd…0728` with `LAUNCH_PAUSE_V2=true` |
| The deployed mode: the script's deployment of this build on a private fork of 1155 taken at block 13,155,713, from anvil's first account, at nonces 3 to 5 | 43 pass, 1 skipped (the graph exists), with and without `LAUNCH_PAUSE_V2`; the same two `safeTxHash` |
| The two gas tests under `forge coverage` | 2 skipped, "a coverage build's gas is not a deployment's" |
| `bun run typecheck`, `lint`, `format:check`, `test`, `build` | all pass: 1,210 tests of `packages/core` (67 skipped, the fork suites), 1,297 of `apps/web` |

### Open

- [ ] The `contract-reviewer`'s pass of `d31fe807` to this commit.
- [ ] The app's gas limit for a vote counts the links and the entries (pull request #111).
- [ ] Before the Safe signs, the conditions of the passes above stand: the deployed mode passes
      from the reviewed commit on a fork taken after the real deployment and before the Safe's
      batch.

## The lead developer's decisions on ADR 0169, J-1's guard and H-2 (2026-12-29, spec ADRs 0169, 0188)

**Commit:** on `feat/graph-domains` after `2005c120` (pull request #110)
**Author:** Claude, recording the lead developer's decisions of 2026-12-29

- **ADR 0169 is accepted as proposed:** the record a delegated link leaves is the hash of its
  redeemer and execution.
- **J-1's guard stays out of this version.** ADR 0169 keeps its reason: J-1 needs four signatures
  the app never makes and the owner's own keys, which already spend the voting account's budget
  through delegations that carry the enforcer. A later version can add the guard, and it is
  reconsidered if a version limits one of the account's signers on chain.
- **H-2 is closed by ADR 0188.** The "Events" sections of `.claude/rules/security.md` and
  `.claude/rules/solidity.md` name the exception: storage written and deleted inside one
  redemption emits no event of its own, when its write comes with the event of the use it stands
  for. `checkedLink` is the only such storage: `_useDelegation` writes it with `DelegationUsed`,
  and its deletions in `_consumeCheckedLink` and `afterHook` emit nothing. Any other write without
  an event stays a finding.

These settle the open items of the sections above that waited for the lead developer: the
decisions on ADR 0169 and on J-1's guard, and H-2. The index and the plan no longer mark ADR 0169
as proposed, and the plan's "Open" keeps J-1's guard for a later version.

No `contract-reviewer` pass covers this section's commit: it changes no source, test, script or
deploy path.

## Reviewer pass of the 224-byte terms, `initialize`'s seven checks and a vote's gas (2026-12-29, commit `36d0f751`, spec ADRs 0186 to 0188)

**Reviewed:** 2026-12-29
**Commit:** `36d0f751` on `feat/graph-domains` (pull request #110), six commits ahead of its
remote; this section is uncommitted. `src/` changed in `b3fe614d` and `2005c120`. `36d0f751`
changes documents only, as the section above says: of it, this pass checks ADR 0188 and the two
rule files against the code
**Reviewer:** the `contract-reviewer` agent
**Scope:** the diff `d31fe807..36d0f751`, read whole. It holds six commits, and the request named
three: `b3fe614d`, `2005c120` and `36d0f751`, the only ones that change `contracts/`. The three
before them, `cbf28645`, `165dcd2b` and `f0aca1a5`, change the deployment manifests, the manifest
tool and the graph script of `packages/core`: I read their diffs and ran the app's checks, and
they get no contract review here. Read whole: `src/QuestVoteEnforcer.sol`, the range's diff of
the nine test files it changes, `script/DeployQuestVoteEnforcer.s.sol`, ADRs 0186 to 0188, the
plan's changed lines, the two sections above, the framework's `DelegationManager.sol`, and the
app's gas and terms code (`vote.ts`, `user-operation.ts`, `account-operation.ts`,
`quest-vote-enforcer.ts`). "The author's section" below is the first of those two sections, "v3
reads only the 224-byte terms, and `initialize` checks its seven term ids". Git was used to read
only (`log`, `diff`, `show`, `status`, `grep`), the branches of pull requests #111 and #112
included, which I did not run, and `gh pr view` to read chenyiheng162-byte's two reviews of #111.
The build, the unit suites, the coverage, the gas report, the layout check, the fork suites and
the app's checks ran in the worktree; the mutants, Slither, the upgradeability check, the builds
of `d31fe807` and `b3fe614d`, the cross runs and the probes on copies outside it. The fork suites
ran against three local anvils, stopped after the runs: 13579 at block 10,552,634, 1155 at block
13,156,744, and a private fork of 1155 at block 13,157,792, which holds the script's deployment
of this build.
`RaiseUpgradeDelay.fork.t.sol` and three reads of Nitro's `ArbGasInfo` and `NodeInterface` used
the public node of 1155. Every fork run passed `--no-storage-caching`. No transaction went to a
public chain, and the worktree's `contracts/` has no `.env`
**Toolchain:** forge and anvil 1.7.1, solc 0.8.23, Slither 0.11.5, node 26.7.0, bun 1.3.14

The contract change is right, and every figure of the author's tables "Gas" and "Runs, on this
build" reproduced, on other blocks; I did not retry the public node of 13579, whose throttling
the author reports. `getTermsInfo` decodes 224 bytes and no other length. `initialize` checks its
seven ids with the error and the argument of the three checks it had, in the order the author's
section gives, and no path of this contract sets an id without them. The record test fails when
either calldata position moves, alone or with the other. A root on a vote in the link's own
domain is never read and opens nothing: every hop is still checked on the live tree. The storage,
Slither's 47 results and the Safe's batch hash are those of `d31fe807`. The deployed mode passes
against this build on the private fork.

Three statements of the author's section did not reproduce: the cost of each further link, and
the tests that kill M7 and M8 (N-3). The two gas tests hold what they assert, the call gas of
eight votes. They do not send the transaction the app sends. With the app's code of this commit
that transaction falls short from five relayed or six delegated voices on a quest in one user
operation, and from four and five on the deepest path: `handleOps` reverts (N-1). That defect is
the app's and is known: chenyiheng162-byte's review of pull request #111 found it, and that
branch holds a fix, which I read and did not run. Seven findings: one medium in the app, one low
in the tests, five informational.

### Runs

```sh
forge build --force --deny warnings
forge build --sizes
forge test
forge coverage --no-match-path 'test/fork/*' --report summary
forge test --no-match-path 'test/fork/*' --gas-report        # and on a copy of b3fe614d
storage-layout/check.sh
INTUITION_TESTNET_RPC=http://127.0.0.1:8701 forge test --no-storage-caching \
  --match-path test/fork/<one suite>.fork.t.sol            # the four 13579 suites, one at a time
INTUITION_MAINNET_RPC=http://127.0.0.1:8702 forge test --no-storage-caching \
  --match-path test/fork/MainnetLaunch.fork.t.sol -vv        # and with LAUNCH_PAUSE_V2=true
INTUITION_MAINNET_RPC=http://127.0.0.1:8702 forge coverage --no-storage-caching \
  --match-path test/fork/MainnetLaunch.fork.t.sol --match-test FitsTheGasTheAppGivesIt --report summary
FOUNDRY_BROADCAST=<scratch> FOUNDRY_CACHE_PATH=<scratch> EXPECTED_CHAIN_ID=1155 \
  forge script script/DeployQuestVoteEnforcer.s.sol --rpc-url http://127.0.0.1:8703 \
  --sender 0x70997970C51812dc3A010C7d01b50e0d17dc79C8 --unlocked --broadcast --slow
LAUNCH_ENFORCER=0x948B3c65b89DF0B4894ABE91E6D02FE579834F8F \
  LAUNCH_DEPLOYER=0x70997970C51812dc3A010C7d01b50e0d17dc79C8 LAUNCH_DEPLOY_BLOCK=13157796 \
  INTUITION_MAINNET_RPC=http://127.0.0.1:8703 forge test --no-storage-caching \
  --match-path test/fork/MainnetLaunch.fork.t.sol -vv        # and with LAUNCH_PAUSE_V2=true
forge build --force --build-info && slither . --ignore-compile --filter-paths "dependencies|test|script"
slither-check-upgradeability . QuestVoteEnforcer --proxy-name ERC1967Proxy --foundry-compile-all
slither-check-upgradeability . QuestVoteEnforcer --proxy-name ERC1967Proxy \
  --new-contract-name QuestVoteEnforcerV3Mock --foundry-compile-all
bun run typecheck && bun run lint && bun run format:check && bun run test && bun run build
```

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 124 files, no warning |
| `forge build --sizes` | `QuestVoteEnforcer`: runtime 17,531 bytes, 7,045 under EIP-170; init code 17,787, 31,365 under its limit |
| `b3fe614d`'s and `d31fe807`'s sources, built on copies | Runtime 17,685 and init code 17,941; runtime 18,208 and init code 18,464 |
| The seven checks written out in `initialize` and the helper removed, on a copy | Runtime 18,311 bytes, 780 more, and init code 18,567; Slither then gives 48 results, the 48th `cyclomatic-complexity`, 13 for `initialize` |
| `forge test`, no RPC | 13 suites: 358 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage` | `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46 |
| The two gas tests under `forge coverage`, the local fork of 1155 | 2 skipped, "a coverage build's gas is not a deployment's" |
| `forge test --gas-report`, here and on a copy of `b3fe614d` | "Gas" below; at `b3fe614d` the deployment costs 3,903,825 gas for 17,941 bytes and `initialize` at most 390,338, with 352 unit tests |
| `storage-layout/check.sh` | Both baselines match |
| Slither, on copies at `d31fe807`, `b3fe614d` and this commit | 47 results each: 35 `naming-convention`, 6 `calls-loop`, 2 `unused-return`, 2 `assembly`, 1 `uninitialized-local`, 1 `timestamp`. Compared by detector and text with the line numbers removed, no result is new or gone between any two of the three |
| `slither-check-upgradeability`, behind `ERC1967Proxy`, then against `QuestVoteEnforcerV3Mock` | 1 finding of 12 detectors, then 2 of 26: each "needs to be initialized by `initialize`", expected since `initialize` runs in the proxy's constructor; none on the storage |
| The 13579 fork suites, a local fork at block 10,552,634, one file at a time | 117 pass, 1 skipped: `MultiVault` 8, `DeployQuestVoteEnforcer` 20, `QuestVoteEnforcer` 51, `DelegationManager` 38 and 1 skipped (L-3) |
| `MainnetLaunch.fork.t.sol`, a local fork of 1155 at block 13,156,744 | 42 pass, 2 skipped (`LAUNCH_ENFORCER` is not set; the graph exists); the same with `LAUNCH_PAUSE_V2=true` |
| The Safe's batch, read from that run | `safeTxHash 0x08c065821650e1c7d96b2ed6e2583c5844312e20a950c1e69ca4c13c3b3b67e1` at the Safe's nonce 1, and `0x7ffdc24e4e70eb28ba88c2b476ff4cef8000bfc07207610d78ea97cd3b690728` with the pause of v2 |
| The same test of the batch from `d31fe807`'s suite, on a copy and the same fork | The same two hashes: the range does not change the batch |
| `RaiseUpgradeDelay.fork.t.sol`, the public node of 1155 | 4 pass |
| The deployed mode: the script's deployment of this build on the private fork, from anvil's second account at nonces 0 to 2, blocks 13,157,796 to 13,157,798 | 43 pass, 1 skipped (the graph exists), with and without `LAUNCH_PAUSE_V2`; `test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins` passes; the same two hashes; the implementation holds 17,531 bytes of code and cost 3,870,474 gas |
| The deployed mode against a deployment made from a copy whose `dependencies` is a symbolic link | `test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins` fails, "the proxy is not OpenZeppelin's ERC1967Proxy", as it should: forge wrote three remappings of that copy as absolute paths, so its metadata hash, the last 32 bytes before the compiler's version, is another |
| This commit's tests on `b3fe614d`'s contract, a copy | 356 pass, 2 fail: the two new tests of `initialize`, each "next call did not revert as expected" |
| `b3fe614d`'s tests on `d31fe807`'s contract, a copy | 348 pass, 4 fail: `testFuzz_RevertWhen_TermsAreNotTreeTerms`, `test_RevertWhen_TermsHaveALengthSignedForV2`, `test_RevertWhen_AVoteRedeemsALinkSignedForV2` and `test_AnswersNoDefaultDepthNorTheLengthsSignedForV2` |
| The author's ten mutants, the unit suites in full | Each killed (N-3 for two "Killed by" cells) |
| The reviewer's thirty mutants, the unit suites in full | 26 killed, 3 survive (N-4), 1 does not compile ("The record test") |
| `forge fmt --check`, on copies of the ten Solidity files the range changes | The formatter would change 119 lines of seven of them, none of which the range changed |
| The reviewer's probe of the decoder, on a copy | 5 tests pass: 223 and 225 bytes revert `InvalidTermsLength`, a depth of 9 `InvalidMaxDepth(9, 8)`, and a `wallet` or a `manager` word with a high bit set reverts with no data |
| The reviewer's gas probes, on a copy and the local fork of 1155, each call its own transaction | 38 probe tests pass; three more printed their measures, then ran out of the test contract's own memory or gas ("The gas tests" and "Gas") |
| `NodeInterface.gasEstimateL1Component`, the public node of 1155 at block 13,159,346, for the `handleOps` calldata of two probes | 21,832 gas for 23,908 bytes (five delegated voices on a quest) and 39,803 for 59,748 bytes (eight relayed voices on the deepest path) |
| `bun run typecheck`, `lint`, `format:check`, `test`, `build` | Each exits 0: `packages/core` 1,210 pass and 67 skipped, `apps/web` 1,297 pass |

### The terms (ADR 0186)

One length decodes. `getTermsInfo` (`src/QuestVoteEnforcer.sol:721-725`) reverts
`InvalidTermsLength` unless the terms hold 224 bytes, then `abi.decode` reads the seven words of
`Terms`, which also refuses a `wallet` or a `manager` word that is no address, with no revert
data (Runs). `beforeHook` reads the terms through it and nowhere else (`:668`), and `afterHook`
reads none. A length is part of what the delegator signed, so no redeemer can pad or cut terms
into 224 bytes.

- **The tests.** `b3fe614d`'s tests fail four times on `d31fe807`'s contract, each on a length
  that still decoded or on a getter that still answered (Runs). Seven mutants of mine are killed:
  `<` or `>` in place of `!=` (T1 by 2 tests, T2 by 5), the 96, 128 or 160 bytes decoded again at
  depth 5 (T3 by 3, T4 by 2, T5 by 2), no check of the depth (T6 by 1) and `>=` in it (T7 by 6).
  T4 got past the fuzz test, whose 512 draws of a length up to 1,024 did not hit 128, and fell to
  `test_RevertWhen_TermsHaveALengthSignedForV2` and `test_RevertWhen_AVoteRedeemsALinkSignedForV2`,
  which name the three lengths.
- **The manager's check.** The 128-byte layout's `ZeroAddress` left with the layout. In the 224
  bytes a zero `manager` is a delegation or a relay, which gets the window, the cap and the use
  flag: a link signed without its manager by mistake votes under more checks, never fewer.
- **Leftovers.** `contracts/` has one, on purpose: `test/QuestVoteEnforcer.t.sol:1041` lists the
  four getters to assert that none answers. The scripts have none. The app's ABI has none, and
  `quest-vote-enforcer.test.ts:450-465` asserts it. The app's own code and docs on this branch
  still build, accept and describe the 96, 128 and 160 bytes, with comments that name the removed
  constants (N-6). Pull request #112 signs the 224 bytes (`spec/plan/graph-domains.md:138`); until
  it merges, a link this branch's app signs reverts `InvalidTermsLength` on v3, as ADR 0186 says.

### `initialize` (ADR 0187)

The helper is the three checks it replaced, and four more of the same. `_requireCreated`
(`:809-811`) makes the call each of the three made, `isTermCreated` on the vault of the settings,
and reverts the same `TermNotCreated` with the same id. The order is the DAO, the collection and
`is domain of`, as before, then `best of`, `is subdomain of`, `starts_on` and `ends_on`
(`:416-426`). All seven run before the first write, and each is a `STATICCALL`, since
`IMultiVault.isTermCreated` is `view`: a vault given in bad faith cannot reenter.

- **No path skips the checks.** `initialize` is the only writer of the seven ids (`:436-442`). It
  carries `initializer`, the constructor disables initializers on the implementation, and the
  contract has neither a `reinitializer` nor a setter. An upgrade does not run `initialize`
  again, so only the code of a later version could set an id unchecked, and that code passes this
  review first. The script deploys the proxy with the call inside its constructor.
- **The deploy script agrees and is stricter.** `script/DeployQuestVoteEnforcer.s.sol:205-214`
  reads six ids as atoms and the DAO as a created triple before it deploys, with its own errors
  and in its own order. Every setting the script accepts passes `initialize`:
  `test_Run_DeploysWithThePinnedSettingsOnly` deploys through both on the fork of 1155, and the
  seven pinned ids read there as six atoms and one triple. `packages/core`'s `deployScriptEnv`
  prints the seven names the script reads (`f0aca1a5`).
- **The tests.** This commit's tests fail twice on `b3fe614d`'s contract, on the two new tests
  (Runs). M1 to M6 are killed as the author's section says. Two mutants of mine on the helper are
  killed by 6 tests each: `TermNotCreated` with a zero id (O4) and `ZeroTermId` in its place (O5).
  Three survive all 358 tests: the DAO's check after the collection's (O1), `best of`'s after
  `is subdomain of`'s (O2) and `starts_on`'s after `ends_on`'s (O3). Each test leaves one term
  uncreated at a time, so the error and its argument are pinned and the order is not (N-4).
- **What the check proves.** `isTermCreated` says the id exists, not that it is an atom or which
  one. The script's reading as atoms covers the launch, and ADR 0187 records that choice.

### The record test

`testFuzz_TheRecordIsTheHashOfTheRedeemerAndTheExecution` (`test/QuestVoteEnforcer.t.sol:3155-3177`)
fails when either position moves, alone or with the other. It computes
`keccak256(abi.encodePacked(redeemer, exec))` itself, for a fuzzed redeemer, stake and minimum of
shares, and requires one slot `beforeHook` wrote to hold it. The write and the read of the record
call the same `_checkedVote`, so a moved position changes both alike: what catches it is this
independent value, the tests where another redeemer or another vote must be refused, and the
handlers' clean votes, whose two hooks receive different delegators and args.

| Mutant of `_checkedVote` | Killed by |
| --- | --- |
| M7, the redeemer read at byte 164, the delegator's word | 8 tests: the record test, four older tests of the main suite, and `test_HandlerAcceptsACleanVoteOnEveryPath` and two invariants of the fault suite |
| M8, the execution's offset read at byte 36, the args' word | 5 tests: the record test, `testFuzz_RevertWhen_TheRecordIsForAnotherVote`, `testFuzz_RevertWhen_TheRecordIsForAnotherMinimumOfShares`, and `invariant_EveryVoteTheStateAllowsIsAccepted` and `test_HandlerAcceptsACleanVoteOnEveryPath` of the fault suite |
| R3, M7 and M8 together | 8 tests, the record test among them |
| R1, the redeemer at byte 132, the delegation hash's word; R2, the offset at byte 4, the terms' word | 6 and 7, the record test among them |
| R9, the redeemer at byte 228 and the offset at byte 132 | 7, the record test among them |
| R4, the redeemer zeroed; R6, the redeemer hashed alone; R10, the execution hashed alone | 11, 6 and 4, the record test among them |
| R5, the execution's last word left out; R7, the copy started at the length word | 5 and 4, the record test among them |
| R11, the record kept under the redeemer in place of the delegator, written and read alike | 9 tests, none of them the record test |
| R8, `caller()` in place of the redeemer | Not run: `caller()` does not compile in a `pure` function. R4 and R10 take the redeemer out of the hash another way |

Two limits of the test, neither a finding. It says which value a slot holds, not under which key:
R11 passes it and fails nine tests of the manager link and of the record's clearing, among them
`test_RevertWhen_TheEnforcedLinkIsNotTheDelegationAccountsOwn` and
`test_RevertWhen_TheRecordWasClearedByAfterHook`. Its execution is always one `deposit`, 184
bytes, so a fault that showed only at another length would pass it: no other test compares the
record with a value computed outside the contract.

The compiler stops part of what `beforeHook`'s `@dev` warns about. Two parameters of different
types swapped in `beforeHook` alone do not compile: `override` then overrides nothing (solc error
7792). The record can move unseen only when the framework's `ICaveatEnforcer` changes with the
function, or when a function of another signature calls `_checkedVote` (N-5).

### The snapshot root on the link's own domain

No bypass. `_depthOf` (`:931-938`) returns 0 only when the terms' domain is the session, so a link
signed at `maxDepth` 0 votes in its own domain and nowhere else: any other session reverts
`SessionTooDeep` or `DomainNotOnPath`. The session is not the redeemer's to choose apart from the
vote: `_validateEntries` requires each term id of the execution to be `(entry, best of, session)`
or its counter-triple.

On such a vote, at any `maxDepth`, `_validatePath` (`:903-926`) does the following.

- **Checked.** The path has at most 8 hops and ends at the DAO, with one admin per hop. Every hop,
  from the session up to the DAO, passes `_validateLink`: the link exists, is a triple, and a
  listed admin holds shares on it on the default curve. Under a root the args carry no proof, or
  the hook reverts `ProofsMismatch(n, 0)`.
- **Not checked.** The root is never read: `i_ < depth_` holds for no hop, so `MerkleProof.verify`
  does not run. The link votes as the same link with a zero root does, apart from the count of
  the proofs, which a zero root does not read.

The root fixes the links below the domain, and a vote in the domain has none: its coverage is the
one node the delegator signed. The hops above the domain place it in the tree and count on the
live tree at every depth, as ADR 0154 decided. When the domain lies `d` hops above the session,
hops 0 to `d - 1` are proven and the others are live only; a domain that occurs twice on a path
counts at its first place, the nearest to the session.

Nine mutants pin this, each killed: M9 (6 tests) and M10 (2), a hop more proven (S1, 2 tests), no
count of the proofs at depth 0 (S2, 1), more proofs than hops allowed (S3, 2), fewer allowed (S6,
3), a root refused at depth 0 (S4, 4), no live check at or above the domain under a root (S5, 2),
and the proof asked above the domain in place of below (S7, 6).
`test_RevertWhen_ALinkAboveADomainSignedAtDepthZeroIsNoLongerHeld` and
`test_Snapshot_TheHopsAboveTheDomainCountOnTheLiveTree` are the two that catch S5.

### The gas tests

The two tests hold what they assert: each of the eight votes passes under the call gas limit the
app gives it, and my eight figures are the table's, to the gas unit. They measure one thing, the
least `callGasLimit` of the user operation, on a wallet that never deposited, on the live tree,
with `deposit`. The transaction around the operation, which the EntryPoint also bounds, is outside
them (N-1, N-2).

- **"Passes under limit g" is monotonic in g.** For each of the six single-chain votes I tried 172
  to 207 limits: every 1,500 gas within 120,000 of the least, every 20,000 up to the app's, and
  the app's. None passes below the least found and none fails above it. For the relayed vote on a
  quest, one gas unit at a time over 300 units: one change, at 937,567, where the search gives
  938,476. The search halves 8,000,000 thirteen times, so it lands at most 977 above the true
  limit, never below. Under a snapshot root, every 2,000 gas from 400,000 below the least to
  100,000 above: one change. Nothing on the way swallows a failure: the enforcer accepts the
  default execution type only, so a `deposit` that runs short reverts the whole call.
- **The EntryPoint's accounting is respected for the call, and not tested for the transaction.**
  `accountGasLimits` holds the verification limit in the high half and the call's in the low half,
  as `_opUnder` packs them (`test/fork/DelegationFork.sol:494-529`), and the EntryPoint hands the
  account exactly the call's limit. It also reverts the whole `handleOps`, `FailedOp(0, "AA95 out
  of gas")`, unless 63/64 of the gas left covers that limit plus 10,000. The tests call
  `handleOps` with no gas limit of their own, so this second rule never binds in them.
- **The app's constants are mirrored by hand, and correctly today.** `APP_VERIFICATION_GAS`,
  `APP_CALL_GAS_BASE` and `APP_CALL_GAS_PER_CHAIN` (`test/fork/MainnetLaunch.fork.t.sol:147-149`)
  equal `VERIFICATION_GAS` (`packages/core/src/delegation/user-operation.ts:58`) and
  `REDEEM_BASE_GAS` and `REDEEM_GAS_PER_CHAIN` (`packages/core/src/delegation/vote.ts:259-260`).
  Nothing fails here when the app's constants change.
- **`isolate` does what the comment says.** With it, a callee given 500,000 gas and 10,000 zero
  bytes of calldata starts with 459,200, against 499,288 with none: the call runs as a transaction
  of its own, calldata charged. Forge adds the 21,000 of a transaction on top of the gas the call
  is given. Without `isolate` the relayed vote reads 735,351 and 928,710, as the author's section
  says, because the test's earlier calls left accounts and slots warm.
- **No flake on a live fork.** The tests create their own entries and deepest session, and their
  wallets never deposited, so a later block changes little under the vote. The figures are the
  same at the author's block and at mine. The state that moves a vote's gas most in my probes is
  the vault's bookkeeping by epoch: a wallet's first deposit 60 days after an earlier one costs
  54,687 more than its very first, and a second deposit in the same epoch 58,594 less. The least
  margin of the eight votes is 319,337 gas, the relayed vote on the deepest path, and each test
  uses about a tenth of the gas forge gives a test. A new MultiVault implementation could move the
  figures, and the tests would then fail for a true reason.
- **The extrapolation is fair.** Measured, a chain of six links on a quest needs 1,513,914 and a
  chain of five on the deepest path 1,693,359. Both are over the app's 1,500,000 and fail under
  it, as the author's section says: its estimates, 1,516,000 and 1,692,000, are within 2,100 of
  the measures. Five links on a quest (1,322,020) and four on the deepest path (1,437,011) pass.
  The sentence before the estimate is wrong: a further link does not cost more than the last
  (N-3).
- **The contract bounds part of a vote's cost.** It bounds the path (8 hops), the entries (32), the
  digits of a schedule atom and, under a root, the number of proofs. It does not bound a chain's
  length, the voices of one user operation, a proof's length or the size of the args, which the
  DelegationManager also writes to its `RedeemedDelegation` log for every link
  (`DelegationManager.sol:298-306`). The redeemer chooses these and its key pays for them: the
  operation asks no fee, so no voting account's TRUST pays for gas, and a vote that needs more
  than its limit fails whole. Nobody can raise the cost of another account's vote this way.

### `DelegationFork.sol`

The other fork suites behave as before. `_opResult` and `_redeemOpResult` send their operations
under `FORK_GAS_LIMITS`, the same word they hard-coded, 500,000 over 15,000,000, and the new
`_opUnder` and `_redeemOpUnder` only take that word as a parameter. `_qve`, `_managerQve` and the
two helpers that sign a delegation and a relay encode the 224 bytes with `DEPTH` 5 and a zero
root, which is what the enforcer read in their shorter terms. The four 13579 suites pass with the
counts of the pass of `680d016a`: 8, 20, 51, and 38 with 1 skipped.

### The rules, and ADR 0188

- **Layout.** `_requireCreated` sits among the private functions, after `_checkedVote` and before
  `_setAdmin`. The order of the sections is unchanged: types, errors, events, state, modifiers,
  constructor and initializer, external, public, internal, private.
- **NatSpec.** Every changed public item keeps its tags: `getTermsInfo` (`@notice`, `@param`,
  `@return`), `initialize`'s `_config`, `TREE_TERMS_LENGTH`, `TermNotCreated`,
  `InvalidTermsLength`, and `Terms` with `snapshotRoot`. Each matches the code. `beforeHook`'s new
  `@dev` paragraph is right in its warning and loose in one clause (N-5).
- **Custom errors.** No `require`, no revert string, no `unchecked` in the range.
- **Events.** The range adds no storage write. ADR 0188's text matches the code word for word:
  `_useDelegation` writes `checkedLink` (`:774`), `beforeHook` emits `DelegationUsed` on the next
  statement (`:700-701`), and `_consumeCheckedLink` (`:786`) and `afterHook` (`:714`) delete it
  and emit nothing. Every record is deleted inside the redemption that wrote it, since the
  DelegationManager runs the `afterHook` of each link whose `beforeHook` it ran. The rule files
  shorten this: `security.md` to "`_useDelegation` writes it with `DelegationUsed`", `solidity.md`
  to "its event is `DelegationUsed`". The event is `beforeHook`'s, on the statement after the
  write: the same fact.
- **Comments.** The new ones say why: the reason for each group of checks in `initialize`, the
  helper's reason, the warning on the hook's signature.
- **Formatting.** No line the range changed is one `forge fmt` would change (Runs). The longest
  line the range adds to `src/` has 104 columns.
- **Tests.** Each new revert path has a test that expects its exact error and argument, the
  lengths and the uncreated ids are fuzzed, and the build has no warning.

### Storage, upgradeability and Slither

- **Storage.** `storage-layout/check.sh` matches both baselines. The four constants the range
  removes lived in the code.
- **`slither-check-upgradeability`.** 1 finding of 12 detectors behind `ERC1967Proxy`, and 2 of 26
  against `QuestVoteEnforcerV3Mock`: each "needs to be initialized by `initialize`", expected,
  since `initialize` runs in the proxy's constructor. No finding on the storage.
- **Slither.** 47 results at `d31fe807`, at `b3fe614d` and at this commit, none new and none gone
  between any two. `_requireCreated` adds none: the `naming-convention` results are the 11 getters
  in capitals and 24 parameters of external and public functions, the same at both ends. Nothing
  to triage. With the seven checks written out and the helper removed, Slither gives a 48th
  result, `cyclomatic-complexity` at 13 for `initialize`, and the runtime grows by 780 bytes: ADR
  0187's two figures for the helper stand.

### Threat model (security.md), for this change

- **Reentrancy:** `initialize` makes seven calls, each `isTermCreated` on the vault of the
  settings. `IMultiVault` declares it `view`, so each is a `STATICCALL`, and all seven come before
  the first write of a setting (`:416-426`, then `:428-450`). The hooks gain no call,
  `getTermsInfo` stays `pure` and `_requireCreated` is `view`. Nothing the range adds can be
  reentered.
- **Access control:** unchanged. `initialize` keeps `initializer` and runs in the proxy's
  constructor (ADR 0115), and the implementation's constructor disables it. `beforeHook` keeps
  `whenNotPaused` and `onlyDelegationManager`. The range adds no external or public function.
- **Integer arithmetic:** none added: no `unchecked`, no division. `getTermsInfo` loses the default
  depth and still refuses a depth above `MAX_PATH_HOPS`.
- **Input validation:** stricter. Terms decode at one length, with the decoder's check of the two
  address words and the bound on the depth. The settings keep their checks of the zero address,
  the zero id, the DelegationManager's code and the count of admins, and gain four created terms.
  Not validated, by decision: that a created id is an atom, or the intended one, which the deploy
  script reads (ADR 0187). `_args` stays untrusted, and each witness is checked on the live chain.
- **Front-running / MEV:** nothing added depends on the order of transactions. Anyone can create a
  term and nobody can remove one, so no transaction sent first makes `initialize` fail; one that
  creates a term first only makes a check pass for an id the deployer had chosen.
- **Signature replay:** no new signed payload. The terms, their length included, are inside the
  signed delegation. A link signed for the v2 proxy names that proxy as its enforcer and never
  reaches v3 (ADR 0163).
- **Oracles:** unchanged. The listed admins' positions stay the only authority; the vault answers
  the seven reads of `initialize` once, at the deployment.
- **DoS:** `initialize` makes seven calls, a constant, and the range adds no loop. The redeemer
  chooses what the contract does not bound and pays for it alone ("The gas tests"). The app's
  share of this is N-1.
- **Upgradeability:** no storage change: `check.sh` matches both baselines, and
  `slither-check-upgradeability` has no finding on the storage. `_authorizeUpgrade` is untouched,
  and `test_Upgrade_KeepsTheUseFlagsAndEveryDelegationSignedBefore` passes with the 224-byte
  terms. This implementation refuses every link signed in the shorter terms, so it must reach no
  proxy that members signed such links for: 13579's, and the v2 proxy of 1155. ADRs 0161 and 0163
  plan neither. What a compromised Safe can do is unchanged.
- **Events:** the range adds no storage write, and ADR 0188's exception matches the code ("The
  rules, and ADR 0188").

### Gas

`forge test --gas-report`, the unit suites: the implementation's deployment costs 3,870,474 gas for
17,787 bytes of init code, against 3,903,825 and 17,941 at `b3fe614d`, measured on a copy.
`initialize` costs at most 403,121 against 390,338, so 12,783 more. `beforeHook` runs from 1,502
to 219,533 at both commits, median 42,706 over 190,128 calls here; `afterHook` from 1,603 to
6,503, median 3,703; `getTermsInfo` from 790 to 1,573.

The figures below are my probes: on a copy, on the local fork of 1155 at block 13,156,744, each
call its own transaction. No test keeps them.

| Links of one chain, one entry, `deposit` | On a quest, 2 hops | On the deepest path, 8 hops |
| --- | --- | --- |
| 1 | 489,989 | 604,247 |
| 2 | 746,337 | 924,316 |
| 3 | 938,232 | 1,180,663 |
| 4 | 1,130,126 | 1,437,011 |
| 5 | 1,322,020 | 1,693,359, over the app's 1,500,000 |
| 6 | 1,513,914, over the app's 1,500,000 | 1,950,438, over |

My search starts from a ceiling of 12,000,000, so its first three rows differ from the tests'
figures by at most 488, inside the 977 of the tests' search. The second link costs 256,348 on a
quest and 320,069 on the deepest path; each later link costs 191,894 and about 256,348.

- **Entries.** A relayed vote of 3 links on a quest, `depositBatch`: 947,753 for one entry,
  1,052,489 for two, 1,157,958 for three, 1,263,427 for four, 1,579,101 for seven, 1,683,837 for
  eight, 2,526,122 for sixteen and 4,272,948 for thirty-two. An entry costs about 105,000, and
  seven entries are over the app's 1,500,000, as chenyiheng162-byte's second review of pull
  request #111 found (2026-12-25).
- **`depositBatch`.** A batch of one entry costs 6,835 to 9,766 more than `deposit`: 497,069
  against 490,234 for the own vote on a quest, 1,190,429 against 1,180,663 for the relayed vote on
  the deepest path. The app always sends `depositBatch`.
- **The vault's state.** The own vote on a quest needs 490,234 for the wallet's first deposit,
  431,640 for a second in the same epoch, and 544,921 for its next deposit 60 days later.
- **A snapshot root.** The relayed vote on the deepest path needs 1,340,819 when two of its three
  links carry a root of 64 leaves, 160,156 more than on the live tree. The proofs carried and not
  read account for 131,837 of it. The app signs no root (ADR 0159).
- **Several voices, the call.** Relayed voices of 3 links in one user operation need 938,232,
  1,670,653, 2,403,807, 3,137,695 and 3,872,313 for one to five on a quest, and 6,078,368 for
  eight, of the 8,500,000 the app gives. On the deepest path one to five need 1,180,663,
  2,107,177, 3,033,691, 3,961,669 and 4,889,647. A further voice costs about 734,000 and 927,000
  where the app adds 1,000,000: the call's limit is ample.
- **Several voices, the transaction.** The table gives the least gas limit of the `handleOps`
  transaction under which the operation passes at the app's limits, against what this commit's
  app sends: `verification + call + preVerificationGas + HANDLE_OPS_OVERHEAD`. Forge adds a
  transaction's 21,000 to the gas a call is given, so the probes give the call 21,000 less than
  each figure.

| Voices in one user operation, `depositBatch` | The app sends | Least, on a quest | Least, on the deepest path |
| --- | --- | --- | --- |
| 2 delegated voices, 2 links each | 3,010,000 | 2,738,834 | not measured |
| 4 delegated | 5,010,000 | 4,884,015 | 4,931,106 |
| 5 delegated | 6,010,000 | 5,956,442 | 6,015,869, reverts |
| 6 delegated | 7,010,000 | 7,029,680, reverts | 7,101,560, reverts |
| 7 delegated | 8,010,000 | 8,103,867, reverts | not measured |
| 8 delegated | 9,010,000 | 9,177,177, reverts | not measured |
| 3 relayed voices, 3 links each | 4,010,000 | 3,856,296 | 3,909,162 |
| 4 relayed | 5,010,000 | 4,944,560 | 5,015,503, reverts |
| 5 relayed | 6,010,000 | 6,033,476, reverts | 6,122,246, reverts |
| 6 relayed | 7,010,000 | 7,122,097, reverts | not measured |
| 8 relayed | 9,010,000 | 9,302,559, reverts | 9,448,290, reverts |

Each revert is `FailedOp(0, "AA95 out of gas")`, read from the revert data, and no voice of the
operation is cast. On a quest the thresholds are those of chenyiheng162-byte's first review of
pull request #111 (2026-12-23), which found the fault with a stub in place of the account: five
relayed voices and six delegated ones revert. The eight votes of the two tests pass under what
the app sends: they need at most 1,697,899 of 2,010,000, and 2,800,563 of 3,010,000 for two
voices.

Chain 1155 runs Arbitrum Nitro: its `ArbGasInfo` precompile answers, and at block 13,158,867 it
priced a byte of L1 data at 77,918,896 wei, 7.8 gas at the base fee of 10,000,000 wei. By Nitro's
design the L1 data part of a transaction comes out of its gas limit, and anvil does not model it.
The node's `NodeInterface.gasEstimateL1Component` puts that part at 21,832 gas for five delegated
voices on a quest and 39,803 for eight relayed voices on the deepest path (Runs). With a part of
that size no row of the table changes sides: the nearest pass, five delegated voices on a quest,
keeps 31,726. I did not check on a live chain that the part is charged this way.

### Code maturity

Not scored again. Complexity falls: the contract reads one layout of terms where it read four,
its measured branches go from 63 at the last pass to 54, and the helper keeps `initialize` under
Slither's threshold. The assembly of `_checkedVote` is unchanged, and a test now compares its
result with a value computed outside the contract. The unit suites go from 357 tests to 358: the
tests of the shorter layouts leave, and six come for `initialize`, the record and the snapshot
root. The launch suite gains its two gas tests. Of the 39 mutants run, 36 are killed and 3
survive, on the order of the checks (N-4). The gap that remains is outside the contract: no test
sends the transaction the app sends (N-1, N-2).

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| N-1 | Medium (the app, outside the diff; known, fixed on pull request #111) | `packages/core/src/delegation/user-operation.ts:216` (the transaction's gas) and `:61` (`HANDLE_OPS_OVERHEAD`); `packages/core/src/delegation/vote.ts:259-260`; `apps/web/src/delegation/use-delegate-vote.ts:289-314` (one operation for every usable voice) | A delegate holds six delegated voices on a quest and casts them. The app builds one user operation with a call limit of 6,500,000 and sends `handleOps` with 7,010,000 gas. The EntryPoint requires that 63/64 of the gas left cover the call's limit plus 10,000, after the calldata's intrinsic gas and the verification are paid: the transaction needs 7,029,680 and reverts `FailedOp(0, "AA95 out of gas")`. No voice is cast and the browser key pays the reverted transaction. The same happens from five relayed voices on a quest, five delegated voices on the deepest path and four relayed ones there ("Gas"). The call itself has gas to spare, and the simulation before the cast does not see the revert: it simulates the redemption, not `handleOps` under its gas. chenyiheng162-byte's review of #111 found this on 2026-12-23 and `a1b84111` on that branch answers it. This branch does not hold the fix, and the author's section and the two gas tests speak of the call's gas only | Merge `a1b84111` with pull request #111 before the app casts on v3, or accept the limit in writing. Its sum adds the calldata's intrinsic gas and `(call + 10,000) * 64^2 / 63^2`. By arithmetic it covers every threshold of "Gas", by 104,005 at least when each calldata byte counts as a zero byte, and it leaves 410,495 and 322,286 on the two operations whose L1 data part I read. I read it through git and did not run it. A test that sends the app's transaction gas for eight voices would pin it (N-2) |
| N-2 | Low | `test/fork/MainnetLaunch.fork.t.sol:1406-1548`: `_assertFitsTheAppsGas` (`:1512`), `_passesUnder` (`:1541`), the constants (`:147-149`) | The two tests pass while a vote the app sends fails. They limit the call and never the transaction, so N-1 passes them. They cast one entry per vote, with `deposit` where the app sends `depositBatch` (6,835 to 9,766 more), from a wallet that never deposited (54,687 more for a wallet back in a later epoch), on the live tree (160,156 more under a root of 64 leaves, which the app does not sign today). By my sum the last three stay inside the least margin, 319,337; a further entry costs about 105,000. The single-chain votes are searched and never cast at the app's limit, and the three constants copy the app's by hand: a change of `vote.ts` alone fails nothing here | Cast `depositBatch` (`_depositBatchExec` exists). Cast each vote once at the app's limits, as the two voices already are. Add a case that calls `handleOps` with the gas the app sends, for the largest number of voices the app means to carry. Say in the section which state is measured. Change the three constants in the commit that changes the app's. On pull request #111's branch, `a5191172` already casts `depositBatch` over more links and entries (read, not run) |
| N-3 | Info | `contracts/SECURITY_REVIEW.md:5112` ("Each further link costs more than the last"); `:5059-5060` (the "Killed by" cells of M7 and M8) | Three statements did not reproduce. A further link does not cost more than the last: the second costs 256,348 on a quest and 320,069 on the deepest path, each later one 191,894 and about 256,348, and the author's own table shows it. M8 fails one invariant, of the fault suite; the invariant suite's 12 tests pass under it in four runs, so "an invariant of each campaign" does not hold. M7 fails two invariants of the fault suite in my full run and two, three and three in three reruns, where the author's section names one: the campaigns have no seed. Every other figure of the author's section reproduced | A correction in the next section, since an earlier section is never edited. A fixed seed in `foundry.toml` would make a "Killed by" cell repeatable |
| N-4 | Info | `src/QuestVoteEnforcer.sol:416-426`; `test/QuestVoteEnforcer.t.sol:637` and `:649` | The author's section gives the order in which `initialize` reads its seven ids. No test pins it: three mutants that swap two neighbouring checks pass all 358 tests (O1, O2, O3), since each test leaves one term uncreated at a time. Nothing depends on the order but the id a failed deployment names | One test that leaves two ids uncreated and expects the first of the order, or no mention of the order as a property |
| N-5 | Info | `src/QuestVoteEnforcer.sol:645-650` (`beforeHook`'s `@dev`) | The comment says a change of the parameters, their order or their types "still compile". Alone it does not: `beforeHook` is `override`, and moving `_delegationHash` after `_delegator` stops the build with solc error 7792. It compiles only when the framework's `ICaveatEnforcer` changes the same way, which is the case to watch. `afterHook` has the same signature, so a call of `_checkedVote` from it would read the same words. A reader may take the warning for a risk of any edit and miss the one that exists | At the next change of the source: name the framework's interface as what moves the positions, and a call from a function of another signature |
| N-6 | Info | `packages/core/src/delegation/quest-vote-enforcer.ts:205`, `:219-224`, `:234`, `:269-271`; `quest-vote-enforcer.test.ts:321`; `chain-verification.ts:181`; `apps/web/content/docs/how-it-works/delegations.mdx:13-14`, `:115-117` | On this branch the app builds and accepts only the 96, 128 and 160 bytes, which v3 refuses, and its comments, one test's title and the docs page give them as what `getTermsInfo` reads, under the names of constants the contract no longer has. The docs say of the 96 bytes "The contract still decodes it". Expected until pull request #112, but #112's branch at `6ccd8f03` does not hold this range yet and carries the same lines | When #112 takes this range: the comments, the test's title and the docs page name the 224 bytes, and the three names go or say they are v2's. Not on this branch |
| N-7 | Info | `spec/adr/0187-initialize-checks-every-term-id-and-a-link-at-depth-0-may-carry-a-snapshot-root.md:20-21`; `contracts/.env.example:23`; `packages/core/src/delegation/revert-messages.ts:184-185` | Three lines are stale. ADR 0187's context says the deploy script "reads all seven as atoms": it reads six as atoms and the DAO as a triple, as the ADR's own alternatives say. `.env.example` says the Safe's batch "sets `is domain of` through the Timelock", which `initialize` does since ADR 0166. `ZeroTermId`'s sentence lists five of the seven terms `initialize` refuses at zero, next to the `TermNotCreated` sentence this range rewrote | The ADR is accepted and is not edited: this row records it. Fix the two other lines with the next change of each file |

Of the three open items of the author's section, this pass is the first, and the third is in the
verdict below. The second stands on this branch: the app's limit for a vote's call counts neither
the links nor the entries. My probes agree with chenyiheng162-byte's second review: a relayed
voice on seven entries needs 1,579,101 of the 1,500,000 given. That review says Quest #1 holds
seven entries in the indexer, which I did not check: if so, this item decides whether a relayed
voice can be cast at the opening. Pull request #111's branch held this commit's two constants at
`10aa7e76`, when I read it. During this pass it gained `a5191172` (ADR 0190), which adds 200,000
for each link past the third and 110,000 for each entry past the first, and runs a vote under its
call gas before it is sent. I read that commit and did not run it. By arithmetic its limits cover
every call figure of "Gas" above, by 149,562 at least (six links on the deepest path), and three
of its measures are mine to within the search's step: 947,265, 1,579,101 and 4,273,437. Its fork
suite still calls `handleOps` with no gas limit of its own. The findings of earlier passes are
untouched.

### Verdict

**PASS** for `d31fe807..36d0f751`. The contract reads one layout of terms, `initialize` refuses a
setting nobody created, and neither change opens a path: every mutant I ran on the terms, the
record and the snapshot root is killed, the storage and Slither's results are `d31fe807`'s, and the
deployed mode passes against this build on the private fork, with the Safe's two hashes unchanged.
N-1 is in the app, known, and fixed on pull request #111: it does not change this verdict. That
fix and the open item on a vote's call gas must be merged, or accepted in writing, before the app
casts delegated voices on v3. N-2 should be fixed before the gas tests are relied on for more
than the call of a vote on one entry. N-3 to N-7 are optional. Before the Safe signs, the
conditions of the passes above stand: the deployed mode passes from the reviewed commit on a fork
taken after the real deployment and before the Safe's batch, with `--no-storage-caching` wherever
a private fork was created again at the same block, the `safeTxHash` it prints at the Safe's
nonce matches Den's and the signing device's, and the user confirms each write in the session, as
every mainnet write needs.

## After the reviewer's pass of `36d0f751`: the order of `initialize`'s checks, two stale lines and three corrections (2026-12-29, spec ADR 0187)

**Commit:** on `feat/graph-domains` after `ae8f67b2` (pull request #110)
**Author:** Claude
**Scope:** one test in `test/QuestVoteEnforcer.t.sol`, one sentence of `.env.example`, and in
`packages/core` the sentence of `ZeroTermId` with its test. No source, script or deploy path
changes: the bytecode is the one the pass above reviewed.

### What is done with the seven findings

| ID | What is done |
| --- | --- |
| N-1 | Nothing on this branch. `a1b84111` on pull request #111 answers it, and that branch merges into this one before the app casts delegated voices on v3 |
| N-2 | On pull request #111, `a5191172` casts `depositBatch` over more links and entries, casts each vote at the app's limits and changes the mirrored constants with the app's. A case that sends `handleOps` with the gas the app sends is still to add there |
| N-3 | Corrected below |
| N-4 | Fixed here, by a test |
| N-5 | Open, for the next change of the source, as the pass asks |
| N-6 | Open, on pull request #112 |
| N-7 | `.env.example` and `ZeroTermId`'s sentence are fixed here. ADR 0187 is accepted and is not edited: its context says the deploy script "reads all seven as atoms", and the script reads six as atoms and the DAO as a triple |

### The order of `initialize`'s checks (N-4)

`test_RevertWhen_InitializeTwoTermsAreNotCreated_NamesTheFirstItReads` leaves two terms
uncreated, for each of the six pairs of neighbours in the order `initialize` reads them: the DAO,
the collection, `is domain of`, `best of`, `is subdomain of`, `starts_on`, `ends_on`. It expects
`TermNotCreated` with the first of the pair. Nothing depends on the order but the id a failed
deployment names, and that id is now pinned.

Six mutants on a copy, each swapping two neighbouring checks: each fails this test. Three of them
are the pass's O1, O2 and O3, which passed all 358 tests.

### Two stale lines (N-7)

- **`.env.example`** said the Safe's batch "sets `is domain of` through the Timelock". Since ADR
  0166 `is domain of` is one of the settings the deploy script pins and `initialize` writes, and
  the batch backs the tree's three links. The sentence now says so.
- **`ZeroTermId`'s sentence** in `packages/core/src/delegation/revert-messages.ts` listed five of
  the seven terms `initialize` refuses at zero. It now reads "The enforcer needs every term of its
  settings; one is zero.", and a test pins it.

### Three corrections to the section "v3 reads only the 224-byte terms, and `initialize` checks its seven term ids" (N-3)

- **"Each further link costs more than the last" is wrong.** By that section's own figures, the
  second link of a chain costs 255,859 on a quest (746,093 less 490,234) and 320,313 on the deepest
  path (924,804 less 604,491), and the third 192,383 and 255,859. The estimate that followed it
  stands: the pass measured six links on a quest at 1,513,914 and five on the deepest path at
  1,693,359, where the section gave about 1,516,000 and 1,692,000.
- **M8's "Killed by" cell named "an invariant of each campaign".** Two runs of the unit suites
  under M8 on a copy, today, fail five tests each: the three the cell names,
  `test_HandlerAcceptsACleanVoteOnEveryPath` and `invariant_EveryVoteTheStateAllowsIsAccepted`,
  both of the fault suite. No test of the invariant suite fails, in these two runs as in the
  pass's four.
- **M7's cell named one invariant, and the count is not a fixed figure.** Two runs under M7 on a
  copy, today, fail seven tests each, as the cell says: the record test, four older tests of the
  main suite, `test_HandlerAcceptsACleanVoteOnEveryPath` and
  `invariant_EveryVoteTheStateAllowsIsAccepted`. The pass's runs failed two or three invariants of
  the fault suite. The campaigns draw new sequences at each run, since `foundry.toml` sets no
  seed, so a cell can only say "at least one invariant of the fault suite". This commit sets no
  seed: a fixed one would make every run draw the same sequences, in CI too.

### Runs

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | No warning |
| `forge test`, no RPC | 13 suites: 359 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage --no-match-path 'test/fork/*' --report summary` | `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46 |
| Six mutants of the order, on a copy, against the new test | Each killed |
| M7 and M8, on a copy, the unit suites in full, twice each | 7 tests fail under M7 and 5 under M8, both times |
| `forge fmt`, on a copy of `test/QuestVoteEnforcer.t.sol` | The formatter would change no line this commit adds |
| `bun run typecheck`, `lint`, `format:check`, `test`, `build` | Each exits 0: `packages/core` 1,211 pass and 67 skipped, `apps/web` 1,297 pass |

The fork suites did not run again: no source, script or fork test changes.

### Open

- [ ] A `contract-reviewer` pass of the test this commit adds.
- [ ] N-5, at the next change of the source.
- [ ] N-6, on pull request #112.
- [ ] On pull request #111: a case that sends `handleOps` with the gas the app sends (N-2).
- [ ] Before the Safe signs, the conditions of the passes above stand.

## Reviewer pass of the test of the order of `initialize`'s checks and of the manifest tool's read of `is domain of` (2026-12-30, commit `8d9b2bcd`, spec ADRs 0163 and 0187)

**Reviewed:** 2026-12-30. The runs are of 2026-12-29. Run on 2026-12-30: one more experiment on a
copy (the kept failures), and once more `forge build --sizes`, the probe of viem and the read of
1155's public node
**Commit:** `8d9b2bcd` on `feat/graph-domains` (pull request #110); this section is uncommitted
**Author of the range:** Claude, as the section above says; the commits are Wieedze's
**Reviewer:** the `contract-reviewer` agent
**Scope:** the diff `36d0f751..8d9b2bcd`, read whole: five commits. `ae8f67b2` holds the section of
my last pass and nothing else. `c39a1e64` adds one test to `test/QuestVoteEnforcer.t.sol`, rewrites
one sentence of `.env.example` and, in `packages/core`, the sentence of `ZeroTermId` with its test,
and writes the section above. `7fdf7758` and `8d9b2bcd` change `CONTRIBUTORS.md` and one row of
`spec/README.md`. `41ad91b3` changes the tool that writes a deployment's manifest
(`packages/core/src/delegation/enforcer-manifest.ts`), its test and a comment of its script. No
file under `contracts/src` or `contracts/script` changes in the range, nor `foundry.toml`, the
remappings, the lock file, `storage-layout/` or a fork suite: `git diff` is empty for each. The
bytecode and the Safe's batch are those the pass of `36d0f751` reviewed. "The author's section"
below is the section above. Git was used to read only. The build, the unit suites, the coverage,
the layout check, the launch's fork suite and the app's five checks ran in the worktree, whose tree
was clean before and after; the mutants and the probes ran on a copy outside it. The launch suite
ran against a local anvil the author keeps, a fork of 1155 at block 13,158,143, with
`--no-storage-caching`. A few read-only calls went to 1155's public node. No transaction went
anywhere, and the worktree's `contracts/` has no `.env`
**Toolchain:** forge and anvil 1.7.1, solc 0.8.23, node 26.7.0, bun 1.3.14, viem 2.58.10

The new test pins what its name says. With two terms nobody created, a deployment names the one
`initialize` reads first, for each of the six pairs of neighbours, and six pairs of neighbours fix
the whole order of the seven reads. Nine mutants of that order each fail this test and none of the
358 others. The two rewritten sentences and the two documents match the code and the history. The
three corrections of the author's section are right in what they correct. Two of its counts under
M7 and M8 are single draws, and one sentence of my last pass, on which one of them rests, counted
the same failures several times (N-9). The manifest tool's change does what its commit says for
the case it targets, read on 1155's public node; one kind of node failure is still taken for the
contract's answer (N-8). Nothing of the range reaches the contract: the build, the sizes, the
coverage, the storage and the Safe's two hashes are those of the pass of `36d0f751`. Two findings,
both informational.

### Runs

```sh
git diff --stat 36d0f751..8d9b2bcd -- contracts/src contracts/script
forge build --force --deny warnings
forge build --sizes
forge test
forge coverage --no-match-path 'test/fork/*' --report summary
storage-layout/check.sh
INTUITION_MAINNET_RPC=http://127.0.0.1:8611 forge test --no-storage-caching \
  --match-path test/fork/MainnetLaunch.fork.t.sol -vv        # and with LAUNCH_PAUSE_V2=true
bun run typecheck && bun run lint && bun run format:check && bun run test && bun run build
forge test --no-match-path 'test/fork/*'                     # on a copy, under each mutant
forge test --match-path test/QuestVoteEnforcer.faults.t.sol  # on a copy, the kept failures
```

| Check | Result |
| --- | --- |
| `git diff 36d0f751..8d9b2bcd`, on `contracts/src`, `contracts/script`, `foundry.toml`, `remappings.txt`, `soldeer.lock`, `storage-layout/` and `test/fork/` | Empty for each |
| `forge build --force --deny warnings` | 124 files, no warning |
| `forge build --sizes` | `QuestVoteEnforcer`: runtime 17,531 bytes and init code 17,787, as at the last pass |
| `forge test`, no RPC | 13 suites: 359 pass, 0 fail, 6 skipped (the fork suites) |
| `forge coverage` | 359 pass. `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46 |
| `storage-layout/check.sh` | Both baselines match |
| `MainnetLaunch.fork.t.sol`, the local fork of 1155 at block 13,158,143 | 42 pass, 2 skipped (`LAUNCH_ENFORCER` is not set; the graph exists); the same with `LAUNCH_PAUSE_V2=true` |
| The Safe's batch, read from those two runs | `safeTxHash 0x08c065821650e1c7d96b2ed6e2583c5844312e20a950c1e69ca4c13c3b3b67e1`, and `0x7ffdc24e4e70eb28ba88c2b476ff4cef8000bfc07207610d78ea97cd3b690728` with the pause of v2: the two hashes of the last pass |
| Nine mutants of the order of `initialize`'s seven reads, on a copy, the unit suites in full | Each: 358 pass, 1 fails, the new test ("The test of the order") |
| The copy without a mutant, before the nine and after M7 and M8 | 359 pass |
| M7 and M8, on a copy, the unit suites in full, three runs each from a cache with no kept failure | 8, 7 and 8 tests fail under M7; 8, 6 and 5 under M8 (N-9) |
| The fault suite under M7 on a copy, then the restored source on the cache M7 left, twice over | Forge keeps M7's failing sequences and replays them at the next run of M7. The restored source passes 20 of 20 on that cache, four times in all |
| `forge fmt --check`, on a copy of `test/QuestVoteEnforcer.t.sol` | The formatter would change no line of the new test |
| `bun run typecheck`, `lint`, `format:check`, `test`, `build` | Each exits 0: `packages/core` 1,212 pass and 67 skipped, one more than the author's row, which is the test `41ad91b3` adds; `apps/web` 1,297 pass |
| The tool's predicate, copied, behind a real viem client, outside the worktree: eight kinds of answer over a `custom` transport, and viem's `http` transport on a local server that answers 429 and on a closed local port | Seven are told apart as the commit says. A revert a node reports as error -32000 keeps viem's own error, which says "execution reverted". The two with error -32603 are taken for the contract's answer (N-8) |
| The same predicate behind a real viem client on 1155's public node, read-only, on both days | `IS_DOMAIN_OF_ID()` on the retired v2 proxy comes back as a revert, error 3, and is taken for the contract's answer; so is the empty answer of an address with no code. `BEST_OF_ID()` on the v2 proxy answers |

Slither, the upgradeability check and the 13579 fork suites did not run again: no source, script or
fork suite changes.

### The test of the order (N-4)

`test_RevertWhen_InitializeTwoTermsAreNotCreated_NamesTheFirstItReads`
(`test/QuestVoteEnforcer.t.sol:663-678`) walks the seven ids in the order `initialize` reads them
(`src/QuestVoteEnforcer.sol:416-426`): the DAO, the collection, `is domain of`, `best of`,
`is subdomain of`, `starts_on`, `ends_on`. For each of the six pairs of neighbours it marks both
terms as not created in the mock vault, expects the deployment to revert with `TermNotCreated` and
the first of the pair, and marks both as created again.

- **It checks the id, not the error alone.** `_expectDeployRevert` gives `vm.expectRevert` the whole
  revert data. Under a mutant the failure reads "Error != expected error", with the two ids.
- **Six pairs fix the order.** Each pair says which of two neighbours is read first, and the seven
  reads have one order that agrees with all six.
- **Nine mutants, on a copy, the unit suites in full:** the six swaps of two neighbouring reads,
  three of which are the O1, O2 and O3 that passed every test at the last pass; `ends_on` read
  first; the whole order reversed; and the DAO's read swapped with `is domain of`'s, which are not
  neighbours. Each fails this test and nothing else. So the seven ids of the test's setup are
  distinct, and every pair bites.
- **It leaves the vault as it found it.** Both terms are created again before the next pair, and
  the tests that follow deploy with every term created.
- **What it pins is the order of the seven reads of the vault,** which is what N-4 named. The four
  checks `initialize` makes before them (the zero addresses, the DelegationManager's code, the zero
  ids, the count of admins) are not its subject, and this pass did not look at their order again.

The author's section says "Six mutants on a copy, each swapping two neighbouring checks: each fails
this test." Reproduced, with three more.

### The two sentences and the two documents

- **`.env.example`** (`:22-23`) now says the deploy script deploys v3 "with the settings it pins for
  1155, `is domain of` among them", and that "the Safe's batch backs the tree's three links". Both
  hold: the script pins `MAINNET_IS_DOMAIN_OF_ID` and refuses another value on 1155
  (`script/DeployQuestVoteEnforcer.s.sol:116`, `:278`, `:315`), and the launch suite checks the
  batch's three links.
- **`ZeroTermId`** (`packages/core/src/delegation/revert-messages.ts:184-185`) reads "The enforcer
  needs every term of its settings; one is zero.", which is what `initialize` refuses for each of
  the seven ids, and `revert-messages.test.ts:137-141` pins the sentence.
- **`CONTRIBUTORS.md`.** From the commit that wrote the v3 section to `c39a1e64`, git lists 20
  commits on `contracts/`, three of them merges, 19 by Wieedze and one by chenyiheng162-byte, and
  axionaut co-wrote one: the file's figures. Pull request #103's merge is dated 2026-12-28, and
  the repository holds no `1155.json` today, as the new sentence says. What the new rows say of the
  reviews posted on GitHub was not compared with GitHub.
- **`spec/README.md`.** The plan's row names ADRs 0150 to 0163, 0165 to 0169 and 0186 to 0188, "of
  which 0158 and 0165 are proposed": those two are, the others are accepted, and the plan's own
  status line says the same.

### The counts under M7 and M8 (N-3, N-9)

The author's three corrections are right in what they correct: a further link does not cost more
than the last, and the two "Killed by" cells named campaigns that do not fail. One sentence of
mine on which the third correction rests was wrong, and two of the author's counts are single
draws.

- **The arithmetic of the first correction holds:** 746,093 less 490,234 is 255,859, and 924,804
  less 604,491 is 320,313.
- **My sentence.** N-3 says that M7 fails two invariants of the fault suite "in my full run and
  two, three and three in three reruns". The three reruns ran in the copy of the full run. Forge
  keeps a failing sequence under `cache/invariant/failures` and replays it at the next run, before
  it draws a campaign for that invariant, and the logs of the three reruns say "Replayed invariant
  failure" for each. The first rerun replayed the full run's two sequences, and its nine other
  campaigns passed. The second replayed the same two, and one new campaign failed. The third
  replayed all three. So "two, three and three" is one failure counted again at each rerun, and
  the author's sentence "The pass's runs failed two or three invariants of the fault suite" rests
  on it.
- **From a cache with no kept failure,** three runs for each mutant, on a copy at this commit:
  8, 7 and 8 tests fail under M7, and 8, 6 and 5 under M8. Seven and five of them fail at every run
  and are the ones the author's section names: under M7 the record test, four older tests of the
  main suite, `test_HandlerAcceptsACleanVoteOnEveryPath` and
  `invariant_EveryVoteTheStateAllowsIsAccepted`; under M8 three tests of the main suite and the same
  two of the fault suite. The others are further invariants of the fault suite, each on "no
  delegated vote accepted in this run": one in two of M7's three runs, and three, one and none in
  M8's. The author's "7 tests fail under M7 and 5 under M8, both times" is what one of my three
  runs gave for each mutant. M8's count is no more a fixed figure than M7's, and N-3's "M8 fails
  one invariant" was a draw too.
- **No test of the invariant suite fails** in any of the six runs, as the author's section says.
- **A kept failure did not fail the restored source.** Under M7 the fault suite kept two sequences
  of one call each, one of them for an invariant that failed on "no delegated vote accepted in this
  run". On that cache the restored source passes 20 of 20, twice: the kept call is a delegated vote
  the state allows, and the source accepts it. A kept sequence does reach another mutant: run after
  M7 in one copy, M8 failed an invariant on the replay of M7's sequence. Counts taken from several
  runs in one copy add up, unless `cache/invariant` and `cache/fuzz` are removed between two runs.

The author's conclusion stands for both cells: each can only say "at least one invariant of the
fault suite".

### The manifest tool (`41ad91b3`)

The tool that writes a deployment's manifest stops on an enforcer that has no `IS_DOMAIN_OF_ID()`.
It used to say "only an enforcer v3 has it" for any failure of that read. It now says so only when
`isTheContractsAnswer` holds (`enforcer-manifest.ts:37-43`, `:293`): when viem's chain of errors
holds a `ContractFunctionRevertedError` or a `ContractFunctionZeroDataError`. Any other failure
keeps its own error. The tool reads the chain, writes nothing when it throws, and is no part of the
contract.

Checked behind a real viem client, which the test's fake is not:

- **On 1155's public node** a read of `IS_DOMAIN_OF_ID()` on the retired v2 proxy comes back as
  error 3, "execution reverted", which viem makes a `ContractFunctionRevertedError`: the sentence
  stands, with the cause kept. An address with no code answers no data: the sentence stands.
  `BEST_OF_ID()` on the same proxy answers a value. This is the case the commit targets. I did not
  read 13579's enforcer, which the commit's message also names.
- **Over a `custom` transport that answers as a node would,** error -32005, error -32000 "header
  not found" and a transport that throws each keep their own error. So do, over viem's `http`
  transport, a local server that answers 429 and a closed local port. A revert reported as error
  -32000 with no data keeps viem's own error too, which says "execution reverted": nothing is lost.
- **Error -32603 is taken for the contract's answer, whatever its message.** viem 2.58.10 makes a
  `ContractFunctionRevertedError` of the JSON-RPC code for an internal error as it does of code 3
  (N-8).

The new test (`enforcer-manifest.test.ts:587-595`) gives the tool a plain `Error`, through a fake
client that throws `ContractFunctionRevertedError` itself for a getter it lacks (`:507-511`). It
pins the two branches of the predicate, and not viem's mapping, which is where the edge is.

### Threat model (security.md), for this change

- **Reentrancy, access control, integer arithmetic, input validation, front-running and MEV,
  signature replay, oracles, DoS, events:** unchanged. No file under `src/` or `script/` changes,
  so the bytecode is the one the pass of `36d0f751` reviewed and every item of that pass stands.
- **Upgradeability:** no storage change: `check.sh` matches both baselines. The Safe's batch is
  the same: the launch suite prints the two hashes of the last pass.
- **Operational security:** the range adds no variable to `.env.example`, and commits no key and no
  RPC URL that holds one.

### Gas

Not measured again: no source changes, and the sizes are the last pass's (Runs).

### Code maturity

Not scored again. Testing gains one unit test, 359 for 358, and the three mutants of the order that
survived the last pass are killed: of the 39 mutants that pass ran, none survives, since a test
added to a suite lets no mutant live that the suite killed.

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| N-8 | Info | `packages/core/src/delegation/enforcer-manifest.ts:37-43` (`isTheContractsAnswer`) and `:293`; `enforcer-manifest.test.ts:507-511` (the fake client) and `:587-595` (the new test) | At a deployment, the tool reads a v3 proxy through a node that answers the read of `IS_DOMAIN_OF_ID()` with error -32603, the JSON-RPC code for an internal error: a gateway whose upstream timed out, for one. viem 2.58.10 makes a `ContractFunctionRevertedError` of that code as it does of code 3, whatever the message says. The predicate takes the node's failure for the contract's answer, and the tool stops on "only an enforcer v3 has it", the sentence `41ad91b3` set out to keep for the contract alone. The cause is kept in the error and nothing is written: the cost is a misleading sentence at a deployment. The new test does not see it, since its fake client never passes through viem's mapping. Behind a real viem client, of the ten kinds of failure I tried, the two with code -32603 are the only ones taken for the contract's answer wrongly | Optional. In the walk, leave out a chain that holds an `InternalRpcError`. And test the predicate behind a real client over a `custom` transport, so that the test follows viem's mapping when the library changes it |
| N-9 | Info | `contracts/SECURITY_REVIEW.md:5642` (N-3: my sentence on the reruns under M7, and "M8 fails one invariant"); `:5725-5736` and `:5746` (the author's two bullets and their row of Runs) | Counts of failing tests under M7 and M8 read as fixed figures and are not. Mine: "two, three and three in three reruns" counts the full run's kept failures again at each rerun, since forge replays a kept sequence before it draws. The author's: "fail five tests each" under M8 and "7 tests fail under M7 and 5 under M8, both times" are one outcome of several. From caches with no kept failure, three runs each give 8, 7 and 8 under M7 and 8, 6 and 5 under M8. A reader who runs a mutant again and counts another number takes the suite or the log for wrong. Nothing in the code or the tests is at fault | No change of code. This row corrects my sentence. When a count under a mutant is written down, remove `cache/invariant` and `cache/fuzz` between two runs, and give the part that fails at every run and the range of the rest. A seed in `foundry.toml` would make the counts repeatable; the author's section declines one and says why |

N-4 is closed by the new test. N-7's two lines are fixed, and its third, in an accepted ADR, stays
as recorded. N-3 is corrected by the author's section and by N-9. N-1 and N-2 are answered on pull
request #111, whose log holds the pass of the tests N-2 asks for, not of the app's fix of N-1;
this branch holds neither. N-5 and N-6 stay open. The findings of earlier passes are untouched.

### Verdict

**PASS** for `36d0f751..8d9b2bcd`. The range changes no source and no script: the bytecode, the
storage and the Safe's batch are those of the pass of `36d0f751`, and the launch suite prints the
same two hashes. The new test pins the order of `initialize`'s seven reads for the reason its name
gives, and every mutant of that order I ran fails it and nothing else. The two sentences and the
two documents match the code and the history. N-8 and N-9 are optional. Before the Safe signs, the
conditions of the passes above stand: the deployed mode passes from the reviewed commit on a fork
taken after the real deployment and before the Safe's batch, with `--no-storage-caching` wherever
a private fork was created again at the same block, the `safeTxHash` it prints at the Safe's nonce
matches Den's and the signing device's, and the user confirms each write in the session, as every
mainnet write needs.

### Open

The first item of the author's list above, a `contract-reviewer` pass of the test `c39a1e64` adds,
is this section. That list is not edited: this one follows it.

- [ ] N-5, at the next change of the source.
- [ ] At that change too, a point the task-verifier found: the NatSpec at
      `src/QuestVoteEnforcer.sol:62` calls the member's delegation account "the owner's delegation
      manager", a word the glossary avoids (`spec/CONTEXT.md`, "Delegation account"), and lines 21,
      27, 71, 72 and 635 say the same. A NatSpec edit changes the metadata hash, and with it the
      build the deployed mode checks, so it waits for a change that makes a new build anyway.
- [ ] N-6, on pull request #112.
- [ ] N-1 and N-2, on pull request #111 (`a1b84111`, `a5191172`, `35685cd4`): the pass of its
      gas tests is in that branch's log, and this branch holds neither the fix nor the tests.
- [ ] N-8 and N-9, optional.
- [ ] Before the Safe signs, the conditions of the passes above stand.

## Reviewer pass of the whole enforcer v3 before its deployment on 1155 (2026-12-30, commit `8d9b2bcd`, spec ADRs 0150 to 0169 and 0186 to 0188)

**Reviewed:** 2026-12-30, every run below on that day
**Commit:** `8d9b2bcd` on `feat/graph-domains` (pull request #110); this section is uncommitted
**Reviewer:** the `contract-reviewer` agent, a session that wrote none of the sections above
**Scope:** the contract as it stands, not a diff: `src/QuestVoteEnforcer.sol` and
`src/interfaces/IMultiVault.sol` read whole, with `script/DeployQuestVoteEnforcer.s.sol`,
`script/RaiseUpgradeDelay.s.sol`, the framework's `redeemDelegations`, the plan and ADRs 0130,
0167, 0169 and 0186 to 0188. The source and the tests were read, and my findings formed, before I
read the pass of `36d0f751` and the section after it. The section just above this one, the pass of
`36d0f751..8d9b2bcd`, was written into the worktree by another reviewer session while this pass
ran: I read it after my own read and changed none of it. The build, the unit suites, the coverage,
the gas report, the layout check, Slither, the upgradeability check and the six Solidity fork
suites ran in the worktree. The mutants and a probe of the vault ran on copies outside it. Each
fork suite ran on a fresh anvil that `packages/core/scripts/fork-suites.ts` started and stopped;
the two anvils another session keeps on this machine were not used and not stopped. Read-only
calls went to the public nodes of 1155 and 13579. No transaction went to a chain, and no file
under `src/`, `script/` or `test/` was edited
**Toolchain:** forge and anvil 1.7.1, solc 0.8.23, Slither 0.11.5, node 26.7.0

The contract is sound to deploy as it stands. I found no path by which a vote through it moves
TRUST anywhere but into a deposit for the owner's wallet, on the vault's default curve, on an entry
of a session that hangs from the DAO by links a listed admin holds, and no path by which a
delegation votes twice in a session, outside its window, above its cap or outside its domain.
Every run is green: 359 unit tests, 100% coverage of the source, both storage baselines, 163 tests
in the six fork suites on fresh forks of 13579 and 1155, and 65 of the 65 mutants that compile are
killed by the main unit suite alone. Two findings, both informational, neither a reason to change
the source: `initialize` accepts two settings with the same id (P-1), and an admin's approval on
the MultiVault hands its authority over the tree and the schedules to the account it approves
(P-2). My read agrees with the earlier passes on every point they recorded. What still stands
between this source and members' votes is outside the contract: this branch's app signs only the
terms v3 refuses (N-6) and sends too little gas from five voices in one operation (N-1).

### Runs

```sh
forge build --force
forge build --sizes
forge test
forge coverage --report summary --report lcov
forge test --no-match-path 'test/fork/*' --gas-report
storage-layout/check.sh
forge build --force --build-info && slither . --ignore-compile --filter-paths "dependencies|test|script"
slither . --ignore-compile --filter-paths "dependencies|test|script" --print vars-and-auth,inheritance
slither-check-upgradeability . QuestVoteEnforcer --proxy-name ERC1967Proxy --foundry-compile-all
slither-check-upgradeability . QuestVoteEnforcer --proxy-name ERC1967Proxy \
  --new-contract-name QuestVoteEnforcerV3Mock --foundry-compile-all
node scripts/fork-suites.ts <one suite>        # from packages/core, the six Solidity suites, one at a time
forge test --match-path test/QuestVoteEnforcer.t.sol   # on a copy, under each of 66 mutants
PROBE_RPC=https://rpc.intuition.systems/http forge test -vv   # the vault probe, a project of its own outside the worktree
```

| Check | Result |
| --- | --- |
| `git diff 36d0f751 HEAD -- contracts/src contracts/script` | Empty: the source and the scripts are those the pass of `36d0f751` read |
| `forge build --force` | 124 files, solc 0.8.23, no warning. The artifact's metadata gives `evmVersion` shanghai, the optimizer on at 200 runs and no `viaIR` |
| `forge build --sizes` | `QuestVoteEnforcer`: runtime 17,531 bytes, 7,045 under EIP-170; init code 17,787 |
| The worktree's build | Runtime `keccak256` `0x8e6331a4ded24b5ed020927562dbe4a9fca682c12489fc4f8fddb882a4625f50`, init code `0xa29038952b460fc7157606c4b49cd441c5054b10f58969ceafa4c33ffa49ae14`. Both hold the metadata hash, which changes with the paths of the build |
| `forge test`, no RPC | 13 suites: 359 pass, 0 fail, 6 skipped (the fork suites). 259 in the main suite, 25 upgrade, 20 faults, 18 deploy script, 14 raise script, 12 invariant, 11 layout |
| `forge coverage` | `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46 |
| `storage-layout/check.sh` | Both baselines match |
| Slither | 47 results, none high or medium: 35 `naming-convention`, 6 `calls-loop`, 2 `unused-return`, 2 `assembly`, 1 `uninitialized-local`, 1 `timestamp`. The count and the detectors of the pass of `36d0f751` |
| `slither-check-upgradeability`, behind `ERC1967Proxy`, then against `QuestVoteEnforcerV3Mock` | 1 finding of 12 detectors, then 2 of 26: each "needs to be initialized by `initialize`", expected since `initialize` runs in the proxy's constructor. None on the storage |
| `MultiVault.fork.t.sol`, a fresh fork of 13579 at block 10,581,062 | 8 pass |
| `DeployQuestVoteEnforcer.fork.t.sol`, block 10,581,413 | 20 pass, and 20 again at block 10,581,436, since the next suite's name also matches it |
| `QuestVoteEnforcer.fork.t.sol`, block 10,581,449 | 51 pass |
| `DelegationManager.fork.t.sol`, block 10,581,508 | 38 pass, 1 skipped: `test_Fork_OpenFinding_L3_NoDelegatedVoteBetweenTwoSchedulesOfOneAdmin` (L-3) |
| `RaiseUpgradeDelay.fork.t.sol`, a fresh fork of 1155 at block 13,186,938 | 4 pass |
| `MainnetLaunch.fork.t.sol`, a fresh fork of 1155 at block 13,186,950 | 42 pass, 2 skipped: `test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins` (`LAUNCH_ENFORCER` is not set) and `test_RevertWhen_TheGraphIsNotCreatedYet` (the graph exists) |
| The public nodes during the fork suites | The runner reported no request refused or unanswered, and no suite needed a second try |
| 66 mutants of the source, on a copy, `test/QuestVoteEnforcer.t.sol` alone | 65 compile and each is killed; 1 does not compile ("Mutants") |
| The vault probe, a fork of 1155 at the public node's head, near block 13,186,400 | 2 tests pass ("The vault facts under the admins' authority") |
| Read on 1155 at block 13,186,365 | The seven pins exist: `MAINNET_DAO_ID` is a triple (`getVaultType` 1), the six others are atoms, and the seven ids differ. `getBondingCurveConfig` gives curve 1, which the registry names "Linear Curve"; curve 2 is "Offset Progressive Curve". The DelegationManager holds code. The Safe answers a threshold of 1, the three pinned signers, and nonce 1 |

### The contract, read whole

- **`initialize` (`:395-451`)** runs once, in the proxy's constructor, and the implementation's
  constructor disables it. It refuses a zero vault, DelegationManager, Timelock or pauser, a
  DelegationManager with no code, a zero id among its seven, more than 16 admins and an id the
  vault did not create, all before its first write. A zero owner reverts in OpenZeppelin's
  `__Ownable_init`, and a vault with no code reverts on the first `isTermCreated`. It does not
  check the offsets, the code at the Timelock or the pauser, or that the seven ids differ (P-1):
  the deploy script sets the offsets to constants, deploys the Timelock itself and pins the ids on
  1155.
- **`beforeHook` (`:658-702`)** stops on the pause, then on any caller but the DelegationManager of
  the settings, before it reads anything it was given. Every external call it makes is to a `view`
  function of the vault or of the DelegationManager, so each is a `STATICCALL`, and its two writes
  come after all of them. A redemption that fails later reverts whole, since only the default
  execution type passes, so no failed vote leaves a use flag behind.
- **The terms and the args.** `getTermsInfo` (`:721-725`) reads 224 bytes and no other length, and
  the decoder refuses a `wallet` or `manager` word that is no address. The args are the
  redeemer's, and nothing in them is trusted: the session is tied to the execution, since each term
  id must be `(entry, best of, session)` or its counter-triple (`:878-892`), and every witness is
  read on the vault.
- **The execution (`:835-862`).** The target is the vault, the selector one of four, the receiver
  the wallet of the terms, 1 to 32 term ids. `redeem` and `redeemBatch` are refused for every
  redeemer (`:684`). The hook and the vault decode the same words of the same calldata, so the
  term ids the hook checks are the ones the vault deposits on.
- **The path (`:903-958`).** At most 8 hops, the last one the DAO, one admin per hop. Each hop must
  be a created positive triple with the predicate its parent calls for, held by a listed admin on
  the default curve. The link's domain is found at its first place on the path, and the depth
  counted from there. Under a snapshot root the hops below the domain are proven, with a leaf
  hashed twice, and the others stay live. A cycle only lengthens a path, and only admins can make
  one.
- **The window (`:965-998`).** Both witnesses name one admin, compared before any read. The sum is
  written without a subtraction, a timestamp has at most 12 digits and the offsets are `uint64`, so
  nothing overflows.
- **The use flag and the record (`:769-805`).** A delegated link is flagged once per delegation
  hash and session, under the DelegationManager, and never cleared. The manager link, redeemed by
  anyone but the account it names, votes only on the record a link of that account left for the
  same redeemer and execution, and uses it up. I walked the framework's order of hooks
  (`DelegationManager.sol`, `redeemDelegations`): the record lives from the hook of the account's
  link to the manager link's hook, and the only hooks that run in between are the other caveats of
  those two links, which the owner's own keys signed. That is J-1's premise, and I found no way
  around it for a key the owner does not hold.
- **`afterHook` (`:710-715`)** takes any caller and deletes one slot under that caller's own key:
  a stranger clears nothing the DelegationManager wrote.
- **The pause, the admin list and the upgrade.** `pause` and `unpause` are the pauser's,
  `setAdmin` the owner's, `renounceOwnership` reverts, and `_authorizeUpgrade` (`:752-754`) passes
  for the Timelock alone, through the proxy alone. No function changes the Timelock, the pauser or
  a setting.
- **The scripts.** The deploy script creates the Timelock with the Safe as its only proposer,
  canceller and executor and no admin, and initializes the proxy in its constructor. On 1155 it
  takes every setting from its constants and refuses a Safe whose signers are not the three pinned
  or that has a module. `RaiseUpgradeDelay` sends nothing.

### Threat model (security.md), for the contract at this commit

- **Reentrancy:** structurally closed. `beforeHook` and `initialize` make `view` calls only, and
  write after them. `afterHook` makes no call. The contract holds and sends no value.
- **Access control:** each of the five roles is enforced by a modifier or a custom error, and
  each refusal has a test a mutant fails: the caller of the hook (A2), the pause (A1, A5, A6), the
  owner (A4), the Timelock (A3), the initializer (A7). Ownership moves in two steps and cannot be
  renounced. On 1155 the Safe holds all of them but the upgrade, which it reaches through the
  Timelock at delay 0.
- **Integer arithmetic:** no `unchecked`, no division, no subtraction in the window. Both edges of
  the window and the cap's edge are pinned (W1, W2, M13).
- **Input validation:** every word of the terms, the args and the execution is bounded or checked
  against the vault. Not validated, by decision or by omission: the offsets' range, an id's kind
  (ADR 0187) and that the ids differ (P-1). None is reachable through the script on 1155.
- **Front-running / MEV:** the only race is the first use of a delegation between a delegate and
  the accounts it relayed to (ADR 0004). A third party cannot set another account's flag: a chain
  needs the signatures of its links. The default curve is the linear one today, so an earlier
  holder of an entry gains the vault's entry fees and no price move; the curve is read live, and
  Intuition's governance can change it.
- **Signature replay:** the contract verifies no signature. The terms sit inside the delegation
  the framework's EIP-712 domain binds to the chain and the DelegationManager, and the caveat
  names the proxy's address, so a link signed for the retired proxy never reaches this one.
- **Oracles:** the listed admins' positions are the only authority, read on the vault. It rests
  on three facts about the vault, probed below, and on the admins' own conduct (P-2, and L-3 for
  two schedules of one quest). A compromised admin opens sessions and windows and moves no TRUST
  out of a wallet's reach ("What a compromised admin can do with the tree" above). On 1155 the
  only admin is the Safe.
- **DoS:** every loop has a constant bound: 32 term ids, 8 hops, 12 digits, 16 admins. A proof's
  length, the args' size and a chain's length are the redeemer's, who pays for them alone. A change
  of the vault's default curve stops every vote through the enforcer until the admins hold the
  links and the schedules on the new curve (plan, "Limits").
- **Upgradeability:** UUPS behind ERC-1967, the Timelock alone authorized, `initialize` once on
  the proxy and never on the implementation, all state in ERC-7201 namespaces, both baselines
  matching, no finding of `slither-check-upgradeability` on the storage, and a link signed before
  an upgrade votes after it (`test_Upgrade_KeepsTheUseFlagsAndEveryDelegationSignedBefore`). The
  Safe needs one signature of three today and the Timelock's delay is 0, so one stolen signer key
  upgrades at once (ADRs 0131, 0132). The manager link's three framework caveats bound what any
  version can do to a deposit or a batch of deposits for the owner's wallet (ADR 0130), on any
  term, curve or amount: with a delegate's help that is the owner's budget placed where an
  accomplice holds first. Members' defense is to revoke the manager link; the app shows them no
  queued operation (R-8).
- **Events:** `AdminSet`, `SettingsInitialized`, `DelegationUsed`, OpenZeppelin's `Paused`,
  `Unpaused`, `OwnershipTransferStarted`, `OwnershipTransferred`, `Initialized` and `Upgraded`
  cover every write but the record's deletions, the exception both rule files name (ADR 0188).

### The vault facts under the admins' authority

The enforcer reads "a listed admin holds shares on this triple" as that admin's decision. That
holds only if nobody else can make the admin hold them. Two tests on a fork of 1155, in a project
outside the worktree, kept nowhere:

- **Nobody deposits for an account that approved nobody.** `deposit` and `depositBatch` for another
  receiver revert on the vault of 1155. The first section left this to check on 1155 ("Info:
  mainnet receiver approval").
- **A deposit on an entry credits nothing on what the entry names.** A stranger created a link
  `(child, is subdomain of, Intuition.box Quest)` and a schedule triple `(child, starts_on, date)`.
  A second account created `(link, best of, child)` and `(schedule, best of, child)` and deposited
  5 TRUST on the first and on the counter-triple of the second. It then held 4.9375 shares on the
  entry and none, on curves 1 to 4, on the link, the schedule triple, the child, the date or
  `best of`. So a delegate of an admin who is also a member cannot make that admin hold a link by
  voting on an entry that names it.
- **A triple created at the bare cost leaves its creator no shares,** as the first section says of
  schedules: the creator of the probe's link held none.

On 1155, from block 0 to 13,186,954, the vault emitted no `ApprovalTypeUpdated` that names the
Safe as the receiver or as the sender (`eth_getLogs`; the same query with the topic alone returns
1,509 logs). These facts are the vault's at those blocks. The vault is a proxy whose admin slot
holds `0x1999faD6477e4fa9aA0FF20DaafC32F7B90005C8`: a new implementation can change them, and I did
not read the vault's source.

### Mutants

66 mutants of `src/QuestVoteEnforcer.sol`, one change each, on a copy, against
`test/QuestVoteEnforcer.t.sol` alone (259 tests). 65 compile and each fails at least one test. The
66th, `renounceOwnership` made to give the role up, does not compile: the function is `pure`.

| Mutants | What they change | Killed |
| --- | --- | --- |
| S1 to S6 | Two neighbouring reads of `initialize` swapped | Each by `test_RevertWhen_InitializeTwoTermsAreNotCreated_NamesTheFirstItReads` and no other test |
| A1 to A7 | No pause on the hook, no caller check, no Timelock check, `setAdmin`, `pause` or `unpause` open to anyone, initializers left enabled | 7 of 7, by 1 to 5 tests |
| M1 to M15 | The manager link's delegator unchecked, every manager link an own vote, the record not required, not deleted, not cleared, read at other calldata positions or kept under another key, the path skipped on an own vote, redemptions let through, the cap's edge and side, the delegate link unread | 15 of 15, by 1 to 14 tests |
| U1 to U3 | The flag not set, not read, keyed by the session alone | 3 of 3 |
| E1 to E7, C1 to C3, N1 to N3 | The target, the receiver, the term count's two bounds, each half of the mode check, the count of entries; the first or the last curve unread, no count of curves; the entries unchecked, the last one unread, every one read as the first | 13 of 13 |
| P1 to P17 | Nine hops, any end, a depth more, a depth less, the wrong predicate either way, the admin unlisted or holding nothing, a counter-triple, the walk not advancing, a hop less proven, fewer proofs, a leaf hashed once, the root unread, a depth of 9 signed, more admins than hops | 17 of 17 |
| W1 to W8, I1 to I3 | Each edge of the window, two admins' dates, `ends_on` read as `starts_on`, the witness unlisted, holding nothing or on a counter-triple, an empty timestamp; a manager with no code, 17 admins, a zero admin | 11 of 11 |

The fork suites and the two invariant campaigns did not run under the mutants: the main suite
alone killed each one.

### The test added after the pass of `36d0f751`

`test_RevertWhen_InitializeTwoTermsAreNotCreated_NamesTheFirstItReads` asserts what its name
says. It gives `vm.expectRevert` the whole revert data, `TermNotCreated` with the first id of each
pair, so the id is checked and not the error alone, and it restores the vault before the next
pair. Six pairs of neighbours fix the order of seven reads. S1 to S6 each fail it and pass the 258
other tests, so it does not pass for another reason. The section above reaches the same result
with nine mutants. The sentence of `ZeroTermId` and its test are the app's, read and not run here.

### The secure workflow's five steps

- **Known issues:** Slither's 47 results are triaged above and in the earlier passes: the six
  calls in a loop are `view` calls under a constant bound, the two unused returns are a registry
  address and two mode fields the hook has no use for, the timestamp comparison is the window, and
  the two assembly blocks are the ERC-7201 slot and `_checkedVote`.
- **Special features:** upgradeability checked. The contract holds, moves and approves no token,
  so the ERC and token checks do not apply.
- **Inspection:** five direct parents, of which OpenZeppelin's four keep their state in their own
  namespaces and `CaveatEnforcer` has none. No function is shadowed but `renounceOwnership`, on
  purpose.
- **Properties:** 21 invariants in two Foundry campaigns, 128 runs of 256 calls each, both of
  which require accepted votes on every path. Echidna and Medusa are not set up.
- **Manual review:** the sections above.

### Gas

`forge test --gas-report`, the unit suites: the implementation's deployment costs 3,870,474 gas for
17,787 bytes of init code, and `initialize` at most 403,121. `beforeHook` runs from 1,502 to
219,533, median 42,502 over 190,214 calls; `afterHook` from 1,603 to 6,503, median 3,703;
`setAdmin` at most 26,793; `pause` at most 25,858. The deployment's figure and the four bounds are
those of the pass of `36d0f751`; the medians move with the campaigns' draws. A vote's gas on a
fork of 1155 was not measured again: the launch suite's two gas tests pass, and they bound the
call of a vote, not the app's transaction (N-1, N-2).

### Code maturity

| Category | Rating | Evidence |
| --- | --- | --- |
| Arithmetic | Satisfactory (3) | No `unchecked`, no division, a 12-digit parser, a window without subtraction, both edges fuzzed and mutated |
| Auditing | Moderate (2) | An event for every write but the record's deletions. Nothing built shows members a queued Timelock operation, a change of the admin list or a new link of the tree (R-8), and no incident plan is written outside this file |
| Authentication / access controls | Satisfactory (3) | Five roles, each refusal fuzzed and mutated. No test of `transferOwnership` or `acceptOwnership` by another account (F-5) |
| Complexity management | Satisfactory (3) | 999 lines, one check per private function, one layout of terms. `beforeHook` carries three kinds of vote, and `_checkedVote` reads the calldata at fixed positions (N-5) |
| Decentralization | Moderate (2) | One Safe is the owner, the pauser, the only admin and the Timelock's only proposer and executor, at one signature of three and a delay of 0. What keeps this from Weak: a member revokes at any time and votes from the wallet, and the framework's three caveats bound every version (ADR 0130) |
| Documentation | Satisfactory (3) | The plan, the 35 ADRs numbered 0150 to 0188, NatSpec on every external function, error and event, the developer docs. The NatSpec says "delegation manager" where the glossary says "delegation account" |
| Transaction ordering risks | Satisfactory (3) | One accepted race; witnesses read live; a linear default curve today |
| Low-level manipulation | Satisfactory (3) | Two `memory-safe` assembly blocks, each pinned by a test from outside the contract; no low-level call; the only `delegatecall` is OpenZeppelin's upgrade |
| Testing and verification | Satisfactory (3) | 359 unit tests, 100% coverage, 21 invariants, 163 fork tests, CI runs the build, the tests and the coverage. The layout check and the upgradeability check run by hand (U-5), the campaigns have no seed, and mutation testing is by hand |

For an outside audit the package is ready on the code's side: one commit, a lock file with
revisions and checksums, OpenZeppelin 5.0.2 on both sides of the build, a build with no warning,
no dead code but the `COLLECTION_ID` setting, which ADR 0150 keeps for the callers' ABI.

### Findings of this pass

| ID | Severity | Where | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| P-1 | Info | The contract: `src/QuestVoteEnforcer.sol:408-426` (`initialize`) | `initialize` refuses a zero or uncreated id and accepts the same id twice. A deployment on another chain than 1155 reads `BEST_OF_TERM_ID` and `SUBDOMAIN_OF_TERM_ID` from the environment with the same value. Both are created atoms, so the script and `initialize` pass. Then `(X, best of, S)` and `(X, is subdomain of, S)` are one triple: when a listed admin who has a voting account is voted for by its delegate on the entry X of session S, the deposit lands on the admin's wallet and the admin holds a link that hangs X from S, which no admin filed. The same holds for `best of` and a schedule predicate. Not reachable on 1155: the script's seven pins differ, read on chain, and the Safe, the only admin, has no voting account | None for this deployment. If the source changes for another reason, or before a deployment by the environment: the script refuses two equal ids |
| P-2 | Info | Operations; the reads are `src/QuestVoteEnforcer.sol:957` (`_validateLink`) and `:995` (`_scheduleDate`) | The enforcer cannot tell who deposited an admin's shares. An admin that calls `approve(X, 1)` on the MultiVault, for a script wallet or a service that stakes in its name, lets X deposit for it on any term. X then deposits the vault's minimum for the admin on `(X', is subdomain of, Intuition.box Quest)`, `(X', starts_on, t)` and `(X', ends_on, t')`: X' is a scheduled session of the tree, and every live-tree delegation within its depth gets one more use and one more cap there, as a compromised admin would give it. The admin's own voting account is no such door: the enforcer and the framework's caveats keep its delegated deposits on `best of` triples, and the probe above shows those credit nothing else. Today the Safe has approved nobody on 1155 | A line in the runbook: a listed admin approves no account on the MultiVault but its own voting account, and the Safe none. A read of `ApprovalTypeUpdated` for each listed admin belongs with the watch R-8 asks for |

### The earlier findings and open items

| Item | Status at `8d9b2bcd` | Evidence |
| --- | --- | --- |
| N-1 (Medium, the app) | Open on this branch | `a1b84111` and `a5191172` are in the repository and are not ancestors of `8d9b2bcd`; `packages/core/src/delegation/user-operation.ts:216` still sends `verification + call + preVerificationGas + HANDLE_OPS_OVERHEAD`. Read, not run |
| N-2 (Low, the tests) | Open on this branch | `test/fork/MainnetLaunch.fork.t.sol` is unchanged since `36d0f751` |
| N-3 (Info) | Closed | Corrected by the two sections above (N-9) |
| N-4 (Info) | Closed | S1 to S6 each fail the new test and no other |
| N-5 (Info) | Open | The source is unchanged, `:645-650` |
| N-6 (Info) | Open, and it blocks the app, not the contract | `packages/core/src/delegation/quest-vote-enforcer.ts:220-224` encodes 96, 128 and 160 bytes, and no file under `packages/core/src` or `apps/web/src` names `maxDepth` or `snapshotRoot`: no link this branch's app signs votes on v3 |
| N-7 (Info) | Closed for its two lines | `.env.example:22-23` and `revert-messages.ts:184-185` read as the section says; ADR 0187's line stays, as recorded |
| N-8 (Info, the manifest tool) | Open, optional | `enforcer-manifest.ts:37-43` is as the row describes; I did not run its probe |
| N-9 (Info) | Closed | It is a correction of two sections of this file |
| The glossary's word in the NatSpec | Open | Lines 21, 27, 62, 71, 72 and 635 say "delegation manager" for the member's account |
| J-1 (Info) | Open, accepted (ADR 0169) | My walk of the hooks' order reaches the same premise: a hook the owner's own keys signed |
| I-1, H-1 | Closed | M3 fails 8 tests; M4 to M9 each fail 1 to 5; the fork suites' nested chains pass |
| H-2 | Closed | Both rule files name the exception, with ADRs 0167 and 0188 |
| L-3, A-5 (Low, Info) | Open, answered in the Safe's schedule script (ADR 0142) | The contract still accepts one admin's first start with its second end; the proof stays skipped in `DelegationManager.fork.t.sol` |
| The offsets' range check | Open | `testFuzz_Initialize_KeepsAnyOffsets` pins that any pair is kept; the script sets 3 days and 1 day on every chain |
| F-5 (Info) | Open | `test_OwnershipTransfersInTwoSteps` is still the only test of the two functions |
| U-5 (Low) | Half met | `.github/workflows/ci.yml:55-57` runs the build, the tests and the coverage; the layout check and the upgradeability check are not in it |
| R-8 (Info, the app), C-2 (Low, accepted by ADR 0146), C-3 (Info), F-4 (Info, the app) | Not looked at again | The scripts are unchanged since their passes |
| "Info: mainnet receiver approval" of the first section | Closed | The probe above, on 1155 |
| "Before the Safe signs, the conditions of the passes above stand" | Open | The deployment has not happened; see below |

None is wrongly closed. Nothing the earlier passes recorded contradicts my read. What they did
not record is P-1, P-2 and the second fact of the probe.

### What this pass did not verify

- The deployed mode of the launch suite: it needs the real deployment (`LAUNCH_ENFORCER`), so the
  code of the deployed contracts and their settings are not compared with this build.
- The Safe's `safeTxHash`: the runner does not print it. The Safe's nonce reads 1, the nonce of
  the two hashes the earlier passes give.
- The app's side on pull requests #111 and #112: not on this branch, not run.
- The explorer's verification (ADR 0165), the L1 data part of a transaction's gas on 1155, and
  the app's five checks.
- The vault's own code, and any state of the vault or of the Safe after block 13,186,954.
- Echidna, Medusa and a full mutation campaign over the invariant and fork suites.
- The `ethskills` skill is not installed in this session; the Trail of Bits skills were.

### Verdict

**PASS** for deploying the source of `8d9b2bcd` on 1155. No critical, high or medium finding in
the contract or its scripts, in this pass or left open by an earlier one. P-1 and P-2 are
informational and ask for no change of the source. The verdict is the contract's and stops there:

- Before the app casts a vote on v3, pull requests #112 (the 224-byte terms, N-6) and #111 (the
  gas of a vote and of its transaction, N-1) are merged, or the app casts nothing through v3.
- Before the Safe signs its batch, the deployed mode passes from this commit on a fork taken after
  the deployment, the `safeTxHash` it prints matches Den's and the signing device's, and the user
  confirms each mainnet write in the session.
- While the Safe needs one signature and the Timelock's delay is 0, one signer key is the whole
  of the enforcer's governance. That is decided (ADRs 0131, 0132) and bounded (ADR 0130), and it
  is the main residual of this deployment.

### Open

- [ ] P-2: the runbook's line on approvals, and the read of `ApprovalTypeUpdated` for the admins.
- [ ] P-1: the script refuses two equal ids, at the next change of the scripts.
- [ ] The open items of the section above stand: N-5, the NatSpec's word, N-6, N-1 and N-2, N-8,
      and the conditions before the Safe signs.

## After the reviewer's pass of `8d9b2bcd`: the deploy script refuses two settings with one term id, and the scheduling script reads the Safe's approvals (2026-12-30, spec ADRs 0198 and 0199)

**Commit:** on `feat/graph-domains` after `ddd21f54` (pull request #110)
**Author:** Claude
**Scope:** `script/DeployQuestVoteEnforcer.s.sol` (one error, one private pure check, one call),
its unit suite and its fork suite of 13579, one sentence of `.env.example`; in `packages/core`,
`readApprovals`, `foreignApprovals` and the stop of `scripts/schedule-quest-as-safe.ts`. Nothing
under `contracts/src` changes: the enforcer's bytecode is the one the pass above reviewed.

### What is done with the two findings

| ID | What is done |
| --- | --- |
| P-1 | Fixed in the deploy script: `deploy` reverts `SameTermId(first, second, termId)` when two of the seven term ids are equal, after the pins of 1155 and before any read of the chain (ADR 0199). `initialize` still accepts one id twice: a check there waits for the next change of the source |
| P-2 | The rule is in the plan's launch, step 7: a listed admin approves no account on the MultiVault but its own voting account, for deposits only, and the Safe none. `schedule-quest-as-safe.ts` reads the Safe's approvals from the vault's logs before it builds a batch and stops on one (ADR 0198). The other listed admins' approvals are not read |

### The deploy script (P-1)

`_checkDistinctTermIds` compares the seven ids two by two, 21 comparisons, in the order of
`Config`, and names the first equal pair by its two variables. It is private and pure, reads no
state and calls nothing. It runs on every chain: on 1155 after `_checkMainnetSettings`, so a pin
still names a wrong setting first.

One behavior changes on a chain other than 1155. A setting that carries another setting's id of
the wrong kind, the DAO's triple for a predicate or the collection's atom for the DAO, was refused
as `NotAnAtom` or `NotATriple` and is now refused as `SameTermId`. Two tests of
`test/fork/DeployQuestVoteEnforcer.fork.t.sol` took such ids. They now take a term that is no
setting (the DAO's counter-triple, the fixture's DAO atom), and
`test_RevertWhen_ASettingCarriesAnothersTermId` keeps the two cases under the new error.

### The Safe's approvals (P-2)

The MultiVault keeps approvals in a mapping with no getter, so `readApprovals` reads every
`ApprovalTypeUpdated` that names the receiver, from block 0, and keeps the last one of each
sender by block and log index. `foreignApprovals` keeps the senders whose approval in force is
not "none", except the voting account approved for deposits only. The script stops on any of
them, and prints the senders whose approval was taken back.

What the check does not cover: the other listed admins of an enforcer, a batch built by hand in
the Safe's interface, and what an approved account deposited before the approval was taken back.

### Threat model (security.md), for this change

| Item | Result |
| --- | --- |
| Reentrancy | Clean. The new Solidity is pure and makes no call |
| Access control | Unchanged. `deploy` stays callable by anyone, and broadcasts only for the account the command line names |
| Integer arithmetic | Clean. Two loop counters bounded by 7, no `unchecked` |
| Input validation | Stricter: seven ids that passed with a repeated value are refused |
| Front-running / MEV | Unchanged on chain. Off chain, an approval given after the script's read and before the Safe signs is not seen: the read is the script's, not the batch's |
| Signature replay | Not concerned |
| Oracles / external data | P-2 is this item: what an admin holds is the enforcer's only authority, and an approved account can make the admin hold a term. The rule and the read answer it for the Safe |
| DoS via unbounded loops | Clean on chain: 21 iterations. Off chain, the read of the logs from block 0 fails if a node refuses the range, and the script then builds no batch |
| Upgradeability | Not concerned: no storage, no source |
| Events | Not concerned: no state is written |

### Runs

| Check | Result |
| --- | --- |
| The new tests before the code | `SameTermId` not found at compile; `readApprovals` and `foreignApprovals` "is not a function", 8 tests fail |
| `forge build --force --deny warnings` | No warning |
| `forge test`, no RPC | 13 suites: 362 pass, 0 fail, 6 skipped (the fork suites); `test/DeployQuestVoteEnforcer.t.sol` 21 pass, of which the fuzz test over every pair, 512 runs |
| `forge coverage --no-match-path 'test/fork/*' --report summary` | `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46 |
| `bash storage-layout/check.sh` | Both baselines match |
| `node scripts/fork-suites.ts DeployQuestVoteEnforcer.fork` | 21 pass. Before the two tests changed their ids: 18 pass, 2 fail |
| `node scripts/fork-suites.ts MainnetLaunch.fork` | 42 pass, 2 skipped (`LAUNCH_ENFORCER` not set; the graph already exists) |
| `forge fmt`, on copies of the three Solidity files | The formatter would change no line this change adds |
| `bun run lint`, `format:check`, `typecheck`, `test`, `build` | Each exits 0: `packages/core` 1,220 pass and 67 skipped, `apps/web` 1,297 pass |
| `readApprovals` on the public RPCs, 2026-12-30 | 1155, the Safe: none, to block 13,190,015. 13579, the admin `0x0478…0F74`: its voting account `0xb638…3f96` for deposits, which `foreignApprovals` leaves out |
| `schedule-quest-as-safe.ts` on 1155, dry, the v2 proxy and quest 1 | Prints the batch of 3 calls, sends nothing |
| The same on an anvil fork of 1155, the Safe impersonated | Stops when the Safe approves a third account for deposits; goes on with the note once it is taken back; goes on when the Safe approves the address `votingAccountOf` gives it, for deposits; stops when that approval becomes one for deposits and redemptions |

### Open

- [ ] A `contract-reviewer` pass of this change.
- [ ] P-1 in `initialize`, at the next change of the source.
- [ ] P-2 for the other listed admins of an enforcer that has some, with the watch R-8 asks for.
- [ ] Pull request #113 changes `schedule-quest-as-safe.ts` and `safe-schedule.ts` too: the two
      changes meet when it merges.

## After the task-verifier's pass of the change above: the ADRs' numbers, and four corrections (2026-12-30, spec ADRs 0198 and 0199)

**Commit:** on `feat/graph-domains` after `f2c5335d` (pull request #110)
**Author:** Claude
**Scope:** the stop message of `packages/core/scripts/schedule-quest-as-safe.ts`, one sentence of
the plan's launch, the status line of ADR 0199 and a note of the index. No Solidity changes.

### The ADRs' numbers

The two ADRs of the change above were written as 0194 and 0195, numbers that commits of the same
morning on `feat/v3-terms`, not pushed, had taken. Before anything was pushed, they were renumbered
0198 and 0199 in the three commits, which changed 19 lines and the two file names, and nothing
else. The section above reads with the new numbers.

### Four corrections

- **The plan's step 7 and the P-2 row above said the script "stops on one" approval.** It stops
  while an account may deposit or redeem for the Safe, other than the address `votingAccountOf`
  gives the Safe when it is approved for deposits only. It goes on, with a printed line, when an
  approval was taken back. The plan's sentence is corrected; the row above stands as written.
- **The stop message named one risk for every approval,** a schedule or a link that may not be the
  Safe's own. That is the risk of an approval for deposits. An account approved for redemptions
  may have withdrawn the Safe's schedule, and the message now says both.
- **ADR 0199's status said the user asked for P-1 to be fixed.** The user asked whether it could
  be. The decision to fix it in the script is Claude's, as the status already said.
- **The dry run above gave no dates.** The batch of 3 calls is for `--start 2027-01-04 --end
  2027-01-10`, dates nobody scheduled, so both timestamp atoms are to create. With dates whose
  atoms exist the batch is shorter.

### Runs

| Check | Result |
| --- | --- |
| `schedule-quest-as-safe.ts` on an anvil fork of 1155, the Safe impersonated, a third account approved for redemptions only | Stops, with the new message |
| `bun run lint`, `format:check`, `typecheck`, `test`, `build` | Each exits 0: `packages/core` 1,220 pass and 67 skipped, `apps/web` 1,297 pass |
| `forge test`, no RPC | 13 suites: 362 pass, 0 fail, 6 skipped (the fork suites) |

The fork suites did not run again: since their runs above, the Solidity changed by the number of
an ADR in four comments.

### Open

- [ ] A `contract-reviewer` pass of the change above: one started on `e55e20f4` and stopped before
      it wrote its section.
- [ ] The script has not run on 13579: no enforcer there answers `SUBDOMAIN_OF_ID`, which the
      script reads first (ADRs 0161, 0168). `readApprovals` was read there.
- [ ] The script's stop has no test of its own, as its other stops: `readApprovals` and
      `foreignApprovals` are tested.

## Reviewer pass of the deploy script's check of distinct term ids and of the scheduling script's read of the Safe's approvals (2026-12-30, commit `b6822ef3`, spec ADRs 0198 and 0199)

**Reviewed:** 2026-12-30, every run below on that day
**Commit:** `b6822ef3` on `feat/graph-domains` (pull request #110), the range `ddd21f54..b6822ef3`;
this section is uncommitted
**Reviewer:** the `contract-reviewer` agent, a session that wrote none of the sections above
**Scope:** `script/DeployQuestVoteEnforcer.s.sol` (`SameTermId`, `_checkDistinctTermIds`, its call),
its unit suite and its fork suite of 13579; in `packages/core`, `readApprovals`, `foreignApprovals`
and the stop of `scripts/schedule-quest-as-safe.ts`, with their tests; ADRs 0198 and 0199, step 7 of
the plan's launch, and the two sections above. This pass started on `e55e20f4` and was stopped.
The three commits were then rewritten for the ADRs' numbers and `b6822ef3` was added: I checked
that `git diff refs/backup/graph-domains-before-renumber f2c5335d` is 19 lines that differ by
0194 to 0198 and 0195 to 0199 and by nothing else, and every run below was made again on
`b6822ef3`. The mutants ran on copies outside the worktree. The fork suites ran on fresh anvils
the runner started and stopped; the scheduling script ran on anvil forks of 1155 I started, the
Safe impersonated, and the fork mutants on an anvil fork of 13579 I started and stopped. Read-only
calls went to the public nodes of 1155 and 13579. No
transaction went to a chain, and no source, script, test, ADR or plan was edited
**Toolchain:** forge and anvil 1.7.1, solc 0.8.23, Slither 0.11.5, node 26.7.0, bun, vitest 5.1.2

The deploy script's half is sound: the check is correct and complete for P-1, every mutant that
is not equivalent is killed, the two fork tests that changed their inputs still fail under the
mutants their names call for, and the enforcer's bytecode is the one the pass of `8d9b2bcd`
recorded. The scheduling script's half does not close P-2 as ADR 0198 says. The MultiVault takes
eight approval types, 0 to 7, where the code names four. An account the Safe approved with type 5
or 7 deposits for the Safe, one approved with type 6 or 7 redeems its shares, and for each of them
the script prints that the Safe "took it back" and builds the batch (Q-1, medium). The fix is a
few lines of `readApprovals` and its tests. Nothing here stands against deploying the contract:
the finding is in the script that prepares the Safe's schedules.

### Runs

```sh
forge build --force --deny warnings
forge test
forge coverage --no-match-path 'test/fork/*' --report summary
forge test --no-match-path 'test/fork/*' --gas-report
bash storage-layout/check.sh
node scripts/fork-suites.ts DeployQuestVoteEnforcer.fork    # from packages/core
node scripts/fork-suites.ts MainnetLaunch.fork
npx vitest run src/delegation/voting-account.test.ts src/quests/safe-schedule.test.ts
bun run lint && bun run format:check && bun run typecheck && bun run test && bun run build
forge test --match-path test/DeployQuestVoteEnforcer.t.sol   # on a copy, under each of 41 mutants
INTUITION_TESTNET_RPC=<my anvil fork of 13579> forge test --match-path test/fork/DeployQuestVoteEnforcer.fork.t.sol   # on the copy, 7 mutants
bun scripts/schedule-quest-as-safe.ts --chain 1155 --enforcer 0x22AD…dDC6 --safe 0x73AA…9658 \
  --quest 0xa933…dc6b --start 2027-01-04 --end 2027-01-10 --rpc <my anvil fork of 1155>
slither . --ignore-compile --filter-paths "dependencies|test|script"   # on the copy
```

| Check | Result |
| --- | --- |
| `git diff ddd21f54 b6822ef3 -- contracts/src contracts/foundry.toml contracts/soldeer.lock contracts/remappings.txt contracts/storage-layout` | Empty |
| `forge build --force --deny warnings` | 124 files, solc 0.8.23, no warning |
| The worktree's build of `QuestVoteEnforcer` | Runtime `keccak256` `0x8e6331a4…4625f50`, init code `0xa2903895…49ae14`, 17,531 and 17,787 bytes: the four values of the pass of `8d9b2bcd` |
| `forge test`, no RPC | 13 suites: 362 pass, 0 fail, 6 skipped (the fork suites). `test/DeployQuestVoteEnforcer.t.sol` 21 pass, its fuzz test 512 runs |
| `forge coverage` | `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46. The deploy script reads 30% of its lines without a fork, as before: the rest is the vault's and the Safe's checks |
| `forge test --gas-report`, the unit suites | The deployment 3,870,474 gas for 17,787 bytes; `initialize` at most 403,121; `beforeHook` 1,502 to 219,533; `afterHook` 1,603 to 6,503; `setAdmin` at most 26,793; `pause` at most 25,858. The figures of the pass of `8d9b2bcd`, as the same bytecode gives |
| `bash storage-layout/check.sh` | Both baselines match |
| `DeployQuestVoteEnforcer.fork`, a fresh fork of 13579 at block 10,591,253 | 21 pass, no request refused |
| `MainnetLaunch.fork`, a fresh fork of 1155 at block 13,197,162 | 42 pass, 2 skipped: `test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins` (`LAUNCH_ENFORCER` is not set) and `test_RevertWhen_TheGraphIsNotCreatedYet` (the graph exists). No request refused |
| The two vitest files | 30 pass |
| `bun run lint`, `format:check`, `typecheck`, `build` | Each exits 0 |
| `bun run test` | The first run exited 1: `apps/web` 1,294 pass and 3 fail, by a timeout or a `waitFor` that ran out, in `manager-security.test.tsx`, `choose-delegates.test.tsx` and `values.test.tsx`, while my mutants loaded the machine (load average 14 to 18). The second run, alone, exits 0: `packages/core` 1,220 pass and 67 skipped, `apps/web` 1,297 pass. None of the three files is in the change |
| `forge fmt`, on copies of the three Solidity files | It would change `script/…s.sol:238-239` and the fork suite's lines 272 and 314, none of which the range adds |
| Slither, on the copy, the source alone | 47 results in the six detectors of the pass of `8d9b2bcd`, none high or medium |
| Slither, on the copy, the deploy script alone (`--filter-paths "dependencies\|test\|src\|RaiseUpgradeDelay"`) | 6 results, none on a line the range adds: `uninitialized-local` (`found`, `:386`), 2 `unused-return` (`:198`, `:376`), 2 `cyclomatic-complexity` (`deploy`, `_checkMainnetSettings`), 1 `low-level-calls` (`:372`) |
| 41 mutants of `_checkDistinctTermIds` and of its call, on a copy | 39 killed, 2 equivalent ("The deploy script") |
| 7 mutants on a fork of 13579 at block 10,591,328, on the copy | Each fails the tests it should ("The two fork tests") |
| 13 mutants of `readApprovals` and `foreignApprovals`, on a copy | 9 killed, 4 survive, of which 1 equivalent (Q-1, Q-3) |
| Read on 1155 at blocks 13,197,193 and 13,197,305 | No `ApprovalTypeUpdated` names the Safe as receiver or as sender (`eth_getLogs` from block 0; the topic alone returns 1,509 logs). `readApprovals` answers `[]` in 786 ms |
| Read on 13579 at block 10,591,408 | `readApprovals` for the admin `0x0478…0F74`: its voting account `0xb638…3f96`, "deposit". The manifest's enforcer reverts on `SUBDOMAIN_OF_ID()`, as the section above says |

### The deploy script (P-1)

`_checkDistinctTermIds` (`:335-359`) fills two fixed arrays of seven, the variables' names and the
ids, in the order of `Config` and of `run`'s reads of the environment, and compares each pair once,
`j` from `i + 1`: 21 comparisons, no state, no call. It is called at `:209`, after the pins of
1155 and before the first read of the vault. I checked the three orders against one another by
hand: the names, the ids and the `vm.envBytes32` calls of `run` name the same setting at each
place.

**What 1155 deploys.** Nothing under `contracts/src` changed, nor the compiler's settings, the
lock file or the remappings, and the build's hashes are those of the pass of `8d9b2bcd`. On 1155
`_checkMainnetSettings` runs first and passes only for the seven pinned ids, which differ, so the
new check can never revert there: the mutant that runs it on other chains only (D18) passes every
test, which is that fact seen from the tests. The three transactions and their arguments are
unchanged, and the launch suite passes as before, 42 and 2 skipped. v3 is not deployed on 1155 to
this branch's knowledge, so there is no deployed code to compare: `0x22AD…dDC6` is the v2 proxy
(it reverts on `IS_DOMAIN_OF_ID()`).

**Mutants,** one change each, against `test/DeployQuestVoteEnforcer.t.sol` (21 tests):

| Mutants | What they change | Killed by |
| --- | --- | --- |
| D1 | The call dropped | The fuzz test and `test_RevertWhen_BestOfAndSubdomainOfAreOneTerm` |
| D2, D8 | `j` starts at `i`; `!=` for `==` | Those two, and the two tests that reach the vault's missing code |
| D3 to D6 | `j` from `i + 2`; `ENDS_ON` never second; the DAO never first; neighbours only | The fuzz test; D3 also the `best of` test |
| D7 | The names compared, not the ids | Both |
| D9 to D11 | The two names swapped in the error; the first name twice; a zero id in the error | Both |
| D12 to D15 | Two names swapped in the array; two ids swapped; an id left out; an id replaced | The fuzz test; D15 also the `best of` test |
| D16 | The check before the pins | `test_RevertWhen_TwoTermIdsAreTheSameOnMainnet_NamesThePin` and three tests of the pins |
| D17 | The check after the vault's code check | Both |
| D19 | The check on 1155 only | Both |
| S01 to S56 | One of the 21 pairs skipped, a mutant for each pair | The fuzz test, 21 of 21; S23 also the `best of` test |
| D18, D20 | The check off 1155 only; the outer loop one short | Not killed: both equivalent, the first by the pins, the second since the last id has no later one |

The fuzz test draws its pair at random, with no seed in `foundry.toml`. Each of the 21 pairs was
drawn in every run I made, twice for each single-pair mutant. A loop over the 21 pairs would make
that certain; I do not count it as a finding.

**The two fork tests** whose inputs changed still prove what their names say:

| Mutant, on the copy, the fork suite of 13579 | Result |
| --- | --- |
| F1: no `isAtom` check of `is domain of`. F2: any created term passes there | 20 pass, `test_RevertWhen_IsDomainOfIsNotAnAtom` fails: the call did not revert |
| F3: any created term passes as the DAO | 19 pass, `test_RevertWhen_DaoIsAnAtom` and `test_RevertWhen_DaoIsACounterTriple` fail |
| F4: a created atom passes as the DAO | 20 pass, `test_RevertWhen_DaoIsAnAtom` fails |
| F5: `_checkDistinctTermIds` not called | 20 pass, `test_RevertWhen_ASettingCarriesAnothersTermId` fails with `NotAnAtom` for `SameTermId` |
| F6: the two tests with their inputs of `ddd21f54` | 19 pass, the two fail with `SameTermId`: the section above counts 18 and 2, before the third test |
| F7: F5 and F6 together, the script and the two tests of `ddd21f54` | 20 pass, the new test alone fails |

Each test asserts that its term is created, so neither passes on an id nobody created. One nuance:
`is domain of` is now tested with a counter-triple where it was with a positive triple. Both are
created terms that are not atoms, the six atom checks are the same `isAtom` call, and
`test_RevertWhen_StartsOnIsATriple` keeps a positive triple.

The rules of `solidity.md`: the error has its NatSpec and its place among the errors, the function
is private and pure among the private ones, the loop is bounded by 7, each revert has a test that
gives `vm.expectRevert` the whole revert data.

### The Safe's approvals (P-2)

**The vault's approval is three bits, not four names.** On a fork of 1155 at block 13,197,671,
with the Safe impersonated, `approve(X, t)` passes for `t` from 0 to 7 and reverts from 8, and the
event carries `t` as given. The vault of 13579 answers `eth_call` the same way for the types I
tried there: 3, 4, 5 and 7 pass, 8 reverts. With each type in force, X tried a deposit for the Safe
on `(Quest #2, is subdomain of, Intuition.box Quest)` (`0xded1…a263`) and a redemption of the
Safe's shares there. The script's column is a run of the script with that type in force, for 1 to
3 on the fork of the cases below:

| Type | X deposits for the Safe | X redeems the Safe's shares | `readApprovals` names it | The script |
| --- | --- | --- | --- | --- |
| 0 | Refused, `MultiVault_SenderNotApproved` | Refused, `MultiVault_RedeemerNotApproved` | "none" | Goes on, with the line "took it back" once X was named |
| 1 | Passes | Refused | "deposit" | Stops |
| 2 | Refused | Passes | "redemption" | Stops |
| 3 | Passes | Passes | "both" | Stops |
| 4 | Refused | Refused | "none" | Goes on, "took it back" |
| 5 | **Passes** | Refused | "none" | **Goes on, "took it back"** |
| 6 | Refused | **Passes** | "none" | **Goes on, "took it back"** |
| 7 | **Passes** | **Passes** | "none" | **Goes on, "took it back"** |

`approvalNamed` (`voting-account.ts:229-230`) reads `APPROVAL_NAMES[type] ?? "none"` over four
names (`:42`). I do not know what the third bit allows: I did not read the vault's source, and
type 4 alone allowed neither of the two calls I tried. This is Q-1.

**The cases the brief asks about,** on a fork of 1155 at block 13,197,129:

- **Types 1, 2 and 3** of a third account stop the script, with the message of `b6822ef3`. With no
  approval, X's deposit for the Safe reverts `MultiVault_SenderNotApproved`.
- **The voting account.** `votingAccountOf(Safe)` is `0xc1D2…b340`, which holds no code. Approved
  for deposits, the script goes on and prints nothing about it; for redemptions or both, it stops.
- **The order of the logs.** Six approvals of two accounts in one block, log indexes 0 to 5, the
  last of each deciding: the script reads Y "none" and Z "deposit" and stops on Z. Through a local
  proxy that reverses the node's answer, the result is the same.
- **The case of an address.** Through a proxy that lower-cases the topics, the result is the same.
  viem writes each decoded address with its checksum, and `foreignApprovals` compares with
  `isAddressEqual`.
- **A node that refuses.** A JSON-RPC error for the range, or HTTP 429: the script stops with
  "could not read the Safe's approvals on the MultiVault" after viem's four tries, exit 1, no
  batch. It fails closed.
- **A node that answers less.** An empty answer, or the answer without its last log: the script
  goes on, since nothing tells it a log is missing. Through an anvil fork the logs before the
  fork's block come from the public node, complete (1,509 against 1,509); a fork taken before an
  approval does not show it.
- **After the approval is taken back.** While approved, X deposited for the Safe on the link above:
  the Safe held 0.01975 shares of a link no signer filed. Once the Safe called `approve(X, 0)`, the
  script printed its line and built the batch, and the Safe still held the shares. That is what ADR
  0198 decides and says.

**What the check does not cover.** ADR 0198 and the section above state: the other listed admins,
a batch built by hand, what was deposited before an approval was taken back, a node that refuses
the range, and (the section only) an approval given between the read and the signature. They do
not state:

- that types 5, 6 and 7 pass (Q-1);
- that the read is a detection at the next batch and not a prevention: a session forged through an
  approval counts on chain from its deposit, whether or not the script later stops, and no tool
  lists the links and schedule triples the Safe holds for the "checks what it holds" of the stop
  message (Q-2);
- that an empty or shortened answer passes, and that with `--rpc` on a local fork the read is the
  fork's block (Q-2);
- that the read rests on the vault writing an approval only with this event: the vault is a proxy,
  and I did not read its source (Q-2).

### Threat model (security.md), for this change

- **Reentrancy:** clean. The new Solidity is pure and calls nothing.
- **Access control:** unchanged on chain. Off chain the read is the access-control check of P-2,
  and it misses three of the seven approvals an account can hold (Q-1).
- **Integer arithmetic:** clean. Two counters bounded by 7, no `unchecked`.
- **Input validation:** stricter in the deploy script. In `readApprovals` an approval type the code
  does not name, a log whose data does not decode and a log with no sender are read as no approval
  instead of being refused (Q-1).
- **Front-running / MEV:** nothing on chain. Off chain, the window between the read and the Safe's
  signature, stated above.
- **Signature replay:** not concerned.
- **Oracles:** the admins' positions stay the enforcer's only authority. The rule of ADR 0198 is
  right. The read that enforces it for the Safe is incomplete until Q-1 is fixed.
- **DoS:** 21 iterations on chain. Off chain one `eth_getLogs` from block 0, which fails closed
  when refused.
- **Upgradeability:** not concerned: no source, no storage, both baselines match.
- **Events:** not concerned: no state is written.

### The two sections above and the two ADRs, against the code

| Statement | Result |
| --- | --- |
| The enforcer's bytecode is the one the pass of `8d9b2bcd` reviewed | Confirmed by the build's hashes |
| 21 comparisons in the order of `Config`, the first equal pair named | Confirmed by the 21 single-pair mutants |
| The two fork tests take a term that is no setting; before the change 18 pass and 2 fail | Confirmed (F6, F7) |
| Every run of the two sections | Each one I made again gives the same figures. The tests "before the code" are a past run I did not make again: 8 is the number of tests the two `describe` blocks add |
| The public node of 1155 answers the logs in under a second | 786 ms |
| The four cases of the fork run, and the stop on an approval for redemptions with the new message | Confirmed |
| ADR 0198, the context: "deposit for it (type 1), redeem its shares (type 2) or both (type 3)", and `voting-account.ts:34-35` | Incomplete: the vault takes 0 to 7 (Q-1) |
| ADR 0198, the decision: the script "stops and names each account that may deposit or redeem for the Safe" | Wrong for types 5, 6 and 7 (Q-1) |
| The script's line "approved … earlier and took it back" (`:203-210`) | False when the approval in force is 4 to 7 (Q-1) |
| The section above, the oracles' row: "The rule and the read answer it for the Safe" | Overstated: the read detects, at the next batch, an approval still in force of types 1 to 3 (Q-1, Q-2) |
| `safe-schedule.ts:172-173` and ADR 0198: the voting account "deposits only where the enforcer and the manager link's caveats let a delegated vote land" | True of every key but the owner's. The wallet that owns a `HybridDeleGator` signs any user operation of it, so an admin's voting account deposits wherever the admin's own key says. That key is the admin, so the exception is sound; the sentence is wider than the fact. The Safe's own has no code, and `HybridDeleGator._isValidSignature` (`:369-373`) recovers an ECDSA signer, which a Safe is not (Q-4) |
| The plan's step 7, as corrected: the script "stops while an account other than that voting account may deposit or redeem" | Close: it also stops when the voting account itself may redeem. ADR 0198 has it right (Q-4) |
| The rule: "the Safe approves none" | The script lets the Safe approve `votingAccountOf(Safe)` for deposits and prints nothing. Harmless, by the row above (Q-4) |
| The renumbering changed 19 lines and two file names; the Solidity changed by an ADR's number in four comments | Confirmed |

### The secure workflow's steps, for this change

- **Known issues:** Slither's 47 results on the source are those of the pass of `8d9b2bcd`. Its 6
  on the deploy script are in code the range does not touch: a `bool` left at its default in
  `_sameSigners`, two return values the script has no use for, the two long functions, and the
  low-level read of the Safe's threshold, which is there on purpose.
- **Special features:** the upgradeability checks do not apply to a change with no source; the
  layout check passes. No token is held or moved.
- **Inspection:** no new contract, state variable or external function. `SameTermId` is the one
  addition to the script's ABI.
- **Properties:** "no two of the seven settings carry one id" holds for every deployment through
  `deploy`, and is not a property of `initialize` (ADR 0199 says so).
- **Manual review:** the sections above. The off-chain read is where this change is weak.

### Findings of this pass

| ID | Severity | Where | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| Q-1 | Medium | `packages/core/src/delegation/voting-account.ts:42` and `:229-230` (`APPROVAL_NAMES`, `approvalNamed`), `:261-264` (`readApprovals`); `scripts/schedule-quest-as-safe.ts:193-210`; ADR 0198 | The vault accepts `approve(X, t)` for `t` from 0 to 7. The Safe signs `approve(X, 7)` for a script wallet or a service, which asks for every permission. X deposits the vault's minimum for the Safe on `(X', is subdomain of, Intuition.box Quest)`, `(X', starts_on, t)` and `(X', ends_on, t')`: the forged session of P-2. Before the next batch the script reads type 7 as "none", prints that the Safe approved X "earlier and took it back", and builds the batch, exit 0. The same for type 5, and for type 6 with a redemption of the Safe's schedule. Run on a fork of 1155 with the vault as it is: X's deposit and redemption pass under 5, 6 and 7 as the table says, and the script goes on each time. A log whose data does not decode is read the same way (through a proxy: exit 0), and one with no decoded sender is skipped (`:261`, read and not run). The app's `readVotingAccountState` shares the table and shows such an approval as "none", then asks for `approve(account, 1)`, which replaces it: no harm there | `readApprovals` reads the type as the vault does: deposits when bit 0 is set, redemptions when bit 1 is set, and it throws on a type above 7, on a log without a sender and on data that does not decode, so the script stops. `foreignApprovals` keeps every type but 0, except the voting account at exactly 1. A test for each type from 0 to 7, the comment of `:34-35` corrected, and the decision written where ADR 0198's sentence is read |
| Q-2 | Info | ADR 0198, "Consequences"; the stop message, `schedule-quest-as-safe.ts:194-201` | Three limits are not written. The read is a detection at the next batch: a forged session counts from its deposit until someone redeems it, and nothing lists what the Safe holds on links and schedule triples. A node that answers an empty or shortened list passes (through a proxy: exit 0), and with `--rpc` on a fork the read is as old as the fork. The read rests on the vault's event, and the vault is a proxy | The limits written in the plan's step 7 or the runbook. Optional: the script requires that the same query with the topic alone returns logs, and prints the block it read at. A read of the Safe's positions on the tree's links and on schedule triples belongs with the watch R-8 asks for |
| Q-3 | Info | `packages/core/src/delegation/voting-account.test.ts:289-356` | The order of the logs is half pinned: sorting by log index alone (T6) or by block alone (T7) passes the 30 tests, and so does an unknown type read as "deposit" (T12). On the fork the real order is right. The script's stop has no test, as the section above lists | One case where the block order and the log-index order disagree, one with two logs of one block answered out of order, and the tests of Q-1 |
| Q-4 | Info | `packages/core/src/quests/safe-schedule.ts:172-173`; `spec/plan/graph-domains.md`, step 7; ADR 0198, "Context" | Three sentences wider or narrower than the code, in the table above: where a voting account deposits, when the script stops for the voting account, and the Safe's own voting account against "the Safe approves none" | The comment and the plan's sentence at the next change of either |

### What this pass did not verify

- The vault's source: the explorer answered a redirect. What the third approval bit allows, and
  that no other function writes an approval, are not known. The table of types is the vault's
  behavior on a fork at block 13,197,671.
- The deployed mode of the launch suite: v3 is not deployed, and `LAUNCH_ENFORCER` is not set.
- The script on 13579, and on an enforcer v3: no such enforcer exists on a chain. Every run of the
  script here is against the v2 proxy of 1155 on a fork.
- `--simulate` and `--out`, which the change does not touch.
- The red phase of the tests, a past run.
- The `ethskills` skill is not installed in this session; `secure-workflow-guide` and
  `guidelines-advisor` were loaded. The milestone skills were not: the pass of `8d9b2bcd` holds the
  maturity table, and no source changed since.
- The public node of 1155 answered 429 ("Bandwidth limit exceeded") to my last read-only calls,
  after both fork suites had passed with no request refused. One side question is left unread
  because of it: who the v2 proxy lists as admin beside the Safe.

### Verdict

**FAIL** for the change as a whole, on Q-1 alone.

- **The deploy script (ADR 0199): pass.** No finding. It deploys the bytecode the pass of
  `8d9b2bcd` reviewed, and that pass's verdict for the deployment on 1155 stands.
- **The scheduling script (ADR 0198): not yet.** The rule is right and the read catches types 1
  to 3 in every case I tried. It reports an account approved with 5, 6 or 7 as taken back.

Required before a pass:

1. `readApprovals` and `foreignApprovals` treat every approval type the vault accepts, and stop on
   one they cannot read, with a test for each type from 0 to 7 (Q-1).
2. ADR 0198's sentence on the three types is corrected by the decision's own record, since an
   accepted ADR is not edited.

Until then the runbook's line holds by hand: before a scheduling batch, the Safe's
`ApprovalTypeUpdated` logs are read and any type but 0 stops the batch. On 1155 at block
13,197,193 there is none.

### Open

- [ ] Q-1: the eight approval types in `readApprovals`, `foreignApprovals` and their tests, then a
      reviewer pass of that change.
- [ ] Q-2: the three limits written; the optional control of the node's answer.
- [ ] Q-3: the two cases of the logs' order.
- [ ] Q-4: the three sentences.
- [ ] The open items of the two sections above stand.

## After the reviewer's pass of `b6822ef3`: every approval type but 0 stops the scheduling script (2026-12-30, spec ADR 0201)

**Commit:** on `feat/graph-domains` after `497672fd` (pull request #110)
**Author:** Claude
**Scope:** in `packages/core`, `readApprovals`, `VaultApproval` and `approvalLabel`
(`src/delegation/voting-account.ts`), `foreignApprovals` (`src/quests/safe-schedule.ts`), the
stop of `scripts/schedule-quest-as-safe.ts`, and their tests; one sentence of the plan's launch.
No Solidity changes.

### What is done with the four findings

| ID | What is done |
| --- | --- |
| Q-1 | Fixed here (ADR 0201). `readApprovals` keeps the type as the vault recorded it, a number, and `foreignApprovals` keeps every account whose type in force is not 0, except the voting account at exactly 1. A log that does not decode is refused with an error. Reproduced before the fix on a fork of 1155: `approve(X, 4)`, `(X, 5)` and `(X, 7)` pass on the vault, `(X, 8)` reverts, and the script printed X as taken back and built its batch |
| Q-2 | Written, in ADR 0201's consequences: the read finds an approval at the next batch and prevents nothing; it trusts the node it asks, so an empty or shortened answer passes; it rests on the vault's event, and the vault is a proxy. Nothing in the code answers them |
| Q-3 | Fixed by two tests: one takes the later block over the higher log index, one the higher log index within a block, each with the node's answer in the other order. A sort by log index alone fails the first, a sort by block alone the second |
| Q-4 | The comment of `foreignApprovals` says a delegate's vote lands only on an entry's claim and that the account's only other key is the admin's own. The plan's step 7 says the script stops while the Safe approves an account with any type but 0, other than its voting account for deposits only. That the script lets the Safe approve the address `votingAccountOf` gives it, for deposits, stays as ADR 0198 decides it |

The app's reading of a voting account's own approval is not changed: a type above 3 still reads
as "none" there, and the app then asks for `approve(account, 1)`, which replaces it.

### Runs

| Check | Result |
| --- | --- |
| The new tests before the code | 23 of 52 fail: every type from 0 to 7, the two orders, the log that does not decode, the label |
| The two vitest files | 52 pass |
| `bun run lint`, `format:check`, `typecheck`, `test`, `build` | Each exits 0: `packages/core` 1,242 pass and 67 skipped, `apps/web` 1,297 pass |
| `forge test`, no RPC | 13 suites: 362 pass, 0 fail, 6 skipped (the fork suites) |
| `schedule-quest-as-safe.ts` on an anvil fork of 1155 at block 13,198,016, the Safe impersonated, a third account | Stops for each type from 1 to 7, naming it "deposit", "redemption", "both", "type 4" to "type 7"; goes on with its printed line at type 0 |
| The same, the address `votingAccountOf` gives the Safe | Goes on at type 1; stops at types 5 and 3; goes on at type 0 |

### Open

- [ ] A `contract-reviewer` read of this fix of Q-1.
- [ ] What the third bit of an approval type allows: the vault's source was not read.
- [ ] A tool that lists what the Safe holds on links and schedule triples (Q-2).

## Reviewer pass of the fix of Q-1 (2026-12-30, commit `e56f8b25`, spec ADR 0201)

**Reviewed:** 2026-12-30, every run below on that day
**Commit:** `e56f8b25` on `feat/graph-domains` (pull request #110), the range `497672fd..e56f8b25`;
this section is uncommitted
**Reviewer:** the `contract-reviewer` agent, the session that wrote the pass of `b6822ef3`
**Scope:** `readApprovals`, `VaultApproval` and `approvalLabel`, `foreignApprovals`, the stop of
`scripts/schedule-quest-as-safe.ts`, their tests, ADR 0201, the plan's step 7 and the section
above. No Solidity changed, so forge and the fork suites did not run again. The script ran on an
anvil fork of 1155 at block 13,198,177 I started and stopped, the Safe impersonated, against the v2
proxy. The mutants ran on a copy outside the worktree. No transaction went to a chain, and no
source, script, test, ADR or plan was edited

Q-1 is closed. On the vault as it is, every type from 1 to 7 of a third account stops the script,
and so does every type from 2 to 7 of the address `votingAccountOf` gives the Safe. I found no
answer of the real vault that still reads an approval in force as none. What still passes needs a
node that answers what the vault never emitted (R-1, info), which ADR 0201 covers in kind.

### Runs

| Check | Result |
| --- | --- |
| The two vitest files | 52 pass. With the two source files of `497672fd` on the copy: 23 fail, 29 pass, as the section above says |
| `bun run typecheck`, `lint`, `format:check` | Each exits 0 |
| `bun run --cwd packages/core test` | 1,242 pass, 67 skipped, exit 0 |
| 21 mutants of `readApprovals`, `approvalLabel` and `foreignApprovals`, on a copy | 20 killed, 1 survives: the senders keyed by their text and not lower-cased, equivalent in practice since viem writes every decoded address with its checksum |
| The script on the fork, a third account X | Stops at types 1 to 7, naming X "deposit", "redemption", "both", "type 4" to "type 7"; goes on at type 0 with its line. The vault's answers under each type are those of my table above |
| The same, `votingAccountOf(Safe)` (`0xc1D2…b340`) | Goes on at type 1 and prints nothing about it; stops at types 2 to 7; goes on at type 0 with its line |
| Two accounts in one block, five blocks | In force after each block: Y 0 and Z 4, Y 6 and Z 0, Y 7 and Z 5, Z 5 with a later log of Y, Z 0 then Z 5. The script stops each time and names exactly the accounts in force with their types |
| Through a local proxy, Z at type 5 in force | The node's answer reversed, or its topics lower-cased: stops on Z. The last log's data empty or one byte: "The approval log 1 of block 13198206 could not be read", exit 1. Its type 255 or 256: stops, "type 255", "type 256". A range error or HTTP 429: stops. An empty list, or the list without its last log: goes on, as ADR 0201 says |

### The four findings

| ID | Status | Evidence |
| --- | --- | --- |
| Q-1 | Closed | The replay above. The type is kept as a number (`voting-account.ts:275-279`), `foreignApprovals` keeps every type but 0 except the voting account at exactly 1 (`safe-schedule.ts:179-191`), and five mutants that bring back a reading by names or by bits each fail a test (T12, T16 to T19) |
| Q-2 | Closed as written | ADR 0201's consequences state the limits I listed: a detection and no prevention, no tool for what the Safe holds, a node that answers less, a fork's age, the vault's event behind a proxy, and the window before the signature. Nothing in the code answers them, as the section above says |
| Q-3 | Closed | A sort by log index alone fails "takes the later block over the higher log index", a sort by block alone fails "takes the higher log index within one block" (T6, T7). The script's stop still has no test of its own |
| Q-4 | Closed | The comment of `foreignApprovals` (`safe-schedule.ts:175-177`) and the plan's step 7 are true of the code, and so is the comment at `voting-account.ts:34-38`: `buildApproveCall` takes 0 or 1. The Safe's own voting account at type 1 still passes without a line, as ADR 0198 decides |

**The app's own reading is unchanged.** `readVotingAccountState`, `setupStep`, `approvalNamed`,
`APPROVAL_NAMES` and the `Approval` type are not in the diff, their tests are not changed and pass,
and only the script and `safe-schedule.ts` use the three exports that changed.

### One finding of this pass

| ID | Severity | Where | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| R-1 | Info | `packages/core/src/delegation/voting-account.ts:261-281` (`readApprovals`) and `:226` (`inChainOrder`); ADR 0201, "`readApprovals` refuses a log it cannot decode" | The sentence is true of a log's data and not of its topics. Through a proxy, with Z at type 5 in force: the last log returned without its sender topic, or without its receiver topic, is dropped by viem's own `args` filter in `getLogs` before `readApprovals` sees it, and the script prints Z as taken back, exit 0. So the `sender === undefined` branch is reached by the unit test's mock only. The same result with 64 bytes of data, read by their first word, and with every log index null, which loses the order inside a block (`?? 0`). None can come from the vault: each needs a node that answers a log the vault never emitted, the case of ADR 0201's "the read trusts the node it asks" | None required. If wanted: the logs fetched without `args`, each decoded with `strict: true` and refused on an error or on a null block or log index |

Nothing else in ADR 0201 or in the section above is wrong against the code. Its fork block
(13,198,016) is not mine, and my replay gives the same answers.

### What this pass did not verify

- `bun run test` for `apps/web`, `bun run build` and `forge test`, which the section above lists:
  not asked for and not run again.
- What the third approval bit allows, and the vault's source.
- That 0200 is taken on another branch, as the index says.
- The script against an enforcer v3: none is deployed.

### Verdict

**PASS** for the range `ddd21f54..e56f8b25` as a whole. No critical, high, medium or low finding
is open in it. The deploy script's half passed on `b6822ef3` and no Solidity changed since. The
scheduling script now stops on every approval in force the vault can record.

### Open

- [ ] R-1: optional, a strict decoding of each log.
- [ ] The script's stop has no test of its own.
- [ ] The open items of the section above stand.

## A vote's gas in the launch's fork suite: the grid of ADR 0190, and each vote cast as the app sends it (2026-12-29, spec ADR 0190)

**Commit:** on `feat/vote-args-path` after `a8fc71de` (pull request #111)
**Author:** Claude
**Scope:** `test/fork/MainnetLaunch.fork.t.sol` and `test/fork/DelegationFork.sol`. No source,
script or deploy path changes: the bytecode is the one the pass of `36d0f751` reviewed. The section
also covers the gas tests `a5191172` added to the same suite with the app's new call gas, which had
no section here.

### What is done with N-2

| The pass asks | What is done |
| --- | --- |
| Cast `depositBatch` | Every voice of the eleven gas tests is one `depositBatch`, in the two older tests too |
| Cast each vote once at the app's limits | Each vote that fits is searched, then cast as the app sends it. Every owner then holds shares on every entry. Every leaf is checked as used, but in the three single votes of each of the two older tests, which check the shares only |
| Add a case that calls `handleOps` with the gas the app sends | Every cast is one: the operation the app builds, in a `handleOps` given the gas the app gives its transaction and no more. Two new tests put eight owners' voices in one user operation, the number N-1 names, delegated then relayed, on a quest and on the deepest path. A third puts three of the largest voices in one |
| Say which state is measured | "The state measured", below |
| Change the constants in the commit that changes the app's | `a5191172` changed the app's call gas and the suite's copy of it together. The suite's copy of the transaction's sum is new here; the app's sum is `a1b84111`'s and does not change |

### The eleven tests

They sit under "A vote's gas on a quest and on the deepest path". For each of its votes, a test:

1. searches the least call gas limit under which the user operation casts the vote, and asserts
   that the app gives at least that (`buildVotesCall` in `vote.ts`);
2. builds the operation as the app does, and searches the least gas of a `handleOps` transaction
   that casts it;
3. sends that transaction with the gas the app gives it (`buildHandleOpsCall` in
   `user-operation.ts`), and asserts that it lands, that the operation succeeds and that the stakes
   are placed.

The last two tests of the table do otherwise, as their rows say.

| Test | Votes | From |
| --- | --- | --- |
| `test_Launch_AVoteOnAQuestFitsTheGasTheAppGivesIt` | The own vote, a delegated vote, a relayed vote and two relayed voices, on quest 1 | `2005c120`. `depositBatch` and steps 2 and 3 are new |
| `test_Launch_AVoteOnTheDeepestPathFitsTheGasTheAppGivesIt` | The same four, eight hops below the DAO | `2005c120`. The same are new |
| `test_Launch_ALongerChainFitsTheGasTheAppGivesIt` | One voice of 3, 4, 6 and 8 links on one entry, and of 8 links AGAINST | `a5191172`. Steps 2 and 3 are new: its cast gave `handleOps` no gas of its own |
| `test_Launch_AVoiceOnMoreEntriesFitsTheGasTheAppGivesIt` | One voice of 3 links on 7, 10 and 32 entries, on 32 AGAINST, and of 8 links on 32 | `a5191172`. The same are new |
| `test_Launch_TwoLargerVoicesInOneOperationFitTheGasTheAppGivesThem` | Two voices of 6 links on 10 entries, and of 8 links on 32 | `a5191172`. The same are new |
| `test_Launch_ThreeOfTheLargestVoicesInOneOperationFitTheGasTheAppGivesThem` | Three voices of 8 links on 32 entries | New |
| `test_Launch_TheVaultsFirstDepositOfAnEpochFitsTheGasTheAppGivesIt` | One voice of 3 links on 1 entry, and of 8 links on 32, each the vault's first deposit of an epoch, from a wallet that deposited 60 days before | New |
| `test_Launch_SeveralOwnersVoicesInOneOperationAreCastAsTheAppSendsThem` | Eight owners' voices on quest 1, delegated (2 links), then relayed (3 links) | New |
| `test_Launch_SeveralOwnersVoicesOnTheDeepestPathAreCastAsTheAppSendsThem` | The same, eight hops below the DAO | New |
| `test_Launch_TheLargestVoiceAgainstIsNotCastUnderTheGasTheAppGivesIt` | One voice of 8 links on 32 entries, all AGAINST. It asserts that the vote needs more call gas than the app gives, sends it as the app would, and asserts that the transaction lands, that the operation fails, that no entry gets a stake and that the leaf stays unused | `a5191172`. The send through a `handleOps` of the app's gas is new |
| `test_Launch_AVoteThatPassesTheAppsRunUnderItsLimitIsCast` | The own vote on 1 entry and one voice of 8 links on 32. It asserts that the app's run under the limit (`simulateRedemption`) needs at least the operation's call gas, and at most 10,000 more | `a5191172`. Its searches now fail when nothing fails |

### The state measured

- **The chain.** A local fork of 1155 at block 13,158,143. The suite runs at the block its RPC
  serves, or at `INTUITION_MAINNET_FORK_BLOCK`. The enforcer is the v3 the deploy script deploys on
  the fork, behind its proxy. The graph is 1155's, with the three links of the tree backed as the
  Safe's batch backs them.
- **The sessions.** Quest 1, two hops below the DAO, unless a row says "8 hops": a session the test
  files eight hops below the DAO, the deepest path the enforcer takes.
- **The wallets and the entries.** Wallets that never deposited, and entries the test creates and
  nobody staked on: each stake is the first on its entry, the costlier one. One test takes the
  costliest state of the vault's bookkeeping instead ("The vault's bookkeeping by epoch", below).
- **The votes.** One `depositBatch` a voice, FOR unless a row says AGAINST. No link carries a
  snapshot root: the app signs none (ADR 0159).
- **The transactions.** Each test runs in isolate mode, where every call the test makes is a
  transaction of its own: the first read of an account or of a slot costs what it costs on chain,
  and a transaction pays for its data. Forge adds a transaction's 21,000 to the gas a call is
  given, so a transaction of gas T is a call given T less 21,000. Each test checks first that a
  call gets its gas less its data's (`_assertACallGetsItsGasLessItsDatas`).
- **The searches.** A search halves the distance between a gas that fails and one that passes until
  it is under 1,000, so a figure is at most 1,000 above the true least. A search in which nothing
  fails measured nothing, and fails the test. Each probe runs on a copy of the fork and gives back
  the memory it used (`givesItsMemoryBack`): a test's memory otherwise grows with every probe and
  its cost with the square of it, and forge gives a test 1,073,741,824 gas. The heaviest of the
  eleven uses 507,341,538.
- **Not counted.** The gas of posting a transaction's data to the parent chain, which forge and
  anvil do not charge ("The gas of posting the data", below).

### Measures

"To spare" is the gas the app sends less the least gas of the transaction. "Posting the data" is
read on 1155 and is no part of the other columns (below).

| Vote | Least call gas | The app gives | Least gas of the transaction | The app sends | To spare | Posting the data |
| --- | --- | --- | --- | --- | --- | --- |
| The own vote, 1 link | 497,069 | 1,500,000 | 1,652,604 | 2,115,225 | 462,621 | 9,799 |
| A delegated vote, 2 links | 753,906 | 1,500,000 | 1,667,354 | 2,127,733 | 460,379 | 11,617 |
| A relayed vote, 3 links | 947,265 | 1,500,000 | 1,681,935 | 2,140,217 | 458,282 | 13,019 |
| Two relayed voices, 3 links each | 1,689,453 | 2,500,000 | 2,769,244 | 3,217,987 | 448,743 | 16,767 |
| 8 hops: the own vote | 611,328 | 1,500,000 | 1,658,149 | 2,120,481 | 462,332 | 11,461 |
| 8 hops: a delegated vote | 932,616 | 1,500,000 | 1,678,885 | 2,138,257 | 459,372 | 13,331 |
| 8 hops: a relayed vote | 1,190,429 | 1,500,000 | 1,699,217 | 2,155,949 | 456,732 | 14,950 |
| 8 hops: two relayed voices | 2,125,976 | 2,500,000 | 2,803,746 | 3,249,487 | 445,741 | 18,724 |
| 1 voice, 3 links, 1 entry | 947,265 | 1,500,000 | 1,681,932 | 2,140,205 | 458,273 | 13,028 |
| 1 voice, 4 links, 1 entry | 1,140,625 | 1,700,000 | 1,903,390 | 2,359,089 | 455,699 | 14,733 |
| 1 voice, 6 links, 1 entry | 1,527,343 | 2,100,000 | 2,345,684 | 2,796,904 | 451,220 | 17,832 |
| 1 voice, 8 links, 1 entry | 1,914,062 | 2,500,000 | 2,788,434 | 3,234,719 | 446,285 | 20,663 |
| 1 voice, 8 links, 1 entry, AGAINST | 1,926,757 | 2,500,000 | 2,788,434 | 3,234,719 | 446,285 | 20,689 |
| 1 voice, 3 links, 7 entries | 1,579,101 | 2,160,000 | 2,379,940 | 2,836,336 | 456,396 | 16,620 |
| 1 voice, 3 links, 10 entries | 1,894,531 | 2,490,000 | 2,729,358 | 3,184,347 | 454,989 | 18,525 |
| 1 voice, 3 links, 32 entries | 4,273,437 | 4,910,000 | 5,288,602 | 5,736,631 | 448,029 | 30,670 |
| 1 voice, 3 links, 32 entries, AGAINST | 4,415,038 | 4,910,000 | 5,288,635 | 5,736,703 | 448,068 | 30,592 |
| 1 voice, 8 links, 32 entries | 5,646,484 | 5,910,000 | 6,483,282 | 6,910,073 | 426,791 | 38,254 |
| 2 voices, 6 links, 10 entries | 4,650,390 | 5,680,000 | 6,223,055 | 6,647,113 | 424,058 | 29,631 |
| 2 voices, 8 links, 32 entries | 10,274,413 | 11,320,000 | 12,381,389 | 12,757,650 | 376,261 | 47,811 |
| 3 voices, 8 links, 32 entries | 14,911,132 | 16,730,000 | 18,290,316 | 18,605,311 | 314,995 | 55,758 |
| 8 owners' voices, delegated, 2 links | 4,693,359 | 8,500,000 | 9,177,234 | 9,584,423 | 407,189 | 29,770 |
| 8 owners' voices, relayed, 3 links | 6,155,273 | 8,500,000 | 9,302,758 | 9,684,475 | 381,717 | 37,976 |
| 8 hops: 8 owners' voices, delegated | 5,776,366 | 8,500,000 | 9,273,115 | 9,668,519 | 395,404 | 31,536 |
| 8 hops: 8 owners' voices, relayed | 7,756,835 | 8,500,000 | 9,448,976 | 9,810,523 | 361,547 | 39,578 |
| The vault's first deposit of an epoch: 3 links, 1 entry | 1,019,531 | 1,500,000 | 1,681,932 | 2,140,205 | 458,273 | 13,019 |
| The vault's first deposit of an epoch: 8 links, 32 entries | 5,718,750 | 5,910,000 | 6,483,275 | 6,910,061 | 426,786 | 38,236 |

- **The call.** Every row fits what the app gives. The nearest is the largest voice as the vault's
  first deposit of an epoch, which keeps 191,250; on the deepest path it is the relayed vote, which
  keeps 309,571.
- **The transaction.** Every row is cast under what the app sends. The nearest is three of the
  largest voices, with 314,995 to spare. The three figures for eight owners' voices that the pass
  also measured are within 686 of its own (9,177,177, 9,302,559 and 9,448,290), where the app's sum
  before `a1b84111` sent 9,010,000.
- **The least gas of a transaction follows its operation's limits, not what the call uses.** The
  EntryPoint refuses to start a call it cannot give its whole limit, so a vote AGAINST or in the
  vault's costliest state needs the same transaction as the same vote without.
- **One voice does not fit, as ADR 0190 says:** 8 links on 32 entries, all AGAINST, needs 6,027,343
  where the app gives 5,910,000. Sent as the app would send it, the transaction lands and the
  EntryPoint reports the operation as failed: no entry gets a stake, and the delegation stays
  unused. The app runs a vote under its limit first and sends nothing when that run fails.
- **The app's run needs a little more than the operation:** 500,976 for 497,069 on the own vote,
  and 5,650,390 for 5,646,484 on the largest voice. A vote that passes the run is cast.

### The vault's bookkeeping by epoch

The pass found that the vault's state moves a vote's gas most. The vault keeps its books by epoch:
30 at the fork's block. A relayed voice of 3 links on 1 entry needs 947,265 from a wallet that
never deposited, in an epoch others opened. It needs 1,019,531, so 72,266 more, when it is the
vault's first deposit of an epoch and comes from a wallet that deposited in an earlier one. The
test makes that state: the owner votes, the Safe schedules quest 1 again 60 days later, the entries
are created, and only then do the 60 days pass, so that the measured voice is the first deposit
after them.

Two probes on a copy, not kept, split the 72,266: 64,453 for a wallet that never deposited making
the vault's first deposit of an epoch, and 8,789 for a wallet that deposited 60 days earlier in an
epoch others opened. The first is paid once an epoch, by whoever deposits first on any term: in the
second probe the Safe's schedule and the creation of the entries had opened the epoch, and the
voice paid the 8,789 only.

### The gas of posting the data

By Nitro's design 1155 takes the gas of posting a transaction's data to the parent chain out of
the transaction's gas limit, and forge and anvil do not. The app's sum does not count it (ADR
0190), so each "to spare" above has to cover it.

`NodeInterface.gasEstimateL1Component` on 1155, at block 13,161,342 on 2026-12-29, was asked for
the calldata of each transaction of the table, printed by the suite on a copy. It answers 9,799
for the own vote on a quest and 55,758 for three of the largest voices, at a base fee of 10,000,000
wei. Each transaction has at least 5.6 times that to spare, three of the largest voices being the
nearest (314,995 for 55,758), and the own vote has 47 times. These are read-only calls and no
transaction was sent on 1155: as in the pass, nothing here checks on a live chain that the node
charges the part it estimates.

### What the cases pin

Ten mutants of the suite's own sums and plumbing, each on a copy, against the eleven tests:

| Mutant | Tests that fail |
| --- | --- |
| The transaction's gas without its data's gas | 3: eight relayed voices on the deepest path, two of the largest voices, three of the largest. Each on "handleOps reverts under the gas the app sends" |
| The call's limit in place of `callReserve` | 1: three of the largest voices |
| Both, the app's sum before `a1b84111` | 7 |
| A verification limit of 100,000 in place of 300,000 | 3, the same as the first row, each with `FailedOp(0, "AA26 over verificationGasLimit")` |
| `callReserve` without the EntryPoint's 10,000 | None |
| The sum without `HANDLE_OPS_OVERHEAD`, 150,000 | None |
| The sum without `HANDLE_OPS_OVERHEAD` and the pre-verification gas, 210,000 together | None |
| One test without its isolate line | That test, on "a call is not given its gas less its data's" |
| `handleOps` given no gas of its own | 9, on "the transaction casts the vote whatever its gas" |
| A search that ignores the call's limit | 11, on "the vote passes whatever its gas" |

- **Pinned:** the data's gas and the 64ths held back from the call's limit, the two terms
  `a1b84111` added, and the verification limit. Three of the largest voices alone pin
  `callReserve`. A further probe puts the verification of that operation between 130,000 and
  150,000 gas, of the 300,000 the app gives.
- **Not pinned:** the 150,000, the 60,000 and the 10,000. The nearest transaction has 314,995 to
  spare, more than the three add up to, so no case of the suite tells whether they are needed.
- **The suite's sums are copies kept by hand.** A change of `vote.ts` or of `user-operation.ts`
  alone fails nothing here, as the pass says of the three older constants. Checked once, and not
  kept as a test: for the calldata of each of the 27 transactions of the table, `intrinsicGas`,
  `callReserve` and the three constants of `user-operation.ts` give the gas the suite sends.

### `DelegationFork.sol`

`_opUnder` is split in two, so that a test can send a signed operation under a gas of its own:
`_signedOp` builds and signs the one operation, and `_opOutcome` reads what the EntryPoint logged
for it. `_opUnder` calls them around the `handleOps` it sent before, and the pre-verification gas
of every operation, 60,000, is now a named constant. The other suites send what they sent, and pass
with the counts of the pass.

### Runs

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | No warning |
| `forge test`, on local forks of 1155 at block 13,158,143 and of 13579 at block 10,554,497 | 13 suites: 531 pass, 0 fail, 3 skipped. The fork suites: `MainnetLaunch` 51 and 2 skipped, `DelegationManager` 38 and 1 skipped, `QuestVoteEnforcer` 51, `DeployQuestVoteEnforcer` 20, `MultiVault` 8, `RaiseUpgradeDelay` 4 |
| The three skips | `test_Fork_OpenFinding_L3_NoDelegatedVoteBetweenTwoSchedulesOfOneAdmin` (the open finding L-3), `test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins` (`LAUNCH_ENFORCER` is not set: v3 is not deployed) and `test_RevertWhen_TheGraphIsNotCreatedYet` (the graph exists at the fork's block) |
| The eleven gas tests alone, on the final files | 11 pass, with the figures of the full run |
| `forge coverage --no-match-path 'test/fork/*' --report summary` | 359 pass. `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46. The gas tests skip themselves in a coverage build |
| Ten mutants, on a copy | The table above |
| The app's sum against the suite's, 27 transactions | Equal for each |
| `forge fmt --check`, on copies of the two files | No line this commit adds would change. Two older lines of `MainnetLaunch.fork.t.sol` would |
| `bun run typecheck`, `lint`, `format:check`, `test`, `build` | Each exits 0: `packages/core` 1,246 pass and 67 skipped, `apps/web` 1,299 pass |

Slither and the storage layout check did not run again: no source changes.

### Open

- [ ] A `contract-reviewer` pass of these tests and of the test of `c39a1e64`.
- [ ] The 150,000, the 60,000 and the 10,000 of the transaction's sum are pinned by no case.
- [ ] The app's sum does not count the gas of posting the data on 1155. ADR 0190 leaves it
      undecided, and the nearest transaction of the suite has 5.6 times that gas to spare today.
- [ ] One voice does not fit the call gas of ADR 0190: 8 links on 27 entries or more, all AGAINST.
      The app refuses it before it sends anything.
- [ ] On the deepest path the suite measures chains of up to three links: the app votes on quests
      only (ADR 0190).
- [ ] N-5, at the next change of the source, and N-6, on pull request #112.
- [ ] Before the Safe signs, the conditions of the passes above stand.

## Reviewer pass of the gas tests of the launch's fork suite (2026-12-30, commit `d7ce6c68`, spec ADR 0190)

**Reviewed:** 2026-12-30. The runs in the worktree, the mutants and most probes are of 2026-12-29.
Run on 2026-12-30, on a copy or read-only: six probes (the epoch opened on another term, the links
on the DAO and on one quest, an expiry with the voice AGAINST on 20, 21 and 22 entries) and the
second check of an `eth_call`'s gas on 1155's public node
**Commit:** `d7ce6c68` on `feat/vote-args-path` (pull request #111); this section is uncommitted.
When it was appended the branch was at `41bae52b`, four commits later, none of which changes
`contracts/`
**Author of the range:** Claude, as the section "A vote's gas in the launch's fork suite" says; the
commits are Wieedze's, and `a5191172` and `35685cd4` are co-written with chenyiheng162-byte
**Reviewer:** the `contract-reviewer` agent
**Scope:** the `contracts/` changes of pull request #111 alone, read whole, which is
`git diff 7fdf7758..d7ce6c68 -- contracts/`: `test/fork/MainnetLaunch.fork.t.sol` (the
`contracts/` part of `a5191172`, and `35685cd4`), `test/fork/DelegationFork.sol` (`35685cd4`), the
section "A vote's gas in the launch's fork suite: the grid of ADR 0190, and each vote cast as the
app sends it", and one paragraph and one row of `CONTRIBUTORS.md` (`d7ce6c68`). "The author's
section" below is that section. No file under `contracts/src` or `contracts/script` differs from
`36d0f751`'s: the bytecode is the one that pass reviewed. Read through git, for what the suite
copies: ADR 0190, and `vote.ts`, `user-operation.ts`, `redemption.ts`, `delegations.ts`,
`chain-verification.ts`, `published-delegations.ts` and `follow.ts` of
`packages/core/src/delegation` at `d7ce6c68`, all unchanged at `41bae52b`. The rest of the pull
request is the app's and gets no review here. The build, the suites and the coverage ran in the
worktree; the mutants and the probes ran on copies outside it. The fork suites ran against two
local anvils the author keeps, a fork of 1155 at block 13,158,143 and one of 13579 at block
10,554,497, with `--no-storage-caching`. Read-only calls went to 1155's public node:
`NodeInterface.gasEstimateL1Component`, and `eth_call`s on an address given a code for the call
only. No transaction went anywhere, no `bun` command ran in this worktree, and its `contracts/`
has no `.env`. The lines of this file that the section cites are numbered as at `d7ce6c68`
**Toolchain:** forge and anvil 1.7.1, solc 0.8.23, node 26.7.0, viem 2.58.10

The eleven tests assert what their names and the author's section say, and I found none that
passes for another reason than the one it names. The helpers are sound. The suite's copy of the
app's sums gives, for each of the 27 transactions of the table, the gas the app's own code gives.
Every figure of the author's section that I could run reproduced: the 27 rows of "Measures" in
each of their six columns, the epoch paragraph and its two probes, the ten mutants with the tests
each fails, and the Runs table but for its last row, the app's five checks, which this pass did
not run. Three findings, none on the contract. The suite measures no link that carries an expiry,
a state the app accepts and casts, in which a link costs more than the formula adds for it (N-10,
low). The costlier state the section names is the wallet's first stake on an entry, not the
entry's first (N-11, informational). And on 1155's public node an `eth_call` is given its gas
less about ten elevenths of the posting gas the node estimates, which is what the app's run under
the limit meets there (N-12, informational). Of the five asks of N-2, the five are answered: the
fourth with the gaps N-10 and N-11, the fifth for this change only.

### Runs

```sh
git diff d7ce6c68 HEAD -- contracts/
forge build --force --deny warnings
INTUITION_MAINNET_RPC=http://127.0.0.1:8611 INTUITION_TESTNET_RPC=http://127.0.0.1:8612 \
  forge test --no-storage-caching
forge test --no-storage-caching --match-path test/fork/MainnetLaunch.fork.t.sol -vv \
  --match-test 'TheGasTheAppGives|AreCastAsTheAppSendsThem|AVoteThatPassesTheAppsRun'
forge coverage --no-match-path 'test/fork/*' --report summary
```

| Check | Result |
| --- | --- |
| `git diff d7ce6c68 HEAD -- contracts/`, and `contracts/src` and `contracts/script` against `36d0f751` | Empty for each |
| `forge build --force --deny warnings` | 124 files, no warning |
| `forge test`, on the local forks of 1155 at block 13,158,143 and of 13579 at block 10,554,497 | 13 suites: 531 pass, 0 fail, 3 skipped, with the counts by suite and the three skips the author's section gives |
| The eleven gas tests alone | 11 pass. The 27 rows of "Measures" are equal in their five gas columns, and the heaviest test uses 507,341,538 gas |
| `forge coverage` | 359 pass. `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46. Run under coverage, the eleven skip themselves |
| `NodeInterface.gasEstimateL1Component` on 1155's public node, asked at block 13,161,342 for the data of the 27 transactions | The 27 figures of the column "Posting the data" |
| The app's own text of `intrinsicGas`, `callReserve`, `buildHandleOpsCall` and of the sum of `buildVotesCall`, taken from git at `d7ce6c68` and run by node on the data of the 27 transactions the suite sends | 27 checked, 0 differ ("The app's sums") |
| The author's ten mutants, on a copy | Each fails the tests the author's table names, on the message it names |
| Twelve more mutants of the suite's copies of the app's sums, and two probes of the verification limit, on a copy | "The mutants" |
| Probes of the state measured, on a copy: the vault's epoch, the stakes an entry holds, an expiry on every link, the links' domain | "The state measured" |
| ADR 0190's four figures the suite does not keep, on a copy | Each reproduced ("The section's figures") |
| An `eth_call` on 1155's public node, to an address given for the call the code of a gauge that returns the gas left, at block 13,162,922, where the node throttled the run after two of its three cases, and at block 13,186,457 | The code sees its gas less about ten elevenths of what `gasEstimateL1Component` answers for the same call (N-12) |
| `forge fmt --check`, on copies of the two files | No line of the range would change. Two older lines of `MainnetLaunch.fork.t.sol` would (`:1101`, `:1103`) |

Not run: the app's five checks, the last row of the author's Runs table, since the author was
editing TypeScript in this worktree. Slither and the storage layout check did not run again: no
source changes, and the layout check passed on the same source in the pass of
`36d0f751..8d9b2bcd`, which the log of pull request #110's branch holds.

### The eleven tests

Each test does what its row of the author's table says. Nine of them, for each of their votes,
search the least call gas limit, assert that the app gives at least that, search the least gas of
a `handleOps` transaction that casts the app's operation, send that operation in a transaction of
the gas the app's sum gives, and assert that it lands, that the operation succeeds and that the
stakes are placed. The two others do otherwise, as their rows say.

- **Nothing passes vacuously.** A search in which no gas fails stops the test: with the limit
  ignored all eleven fail on "the vote passes whatever its gas", and with `handleOps` given no gas
  of its own the nine that send fail on "the transaction casts the vote whatever its gas". Without
  its isolate line a test fails at its first step, on "a call is not given its gas less its
  data's".
- **A cast is checked on what it leaves.** Each starts from a state in which the owner holds no
  stake on the entry, most of them on a copy of the fork: the owner's shares after it are that
  cast's. For a delegated or relayed voice the leaf is read as used, but in the three single votes
  of each of the two older tests, as the author's section says.
- **`test_Launch_TheLargestVoiceAgainstIsNotCastUnderTheGasTheAppGivesIt`** does not read why the
  operation failed. It does not need to: its search first casts the same vote under a larger
  limit, so the limit is the only difference.
- **`test_Launch_AVoteThatPassesTheAppsRunUnderItsLimitIsCast`** casts nothing. It compares two
  searched limits, the operation's and the run's, as its row says. Its name gives the consequence:
  the run needs no less than the operation, by about 3,900 here, where a search ends within 1,000,
  so a limit that passes the run passes as an operation.
- **`test_Launch_TheVaultsFirstDepositOfAnEpochFitsTheGasTheAppGivesIt`** measures the state it
  names for both its votes: every probe and the cast run on copies of the fork, so each is the
  vault's first deposit after the 60 days.

The "From" column is right: two tests are `2005c120`'s, five `a5191172`'s, and four are new in
`35685cd4`.

### The helpers

- **`_appsOperation`** builds the one operation through `_signedOp`: the delegation account as
  sender, its nonce, no init code, the redemption as its call, 300,000 and the call gas as its two
  limits, 60,000 of pre-verification gas, no fee, no paymaster, signed by the key. Its second
  result is the app's sum for that operation's `handleOps` data.
- **`_handleOpsUnder`** sends that data from the key with the transaction's gas less 21,000, which
  forge adds back in isolate mode. It tells a transaction the EntryPoint reverts from one that
  lands with a failed operation, and returns the revert data of either.
- **`_castAsTheAppSendsIt`** searches, then sends with the app's gas, and asserts both `landed`
  and `success`. The send is not on a copy: each caller makes its own.
- **`_leastTransactionGas`** halves between the call's limit alone and what the app sends, sends
  neither bound, and stops the test when no probe failed. The gas the app sends is then sent by
  the caller, so the upper bound is checked too. With `_castsUnder` asking only that the
  transaction lands, every figure is the same: on these cases the threshold is the EntryPoint's
  own refusal to start a call it cannot give its whole limit, as the author's section says.
- **`_leastGasThat`** asserts that the vote passes under its upper bound before it halves, and
  that some limit failed after. A figure is at most 1,000 above the true least.
- **`givesItsMemoryBack`** puts the free memory pointer back after the function. It is on three
  functions only, `_castsUnder`, `_passesUnder` and `_passesTheAppsRunUnder`, each of which returns
  a `bool` and keeps no reference to memory, which is the condition its comment gives.
- **`_opUnder`, split into `_signedOp` and `_opOutcome`,** sends what it sent: the same operation,
  the same prank, the same `handleOps`. `_opOutcome` reverts when the EntryPoint logged no
  `UserOperationEvent`, so a missing event cannot read as a failed operation. The other fork
  suites pass with the counts of the last pass.
- **`_assertACallGetsItsGasLessItsDatas`** is what ties the suite to isolate mode: a call given
  1,000,000 and its data's gas must reach the code with 1,000,000, to 1,000. Without isolate mode
  it reaches it with 1,020,052.

### The app's sums

| The suite | The app, at `d7ce6c68` and unchanged at `41bae52b` | Equal |
| --- | --- | --- |
| `_appCallGas`, with its five constants (`:166-170`) | The sum of `buildVotesCall` and `REDEEM_BASE_GAS`, `REDEEM_GAS_PER_CHAIN`, `REDEEM_GAS_PER_LINK`, `REDEEM_GAS_PER_ENTRY`, `LINKS_IN_CHAIN_GAS` (`vote.ts:263-279`, `:300`) | Yes, for voices of the same shape, which is all the suite sends |
| `APP_LONGEST_CHAIN` | `MAX_CHAIN_LENGTH` (`published-delegations.ts:86`) | Yes: 8, the manager link included |
| `_dataGas`, with `TRANSACTION_GAS` | `intrinsicGas` (`user-operation.ts:67`) | Yes |
| `_appCallReserve`, with `APP_INNER_GAS_OVERHEAD` | `callReserve` (`user-operation.ts:80`) | Yes, with the same rounding up |
| The sum of `_appsOperation` | The gas of `buildHandleOpsCall` (`user-operation.ts:226`), with `VERIFICATION_GAS`, `PRE_VERIFICATION_GAS` and `HANDLE_OPS_OVERHEAD` (`:59-62`) | Yes |
| `_passesTheAppsRunUnder` | `underCallGas` (`redemption.ts:121`): from the EntryPoint, on the delegation account, with the call gas and the data's intrinsic gas | Yes |

Checked by a run and not by reading alone: the app's own text of the three functions of
`user-operation.ts` and of the sum of `buildVotesCall`, cut from git at `d7ce6c68` and run by node
on the `handleOps` data the suite sends, printed by the suite on a copy. For each of the 27
transactions the suite's operation decodes to the sender, the beneficiary, the two limits, the
pre-verification gas and the empty fields the app fills, `buildHandleOpsCall` encodes it to the
same bytes, and the app's two sums give the call gas and the transaction gas of the table. That
is the author's "Checked once", done again with the app's text.

Not checked by a run: that the bytes `buildVotesCall` builds for a vote are the suite's. I compared
the two encodings by reading. And the copies stay kept by hand, as the author's section says: a
change of `vote.ts` or of `user-operation.ts` alone fails nothing in `contracts/`.

### The section's figures

- **"Measures".** My run of the eleven tests gives the 27 rows to the unit in "Least call gas",
  "The app gives", "Least gas of the transaction", "The app sends" and "To spare". The 27 figures
  of "Posting the data" are what the node answers at block 13,161,342. The bullets under the table
  hold: 191,250 and 309,571 are the nearest calls, 314,995 the nearest transaction, and the three
  figures of the last pass are within 57, 199 and 686.
- **The voice that does not fit** needs 6,027,343 for 5,910,000, lands and fails as the section
  says.
- **The run under the limit** needs 500,976 for 497,069 and 5,650,390 for 5,646,484.
- **The epoch paragraph.** The fork's epoch is 30. The two probes give the section's split: a
  wallet that never deposited, making the vault's first deposit of an epoch, needs 1,011,718, so
  64,453 more than 947,265, and a wallet that deposited 60 days earlier, in an epoch others
  opened, 956,054, so 8,789 more. The two parts add up to 73,242 where the test measures 72,266:
  one step of the search apart. The sentence "paid once an epoch, by whoever deposits first on any
  term" did not follow from those two probes alone, since the entries of the second were created
  in the new epoch. A third probe settles it: with the epoch opened by another wallet's deposit on
  another term, and the measured entries created before it, the voice needs 956,054 again, and
  5,654,296 as the largest voice.
- **ADR 0190's figures that the suite does not keep** reproduce on a copy: 8 links all AGAINST
  need 5,232,421 for 5,250,000 on 26 entries and 5,365,234 for 5,360,000 on 27; on the deepest
  path 8 links need 2,479,491 for 2,500,000 on one entry and 6,212,890 for 5,910,000 on 32.
- **The search and the test's gas.** The heaviest test uses 507,341,538 gas, as the section says.

### The mutants

The author's ten reproduce, each with the tests and the message its row gives. I removed the
isolate line from the eleven tests at once, and the eleven fail at their first step. The probe of
the verification limit reproduces too: three of the largest voices fail with
`FailedOp(0, "AA26 over verificationGasLimit")` under 130,000 and pass under 150,000.

Twelve more, on the suite's copies of the app's two sums, against the eleven tests:

| Mutant | Tests that fail |
| --- | --- |
| Nothing for a link past the third | 5 |
| Nothing for an entry past the first | 4 |
| 600,000 for a voice in place of 1,000,000 | 5 |
| No 500,000 at the base | 3 |
| 161,000 for a link past the third | 1: the largest voice as the vault's first deposit of an epoch, 5,718,750 for 5,715,000 |
| 162,000 for a link past the third | None |
| 103,000 for an entry past the first | 1: the same voice, 5,718,750 for 5,693,000 |
| 104,000 for an entry past the first | None |
| 224,000 for a link past the third | 1: the voice that must not fit fits, 6,027,343 for 6,030,000 |
| A search of the transaction's gas that asks only that it lands | None, and every figure is the same |
| The transaction's sum less 300,000 | None |
| The transaction's sum less 320,000 | 1: three of the largest voices |

- **The call gas is held from both sides.** By the runs above and the arithmetic of the two rows
  that bind, the largest voice in the vault's costliest state holds the link's term at 161,750 or
  more and the entry's at 103,831 or more, and the voice that must not fit holds the link's term
  under 223,469 and the entry's under 113,786. Without that last test nothing would hold the
  formula from above.
- **The transaction's sum is held from below only, and loosely:** the suite passes with a sum
  300,000 lower, more than the three terms the author's section gives as not pinned add up to.
  Nothing holds it from above.

### The state measured (N-10, N-11, N-12)

The author's "The state measured" is right in what it says. Four things it does not say, or says
loosely.

**The links' domain.** Every delegation and relay of the gas tests is signed on every quest, at
depth 8, which the section does not say. It does not matter: with every link on the DAO, or on
quest 1 alone at depth 0, the tests pass and no least call gas moves by more than 3,906, four
steps of the search (two probes on a copy, the second on the nine tests that vote on quest 1).

**An expiry (N-10).** No link of the suite carries one. The app builds the framework's
`TimestampEnforcer` as a second caveat when it is given an expiry, keeps it when a delegation is
signed again, and accepts one on every link below the manager link. The pages sign none today.
With an expiry on every such link, on a copy, the eleven tests pass and a link costs more:

| Vote, an expiry on every link below the manager link | Least call gas | Without the expiries | The app gives |
| --- | --- | --- | --- |
| A delegated vote, 2 links | 776,366 | 753,906 | 1,500,000 |
| 1 voice, 3 links, 1 entry | 988,281 | 947,265 | 1,500,000 |
| 1 voice, 8 links, 1 entry | 2,051,757 | 1,914,062 | 2,500,000 |
| 1 voice, 8 links, 32 entries | 5,793,944 | 5,646,484 | 5,910,000 |
| The vault's first deposit of an epoch: 8 links, 32 entries | 5,866,210 | 5,718,750 | 5,910,000 |
| 8 hops: 8 owners' voices, relayed | 8,069,335 | 7,756,835 | 8,500,000 |
| 3 voices, 8 links, 32 entries | 15,354,491 | 14,911,132 | 16,730,000 |

An expiry adds about 19,700 to 22,500 to a link. A link past the third then costs about 212,700
on one entry, where the app adds 200,000 and the suite measures 193,400. The nearest call keeps
43,790 where the table's keeps 191,250. The voice of 8 links all AGAINST fits on 20 entries, with
4,582,031 for 4,590,000, and not on 21, with 4,714,843 for 4,700,000, where ADR 0190 puts the edge
at 27. Every transaction is still cast under what the app sends.

**"The first stake on its entry, the costlier one" (N-11).** What costs is the wallet's first
stake on the entry. With another wallet's stake already on the entry, no figure of the longer
chains moves. With a stake of the owner already on it, a voice needs about 58,000 less: 888,671
for 947,265 with 3 links, 1,856,444 for 1,914,062 with 8. The suite's wallets hold no position,
so it measures the costlier state and its figures stand.

**The posting gas in a call (N-12).** The author's section says nothing checks on a live chain
that the node charges what it estimates. For an `eth_call` this pass does. On 1155's public node
a call given its data's gas and 1,000,000 more reaches the code with 1,109 less than that
1,000,000 when it carries no data, 8,742 less with the own vote's `handleOps` data and 34,611
less with the largest voice's, where `gasEstimateL1Component` answers 1,228, 9,625 and 38,063 for
the same calls: about ten elevenths each time. The first and the third were read on both days and
gave the same figures; the second on 2026-12-30 only, the node having throttled the first run. A
mined transaction was not checked: none was sent.

Not looked at: the chains a member's agent redeems (ADR 0102). The gas tests build none, and I
did not read how the app gives such a vote its gas.

### N-2's five asks

| The ask | Answered |
| --- | --- |
| Cast `depositBatch` | Yes. Every voice of the eleven tests is one `depositBatch`, built as `depositExecution` builds it, by reading |
| Cast each vote once at the app's limits | Yes. Each vote that fits is cast under the app's two limits, and the one that does not is sent and read as failed |
| A case that calls `handleOps` with the gas the app sends | Yes. Every cast is one. Two tests carry eight owners' voices in one operation, the number N-1 names, on a quest and on the deepest path, and one carries three of the largest voices |
| Say which state is measured | Yes, in "The state measured", with two gaps: it names no expiry (N-10), and its costlier stake is the wallet's first, not the entry's (N-11). It does not say on which domain the links are signed, which changes nothing |
| Change the constants in the commit that changes the app's | Yes for this change: `a5191172` moves the app's call gas and the suite's copy together, and the app's own text gives the suite's figures. Nothing enforces it for the next change |

N-1's fix is the app's (`a1b84111`) and is not reviewed here. Its sum is the one the suite copies
and the app's text gives: it casts every vote of the table, eight owners' voices included, with
314,995 to spare at the least.

### `DelegationFork.sol` and `CONTRIBUTORS.md`

The split of `_opUnder` is a refactor with no change of what is sent ("The helpers"), and the
60,000 it names is the app's `PRE_VERIFICATION_GAS`. The new paragraph of `CONTRIBUTORS.md` is
right by git: `a5191172` and `35685cd4` are Wieedze's, and each trailer names chenyiheng162-byte
and Claude. Its new row matches the two reviews of pull request #111 as the last pass read them;
I did not read them again.

### Threat model (security.md), for this change

- **Reentrancy, access control, integer arithmetic, input validation, front-running and MEV,
  signature replay, oracles, DoS, events:** unchanged. No file under `src/` or `script/` differs
  from `36d0f751`'s, so the bytecode is the one that pass reviewed and every item of it stands.
  The two bounds the contract sets on a vote, 32 entries a call and 8 hops a path, are the ones
  the tests measure at.
- **Upgradeability:** no storage change and no change of the deploy path or of the Safe's batch.
- **Operational security:** the range adds no variable to `.env.example`, and commits no key and
  no RPC URL that holds one. The suite reads its two RPCs from the environment.

### Gas

"The section's figures" and "The state measured". No source changes, so the sizes and the gas
report of the pass of `36d0f751` stand.

### Code maturity

Not scored again. Testing: the launch suite's gas tests go from two to eleven, each vote is now
cast in the transaction the app sends, and of the 22 mutants of this pass and of the author's
section 15 are killed. The seven that survive are the three terms the author's section gives as
not pinned, three I chose inside the margins to find them, and one that these cases cannot tell
from the original.

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| N-10 | Low | `test/fork/MainnetLaunch.fork.t.sol:527-570` (`_delegateOnTree` and `_relayOnTree`, one caveat a link); `contracts/SECURITY_REVIEW.md:5818-5819` ("The votes"); in the app, `packages/core/src/delegation/delegations.ts:139-142`, `chain-verification.ts:170-178` and `follow.ts:269-298` | A member's voice travels through links that carry an expiry, the framework's `TimestampEnforcer` as a second caveat. The app builds it when it is given an expiry, keeps it when a delegation is signed again and accepts it on every link below the manager link; the pages sign none today. The suite's links carry the enforcer's caveat alone and the section does not name the state, so no figure of "Measures" covers it. On a copy, with an expiry on every such link: a link past the third costs about 212,700 where the app adds 200,000, the largest voice in the vault's costliest state keeps 43,790 of 5,910,000 where the table's row keeps 191,250, and the voice of 8 links all AGAINST stops fitting at 21 entries where ADR 0190 says 27. Nothing is lost: the app's run under the limit refuses a vote that does not fit and sends nothing. But "the largest voice that fits" is not the costliest the app accepts, and the suite would pass while the formula fell short of a voice with expiries | Name the state in the next section. Then add the case, an expiry on every link of the largest voice in the vault's costliest state, or decide in an ADR that the formula is measured without expiries and say what the app does with such a voice |
| N-11 | Info | `test/fork/MainnetLaunch.fork.t.sol:1516-1517`; `contracts/SECURITY_REVIEW.md:5815-5816` ("The wallets and the entries"); ADR 0190, "Measures" | "The first stake on its entries, the costlier one" names the wrong state. On a copy, another wallet's stake already on the entry moves no figure, and a stake of the owner already on it lowers each by about 58,000. A reader who trusts the sentence expects a voice on an entry others staked on to cost less, and it does not. The suite's wallets hold no position, so its figures are the costlier ones and stand | The test's comment and the next section say "the wallet's first stake on each entry". ADR 0190 is accepted and is not edited: this row records it |
| N-12 | Info | `test/fork/MainnetLaunch.fork.t.sol:2247-2267` (`_assertTheAppsRunNeedsALittleMore`, "at most 10,000 more") and `:1660-1664`; `contracts/SECURITY_REVIEW.md:5902-5914` ("The gas of posting the data") and `:5974-5975` (the Open list's voice AGAINST) | On 1155's public node an `eth_call` reaches the code with its gas less about ten elevenths of what `gasEstimateL1Component` answers for it ("The state measured"). Three things follow. ADR 0190's sentence, that the node takes the posting gas out of the gas of a call, holds by measure. The column "Posting the data" is the node's estimate, about a tenth above what these calls lost. And the app's run under the limit, an `eth_call`, refuses on 1155 a vote within about 4,000 plus that part of its limit: about 37,000 for the largest voice, by arithmetic from ADR 0190's estimate of 36,756 for that call, where the test asserts at most 10,000 on a fork. By the same arithmetic, not run, and at the fees of these two days, the voice of 8 links all AGAINST is refused there from 26 entries, where it has 17,579 to spare, and not from 27. Such a vote is refused, never lost | None needed. The test's comment or the next section can say that the 10,000 is the fork's figure, and the Open list that its edge is the fork's |

N-2 is answered ("N-2's five asks"). N-1 is the app's and its fix is on this branch. N-8 and N-9
are in the pass of `36d0f751..8d9b2bcd`, in the log of pull request #110's branch, which is why
this pass's ids start at N-10. N-5 and N-6 stay open. The findings of earlier passes are untouched.

### Verdict

**PASS** for the `contracts/` changes of pull request #111 at `d7ce6c68`. They change no source
and no script: the bytecode, the storage and the Safe's batch are those of the pass of `36d0f751`.
The eleven tests assert what they name, each vote is cast in the transaction the app's own code
would send, and every figure of the author's section that I ran is its own. N-10 should be
answered before the suite is relied on for a voice whose links carry an expiry. N-11 and N-12 are
optional. Before the Safe signs, the conditions of the passes above stand: the deployed mode
passes from the reviewed commit on a fork taken after the real deployment and before the Safe's
batch, with `--no-storage-caching` wherever a private fork was created again at the same block,
the `safeTxHash` it prints at the Safe's nonce matches Den's and the signing device's, and the
user confirms each write in the session, as every mainnet write needs.

### Open

The first item of the Open list of the author's section, a `contract-reviewer` pass of these
tests and of the test of `c39a1e64`, is this section for these tests. The pass of `c39a1e64`'s
test is in the log of pull request #110's branch. That list is not edited: this one follows it.

- [ ] N-10: name the state, then add the case or decide it in an ADR.
- [ ] N-11 and N-12, optional.
- [ ] The 150,000, the 60,000 and the 10,000 of the transaction's sum are pinned by no case: the
      suite passes with a sum 300,000 lower.
- [ ] The app's sum does not count the gas of posting the data on 1155. ADR 0190 leaves it
      undecided.
- [ ] One voice does not fit the call gas of ADR 0190: 8 links on 27 entries or more, all AGAINST,
      on the fork; from 26 on 1155 by the arithmetic of N-12, and from 21 with an expiry on every
      link (N-10). The app refuses it before it sends anything.
- [ ] On the deepest path the suite measures chains of up to three links: the app votes on quests
      only (ADR 0190).
- [ ] The suite's sums are copies kept by hand. A test that reads both sides would tie them.
- [ ] The app's five checks on this branch, which this pass did not run.
- [ ] N-5, at the next change of the source, and N-6, on pull request #112.
- [ ] Before the Safe signs, the conditions of the passes above stand.

## A third term in a vote's call gas, and the states the suite had not measured (2026-12-30, spec ADRs 0200 and 0202)

**Commit:** on `feat/vote-args-path` after `d7ee91ea` (pull request #111)
**Author:** Claude
**Scope:** `test/fork/MainnetLaunch.fork.t.sol`. No source, script or deploy path changes: the
bytecode is the one the pass of `36d0f751` reviewed. In the app, the formula the suite copies
changes with it (`buildVotesCall` in `packages/core/src/delegation/vote.ts`, ADR 0200). The senders
of ADR 0202 are the app's alone and no test of this folder runs them.

### What is done with the pass's findings

| The pass finds | What is done |
| --- | --- |
| N-10: no link of the suite carries an expiry, a state the app accepts and casts | Measured, then decided in ADR 0200. The suite's links carry an expiry when `linksExpireAt` is set, built as the app builds it (`_caveatsOnTree`: the `TimestampEnforcer` as a second caveat, no start, that second as its end). Two tests cast voices through such links. The formula gets no term for an expiry: the margin of a voice's first 1,000,000 pays for it |
| N-11: the costlier stake is the wallet's first on an entry, not the entry's first | The new tests' comments, ADR 0200 and this section say "the wallet's first stake". ADR 0190 is accepted and is not edited |
| N-12: on 1155 an `eth_call` is given its gas less about ten elevenths of the posting gas | Recorded in ADR 0202. The run of a vote under its call gas does not change, so on 1155 it still refuses a little before the chain would. The 10,000 of `_assertTheAppsRunNeedsALittleMore` is the fork's figure: a fork's node takes nothing for posting |
| The Open list: one voice does not fit the call gas of ADR 0190 | It fits: the third term of ADR 0200. The test that pinned it as not cast is replaced |
| The Open list: the app's sum does not count the gas of posting the data on 1155 | The sender adds it (ADR 0202). The sum, and the suite's copy of it, do not change |
| N-8, of the pass of `36d0f751..8d9b2bcd`: the manifest tool takes a node's internal error for the contract's answer | Answered on this branch by `5b31697b`, which had no line here: the tool asks the rule of `read-failure.ts`, and its tests build each failed read with viem itself |

### The tests

Thirteen tests now sit under "A vote's gas on a quest and on the deepest path". Two are new and
three change.

- **`test_Launch_AVoiceOnMoreEntriesFitsTheGasTheAppGivesIt`** gains the largest voice staked
  AGAINST, eight links on 32 entries, which did not fit under two terms.
- **`test_Launch_LinksThatExpireFitTheGasTheAppGivesThem`** (new) casts a voice through three
  links, then through eight, on one entry, each link below the manager link carrying an expiry a
  year past the session's end. It first asserts that the `TimestampEnforcer` has code at its
  canonical address on the fork.
- **`test_Launch_TheCostliestVoiceFitsAndALargerVoiceKeepsNoLessGasToSpare`** (new) puts the
  suite in its costliest state, then casts eight links on one entry, three links on 32 entries and
  eight links on 32 entries. It asserts that each fits and that the last keeps at least the gas to
  spare of each of the other two. That comparison is what holds the third term's value.
- **`test_Launch_TheVaultsFirstDepositOfAnEpochFitsTheGasTheAppGivesIt`** takes its state from a
  helper the new test shares (`_theFirstDepositOfAnEpochOnQuest1`). What it asserts is unchanged.
- **`test_Launch_AVoiceGivenLessCallGasThanItNeedsLandsAndCastsNothing`** replaces
  `test_Launch_TheLargestVoiceAgainstIsNotCastUnderTheGasTheAppGivesIt`. The largest voice
  AGAINST is sent as the app sends an operation, with one step of the search less call gas than
  its least. The transaction lands, the EntryPoint reports the operation as failed, no entry gets
  a stake and the leaf stays unused. The test no longer depends on the formula: it shows what the
  app's run under the limit spares a member.

`_assertVoicesFitTheAppsGas` and `_assertFitsTheAppsGas` return the gas to spare, what the app
gives past the least call gas. `_appCallGas` copies the app's sum with its third term
(`APP_CALL_GAS_PER_LINK_AND_ENTRY`).

### The state measured

As in the section "A vote's gas in the launch's fork suite", with three differences.

- **The wallet's first stake.** Every voice is the owner's first stake on each of its entries. The
  suite's wallets hold no position on them (N-11).
- **An expiry.** When set, every delegation and relay signed from there on carries one. The
  manager link carries none, as in the app.
- **The costliest state** is the three together with the stakes AGAINST: the owner votes, the
  Safe schedules quest 1 again for 60 days later, the entries are created, and the days pass. The
  voice is then the vault's first deposit of an epoch, from a wallet that deposited in an earlier
  one, through links that expire.

Not measured: a chain a member's agent redeems (ADR 0102), a path deeper than a quest for these
states, and a link that carries more caveats than the app's two.

### Measures

On the fork of 1155 at block 13,158,143, one voice on quest 1. "Least" is the least call gas limit
under which the operation casts the vote, to 1,000.

| State | Links | Entries | Stakes | Least | The app gives | To spare |
| --- | --- | --- | --- | --- | --- | --- |
| The wallet's first stake | 8 | 32 | FOR | 5,646,484 | 6,685,000 | 1,038,516 |
| The wallet's first stake | 8 | 32 | AGAINST | 6,027,343 | 6,685,000 | 657,657 |
| Links that expire | 3 | 1 | FOR | 988,281 | 1,500,000 | 511,719 |
| Links that expire | 8 | 1 | FOR | 2,051,757 | 2,500,000 | 448,243 |
| The first deposit of an epoch | 3 | 1 | FOR | 1,019,531 | 1,500,000 | 480,469 |
| The first deposit of an epoch | 8 | 32 | FOR | 5,718,750 | 6,685,000 | 966,250 |
| Costliest | 8 | 1 | AGAINST | 2,135,741 | 2,500,000 | 364,259 |
| Costliest | 3 | 32 | AGAINST | 4,515,625 | 4,910,000 | 394,375 |
| Costliest | 8 | 32 | AGAINST | 6,247,069 | 6,685,000 | 437,931 |

Several voices in one operation, staked FOR: two of six links on 10 entries need 4,650,390 of
5,950,000, two of eight links on 32 entries 10,274,413 of 12,870,000, and three of those
14,911,132 of 19,055,000. Their least call gas is the one of the earlier section; what the app
gives them grew with the third term.

A probe, a test file written beside the suite, run once and removed, gave 22 more points with the
suite's own helpers. In the costliest state: 1,065,429 for three links on one entry, 2,267,578 for
eight links on 2 entries, 4,124,023 on 16, and 4,825,194 for four links on 32. With no expiry the
largest voice AGAINST, as the first deposit of an epoch, needs 6,099,609.

- An entry past the first costs about 132,600 on eight links and 111,300 on three, in the costliest
  state. A link past the third costs about 346,300 on 32 entries and 214,100 on one.
- The app adds 135,000 and 355,000 for them. Both are above the cost, so the gas to spare grows
  with the voice.
- An expiry adds 19,700 to 22,500 to a link, as the reviewer's pass found. The longest chain on
  one entry is the voice nearest to its limit, with 364,259 to spare.

### What the cases pin

Each change below was made on a copy of `contracts/`, outside the worktree, and the gas tests run
against the same fork.

| The change, in the suite's copy of the app's sum | The tests that fail |
| --- | --- |
| No third term (`APP_CALL_GAS_PER_LINK_AND_ENTRY` is 0) | `AVoiceOnMoreEntriesFits…`: 6,027,343 for 5,910,000. `TheCostliestVoiceFits…`: 6,247,069 for 5,910,000 |
| The term is 4,000 | `TheCostliestVoiceFits…`: the largest voice keeps 282,931, less than the 364,259 of one entry |
| The term is 4,500 | The same test: 360,431, less than 364,259 |

Eight of the thirteen gas tests ran against each change. Those the table does not name pass under
each: `ALongerChain…` and `LinksThatExpire…` cast voices on one entry, for which the term is 0,
`TheVaultsFirstDeposit…`, `TwoLargerVoices…` and `ThreeOfTheLargest…` cast voices staked FOR, which
fit under two terms, and `test_Launch_AVoiceGivenLessCallGasThanItNeedsLandsAndCastsNothing` does
not read the formula. `AVoiceOnMoreEntriesFits…` passes at 4,000 and at 4,500, which still give
its largest voice more than the 6,027,343 it needs. The five other gas tests did not run against
the changes: four give the term to no voice, theirs being of three links at most on one entry, and
`test_Launch_AVoteThatPassesTheAppsRunUnderItsLimitIsCast` compares two searched limits and does
not read the formula.

What no case pins:

- **The formula from above.** No test fails when the app gives a voice too much gas.
- **That an expiry costs gas.** The two tests with expiries assert that the voices fit. A helper
  that dropped the expiry would pass them. The figures above differ from the earlier section's by
  what the expiries cost, which is the only sign that they are signed and checked.
- **The suite's copy against the app's.** `_appCallGas` and `buildVotesCall` are two texts. The
  app's tests pin the app's constants (`vote.test.ts`), and nothing fails when only one changes.
- **The 150,000, the 60,000 and the 10,000 of the transaction's sum,** as the pass says.

### Runs

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 124 files, no warning |
| `forge test`, with no node given | 13 suites: 362 pass, 0 fail, 6 skipped. Each of the six fork suites skips itself without its node |
| The launch's fork suite, on the local fork of 1155 at block 13,158,143 | 53 pass, 0 fail, 2 skipped: `test_Deployed_TheCodeIsTheBuildsAndTheSettingsThePins` (`LAUNCH_ENFORCER` is not set: v3 is not deployed) and `test_RevertWhen_TheGraphIsNotCreatedYet` (the graph exists at the fork's block) |
| `RaiseUpgradeDelay.fork.t.sol`, the other suite that reads 1155, on the same fork | 4 pass |
| The thirteen gas tests alone, with `-vv`, on the final file | 13 pass. Their 35 logged lines are equal to those of the run "Measures" is taken from |
| `forge coverage --report summary`, with no node given | 362 pass, 6 skipped. `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46. The gas tests skip themselves in a coverage build |
| Three mutants, on a copy | The table above |
| `forge fmt --check`, on a copy of the file | No line this change adds would change. The two older lines of `MainnetLaunch.fork.t.sol` still would (`:1103`, `:1105`) |
| `postingGas`, the app's own function, asked of the public nodes of 1155 at block 13,198,531 and of 13579 at block 10,592,586, and of the local fork | The table of ADR 0202: 1,228 to 174,390 on 1155 for data of 0 to 20,000 bytes, 0 on 13579 and on the fork |
| `bun run typecheck`, `lint`, `format:check`, `test`, `build`, on the final files | Each exits 0: `packages/core` 1,313 pass and 67 skipped, `apps/web` 1,318 pass |

Not run: `slither`, `storage-layout/check.sh` and the four fork suites of 13579, since no source
changes and no test of theirs does. No transaction was sent to any chain. The reads of ADR 0202 on
the public nodes of 1155 and 13579 are `eth_call`s.

### Open

- [ ] A `contract-reviewer` pass of this change.
- [ ] On a path deeper than a quest the costliest state is not run. ADR 0190's run on the deepest
      path leaves eight links 20,509 to spare on one entry, less than seven expiries cost. The app
      votes on quests only, and ADR 0190 asks for new measures before a session is filed deeper.
- [ ] The four items of "What no case pins".
- [ ] N-5 and N-6 stay open, as the pass says.

## Reviewer pass of the third term of a vote's call gas (2026-12-30, commit `e612f45a`, spec ADRs 0200 and 0202)

**Reviewed:** 2026-12-30
**Commit:** `e612f45a` on `feat/vote-args-path` (pull request #111); this section is uncommitted
**Author of the range:** Claude, as the author's section says; the commits are Wieedze's, and
`bb0c246a` is co-written with chenyiheng162-byte
**Reviewer:** the `contract-reviewer` agent
**Scope:** the `contracts/` changes of `d7ee91ea..e612f45a`, read whole:
`test/fork/MainnetLaunch.fork.t.sol` (`bb0c246a`), the section "A third term in a vote's call gas,
and the states the suite had not measured" (`bb0c246a`), and the three sections the merge
`e612f45a` brings from `feat/graph-domains` at `3aab128e`, compared line by line with that
branch's and not reviewed again. "The author's section" below is the first of those. No file under
`contracts/src`, `contracts/script` or `contracts/storage-layout` differs from `d7ee91ea`'s, nor
`foundry.toml`, `remappings.txt`, `soldeer.lock` or `.env.example`: the bytecode is the one the
pass of `36d0f751` reviewed. Read through git, for what the suite copies or relies on: ADR 0200,
`vote.ts` and `vote.test.ts` (`bb0c246a`), `expiryCaveat` and the caveats of a link in
`delegations.ts`, and, for ADR 0202, `postingGas` and `keySubmitter` in `user-operation.ts`,
`own-vote.ts` and the send of `use-delegation-env.ts` (`8e06263c`), which no test of this folder
runs. The build, the suites, the coverage and the gas report ran in the worktree, the mutants and
the probes on a copy of `contracts/` outside it. The fork suites ran against a local anvil the main
session keeps, a fork of 1155 at block 13,158,143, with `--no-storage-caching`. Nothing was sent
to a public node, no transaction was mined, no `bun` command ran, and the worktree's `contracts/`
has no `.env`. The lines this section cites are numbered as at `e612f45a`
**Toolchain:** forge 1.7.1, solc 0.8.23, node 26.7.0

The thirteen gas tests assert what the author's section says, and every figure of that section I
could run reproduces to the unit: the nine rows of "Measures", the several voices, the five points
it gives of its probe, its three mutants with the messages they fail on, and its Runs table but for
the app's checks and the reads of public nodes. The suite's copy of the formula is the app's, term
by term, and gives what the app's own text gives for each of 768 shapes. In the costliest state
every single voice the formula covers on a quest, 1 to 8 links on 1 to 32 entries, fits, the
nearest with 364,259 to spare. Five findings, none on the contract. The two tests with expiries
pass with the expiry dropped, as the author's section says (S-1, low). N-11's fix is half applied,
where the section says it is whole (S-2, info). "A larger voice keeps no less gas to spare" holds
for the two pairs the test compares, not as a rule (S-3, info). The change takes away the suite's
only hold of the formula from above, as its section says (S-4, info). Two comments count an
expiry's calls and links wrongly (S-5, info).

### Runs

```sh
git diff --stat d7ee91ea..e612f45a -- contracts/
forge build --force --deny warnings
forge test
export INTUITION_MAINNET_RPC=http://127.0.0.1:8611
forge test --no-storage-caching --match-path test/fork/MainnetLaunch.fork.t.sol -vv
forge test --no-storage-caching --match-path test/fork/RaiseUpgradeDelay.fork.t.sol
GAS='TheGasTheAppGives|AreCastAsTheAppSendsThem|AVoteThatPassesTheAppsRun'
GAS="$GAS|TheCostliestVoiceFits|AVoiceGivenLessCallGas"
forge test --no-storage-caching --match-path test/fork/MainnetLaunch.fork.t.sol -vv \
  --match-test "$GAS"
unset INTUITION_MAINNET_RPC
forge coverage --report summary
forge test --gas-report
```

| Check | Result |
| --- | --- |
| `git diff d7ee91ea..e612f45a` under `contracts/` | `SECURITY_REVIEW.md` +569/-0 and `test/fork/MainnetLaunch.fork.t.sol` +110/-64, nothing else |
| The log's 569 new lines, against each branch's | 412 are the three sections `feat/graph-domains` adds since `b6822ef3`, the same lines but for where one blank line falls, placed as that branch has them, before "A vote's gas in the launch's fork suite"; 157 are the author's section of `bb0c246a`, the same lines, at the end. No earlier line changes |
| `forge build --force --deny warnings` | 124 files, no warning |
| `forge test`, with no node given | 13 suites: 362 pass, 0 fail, 6 skipped, each fork suite skipping itself without its node; no warning |
| The launch's fork suite, on the local fork of 1155 at block 13,158,143 | 53 pass, 0 fail, 2 skipped: the two the author's section names, for its reasons |
| `RaiseUpgradeDelay.fork.t.sol`, on the same fork | 4 pass |
| The thirteen gas tests alone, with `-vv` | 13 pass. They log 68 lines, 35 of least call gas and 33 of transaction gas, the same in the worktree, on the copy and in the run of the whole suite |
| `forge coverage --report summary`, with no node given | 362 pass, 6 skipped. `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46. The one warning is forge's notice that a coverage build turns the optimizer off |
| `forge test --gas-report`, with no node given | "Gas" |
| The app's own text of the sum of `buildVotesCall`, its six constants and the lines of its loop cut from `vote.ts` at `e612f45a` and run by node, against `_appCallGas` as a probe on a copy logged it | 768 shapes, 1 to 3 voices of 1 to 8 links on 1 to 32 entries: 0 differ |
| The author's three mutants and ten more, on a copy, each against the thirteen gas tests | "The mutants" |
| Probes on a copy, with the suite's own helpers | "The tests" and "The state measured" |
| `forge fmt --check`, on a copy of the suite | No line of the range would change. The two older lines still would (`:1103`, `:1105`) |
| `git status`, after the runs | Clean |

Not run: the app's five checks and its vitest suites, the four fork suites of 13579, for which no
local fork was given, and the reads of ADR 0202 on public nodes. Slither and the storage layout
check did not run again: no source changes.

### The tests

The gas tests go from eleven to thirteen. Each new or changed one, against its name and comment:

- **`test_Launch_AVoiceOnMoreEntriesFitsTheGasTheAppGivesIt`** gains the largest voice AGAINST,
  and fails on it for the reason it names: with no third term, "needs more call gas than the app
  gives: 6027343 > 5910000".
- **`test_Launch_LinksThatExpireFitTheGasTheAppGivesThem`** measures links that expire. A probe
  read the chains `_voicesOn` builds once `linksExpireAt` is set, of 2, 3 and 8 links: each link
  below the manager link carries the enforcer's caveat, then the `TimestampEnforcer` at
  `0x1046bb45C8d673d4ea75321280DB34899413c069` with the terms `(0, linksExpireAt)` and no args,
  and the manager link carries none. Each vote is cast one second before the expiry and reverts
  with `TimestampEnforcer:expired-delegation` at it. That address is the one
  `@metamask/delegation-deployments` 0.15.0 gives for v1.3.0, and the app builds the same caveat
  in the same place (`delegations.ts:66-74`, `:139-142`). The test checks none of this: its first
  assertion reads that the address has code, not which code, and with the expiry dropped it
  passes (S-1). Its comment miscounts the calls an expiry adds (S-5).
- **`test_Launch_TheCostliestVoiceFitsAndALargerVoiceKeepsNoLessGasToSpare`** builds the state it
  names: the expiry as above, the stakes AGAINST, and an epoch that is new, which its helper
  asserts, and on which the vault's books hold nothing yet, which a probe read
  (`totalUtilization` of the epoch is 0). Its two comparisons hold the third term from below at
  4,719: at 4,718 it fails on "the most entries keep less gas to spare through a longer chain:
  394221 < 394375", and at 4,719 it passes. The comparison that binds is the one with three links
  on 32 entries, not the one with one entry that the author's two mutants fail. Its name says more
  than its comparisons (S-3), and it shares S-1.
- **`test_Launch_TheVaultsFirstDepositOfAnEpochFitsTheGasTheAppGivesIt`** takes its state from
  `_theFirstDepositOfAnEpochOnQuest1` (`:1708-1719`), which does what the test did before, and
  logs the same figures, 1,019,531 and 5,718,750.
- **`test_Launch_AVoiceGivenLessCallGasThanItNeedsLandsAndCastsNothing`** cannot pass vacuously:
  the search's result is at most one step above a limit it saw fail, so one step less fails too.
  Sent with the least call gas itself, the test fails on "a voice was cast under less call gas
  than it needs"; sent 600,000 under the app's sum, on "handleOps reverts under the gas the app
  sends". It does not read the formula (S-4).
- **`test_Launch_ALongerChainFitsTheGasTheAppGivesIt`** does not change, and its comment still
  says "the first stake on its entries, the costlier one" (`:1518-1519`, S-2).

`_assertVoicesFitTheAppsGas` and `_assertFitsTheAppsGas` return `given - least` after
`assertLe(least, given)`, and `_appCallGas` (`:2109-2115`) adds the third term as the app does.
With `_assertFitsTheAppsGas` returning 0 the thirteen pass: nothing but the two comparisons reads
the figure.

### The app's sum

| The suite (`:168-173`, `:2109-2115`) | The app, `vote.ts` at `e612f45a` | Equal |
| --- | --- | --- |
| `APP_CALL_GAS_BASE`, 500,000 | `REDEEM_BASE_GAS` (`:263`) | Yes |
| `APP_CALL_GAS_PER_CHAIN`, 1,000,000 | `REDEEM_GAS_PER_CHAIN` (`:264`) | Yes |
| `APP_CALL_GAS_PER_LINK`, 200,000 | `REDEEM_GAS_PER_LINK` (`:273`) | Yes |
| `APP_CALL_GAS_PER_ENTRY`, 110,000 | `REDEEM_GAS_PER_ENTRY` (`:274`) | Yes |
| `APP_CALL_GAS_PER_LINK_AND_ENTRY`, 5,000 | `REDEEM_GAS_PER_LINK_AND_ENTRY` (`:284`) | Yes |
| `APP_LINKS_IN_CHAIN_GAS`, 3 | `LINKS_IN_CHAIN_GAS` (`:289`) | Yes |
| `linksPastTheThird`: the links past the third, or 0 | `Math.max(0, voice.chain.length - LINKS_IN_CHAIN_GAS)` (`:331-333`) | Yes |
| `entries - 1` | `voice.deposits.length - 1` (`:334`), after a voice with no deposit is skipped (`:325`) | Yes: every voice of the suite has deposits |
| `voices` times the sum of one voice | The sum of each voice's own shape (`:335-339`) | Yes for voices of one shape, which is all the suite sends |

Checked by a run as well as by reading: the 768 shapes of "Runs". The copies stay two texts kept
by hand, as the author's section says: `vote.test.ts` pins the app's term, and a change of one
side alone fails nothing on the other.

### The section's figures

- **"Measures".** The nine rows reproduce to the unit in "Least", "The app gives" and "To
  spare", in the worktree and on the copy.
- **The several voices** reproduce: 4,650,390 of 5,950,000, 10,274,413 of 12,870,000 and
  14,911,132 of 19,055,000.
- **The probe.** The five points the section gives reproduce: 1,065,429, 2,267,578, 4,124,023
  and 4,825,194 in the costliest state, and 6,099,609 with no expiry. It gives five of its 22.
- **The bullets under them.** The four costs are means: to the unit, an entry past the first
  costs 132,638 on eight links and 111,297 on three, and a link past the third 346,397 on 32
  entries and 214,086 on one. "Both are above the cost, so the gas to spare grows with the voice"
  does not follow for a link (S-3). "The longest chain on one entry is the voice nearest to its
  limit, with 364,259 to spare" holds over the whole grid.
- **"What the cases pin".** The three mutants fail the tests the table names, on the messages it
  gives. The paragraph under it says eight of the thirteen ran; I ran the thirteen against each,
  and the five others pass, as it says they would.
- **"What no case pins".** Each of its four items holds ("The mutants").
- **Runs.** Each row I ran reproduces. "Their 35 logged lines" counts the lines of least call gas:
  the thirteen log 33 more, of transaction gas, which are the same too.

### The grid

On a copy, every shape the formula covers on a quest, one voice of 1 to 8 links on 1 to 32
entries, in the costliest state, searched as the suite searches. Every one fits. The gas to spare:

| Links | On 1 entry | On 16 | On 24 | On 32 | The least |
| --- | --- | --- | --- | --- | --- |
| 1 | 929,688 | 1,011,329 | 1,030,977 | 1,050,625 | 929,688, on 1 entry |
| 2 | 648,438 | 713,477 | 700,899 | 688,321 | 648,438, on 1 entry |
| 3 | 434,571 | 438,087 | 439,181 | 394,375 | 394,375, on 32 entries |
| 4 | 420,704 | 430,860 | 435,821 | 439,806 | 420,704, on 1 entry |
| 5 | 406,837 | 423,634 | 431,485 | 439,337 | 406,837, on 1 entry |
| 6 | 392,969 | 416,407 | 428,125 | 438,868 | 392,969, on 1 entry |
| 7 | 379,102 | 409,181 | 423,790 | 438,399 | 379,102, on 1 entry |
| 8 | 364,259 | 400,977 | 419,454 | 437,931 | 364,259, on 1 entry |

To the unit, in the same state, with the suite's search followed by halving down to one gas:

| Links | Least on 1 entry | To spare | Least on 32 entries | To spare |
| --- | --- | --- | --- | --- |
| 3 | 1,064,564 | 435,436 | 4,514,783 | 395,217 |
| 4 | 1,278,547 | 421,453 | 4,824,818 | 440,182 |
| 5 | 1,492,582 | 407,418 | 5,180,140 | 439,860 |
| 6 | 1,706,669 | 393,331 | 5,535,573 | 439,427 |
| 7 | 1,920,806 | 379,194 | 5,891,115 | 438,885 |
| 8 | 2,134,995 | 365,005 | 6,246,769 | 438,231 |

On 32 entries the fourth link costs 310,035 and each link past it 355,322 to 355,654, where the
app adds 355,000. On three links each entry past the 24th costs about 115,600, where the app adds
110,000, and on two links each past the 15th about 111,600. Eight links cost 132,465 for their
second entry and 132,784 for their 32nd.

### The mutants

Each on a copy of the suite, against the thirteen. The first three rows are the author's, and
reproduce:

| Mutant | Tests that fail |
| --- | --- |
| The third term 0 | 2: `test_Launch_AVoiceOnMoreEntriesFitsTheGasTheAppGivesIt`, 6,027,343 for 5,910,000, and `test_Launch_TheCostliestVoiceFitsAndALargerVoiceKeepsNoLessGasToSpare`, 6,247,069 for 5,910,000 |
| The third term 4,000 | 1: the costliest voice's test, "the longest chain keeps less gas to spare on more entries: 282931 < 364259" |
| The third term 4,500 | 1: the same test, 360,431 for 364,259 |
| The third term 4,718 | 1: the same test, on its other comparison, "the most entries keep less gas to spare through a longer chain: 394221 < 394375" |
| The third term 4,719 | None |
| The third term 50,000 | None |
| The third term counted on every link of a voice, not only past the third | None |
| The third term counted on every entry, not only past the first | None |
| No expiry: `_caveatsOnTree` returns the enforcer's caveat alone | None |
| The less-call-gas test sends the least call gas | 1: "a voice was cast under less call gas than it needs" |
| That test's transaction 600,000 under the app's sum | 1: "handleOps reverts under the gas the app sends" |
| That test's transaction 400,000 under the app's sum | None: it still lands, as the last pass found of the sum less 300,000 |
| `_assertFitsTheAppsGas` returns 0 | None: the two comparisons compare 0 with 0 |

Six of the thirteen mutants are killed. Of the seven that survive, four are the gaps the author's
section names (the formula from above, three ways, S-4, and the expiry, S-1), one is inside the
bound, one inside the transaction's margin, and one leaves the comparisons nothing to compare.

### The state measured

The author's "The state measured" is right in what it says. On a copy, three states it does not
measure:

**The vault's epochs.** "The costliest state" is the costliest the suite found, not the costliest
the vault's books allow. With the owner's own vote in each of one, two or three epochs in a row,
then the measured voice as the first deposit of the next, at the four corners (3 or 8 links on 1
or 32 entries): one epoch gives the suite's figures to the unit, two cost 2,930 more at each
corner, and three about 15,000 less. With two, the voice nearest its limit is still eight links on
one entry, 2,138,671 for 2,500,000, and the comparisons hold, 435,000 against 361,329 and 391,446.

**The deepest path.** The author's Open list says the costliest state is not run deeper than a
quest. With expiries alone, on the deepest path the suite builds, three links on one entry need
1,231,444 of 1,500,000, and eight links on one entry 2,617,187 of 2,500,000, 117,187 short;
without the expiries the second needs 2,479,491, ADR 0190's figure. The third term adds nothing on
one entry, so this change neither causes nor cures it. The app votes on quests only, and ADR 0190
asks for new measures before a session is filed deeper.

**Several voices in the costliest state,** with the two other owners' own votes in the earlier
epoch too, each fit: of 8 links on 32 entries, two need 11,411,132 of 12,870,000 and three
16,585,693 of 19,055,000; of 8 links on one entry, two 3,937,682 of 4,500,000 and three 5,743,102
of 6,500,000; of 3 links on 32 entries, two 7,914,733 of 9,320,000 and three 11,360,777 of
13,730,000. Three of the largest need more than `CALL_GAS_CEILING`, 16,000,000, so the probe
searched from a higher ceiling: a test of them in this state would stop on "the vote fails under
the search's ceiling".

Not looked at, as the author's section says: a chain a member's agent redeems (ADR 0102), and a
link with more caveats than the app's two.

### What the change makes worse

- The suite no longer holds the formula from above (S-4).
- A voice of more than three links on more than one entry gets more call gas, up to 775,000 more
  for the largest, and its transaction a higher gas limit, which the browser key's float has to
  cover at the node's price, as ADR 0200 says. The operation pays no fee, so the gas it leaves
  unused costs nothing.

### Threat model (security.md), for this change

- **Reentrancy, access control, front-running and MEV, events, upgradeability:** unchanged. No
  file under `src/`, `script/` or `storage-layout/` differs from `d7ee91ea`'s, so the bytecode,
  the storage and the deploy path are those the pass of `36d0f751` reviewed, and each of these
  items stands.
- **Integer arithmetic:** in the suite, `given - least` follows `assertLe(least, given)`, and
  every caller gives `_appCallGas` one entry or more, without which its `entries - 1` would
  revert. In the app the sum is in `bigint`, `linksPastTheThird` is at least 0 by `Math.max`, and
  `deposits.length - 1` runs after a voice with no deposit is skipped.
- **Input validation:** unchanged on the contract. The app's sum reads the chain and the deposits
  of each voice, which the app's own plan of the vote gives `buildVotesCall`.
- **Signature replay:** the expiry is a caveat of the signed delegation, its terms signed and its
  args empty, as the app builds it, and each delegation of the suite keeps its own salt. No new
  signed payload.
- **Oracles and external data:** the suite reads nothing new. ADR 0202's senders ask the node they
  already use for the posting gas: an empty answer is 0, a read that fails throws and sends
  nothing, and a wrong answer changes only the gas limit of the sender's own transaction. Read,
  not run.
- **DoS and unbounded loops:** the contract's two bounds, 32 entries a call and 8 hops a path, are
  unchanged, and the gas tests measure at them. The suite's searches stop at `CALL_GAS_STEP` under
  `CALL_GAS_CEILING`.
- **Operational security:** the range adds no variable to `.env.example`, and commits no key and
  no RPC URL. The suite reads its node from the environment.

### Gas

`forge test --gas-report`, the unit suites: the implementation's deployment costs 3,870,474 gas
for 17,787 bytes, and `initialize` at most 403,121. `beforeHook` runs from 1,502 to 219,533,
median 43,345 over 187,703 calls; `afterHook` from 1,603 to 6,503, median 3,703; `setAdmin` at
most 26,793; `pause` at most 25,858. The deployment's figure and the bounds are those of the pass
of `36d0f751`; the medians and the counts move with the campaigns' draws. A vote's gas: "The
section's figures", "The grid" and "The state measured".

### Code maturity

Not scored again. Testing: the formula's third term is held from below by a comparison, at 4,719
where 5,000 is set, and of the thirteen mutants of this pass six are killed ("The mutants").

### Findings of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| S-1 | Low | `test/fork/MainnetLaunch.fork.t.sol:1594-1602` and `:1612-1625`, through `_caveatsOnTree` (`:564-572`); the author's section, "What no case pins" | The two tests with expiries pass with the expiry dropped: with `_caveatsOnTree` returning the enforcer's caveat alone, the thirteen pass. Today the links do carry a checked expiry (a probe read them and saw each vote refused at the expiry), so the figures stand. But a later change of the helper or of `linksExpireAt` would take the costliest state out of the suite without a failure, and the third term would then be held on a state cheaper than the one ADR 0200 sizes it on. The author's section names the gap | In `test_Launch_LinksThatExpireFitTheGasTheAppGivesThem`, after the fits, warp to `linksExpireAt` and expect `TimestampEnforcer:expired-delegation` from the longest chain; or assert in both tests that each link below the manager link carries the `TimestampEnforcer` with the terms `(0, linksExpireAt)`. Optionally compare the enforcer's code hash, not only its length |
| S-2 | Info | `test/fork/MainnetLaunch.fork.t.sol:1518-1519`; `contracts/SECURITY_REVIEW.md:7484` | N-11 asked that the test's comment say "the wallet's first stake on each entry". The comment it named still says "the first stake on its entries, the costlier one", and no comment of the suite says "the wallet's first stake", where the author's row says the new tests' comments do. ADR 0200 and the author's section do say it | Reword that comment. The author's row is not edited: this row records it |
| S-3 | Info | `test/fork/MainnetLaunch.fork.t.sol:1606-1612` (the costliest voice's test, its comment and its name); `contracts/SECURITY_REVIEW.md:7563-7564`; ADR 0200, its Decision and "Measures" | "A larger voice keeps no less gas to spare" and "the gas to spare grows with the voice" hold for the two pairs the test compares, not as a rule ("The grid"). On one entry each link lowers the spare, by about 14,000 a link past the third. On 32 entries each link past the fourth lowers it by 322 to 654, since such a link costs 355,322 to 355,654 where the app adds 355,000: the "about 346,300" is a mean that the fourth link's 310,035 pulls down. On three links each entry past the 24th lowers it by about 5,600, and on two links each past the 15th by about 1,600. Every shape fits, the nearest with 364,259 to spare. A reader who trusts the sentence when a term changes expects a margin the grid does not keep | The test's comment and the next section say what is measured: the largest voice keeps at least what the two voices it is compared with keep, and the voice nearest its limit is the longest chain on one entry. Renaming the test is optional. ADR 0200 is accepted and is not edited |
| S-4 | Info | `test/fork/MainnetLaunch.fork.t.sol:1663-1680` and `_appCallGas` (`:2109-2115`); ADR 0200, "Consequences" | The test the change replaces held the formula from above: the last pass found it held the link's term under 223,469 and the entry's under 113,786. Nothing does now: the third term at 50,000, or counted on every link or on every entry, passes the thirteen. The author's section and ADR 0200 say so. Too much gas costs no fee, since the operation pays none, but raises the gas limit of the transaction that the browser key's float has to cover | None required. A bound from above on the largest voice's gas to spare, in the costliest state, would hold the formula from both sides |
| S-5 | Info | `test/fork/MainnetLaunch.fork.t.sol:1589-1591`; `packages/core/src/delegation/vote.ts:280-281`; ADR 0200, its Decision | "A second caveat, the framework's `TimestampEnforcer`, which a redemption calls once more for that link": the `DelegationManager` calls four hooks of every caveat of every link (`dependencies/delegation-framework-1.3.0/src/DelegationManager.sol:215`, `:239`, `:261`, `:284`), so an expiry adds four calls a link. "Eight links that each carry an expiry": seven do, since the manager link carries none, as the suite builds it and as the author's section and ADR 0200's "Measures" say | Fix both comments at the next change of their lines. ADR 0200 is not edited |

N-10 to N-12 are answered as the first table of the author's section says, but for the half of
N-11 that S-2 records. The findings of earlier passes are untouched.

### Verdict

**PASS** for the `contracts/` changes of `d7ee91ea..e612f45a`. They change no source, no script
and no deploy path: the bytecode, the storage and the Safe's batch are those of the pass of
`36d0f751`. The thirteen gas tests assert what they name, the suite's copy of the formula is the
app's, and every figure of the author's section that I ran is its own. S-1 should be fixed before
the suite is relied on for the next change of the formula; S-2 to S-5 are optional. Before the
Safe signs, the conditions of the passes above stand.

### Open

The first item of the author's Open list, a `contract-reviewer` pass of this change, is this
section. That list is not edited: this one follows it.

- [ ] S-1: make the two tests with expiries fail when a link carries none.
- [ ] S-2 to S-5, optional.
- [ ] Nothing holds the formula from above (S-4), and the 150,000, the 60,000 and the 10,000 of
      the transaction's sum are still pinned by no case.
- [ ] On a path deeper than a quest, eight links that expire need 117,187 more than the app gives
      on one entry ("The state measured"). The app votes on quests only.
- [ ] The suite's sum and the app's are still two texts kept by hand.
- [ ] Not run in this pass: the app's five checks, the four fork suites of 13579 and the reads of
      ADR 0202 on public nodes.
- [ ] N-5 and N-6 stay open, as the passes above say.
- [ ] Before the Safe signs, the conditions of the passes above stand.

## After the reviewer's pass of the third term: the tests with expiries fail without them (2026-12-30, spec ADRs 0200 and 0202)

**Commit:** on `feat/vote-args-path` after `62faac37` (pull request #111)
**Author:** Claude
**Scope:** `test/fork/MainnetLaunch.fork.t.sol`: a helper, a new test, two tests that call the
helper, and three comments. No source, script or deploy path changes: the bytecode is the one the
pass of `36d0f751` reviewed. In the app, a comment of `buildVotesCall`
(`packages/core/src/delegation/vote.ts`), and the posting gas of ADR 0202, to which the senders
now add a tenth (`postingGas` in `packages/core/src/delegation/user-operation.ts`).

### What is done with the five findings

| ID | What is done |
| --- | --- |
| S-1 | Fixed. `_assertEveryLinkBelowTheManagerLinkExpires` builds a voice as the gas tests do and fails unless every link below the manager link carries the `TimestampEnforcer` as its second caveat, with the terms `(0, linksExpireAt)` and no args, and the manager link none. The two tests with expiries call it on three links and on the longest chain, after their measures, so no figure changes. A new test, `test_Launch_EveryLinkBelowTheManagerLinkStopsAtItsExpiry`, casts a voice of two, three and eight links a second before the expiry, and expects `TimestampEnforcer:expired-delegation` at it. With the pass's mutant, `_caveatsOnTree` returning the enforcer's caveat alone, the three fail on "a link's caveats: 1 != 2" |
| S-2 | Fixed: the comment at `:1518-1519` says "the wallet's first stake on each of its entries". The author's row of the section before is not edited |
| S-3 | The costliest voice's test keeps its name. Its comment says what it compares: the largest voice keeps no less gas to spare than the longest chain on one entry and than three links on as many entries, and between other voices the spare need not grow. ADR 0200, not pushed yet, says it the same way in its Decision, its "Measures" and its alternatives, with the pass's figures from "The grid": on 32 entries the fourth link costs 310,035 and each past it 355,322 to 355,654, and the voice nearest its limit is the longest chain on one entry |
| S-4 | Not changed, as the pass asks for nothing. No test holds the formula from above |
| S-5 | Fixed in the suite's comment ("whose four hooks a redemption calls for that link as it calls every caveat's"), in the comment of `vote.ts` ("eight links, the seven below the manager link with an expiry") and in ADR 0200's Decision |

### The posting gas

`postingGas` returns the node's estimate and a tenth more, rounded up: `gas + (gas + 9) / 10`.
`gasEstimateL1Component` does not pad its estimate, and the interface's documentation recommends a
tenth before the value is used to submit a transaction (`src/node-interface/NodeInterface.sol` in
`OffchainLabs/nitro-contracts`). Every sender of ADR 0202 adds the padded value. The figures of ADR
0202's table are the estimates before the tenth. No test of this folder runs the senders.

### Runs

| Check | Result |
| --- | --- |
| `forge build --force --deny warnings` | 124 files, no warning |
| `forge test`, with no node given | 13 suites: 362 pass, 0 fail, 6 skipped. Each of the six fork suites skips itself without its node |
| The launch's fork suite, on the local fork of 1155 at block 13,158,143 | 54 pass, 0 fail, 2 skipped, the two the section before names |
| `RaiseUpgradeDelay.fork.t.sol`, on the same fork | 4 pass |
| The three tests with expiries, with the pass's "no expiry" mutant applied to the file, then taken out | 3 fail, on "a link's caveats: 1 != 2". The file's hash after is its hash before |
| `forge coverage --report summary`, with no node given | 362 pass, 6 skipped. `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46 |
| `forge fmt`, on a copy of the file before and after the change | No line this change adds would change. The two older lines (`:1103`, `:1105`) still would |
| `bun run format:check`, `lint`, `typecheck`, `test`, `build` | Each exits 0: `packages/core` 1,339 pass and 67 skipped, `apps/web` 1,318 pass |

Not run: `slither`, `storage-layout/check.sh` and the four fork suites of 13579, since no source
changes. No transaction was sent to any chain.

### Open

- [ ] A `contract-reviewer` read of this fix of S-1.
- [ ] Nothing holds the formula from above (S-4), and the 150,000, the 60,000 and the 10,000 of
      the transaction's sum are still pinned by no case.
- [ ] On a path deeper than a quest, eight links that expire need more than the app gives on one
      entry, as the pass says. The app votes on quests only.
- [ ] The suite's sum and the app's are still two texts kept by hand.
- [ ] N-5 and N-6 stay open, as the passes above say.
- [ ] Before the Safe signs, the conditions of the passes above stand.

## Reviewer pass of the fixes of S-1 to S-5 (2026-12-30, commit `c3176683`, spec ADRs 0200 and 0202)

**Reviewed:** 2026-12-30, every run below on that day
**Commit:** `c3176683` on `feat/vote-args-path` (pull request #111), the range `62faac37..c3176683`;
this section is uncommitted
**Reviewer:** the `contract-reviewer` agent, the session that wrote the pass of the third term
**Scope:** `test/fork/MainnetLaunch.fork.t.sol` and the comment of `vote.ts` (`c3176683`), ADR 0200
as corrected, the section above, and `postingGas` (`478d905e`), read against the documentation it
cites. Nothing under `contracts/src`, `contracts/script` or `contracts/storage-layout` changed in
the range, nor `foundry.toml`, `remappings.txt`, `soldeer.lock` or `.env.example`, and the log
gains the section above only. The suites ran in the worktree, the fork ones against the local
anvil fork of 1155 at block 13,158,143 with `--no-storage-caching`, and the mutants on a copy of
`contracts/` outside it. No transaction went to a chain, no node but the local fork was asked
anything, and no `bun` command ran. One page was read on GitHub:
`src/node-interface/NodeInterface.sol` of `OffchainLabs/nitro-contracts`, on its `main` branch
**Toolchain:** forge 1.7.1, solc 0.8.23

S-1, S-2, S-3 and S-5 are closed, and S-4 stays as the last pass accepted it. The three tests that
sign expiries now fail without them and on a wrong one: with the last pass's mutant they fail on "a
link's caveats: 1 != 2", with the expiry a second later on "its terms", and the new test fails
when its cast is checked at the expiry rather than a second before it. The 68 lines the gas tests
log are the last pass's to the unit, so no figure moved. The comments, `vote.ts` and ADR 0200 say
what the grid measured. One finding, informational: the check reads a voice it builds after the
measures, so a test that set `linksExpireAt` after its measures would still pass it (T-1). The
tenth `postingGas` now adds is the one the interface's documentation recommends.

### Runs

| Check | Result |
| --- | --- |
| `git diff 62faac37..c3176683` under `contracts/` | `test/fork/MainnetLaunch.fork.t.sol` +67/-12 and `SECURITY_REVIEW.md` +55/-0, the section above |
| `forge build --force --deny warnings` | 124 files, no warning |
| `forge test`, with no node given | 13 suites: 362 pass, 0 fail, 6 skipped; no warning |
| The launch's fork suite, on the local fork | 54 pass, 0 fail, 2 skipped, the two of the last pass |
| Its 68 logged lines of gas, against the last pass's | The same lines, to the unit. The new test logs none |
| `RaiseUpgradeDelay.fork.t.sol`, on the same fork | 4 pass |
| `forge coverage --report summary`, with no node given | 362 pass, 6 skipped. `src/QuestVoteEnforcer.sol` 100%: lines 246/246, statements 321/321, branches 54/54, functions 46/46 |
| The three tests with expiries under `forge coverage`, on the fork | The new test passes; the two gas tests skip themselves, as before |
| Four mutants on a copy, each against the thirteen gas tests and the new one | "The mutants" |
| `forge fmt --check`, on a copy of the suite | No line of the range would change. The two older lines still would (`:1103`, `:1105`) |
| The documentation of `gasEstimateL1Component`, `NodeInterface.sol` of `OffchainLabs/nitro-contracts` (`main`) | "This method also doesn't pad the estimate as gas estimation normally does. If using this value to submit a transaction, we'd recommend first padding it by 10%." |

### The mutants

| Mutant | Tests that fail |
| --- | --- |
| No expiry: `_caveatsOnTree` returns the enforcer's caveat alone, the last pass's mutant | 3: the two tests with expiries and `test_Launch_EveryLinkBelowTheManagerLinkStopsAtItsExpiry`, on "a link's caveats: 1 != 2" |
| The expiry a second later than `linksExpireAt` | The same 3, on "its terms" |
| The new test's cast checked at the expiry, not a second before | 1: the new test, "a second before its expiry the voice is not cast" |
| `linksExpireAt` set after the measures of `test_Launch_LinksThatExpireFitTheGasTheAppGivesThem` | None: the test logs 947,265 and 1,914,062, the figures without expiries, and passes (T-1) |

### The five findings

| ID | Status | Evidence |
| --- | --- | --- |
| S-1 | Closed | `_assertEveryLinkBelowTheManagerLinkExpires` (`:1929-1953`) asserts, on every link below the manager link, the enforcer's caveat then the `TimestampEnforcer` with the terms `(0, linksExpireAt)` and no args, and no `TimestampEnforcer` on the manager link. The two gas tests call it on 3 links and on the longest chain (`:1603-1604`, `:1653-1654`), and `test_Launch_EveryLinkBelowTheManagerLinkStopsAtItsExpiry` (`:1611-1629`) casts 2, 3 and 8 links a second before the expiry and expects the framework's refusal at it, as the probe of the last pass did. The first two mutants above fail the three. The new test also runs in a coverage build, where the gas tests skip |
| S-2 | Closed | `:1518-1519` say "the wallet's first stake on each of its entries, the costlier one" |
| S-3 | Closed | The test keeps its name, which the fix left optional. Its comment (`:1631-1638`) names the two voices the largest is compared with, and says the spare need not grow between other voices. ADR 0200's Decision, "Measures" and alternatives give the grid's figures: 310,035 for the fourth link on 32 entries and 355,322 to 355,654 for each past it, about 14,000 less a link on one entry, and the longest chain on one entry as the voice nearest its limit |
| S-4 | Accepted, no change | The fix asked for nothing. No test holds the formula from above, as the Open lists say |
| S-5 | Closed | `:1590-1592`: "whose four hooks a redemption calls for that link as it calls every caveat's". `vote.ts:280-281` and ADR 0200's Decision: eight links, the seven below the manager link with an expiry |

ADR 0200 is corrected in place, where the fixes of S-3 and S-5 said it would not be edited: it is
not pushed yet, and what it decides, 5,000 for each link past the third on each entry past the
first, is unchanged. Whether an accepted ADR that is not pushed may be corrected so is for the
task-verifier to read against `workflow.md`. ADR 0202 is corrected in place the same way.

### The posting gas

`postingGas` (`user-operation.ts:108-128`) returns `gas + (gas + 9) / 10`: the estimate and a
tenth of it rounded up, and 0 where the node answers 0. Its three callers, `keySubmitter`
(`user-operation.ts:436`), `handleOpsGas` (`own-vote.ts:438`) and the send of
`use-delegation-env.ts` (`:182`), add that value, and nothing else reads the node interface. On the
fork the estimate is 0, so no figure of the suite moves. Read, not run: the app's tests that pin
the rounding.

### One finding of this pass

| ID | Severity | Location | Failure scenario | Fix |
| --- | --- | --- | --- | --- |
| T-1 | Info | `test/fork/MainnetLaunch.fork.t.sol:1929-1953` (`_assertEveryLinkBelowTheManagerLinkExpires`), called at `:1603-1604` and `:1653-1654` | The check builds a voice again after the measures and reads that one, not the voices measured. It holds while each test sets `linksExpireAt` before its measures, as both do. A test that set it after would measure links that do not expire and still pass: on a copy, `test_Launch_LinksThatExpireFitTheGasTheAppGivesThem` so changed logs 947,265 and 1,914,062 and passes. The helper's comment and the new test's ("so that they measure links that expire") say a little more than the check does | None required. If wanted: check the measured voices inside `_assertVoicesFitTheAppsGas` when `linksExpireAt` is set, or call the helper before the measures as well |

### What this pass did not verify

- The app's five checks and its vitest suites, which the section above lists.
- The four fork suites of 13579, slither and the storage layout check: no source changes.
- That 1155's node runs the version of the interface whose documentation I read, on `main`.

### Verdict

**PASS** for `62faac37..c3176683`. S-1, S-2, S-3 and S-5 are closed and S-4 stays as accepted. No
source, script or deploy path changed, so the bytecode, the storage and the Safe's batch are those
of the pass of `36d0f751`. T-1 is optional.

### Open

- [ ] T-1, optional.
- [ ] Nothing holds the formula from above (S-4), and the 150,000, the 60,000 and the 10,000 of
      the transaction's sum are still pinned by no case.
- [ ] The other open items of the two sections above stand.

## After the reviewer's pass of the fixes: the tests with expiries check their links before they measure (2026-12-30, spec ADRs 0200 and 0202)

**Commit:** on `feat/vote-args-path` after `f829071d` (pull request #111)
**Author:** Claude
**Scope:** `test/fork/MainnetLaunch.fork.t.sol`: the order of two tests, and two comments. No
source, script or deploy path changes. In the spec, the index's rows of ADRs 0200 and 0202 and two
sentences of ADR 0202; in the app, one word of the comment of `postingGas`.

### What is done with T-1

Fixed, the second way the pass gives. The two tests with expiries call
`_assertEveryLinkBelowTheManagerLinkExpires` right after they set `linksExpireAt` and before they
measure, so the voices they then measure are built from the state the helper checks. With the
pass's mutant, `linksExpireAt` set after the measures of
`test_Launch_LinksThatExpireFitTheGasTheAppGivesThem`, that test now fails on
"a link's caveats: 1 != 2". The helper's comment and the new test's say what is checked: the
voices the tests build, before they measure.

The task-verifier's last read of the range asked for three sentences, now written: the index's row
of ADR 0200 says the largest voice keeps no less gas to spare than the longest chain on one entry
and than three links on as many entries, and ADR 0202 says that the limit grows by the estimate
and a tenth, and that the interface's documentation recommends the tenth.

### Runs

| Check | Result |
| --- | --- |
| The thirteen gas tests and the expiry test, on the local fork of 1155 at block 13,158,143 | 14 pass. Their 68 logged lines of gas are those of the pass, to the unit |
| The pass's mutant, `linksExpireAt` set after the measures, applied to the file, then taken out | `test_Launch_LinksThatExpireFitTheGasTheAppGivesThem` fails on "a link's caveats: 1 != 2". The file's hash after is its hash before |
| The launch's fork suite, on the same fork | 54 pass, 0 fail, 2 skipped |
| `forge test`, with no node given | 13 suites: 362 pass, 0 fail, 6 skipped |
| `forge fmt`, on a copy of the file | No line this change adds would change. The two older lines (`:1103`, `:1105`) still would |
| `oxfmt --check` on `user-operation.ts` | Passes |

Not run: coverage, slither, the storage layout check and the four fork suites of 13579, since no
source changes. No transaction was sent to any chain.

### Open

- [ ] Nothing holds the formula from above (S-4), and the 150,000, the 60,000 and the 10,000 of
      the transaction's sum are still pinned by no case.
- [ ] The other open items of the sections above stand.

## Testnet deployment of the enforcer v3 (2026-12-31, spec ADRs 0203 and 0204)

v3 on 13579, on a new proxy, Timelock and implementation, with the domain tree it reads and the
backing of its links. Every transaction was sent from test account 1 (`0x0478…0F74`, OWS
`trust-testing-account1`, HD index 0): OWS signed it without broadcasting, its signer was recovered
from the signed bytes and compared with `0x0478…0F74`, and only then was it sent. No line of
`contracts/src` changes: the source is the one the passes above reviewed.

**Rehearsal.** The same sequence ran first on a local fork of 13579 at block 10,620,562: the graph
script's four calls, the four deposits, then the deploy script through the same signing relay.
Every read below passed there first. The three creations sent to 13579 carry the same data, by
keccak, as on the fork.

**The tree** (`packages/core/scripts/setup-enforcer-graph.ts --send`), four transactions to the
MultiVault:

| What | Transaction | Block |
| --- | --- | --- |
| The predicates `of` `0xf971…30c9`, `is domain of` `0x53ad…1f83`, `is subdomain of` `0x8231…2eea` and `has delegation account` `0x1580…43a1` (ADR 0204), pinned as the Things of 1155 | `0x16c40e492533386bb868fbdf7c411b29b400e42e53dcf0d5911bd8fe83679d0f` | 10,620,714 |
| The DAO level `(DAO, of, intuition.box)`, `0xd2bc…2cc8` | `0xb5739bdcd863ecf4e0c8deabd088e390743df8f496bcc285552410dce9495bc4` | 10,620,716 |
| The quests' link `(Intuition.box Quest, is domain of, the DAO level)`, `0xe272…bc2e` | `0x429e82cf366c0781cbf1f3959e120b9d3bb69117e53a3927ace949150ef05ca3` | 10,620,717 |
| The three quests' links `(quest, is subdomain of, Intuition.box Quest)`: `0x7ec9…b27d`, `0xd49f…5e5e`, `0xff83…25cf` | `0xa2af5421ee6b42574f51fae189649013fc3b5cc4cfbccbffd35c5fb0bc49c07f` | 10,620,719 |

**The backing.** The vault gives the creator of a triple no shares when it pays exactly the
triple's cost (ADRs 0154, 0163), so test account 1 deposited the vault's minimum deposit on each of
the four links, on the default curve, with `deposit(0x0478…0F74, link, 1, 0)`, each simulated
first: `0xa2911b90a56dbc3f28f9ceb81432e42eefdd5594e136d9e34fbc89098a4f838e` (block 10,620,730),
`0x3afebfe285bafe3aa9c5269894af85f5d4d02d791d333468f984ef17b47da120` (10,620,732),
`0xd5fe280eaedbee6e5ed53cbfd0043ed361371a81822d881ab07d4cb8369e6bac` (10,620,733) and
`0x26d5e151f0deeae66f0656f64f8c8708dd12b692e51ad8aaf307389cc4250536` (10,620,735). `getShares`
then read 9,875,000,000,000,000 shares of test account 1 on each link.

**The contracts** (`contracts/script/DeployQuestVoteEnforcer.s.sol`, `forge script --broadcast
--unlocked --slow` against a local relay that had OWS sign each transaction as above), from commit
`79ffcd19`, test account 1 in every role the Safe holds on 1155 (ADR 0203):

| Contract | Address | Transaction | Block |
| --- | --- | --- | --- |
| `QuestVoteEnforcer`, the implementation | `0xa8aB7A48066Db42642794f8baFd523E1863A9BA7` | `0xa6e0bba29620d0ba90540e7a60b17458587f34a5ea4709997624f14ef1085736` | 10,620,758 |
| `TimelockController` | `0x1acFFBd365e6D0F7b8897112DDC78e7FBC625f1D` | `0x2b11e6e08b37c49026411b14f43d8c903bec9d06655075bb1733233fba4faa91` | 10,620,759 |
| `ERC1967Proxy`, the address the app calls | `0x20810F394228c5108d258B340914Dd6BebD2e0d1` | `0xdd7f4b3d45b9fc2db3dcd388195f8eafc4baf02cde8c4d0d5bd73352a0c0d384` | 10,620,761 |

Each receipt reads status 1, from `0x0478…0F74`.

**Read back on 13579**, on the proxy: `getTermsInfo` decodes 224-byte terms; `owner()` and
`pauser()` are `0x0478…0F74`; `timelock()` is the Timelock above; `isAdmin` is true for
`0x0478…0F74` and for Jeremie's `0x868f…Daf0`; `paused()` is false; `DAO_ID()` is `0xd2bc…2cc8` and
`IS_DOMAIN_OF_ID()` is `0x53ad…1f83`. The ERC-1967 implementation slot holds `0xa8aB…9BA7`; the
implementation's initializer is locked (`type(uint64).max`) and the proxy's version is 1. The
Timelock's `getMinDelay()` is 0; `0x0478…0F74` holds its proposer, executor and canceller roles and
not its admin role, which the Timelock holds.

**Explorer.** `testnet.explorer.intuition.systems` now redirects to
`intuition-testnet.edge.calderaexplorer.xyz`, which serves the Etherscan-style `/api` and no
`/api/v2`. The three contracts were verified with `forge verify-contract --verifier blockscout`
against that host's `/api/` ("Pass - Verified" for each), then confirmed by polling
`/api?module=contract&action=getsourcecode&address=…` for each: `QuestVoteEnforcer`,
`TimelockController` and `ERC1967Proxy`, solc `v0.8.23+commit.f704f362`, optimized at 200 runs,
ABI present, and the proxy read as a proxy of `0xa8aB…9BA7`. The earlier enforcer `0xEF4b…28C6`
reads as not verified on that host, although its verification was confirmed on 2026-12-08 on the
explorer of then.

**The manifest.** `packages/core/deployments/13579.json`, written by
`packages/core/scripts/write-enforcer-manifest.ts --chain 13579 --write` from forge's broadcast
record after its checks against the chain. Its `hasDelegationManagerId` is `has delegation account`
(ADR 0204), whose pin and transaction `predicateAtoms` records. The earlier enforcer `0xEF4b…28C6`
stays on chain, and the app no longer reads it.

**What test account 1's key can do.** It holds the Safe's roles on 13579 at a delay of 0: whoever
holds it can pause the enforcer, change its admins and upgrade it at once, on 13579 only.

### Open

- [ ] No vote, delegation or relay has been sent to the new proxy yet. No delegation window is open
      on 13579: the last session an admin scheduled ended on 2026-12-18.

## The credit of the third term and of the posting gas (2026-12-31, spec ADRs 0200 and 0202)

The section of the reviewer's pass of the third term says that `bb0c246a` is co-written with
chenyiheng162-byte, as its trailer says. The third term was not their proposal: it is one of the
alternatives of spec ADR 0190, taken up for findings N-10 and N-11. What chenyiheng162-byte found,
in their first review of #111, is the gas of posting a transaction's data, which `8e06263c` adds
(spec ADR 0202) under a trailer that names only Claude. The history stays as it is: the commit that
writes this section carries their credit, and `CONTRIBUTORS.md` says the same. No code changes.

## Two names of the review of the deploy script's check that the repository does not hold (2026-12-31, spec ADRs 0198 and 0199)

The section "After the task-verifier's pass of the change above: the ADRs' numbers, and four
corrections" and the reviewer's pass of the deploy script's check of distinct term ids, both of
2026-12-30, name the commit a `contract-reviewer` pass started on and a backup ref of
`feat/graph-domains` from before ADRs 0194 and 0195 were renumbered 0198 and 0199. Both were local
and neither was pushed. That commit is `f2c5335d` with the ADRs' old numbers: from one to the other,
`git diff` changes 19 lines, and each only by those numbers, as the reviewer's pass checked and as
this section checked again. Read `f2c5335d` where they are named. No code changes.
