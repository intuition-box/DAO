import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";

import { RELATIONS } from "@intuition-box/core/delegation/atlas-signals";
import {
  NO_FILTERS,
  type DelegateFilters,
} from "@intuition-box/core/delegation/delegate-filters";
import { z } from "zod";

/** A number of people, from the address, where anyone may write anything. */
const least = z.coerce.number().int().min(0).catch(0);

/** `?trust=2&skill=Rust&skill=Solidity&tool=Figma`: a param for each kind of proof, one for each skill and each tool. */
function read(params: URLSearchParams): DelegateFilters {
  const proof = { ...NO_FILTERS.proof };
  for (const relation of RELATIONS)
    proof[relation] = least.parse(params.get(relation) ?? 0);
  return {
    proof,
    skills: params.getAll("skill"),
    tools: params.getAll("tool"),
  };
}

function write(
  params: URLSearchParams,
  { proof, skills, tools }: DelegateFilters,
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const relation of RELATIONS) {
    if (proof[relation] > 0) next.set(relation, `${proof[relation]}`);
    else next.delete(relation);
  }
  next.delete("skill");
  next.delete("tool");
  for (const skill of skills) next.append("skill", skill);
  for (const tool of tools) next.append("tool", tool);
  return next;
}

const isSameAs = (a: DelegateFilters, b: DelegateFilters) =>
  `${write(new URLSearchParams(), a)}` === `${write(new URLSearchParams(), b)}`;

/**
 * The filters beside the people one may delegate to, in the page's address as
 * the rest of what the view shows (ADR 0180), so that Back from someone's page
 * finds them. They answer at once, and a slider that moves reaches the address
 * when it is let go: the browser takes so many changes of it and no more.
 */
export function useDelegateFilters(): [
  DelegateFilters,
  (next: DelegateFilters, isMoving?: boolean) => void,
] {
  const [params, setParams] = useSearchParams();
  const kept = useMemo(() => read(params), [params]);
  /** What was asked for and the address doesn't have yet. */
  const [asked, setAsked] = useState<DelegateFilters | null>(null);
  if (asked && isSameAs(asked, kept)) setAsked(null);
  const change = (next: DelegateFilters, isMoving = false) => {
    setAsked(next);
    if (isMoving) return;
    setParams((prev) => write(prev, next), {
      replace: true,
      preventScrollReset: true,
    });
  };
  return [asked ?? kept, change];
}
