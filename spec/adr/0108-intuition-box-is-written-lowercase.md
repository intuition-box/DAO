# 0108 — intuition.box is written lowercase, at the start of a sentence too

**Status:** Accepted (Wieedze, 2026-12-17)
**Date:** 2026-12-17
**Details:** the app's copy, docs and metadata under `apps/web/`; `spec/CONTEXT.md`

## Context

The brand was written two ways: the glossary and most of the app write `intuition.box`, while
seventeen places in `apps/web/src` wrote `Intuition.box` (the members page, the onboarding, the
quests page, the docs visuals and `og:site_name`). Several of those were at the start of a
sentence. The docs pages had the same split.

The lower-case form is the brand's own mark, so capitalization is not used to start a sentence.

## Decision

- Write `intuition.box` everywhere in prose, including the start of a sentence and titles.
- The on-chain name `Intuition.box Quest` keeps its capital I, since it is an atom already on
  Intuition (ADRs 0004 and 0008) and its label is never changed.
- `Intuition Box` stays only where the app matches the existing membership atoms.

## Alternatives considered

- **Capitalize at the start of a sentence**: follows ordinary English, but leaves the brand as
  two names in the same page and departs from the glossary and the app's own title.
- **Keep the capital everywhere**: also consistent, but contradicts the glossary and the brand
  mark, and would rename the app's title and most of its copy.

## Consequences

- Copy around the brand reads `intuition.box members`, `intuition.box DAO` and
  `intuition.box missions`, wherever they fall in a sentence.
- A search for `Intuition.box` outside specs finds only the on-chain `Intuition.box Quest`.
