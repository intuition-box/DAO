# 0215. A voting account's approval is read from the chain's first block

**Status:** Accepted (user, 2026-12-31). Taking the first block out of the read and out of the
setup's context is Claude's, within that decision
**Date:** 2026-12-31
**Supersedes in part:** 0019 (log scans start at the enforcer's deployment block: no longer the
scan of a voting account's approval)
**Follows:** 0012 (a wallet approves its voting account for deposits only), 0198 (the Safe's
approvals are read from the chain's first block), 0203 (v3 on 13579, on a new proxy)
**Details:** `packages/core/src/delegation/voting-account.ts` (`readVotingAccountState`),
`packages/core/src/delegation/account-setup.ts` (`SetupContext`),
`apps/web/src/delegation/use-voting-account.ts`, `apps/web/src/delegation/use-account-setup.ts`

## Context

The MultiVault keeps approvals in a mapping with no getter, so the app reads a wallet's approval
of its voting account from the vault's `ApprovalTypeUpdated` logs: the pair's last one is the
approval in force. ADR 0019 started that scan, as every log scan, at the manifest's `deployBlock`,
the enforcer's deployment, since "a voting account is approved and redeemed through only in the
delegation flow, which needs the enforcer, so nothing of ours predates it".

An approval is the vault's, and outlives the enforcer it was given under. On 13579, v3's
deployment (ADR 0203) moved `deployBlock` to block 10,620,761. Read on 13579 at block 10,638,018:
test account 1 approved its voting account `0xb6387Fa120e00122ae0A861D85bdfcE8FF933f96` for
deposits at blocks 9,657,998 and 9,659,881, before that deployment. Since then the app reads such
a voting account as not approved: the profile shows it so, and the setup asks the wallet for the
approval again. v3's launch on 1155 moves the block there the same way.

`readApprovals`, which the Safe's scheduling script uses, already reads from the chain's first
block (ADR 0198).

## Decision

- **A voting account's approval is read from the chain's first block,** as `readApprovals` reads
  the Safe's. `readVotingAccountState` takes no first block, and the setup's context
  (`SetupContext`) none.
- **The other log scans keep the manifest's `deployBlock`** (ADR 0019).

## Alternatives considered

- **Keep the deployment block, and let the wallet approve again:** one more transaction, and a
  profile that says the voting account is not approved until then, for every wallet that approved
  before an enforcer's deployment.
- **Start the scan at the first enforcer's deployment block, kept in the manifest:** one more
  number per chain to keep right, for the same answer.

## Consequences

- The read asks the node for one pair's logs from block 0. On 2026-12-31 the public RPC of 13579
  answered that range for test account 1, and the public RPC of 1155 answers the wider scan of
  `readApprovals` in under a second (ADR 0198). A node that refuses the range fails the read, and
  the profile and the setup show its error.
- A wallet that approved its voting account before v3's deployment reads as approved again, and
  the setup plans no approval for it.
