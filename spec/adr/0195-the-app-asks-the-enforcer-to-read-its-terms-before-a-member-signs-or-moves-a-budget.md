# 0195. The app asks the enforcer to read its terms before a member signs or moves a budget

**Status:** Accepted (user, 2026-12-29): the read before the setup's first step and before a save
signs, proposed by saulodigital in their review of #112, with the code and its tests. The sentence,
what counts as a refusal, the read before a run that signs no link and the read before a relay are
Claude's, reported to the user
**Date:** 2026-12-30
**Supersedes in part:** 0168 (the app signs with no read of the enforcer)
**Follows:** 0161 (no v3 on 13579), 0163 (v3 on a new proxy), 0186 (the enforcer reads only the
224-byte terms), 0191 (a revert or no data is the contract's answer, a node's failure is not)
**Details:** `packages/core/src/delegation/manager-link.ts` (`requireReadableTerms`) and
`read-failure.ts`; `apps/web/src/delegation/use-account-setup.ts` (`run`) and
`use-my-delegations.ts` (`save`, `passOn`); `packages/core/src/test/fake-network.ts`
(`getTermsInfo`)

## Context

The app signs one layout of terms, 224 bytes, for the enforcer its manifest names (ADR 0168). That
ADR also took out the read of the enforcer that came before a signature, since the read served to
choose between two layouts.

An enforcer that does not read those terms refuses every link the app signs: `getTermsInfo` reverts
`InvalidTermsLength`. 13579's enforcer is one, since it predates the domain tree (ADR 0161). A
manifest that names a wrong address gives the same result.

The review of #112 by saulodigital showed what a member meets there. The setup runs to its end: the
wallet sends the float and the budget, the voting account is deployed, the wallet signs the manager
link and the link is shared. A save signs a delegation and says it is saved. The app reads the
enforcer 0 times on the way. The first thing to fail is a vote, days later.

## Decision

- **Before the first step of a setup run, the app asks the enforcer to read the terms of the
  manager link the wallet signs** (`getTermsInfo`, on the address the manifest names). It asks
  whatever the first step is: a transfer, a deployment, a signature or the link's publication.
- **Before a save signs a delegation or a relay, and before a voice is passed on, it asks the same
  with the terms of the member's manager link.** A delegation and a relay have the layout of the
  link they stand on, so the enforcer reads all three or none.
- **A refusal stops the action before anything is sent or signed.** The member reads one sentence:
  "Delegation is not available on this network yet: your wallet can still vote".
- **A refusal is the contract's own answer:** a revert, or no data where the address holds no
  contract, as ADR 0191 tells them (`isTheContractsAnswer`). A node or a network that fails says
  nothing of the enforcer: its error is shown as it is, and the member tries again.
- **The read refuses and adapts nothing.** The app still signs one layout, and `IS_DOMAIN_OF_ID()`
  stays a setting, not a test of the version (ADR 0168).
- **An action that signs nothing asks nothing.** A save that only revokes goes through, so a member
  can always take a voice back.

## Alternatives considered

- **Ask only when the run signs the manager link,** as the proposed patch did: a run that signs no
  link still moves TRUST. A member who funds the voting account again, or who adds a second
  browser, would pay for an enforcer that reads nothing the app signs.
- **Ask with the terms of each delegation and relay:** one read per signature for the same answer,
  since the app builds every link with one encoder.
- **Check the manifest when the app is built:** the enforcer is upgradeable (ADR 0110), so what it
  reads can change after the build, and a build has no node to ask.
- **Decode the terms in the app only (`decodeEnforcerTerms`):** it says what the app expects, not
  what the deployed contract reads.

## Consequences

- On 13579, until its enforcer reads the 224-byte terms, nobody sets up or saves a delegation with
  this app, and the member reads why before anything moves. ADR 0168's open point stays open:
  deploy v3 there, or take the enforcer out of that manifest.
- A wrong enforcer address in a manifest is caught by the first member who starts the setup,
  before the wallet sends anything.
- One more read per setup run, per save that signs and per voice passed on.
- The follow and the recovery sign again, with the browser key, what a member already gave. They
  ask nothing.
- The fake network of the tests answers `getTermsInfo` as the contract does: it reverts on another
  length, on an address word with stray upper bytes and on a depth past 8. A test that signs such
  terms through the setup or a save now fails.
