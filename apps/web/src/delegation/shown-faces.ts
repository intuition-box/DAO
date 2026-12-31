import type {
  AtlasSignals,
  Who,
} from "@intuition-box/core/delegation/atlas-signals";
import type { Address } from "viem";

import { RELATION_ORDER } from "./relations";

/** Faces stacked beside a count. */
export const FACES = 4;

/** The first accounts of a list whose faces are shown. */
export const shownFaces = (who: Who) => who.accounts.slice(0, FACES);

/** The faces a summary shows: the first relation's first few accounts. */
export const firstRelationFaces = (
  atlas: AtlasSignals | undefined,
): Address[] => {
  if (!atlas) return [];
  const first = RELATION_ORDER.find((r) => atlas[r].accounts.length > 0);
  return first ? shownFaces(atlas[first]) : [];
};
