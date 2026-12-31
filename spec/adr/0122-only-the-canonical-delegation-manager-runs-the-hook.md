# 0122 — Only the canonical DelegationManager runs the enforcer's hook

**Status:** Accepted (user, 2026-12-22)
**Date:** 2026-12-22
**Details:** PR #83 (finding 4), `contracts/src/QuestVoteEnforcer.sol` (`onlyDelegationManager`,
`initialize`, `DELEGATION_MANAGER()`), `contracts/script/DeployQuestVoteEnforcer.s.sol`
(`DELEGATION_MANAGER`), `contracts/storage-layout/QuestVoteEnforcerStorage.json`, ADRs 0004,
0039, 0113, 0114, 0115, 0118

## Context

`beforeHook` accepted any caller. Like the framework's stateful enforcers, it keyed the use flags
by `msg.sender`. A caller other than the DelegationManager wrote flags under its own address,
which nobody read, and read `disabledDelegations` on itself, which gated nothing on the real
manager. Two things stayed open to any caller. It could emit `DelegationUsed` events that name
real wallets, hashes and quests, which an indexer or the resolution script had to filter by their
`delegationManager` field. And it could create a set of flags under its own address, which a
later version could misread. The review of PR #83 asked for one caller (finding 4).

The canonical Delegation Framework v1.3.0 DelegationManager is
`0xdb9B1e94B5b69Df7e401DDbedE43491141047dB3` on 13579 and on 1155, at its CREATE2 address
(`CLAUDE.local.md`). The fork suites check its code on 13579.

## Decision

- `beforeHook` reverts `NotDelegationManager(caller)` for any `msg.sender` except the
  DelegationManager of the settings. The check comes after the pause (ADR 0117) and before
  anything the hook carries is read.
- The DelegationManager is a setting, `Config.delegationManager`, set once by `initialize`
  (ADR 0115). `initialize` refuses zero (`ZeroAddress`) and an address without code
  (`NoCodeAt(account)`). `DELEGATION_MANAGER()` returns it, named like the other settings
  (ADR 0113). Only an upgrade through the Timelock changes it.
- In storage, it is appended after `used`, at offset 11 of the namespace (ADR 0114). Nothing is
  deployed yet, so the struct baseline of ADR 0118 is regenerated with the new member.
- The deploy script names the canonical address as a constant, `DELEGATION_MANAGER`, the same on
  every chain. It refuses a chain where that address holds no code, and it logs the address.
- The use flags stay keyed by `msg.sender`, which is now always the DelegationManager.
  `isUsed(delegationManager, delegationHash, questId)` and the `DelegationUsed` event keep their
  shape for the app and the resolution script, and a version that accepts a second manager needs
  no migration of the flags.

## Alternatives considered

- **Any caller, as before**: the events and the stray flags stay open.
- **A constant in the contract**, like `SIMPLE_FACTORY`: no storage read, but the address sits
  in the bytecode. The unit suites would have to place their mock at the canonical address, and a
  chain whose framework sits elsewhere would need another implementation.
- **An immutable of the implementation**: no storage read either, but every new implementation
  must be built with the same address, and the proxy's state does not say which manager it trusts.
- **A list of managers**: more surface to check, and nothing needs a second manager.
- **Drop `msg.sender` from the flags' key**: one hash less per vote, but `isUsed` changes its
  signature for the app and the scripts, and a second manager later would need a migration.

## Consequences

- Every vote through the enforcer comes from the canonical DelegationManager. A chain signed for
  any other manager, or a direct call, reverts before any rule is read: a unit fuzz over callers,
  and a fork test that redeems through a second v1.3.0 DelegationManager.
- The implementation refuses every caller, since its setting is zero: a delegation that names it
  can never vote.
- The hook reads one more setting: a cold storage read (2,100 gas) on the first hook of a
  transaction, and a warm one (100 gas) on each later hook of the same transaction.
- Moving to another framework version, whose DelegationManager has another address, is an upgrade
  through the Timelock, visible 7 days ahead. Its delegations are signed again in any case, since
  the manager's address is part of their EIP-712 domain.
