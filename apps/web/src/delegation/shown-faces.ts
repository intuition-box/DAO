import type { Who } from "@intuition-box/core/delegation/atlas-signals";

/** Faces stacked beside a count. */
export const FACES = 4;

/** The first accounts of a list whose faces are shown. */
export const shownFaces = (who: Who) => who.accounts.slice(0, FACES);
