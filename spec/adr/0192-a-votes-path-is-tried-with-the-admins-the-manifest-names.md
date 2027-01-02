# 0192. A vote's path is tried with the admins the manifest names

**Status:** Accepted (user, 2026-12-29): the app takes the admins it tries for a path from the
manifest, proposed by saulodigital in their review of the stack. That a manifest without them stays
valid and gives the path no admin is Claude's, reported to the user
**Date:** 2026-12-29
**Follows:** 0014 (one manifest per chain), 0111 (what the manifest names), 0127 (the script that
writes it), 0133 (the Safe owns the admin list), 0139 (the Safe is the enforcer's only admin on
1155), 0154 (every link is given the path up to the DAO)
**Details:** `packages/core/src/delegation/quest-vote-enforcer.ts` (`enforcerManifestSchema`,
`EnforcerDeployment`) and `domain-tree.ts` (`readVotePath`);
`apps/web/src/voting/use-own-vote.ts` and `apps/web/src/delegation/use-delegate-vote.ts`

## Context

Every vote a delegation account casts gives the enforcer the path up to the DAO and, for each hop,
a listed admin who holds shares on the hop's link (ADR 0154). The enforcer does not give its list:
`isAdmin` answers for one address. So the app tries the addresses of a list it has, and the
enforcer confirms each (`readVotePath`).

That list was `VITE_QUEST_ADMINS`, the setting that names the wallets whose schedules and
membership stakes the app trusts. Nothing ties it to the enforcer's list. On 1155 the enforcer's
only admin is the DAO's Safe (ADR 0139), and a setting that names personal wallets alone gives the
path no listed admin. The app then names an address the enforcer does not list, and the enforcer
refuses every vote a browser key casts (`NotAnAdmin`).

The manifest already records the admins the enforcer listed when it was written: the script reads
them from the `AdminSet` events (ADR 0127). The app did not read that field.

## Decision

- **The app reads the manifest's `admins`.** `EnforcerDeployment` carries them, checksummed, in the
  manifest's order. A zero address, or one that is not an address, makes the manifest invalid, as
  for its other addresses.
- **A path is tried with those admins.** The own vote, the carrier's vote and the delegate's vote
  give them to `readVotePath`. It still asks the enforcer for each (`isAdmin`) and takes, for each
  hop, the first listed one who holds the hop's link.
- **A manifest without `admins` stays valid** and gives the path no admin: the vote names the zero
  address and the enforcer refuses it by name. Every shipped manifest names its admins, and a test
  says so.
- **`VITE_QUEST_ADMINS` keeps everything else it decided:** the schedules the app trusts, so the
  dates' witness of a delegated vote too, the membership approvals and the admin controls.

## Alternatives considered

- **Keep the setting:** one more value to set by hand on each deployment, and a wrong one stops
  every vote a browser key casts, with nothing in the app that says why.
- **Both lists, the manifest's first:** covers a list changed after the manifest was written, but
  two sources for one fact, and the second one is the setting this change stops relying on.
- **Read the list on chain, from the `AdminSet` events:** always current, at the price of a scan of
  the enforcer's logs from its deployment block before every vote.
- **A getter on the enforcer that returns the list:** a change to the contract, for a list the
  manifest already holds.
- **Refuse a manifest without `admins`:** the app would treat the enforcer as not deployed, and
  the delegation flows would stop for a field only the path needs.

## Consequences

- A vote's path no longer depends on `VITE_QUEST_ADMINS`. The setting must still name the Safe on
  1155 for the app to show the quests the Safe schedules and for a delegate's vote to find its
  dates (ADR 0139): that is a step of the launch, not of this change.
- When the Safe changes the enforcer's admin list (ADR 0133), the manifest follows, with a release
  of the app. Until then the app does not try a newly listed admin for a path. A delisted one is
  dropped as before, since the enforcer says no.
- The testnet scripts keep their own copy of 13579's admins, and the resolution script its own read
  of the field. Neither is changed here.
