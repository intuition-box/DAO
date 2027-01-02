# 0206. "Revoke everything" disables every live link in one operation of the voting account

**Status:** Accepted (user, 2026-12-31): "Revoke everything" cuts every live link the app finds in
one operation, and the member then sets up again, so that the wallet opens as few popups as it
can. That one live link keeps the operation it had, that the batch runs the account's own
`disableDelegation`, that a link already disabled is left out and a link listed twice refused
before the batch is built, and the call gas are Claude's, approved by the user the same day
**Date:** 2026-12-31
**Supersedes in part:** 0197 (one user operation per link, and the order in which the links are
revoked)
**Follows:** 0012 (the voting account's operations: the wallet signs, then sends `handleOps`), 0039
and 0060 ("revoke everything" disables the manager link)
**Details:** `packages/core/src/delegation/revocation.ts` (`revokeManagerLinks`);
`apps/web/src/delegation/use-manager-security.ts` (`revokeEverything`)

## Context

ADR 0197 made "Revoke everything" disable every live link the wallet signed from its voting
account, one user operation per link: the wallet signs each operation, then sends it, two wallet
popups for each link. A member whose wallet holds a link signed for an earlier version of the app
beside the one the app accepts opens four. ADR 0197 left open whether one operation disables them
all, and in which order the links go: the reader's, so that a member who stopped halfway kept the
links read last.

On 2026-12-31 the user asked for fewer popups: cut everything, then set up again.

The framework (v1.3.0) runs a batch for the EntryPoint: `DeleGatorCore.execute(ModeCode, bytes)`
with `CALLTYPE_BATCH`. Under `EXECTYPE_DEFAULT` a call that reverts reverts the batch, and under
`EXECTYPE_TRY` each call is tried alone. The account's own `disableDelegation` is
`onlyEntryPointOrSelf`, so a call the account makes to itself passes, and it forwards to the
`DelegationManager`, which reverts `AlreadyDisabled` on a hash it has disabled before.

## Decision

- **One user operation disables every live link.** With two links or more, the voting account's
  operation is one batch (`CALLTYPE_BATCH`, `EXECTYPE_DEFAULT`) of the account's own
  `disableDelegation`, one call per link. The wallet signs it once on the HybridDeleGator domain,
  then sends one `handleOps`: two wallet popups, whatever the number of links.
- **One link alone keeps its operation:** the account's `disableDelegation` as the operation's
  call, the one `revokeManagerLink` sends and every revocation of the stress test ran on 13579.
- **The order no longer means anything.** The batch disables every link or none, so no member is
  left halfway, which is what the order was for. The links go in the reader's order, as before.
- **The batch leaves out what would revert it.** Before it is built, each link is read from the
  `DelegationManager`, and one already disabled is left out: its call would revert the whole batch.
  A link listed twice is refused for the same reason, and with no link left nothing is signed or
  sent. Each disable is then simulated from the voting account, so a refusal comes back before the
  wallet signs.
- **Call gas:** 300,000 for the first link, the gas every revocation ran with on 13579, and 100,000
  for each link past it, the margin the batch of the model before the delegation account took.
- ADR 0197's alternative "One user operation that disables every link" is this decision. It is
  built here, and the user's question on it needs no note for later.

## Alternatives considered

- **One operation per link (ADR 0197):** two popups for each link, and a failure after one landed
  leaves the member with some links live.
- **A batch under `EXECTYPE_TRY`:** a disabled link would not revert it, but the EntryPoint would
  log the operation as a success when a call failed, and the member could be told that everything
  is revoked while a link is still live.
- **Calls to the `DelegationManager` itself,** as `buildRevocationUserOp` of the model before the
  delegation account sends: one call less per link. The account's own `disableDelegation` keeps
  each call of the batch the one a single link runs.
- **The accepted link in one operation, the earlier ones in another:** four popups again.

## Consequences

- "Revoke everything" opens two wallet popups, the signature then the transaction, for any number
  of live links, where it opened two for each.
- A failure revokes nothing: every link is still live, the security view is not read again, and
  the link the browser keeps is not forgotten. ADR 0197's "when one fails after another landed, the
  security view is read again at once" no longer happens, and the hook's test of it is removed.
- The operation's call gas grows by 100,000 for each link past the first, and the transaction's
  gas, which `buildHandleOpsCall` computes from it, with it.
- `revokeManagerLink` stays: the scripts and the fork tests revoke one link with it.
