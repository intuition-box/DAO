# 0131 — The DAO's Safe on Intuition starts at one signature of three

**Status:** Accepted (user and Jeremie, 2026-12-22)
**Date:** 2026-12-22
**Supersedes in part:** 0124 (a threshold of 2, and signers named later)
**Follows:** 0110 (the upgradeable enforcer), 0124 (a new Safe on Intuition mainnet 1155)
**Details:** `contracts/script/DeployQuestVoteEnforcer.s.sol` (`_checkSafe`, `MIN_SAFE_THRESHOLD`);
the meeting of 2026-12-22 with Jeremie

## Context

ADR 0124 creates the DAO's Safe on Intuition mainnet 1155 with three signers and a threshold of 2,
and the deploy script refuses a Safe that fewer than 2 signers drive. At the meeting of 2026-12-22,
the user and Jeremie named the signers and chose speed while the DAO is being built: the contract
will change often in the weeks after the launch.

The names are Trust Name Service names. Its registry on 1155,
`0x3220B4EDbA3a1661F02f1D8D241DBF55EDcDa09e` (named in `0xIntuition/intuition-rs` PR #197), works
as ENS does. Read on 2026-12-22, each name below belongs to its address, and each address carries
the name back as its reverse name.

## Decision

- **Three signers, read in TNS**: wieedze.trust `0xc634457aD68b037E2D5aA1C10c3930d7e4E2d551`
  (also confirmed by its owner), saulo.trust `0xF3c0ce43A91648bcb17465a325031Ddf90294109` and
  zet.trust `0x25d5C9DbC1E12163B973261A08739927E4F72BA8`. The user accepted TNS's two-way match
  without asking the two others.
- **The threshold is 1 at creation.** Any one signer acts alone.
- **The user created the Safe through Den's Safe interface** (safe.onchainden.com), from
  wieedze.trust, on 2026-12-22: `0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658`. It is a Safe 1.3.0
  L2, the version that interface creates on 1155, from Safe's eip155 deployment (singleton
  `0xfb1bffC9d739B8D520DaF37dF666da4C687191EA`, factory
  `0xC22834581EbC8527d974F8a1c97E1bEA4EF910BC`), with the CompatibilityFallbackHandler 1.3.0
  `0x017062a1dE2FE6b99BE3d9d37841FeD19F573804`, no module, no guard and no setup call. Read back
  on chain the same day: the three owners and no other, a threshold of 1, a nonce of 0; the
  singleton, the factory and the handler have the code hashes that Safe's `safe-deployments`
  registry lists for them.
- **The Safe raises it to 2 or 3 of 3 once the DAO is in production**, by its own
  `changeThreshold`. Its signers decide when, and which of the two.
- **On 1155, the deploy script checks that the Safe's owners are exactly the three signers given in
  its environment.** It no longer requires a threshold of 2.

## Alternatives considered

- **2 of 3 from the start (ADR 0124)**: two signers to gather for every pause, admin change and
  upgrade while the contract still changes every few days.
- **3 of 3**: one lost key and the Safe is stuck.
- **One wallet now, a Safe later**: moving the pause, the admin list and the Timelock's roles to a
  Safe would take several transactions, where a Safe changes only its threshold.
- **A SafeL2 1.4.1 created by a transaction sent by hand** (prepared on 2026-12-22): Den's
  interface creates 1.3.0 on 1155, and nothing in the enforcer or the deploy script depends on the
  Safe's version. 1.3.0 is also the version of Intuition's own MultiVault admin Safe on 1155
  (`0xbeA18ab4c83a12be25f8AA8A10D8747A07Cdc6eb`, 4 of 8). The user kept the 1.3.0 Safe.

## Consequences

- One stolen signer key is enough to pause the votes, change the admin list (ADR 0133) and, while
  the upgrade delay is 0 (ADR 0132), upgrade the enforcer at once. ADR 0130 bounds what an
  upgraded version can do: no TRUST leaves a voting account, and every deposit lands on its
  owner's wallet.
- Anyone can register a `.trust` name. An owner address read wrong would hold every power alone at
  1 of 3; the two-way match is what the user relied on.
- One lost key changes nothing: either other signer still signs.
- Safe's own app does not serve 1155 (Safe's registry lists no deployment there); Den's interface
  and its transaction service for Intuition do. That interface stands between the signers and the
  Safe: a compromised hosted interface could show one transaction and have another signed. The
  user accepts that risk while the DAO is being deployed, at its small scale (2026-12-22); a check
  of each Safe operation outside the interface is left for later.
- Raising the threshold is one Safe transaction. The Safe keeps its address, so the enforcer and
  the Timelock change nothing (ADR 0115).
- The docs' security model says that one signer acts alone until the threshold is raised.
- Testnet 13579 has no Safe contracts; the rehearsal keeps a test wallet (ADR 0119).
