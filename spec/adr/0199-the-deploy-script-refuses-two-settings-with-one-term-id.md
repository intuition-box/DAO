# 0199. The deploy script refuses two settings with one term id

**Status:** Accepted (Claude, 2026-12-30), on the reviewer's recommendation for finding P-1,
after the user asked whether the finding could be fixed; reported to the user with the alternative
of a check in `initialize`
**Date:** 2026-12-30
**Extends:** 0126 (the enforcer is deployed by the Foundry script only), 0187 (`initialize` checks
that its seven term ids are created terms)
**Follows:** 0140 (the settings of 1155 are constants of the script), and finding P-1 of the
reviewer's pass of the whole enforcer v3
**Details:** `contracts/script/DeployQuestVoteEnforcer.s.sol` (`SameTermId`,
`_checkDistinctTermIds`), `contracts/test/DeployQuestVoteEnforcer.t.sol` ("Two settings with one
term id"), `contracts/.env.example`, `contracts/SECURITY_REVIEW.md` (finding P-1)

## Context

`initialize` refuses a zero id and an id nobody created (ADR 0187). It accepts the same id for two
of its seven settings: the DAO, the collection, `best of`, `is subdomain of`, `is domain of`,
`starts_on` and `ends_on`.

The enforcer tells its claims apart by their predicate alone. With one atom for `best of` and `is
subdomain of`, `(X, best of, S)` and `(X, is subdomain of, S)` are one triple. A delegated vote for
a listed admin on the entry X of the session S then leaves the admin holding a link that hangs X
from S, which no admin filed. The same holds for `best of` and a schedule predicate.

On 1155 the seven ids are constants of the script (ADR 0140) and differ. On another chain the
script reads them from the environment, where a copied line gives two variables one value. Both
are created atoms, so the script's reads of the vault and `initialize` pass.

## Decision

**`deploy` reverts `SameTermId(first, second, termId)` when two of the seven term ids are equal.**
It names the two settings by their variables, in the order of `Config`. The check comes after the
pins of 1155 and before any read of the chain, on every chain.

`initialize` does not change, so the source the reviewer passed on `8d9b2bcd` is the source that
is deployed.

## Alternatives considered

- **Check in `initialize`:** it would hold for a deployment that does not go through the script,
  with 21 comparisons more in the runtime. The contract's source would change after its review,
  days before its deployment, for a case the pins of 1155 rule out, and ADR 0126 has every
  deployment go through the script. It stays open for the next change of the contract's source.
- **Compare only the predicates:** the DAO is a triple and the six others are atoms, so the
  script's reads of the vault already refuse the DAO's id given for an atom, or an atom's for the
  DAO. Comparing all seven needs no reasoning about which pairs can meet, and names such a mistake
  for what it is, one id in two variables.
- **Check after the reads of the vault:** a setting that carries another's id of the wrong kind
  would keep its earlier name (`NotAnAtom`, `NotATriple`). The check would then need a vault, so
  only the fork suites, which no pull request runs, would test it. Before the reads it is pure, and
  the suites of every pull request test it.
- **Leave it to the runbook:** the script already refuses every other wrong setting it can name.

## Consequences

- A deployment by the environment with a copied id stops before anything is sent, with the two
  variables named.
- On 1155 a pin names the wrong setting first (`NotTheMainnetValue`), as before.
- On another chain, the DAO's triple given as a predicate, or an atom of the settings given as the
  DAO, is refused as `SameTermId` where it was refused as `NotAnAtom` or `NotATriple`. Two tests of
  the fork suite of 13579 took such ids: they now take a term that is no setting, and a third test
  keeps the two cases under their new error.
- A deployment that calls `initialize` without the script is not covered.
- The check is pure, so its tests run without a fork: one for `best of` and `is subdomain of`, one
  fuzz test over every pair of the seven, and one for the pin's precedence on 1155.
