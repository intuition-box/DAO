# Proposal: the predicate between domain levels

**Status:** proposal, 2026-12-20; updated 2026-12-22 with the team's final ontology, as
corrected by Wieedze in ADR 0134 (reference PR #100). `best of` keeps its two votes for
proposals and entries; the domain links are `is domain of` and `is subdomain of`. Related:
issue #73, `spec/plan/dao-delegation-domain.md`, ADR 0031, ADR 0134, PR #100.

## The question

The DAO delegation plan makes the domains a fixed tree:

```
(DAO, of, intuition.box)          root
└── Intuition.box Quest           (Intuition.box Quest, is domain of, (DAO, of, intuition.box))
    └── Quest 1                   (Quest 1, is subdomain of, Intuition.box Quest)
        └── entries               (entry, best of, Quest 1)
```

A proposal also keeps `(Quest 1, best of, Intuition.box Quest)`; see the final ontology.

The final ontology is settled (2026-12-22), as corrected in ADR 0134 in reference PR #100.
Only `is domain of` takes the DAO's triple as its object; a quest's `is subdomain of` claim
names the quests' atom. The enforcer reads that claim through a new setting, the
`is subdomain of` atom, set once at `initialize`, so a proposal no admin has scheduled gets
no vote through it. The rest of the change is graph/backfill, and contract work now goes
through PR #100, which links this pull request under the `contract` label. The choice still
affects how the graph is read, how future values and budget lines are scoped, and how the
migration is backfilled.

The options seen so far are:

- **A. `best of` everywhere.** Use `best of` for the domain links too. Not adopted.
- **B. `is part of` for domains, `best of` kept for entries.** Not adopted for the lower levels (see the 2026-12-21 decision); retained as the fallback for the Quests→DAO link.

## Decision (2026-12-21)

The team decided to keep `best of` for the quest↔Quests link and the entry↔quest link:
`(quest, best of, Quests)` and `(entry, best of, quest)`, both checked with `BEST_OF_ID`.
That settles the two lower levels and needs no new triples for existing quests. The
Quests→DAO link is still open and is not read by the contract today; the recommendation
below proposes a predicate for it, with the options argued above.

## Final ontology (2026-12-22)

Wieedze corrected the 2026-12-22 call summary; ADR 0134 records these forms in reference
PR #100:

1. **Root:** `(DAO, of, intuition.box)`, the DAO of intuition.box. Anyone can create
   `(DAO, of, X)` on the same model.
2. **Domain:** `(Intuition.box Quest, is domain of, (DAO, of, intuition.box))`, created
   once. `Intuition.box Quest` is the existing quests atom (ADR 0123). Only `is domain of`
   takes the DAO's triple as its object; budget and the other domains follow the same
   pattern.
3. **A quest in the tree:** `(Quest 1, is subdomain of, Intuition.box Quest)`, created by
   the app when an admin schedules the quest. A quest's claim names the quests' atom, not
   the whole domain triple. Deeper levels use `is subdomain of` too.
4. **`best of` keeps its two votes:** `(Quest 1, best of, Intuition.box Quest)` for a
   proposal, and `(entry, best of, Quest 1)` for an entry.
5. **Delegation scope:** on a domain, a delegation covers all its quests; on a subdomain, a
   single quest.
6. **Enforcer:** reads claim 3 through a new setting, the `is subdomain of` atom, set once
   at `initialize`, so a proposal no admin has scheduled gets no vote through it.

Per-quest rulesets (number of winners, duration) are a likely next step. No `is ruleset of`
design is needed now; note the direction only.

## Option A: `best of` everywhere

The domain links become `(Quests, best of, DAO)` and `(quest, best of, Quests)`. Entries
stay `(entry, best of, quest)`.

**Graph reading.** `best of` is a ranking or choice relation: it says one thing was chosen
over others. A quest is not "best of" the Quests collection; it is a member or part of it.
Using `best of` for containment mixes two meanings. If a node can have several `best of`
parents, a quest may belong to several domains, and the scope depends on which edges exist.
If the contract pins the DAO and Quests ids, a user-created edge cannot widen a fixed scope,
but the semantic mismatch remains for readers and for future content types.

**Enforcer.** The contract would check `(quest, BEST_OF_ID, Quests_ID)` and
`(Quests_ID, BEST_OF_ID, DAO_ID)`, alongside `BEST_OF_ID` for entries. That is two uses of
one predicate with different meanings. The check is mechanically simple, but the code and
the docs have to explain that `best of` means "is a member of" at one level and "was chosen
as an entry" at another.

**Future values and budget lines.** Values and budget lines are naturally parts of a domain
or quest. `best of` would say a budget line was chosen over another line, which is a choice,
not containment. It would also make every line a candidate "best of" its parent, which is
not the intended hierarchy. `best of` is the right predicate for entries and proposals,
where people compete and vote; it is the wrong predicate for containment.

**Migration.** Existing quests are linked `(quest, best of, Intuition.box Quest)`. Keeping
`best of` avoids new triples for the quest→collection link. But the DAO→Quests link and any
future domain links still need a decision, and the semantic mismatch stays.

## Option B: `is part of` for domains, `best of` kept for entries

The domain links become `(Quests, PART_OF_ID, DAO)` and `(quest, PART_OF_ID, Quests)`.
Entries stay `(entry, best of, quest)`. `PART_OF_ID` is a new immutable.

**Graph reading.** `is part of` expresses containment and hierarchy. It matches the tree in
the plan: a quest is part of Quests, Quests is part of the DAO. A single-parent tree makes
the ancestor query deterministic: the domain of a quest is its `is part of` parent, then
that parent's parent, and so on. If the DAO later needs a domain with multiple parents,
the graph can carry multiple `is part of` edges, but the enforcer must define the traversal
and cycle rule; the first deployment should keep the fixed single-parent tree.

**Enforcer.** The contract checks the fixed `DAO_ID` and `Quests_ID`, then
`(quest, PART_OF_ID, Quests_ID)` and `(Quests_ID, PART_OF_ID, DAO_ID)`. Entries still use
`BEST_OF_ID` to their quest. A delegation on the DAO works for every quest in the tree; on
Quests, every quest; on one quest, that quest only. The check has one predicate per meaning:
containment for domains, contest for entries. A user-created `(quest, PART_OF_ID, X)` must
not widen a fixed domain; the fixed ids and depth rule from ADR 0031 continue to apply.

**Future values and budget lines.** Values and budget lines can be claimed with `is part of`
against the domain or quest they belong to. That fits the intent: this fee is part of this
domain; this budget line is part of this quest. `best of` remains for choices among entries
and proposals. Later, a values domain can be added without overloading the entry predicate.

**Migration.** Existing quests need `(quest, PART_OF_ID, Quests)` triples. The existing
`(quest, best of, Intuition.box Quest)` link can stay as provenance, but it must not be used
for scope. If the contract deploys with `PART_OF_ID`, the enforcer address changes unless a
proxy is used; the plan already defers the redeploy until the delegation-account rework, so
the predicate change should be combined with that one redeploy. The migration must quantify
which quests and delegations are affected and whether old signatures need re-signing. A
proxy upgrade does not solve semantic continuity: it keeps the address, not the meaning.

## Why B is the better default

- It keeps the two meanings separate: containment for domains, contest for entries.
- It matches the fixed tree and makes scope deterministic.
- It fits future values and budget lines, which are parts of domains, not winners of contests.
- It avoids overloading `best of` with a hierarchy meaning that readers and the enforcer
  would have to reinterpret.
- The cost is new triples and a new immutable, plus a migration/backfill plan. That is
  smaller than the long-term cost of a hierarchy encoded as a contest.

## What Option B left open (settled by the final ontology)

Option B was the fallback while the team decided. The settled 2026-12-22 ontology, corrected
in ADR 0134, resolves its open points:

- Root `(DAO, of, intuition.box)`; domain `(Intuition.box Quest, is domain of, (DAO, of,
  intuition.box))`, created once.
- Each quest links to the quests atom with `is subdomain of`; only `is domain of` takes the
  DAO's triple as its object. `(Quest 1, best of, Intuition.box Quest)` stays as one of the
  two `best of` votes, not as the scope edge.
- Backfill adds the domain/subdomain triples; the remaining question is how many quests and
  delegations need re-signing.

## Recommendation (final, 2026-12-22)

Record the final ontology (ADR 0134) and implement it as graph data:

- `(DAO, of, intuition.box)` at the root, and `(Intuition.box Quest, is domain of, (DAO, of,
  intuition.box))` once for the collection.
- `(Quest 1, is subdomain of, Intuition.box Quest)` for each quest; deeper levels use `is
  subdomain of` too.
- Keep `(Quest 1, best of, Intuition.box Quest)` and `(entry, best of, Quest 1)`; `best of`
  keeps its two votes and does not grant domain scope.

The enforcer reads the `is subdomain of` claim through the `is subdomain of` atom setting,
set once at `initialize`. Contract work, including that setting, goes through reference PR
#100 under the `contract` label; its ADR 0134 records these forms. Update
`spec/plan/dao-delegation-domain.md` and `inDomain`, backfill the domain/subdomain triples,
and keep the short ADR pointer. Tests: a delegation on a domain votes on every quest under
it; on a subdomain, only that quest; a proposal no admin has scheduled gets no vote through
`is subdomain of`; a user-created edge outside the fixed tree does not widen scope; and a
delegation signed before the change is re-checked under the new semantics.

## Resolved / still open

Resolved by the 2026-12-22 call, as corrected in ADR 0134: the root, domain and subdomain
forms; `best of` keeps its two votes; the enforcer reads `is subdomain of` through its
`initialize` setting; contract work goes through PR #100.

Still open: how many quests and delegations need backfill or re-signing, and the per-quest
ruleset model (noted above, not designed here).
