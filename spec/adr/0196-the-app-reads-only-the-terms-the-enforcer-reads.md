# 0196. The app reads only the terms the enforcer reads

**Status:** Accepted (user, 2026-12-29): the decoder refuses an address word with stray upper
bytes, the one difference from Solidity's decoding that saulodigital's review of #112 measured, and
the encoders of the shorter terms go. That the decoder reads no shorter layout, and that the follow
signs none again, are Claude's, reported to the user
**Date:** 2026-12-30
**Supersedes in part:** 0168 (the follow signs a delegation of a shorter layout again in 224 bytes,
at the depth it decodes from it)
**Follows:** 0162 (the two kinds of the 224-byte terms), 0168 (the app signs only the 224-byte
terms), 0186 (the enforcer reads only the 224-byte terms)
**Details:** `packages/core/src/delegation/quest-vote-enforcer.ts` (`decodeEnforcerTerms`,
`hasCanonicalAddresses`, `questVoteCaveat`), `chain-verification.ts` (`acceptedTerms`), `follow.ts`
(`rebuilderOf`); `packages/core/src/test/older-terms.ts`

## Context

The enforcer reads one layout of terms, 224 bytes, and reverts on every other length (ADR 0186).
It decodes them with Solidity's `abi.decode`, which also reverts on an address word whose upper 12
bytes are not zero.

The app's decoder, `decodeEnforcerTerms`, read more than that. It still read the 96, 128 and 160
bytes of the enforcers before v3, and gave them a depth of 5, the default the contract no longer
has. It read an address in the lower 20 bytes of its word, whatever stood above them. So it gave a
wallet, a cap and a depth to terms the enforcer refuses.

The chain check made up the difference itself: it refused the other lengths and tested the address
words before it decoded. The other callers asked the decoder alone: the vote's plan for a link's
cap and kind, the read of a delegation's terms, the follow, the publisher.

Three encoders of the shorter layouts were left. Tests, three fork suites and a testnet script
called them, and so did the app's own builder: `questVoteCaveat` encoded 96 bytes that its caller
then replaced with the 224.

## Decision

- **`decodeEnforcerTerms` returns null for what `getTermsInfo` reverts on:** a length other than
  224 bytes, an address word whose upper 12 bytes are not zero, a depth past `MAX_PATH_HOPS`. The
  96, 128 and 160 bytes are such lengths.
- **The rule on the address words lives with the decoder** (`hasCanonicalAddresses`). The chain
  check asks that function and keeps its own fault for it, `non-canonical-terms`.
- **The encoders of the shorter layouts go,** with their lengths, the default depth and the kind
  `delegation` of the 96-byte terms. `questVoteCaveat` takes every field and encodes the 224 bytes.
- **The follow signs again only a delegation the enforcer reads,** at the depth it signed. It
  refuses a delegation in a shorter layout as one that carries no terms of this deployment.
- **The two kinds of terms stay** (ADR 0162): a manager link when the terms name a manager and no
  delegate link, linked terms otherwise. Terms that name both stay linked terms with a manager,
  which the chain check, the manager link's check and the read of a delegation's terms refuse, where
  the contract reads a manager link.

## Alternatives considered

- **Keep the four lengths in the decoder and let each caller refuse:** what the code did. The chain
  check refused, the other callers did not, and each new caller would have to remember.
- **Keep reading the shorter layouts to follow or show an old delegation:** the enforcer refuses
  it at the vote, so a delegation signed again from it, or a cap shown for it, stands on nothing.
- **Keep the encoders for the tests:** a module of the app would export encoders of layouts nobody
  signs. The tests that show such terms are refused cut them from today's terms with one helper,
  `olderTerms`.
- **Name the terms by the contract's own test, a manager or none:** it changes every caller that
  reads a kind, for terms the app never signs and already refuses.

## Consequences

- A link in a shorter layout that names the manifest's enforcer has no cap, no domain and no kind
  in the app: the vote's plan gives it a cap of 0, it is no manager link and no own vote, and the
  recovery lists it with no quest and no cap.
- The publisher finds the delegate link a published delegation names with this decoder, to
  withdraw its position when that link is disabled (ADR 0039). For a delegation in a shorter layout
  it finds none, and withdraws once the delegation itself is disabled.
- The follow no longer has a depth to give a 160-byte delegation. No screen calls the follow today.
- The tests of the vote's plan build their links in 224 bytes, at the depths the app signs (ADR
  0159).
- The fork suites and the testnet script that forged terms with the old encoders forge them in 224
  bytes. Like the rest of those suites, they wait for an enforcer on 13579 that reads these terms
  (ADR 0168's open point).
