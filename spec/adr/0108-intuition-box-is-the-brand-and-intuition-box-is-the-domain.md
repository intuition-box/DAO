# 0108 — Intuition Box is the brand, and intuition.box is the domain

**Status:** Accepted (Saulo, 2026-12-19)
**Date:** 2026-12-19
**Details:** the app's copy, docs and metadata under `apps/web/`; `packages/ui`; `spec/CONTEXT.md`

## Context

The brand was written two ways: the glossary and most of the app wrote `intuition.box`, while
seventeen places in `apps/web/src` wrote `Intuition.box` (the members page, the onboarding, the
quests page, the docs visuals and `og:site_name`). The docs pages had the same split.

Writing the brand as its domain makes the name and the address one string: `intuition.box` is
both the organization and a link. That is a domain hack, and it loses the name where the address
is not meant, such as a message, a filter or a legal name. The organization is Intuition Box
(Intuition Box LLC), and `intuition.box` is its website and domain.

## Decision

- Write `Intuition Box` in copy and docs for the organization and its app, including the start
  of a sentence and titles (`Intuition Box DAO`, `Intuition Box members`, `Intuition Box missions`).
- Keep `intuition.box` for URLs and domain names (`https://intuition.box`, `dao.intuition.box`),
  for code identifiers such as package paths, and for on-chain atoms.
- The on-chain name `Intuition.box Quest` keeps its capital I and dot, since it is an atom
  already on Intuition (ADRs 0004 and 0008) and its label is never changed.
- The DAO's atom stays `intuition.box`; membership keeps accepting both `intuition.box` and
  `Intuition Box`.

## Alternatives considered

- **Write `intuition.box` everywhere**: the brand's own mark, but it makes the brand and the
  domain one string, a domain hack that reads as a link and does not match the legal name.
- **Write `Intuition.box` everywhere**: keeps the dot and still blends the name with the
  domain, without matching either the organization's name or the domain.
- **Keep the split as it was**: leaves the brand written two ways in the app and docs.

## Consequences

- Copy around the brand reads `Intuition Box members`, `Intuition Box DAO` and
  `Intuition Box missions`, wherever they fall in a sentence.
- `intuition.box` remains in URLs, in code identifiers and in the on-chain `intuition.box` atom
  and `Intuition.box Quest` collection; `Intuition.box` otherwise no longer appears in copy.
- The "Members decide" value seeded into `dao-values.ts` keeps its on-chain description with
  `intuition.box`, since changing it would pin a second atom and claim.
- A search for `Intuition.box` finds only the on-chain `Intuition.box Quest`.
