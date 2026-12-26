import { STAGES } from "@intuition-box/core/dao/stage";
import { z } from "zod";

/** What a view is narrowed to and how it is shown, a param of the page's address for each. */
export type ViewParams = Record<string, string | null>;

/**
 * What a view shows and how, all of it in the page's address, so a view can
 * be shared as a link. A value the address doesn't have, or that no view
 * knows, reads as the default. The words searched are apart (use-view.ts).
 */
export interface ViewAddress<S extends ViewParams> {
  /** What its tabs change, "stage"; null without tabs. */
  tab: keyof S | null;
  read: (params: URLSearchParams) => S;
  /** The address with some of the view changed: defaults are left out, and so are other params left alone. */
  write: (params: URLSearchParams, change: Partial<S>) => URLSearchParams;
}

/** The address of a kind of view, by its params. Each reads anything, and falls back to its default. */
export function viewAddress<S extends ViewParams, Input>(
  tab: keyof S | null,
  schema: z.ZodObject<
    z.ZodRawShape,
    z.UnknownKeysParam,
    z.ZodTypeAny,
    S,
    Input
  >,
): ViewAddress<S> {
  const keys = Object.keys(schema.shape);
  const read = (params: URLSearchParams) =>
    schema.parse(Object.fromEntries(keys.map((key) => [key, params.get(key)])));
  const defaults = read(new URLSearchParams());
  return {
    tab,
    read,
    write: (params, change) => {
      const next = new URLSearchParams(params);
      const view = { ...read(params), ...change };
      for (const key of keys) {
        const value = view[key];
        if (!value || value === defaults[key]) next.delete(key);
        else next.set(key, value);
      }
      return next;
    },
  };
}

/** The view of a content type's items, by stage. */
export const STAGE_VIEW = viewAddress(
  "stage",
  z.object({
    /** One stage, or all of them. */
    stage: z.enum(STAGES).nullable().catch(null),
    /** The visitor's own: what they proposed, or hold a stake on. */
    mine: z.enum(["proposed", "backed"]).nullable().catch(null),
    layout: z.enum(["list", "board", "cards"]).catch("list"),
    /** `next`: what comes next in each stage (view-items.ts). `members`: by the members' vote. */
    order: z.enum(["next", "support", "members", "newest"]).catch("next"),
  }),
);

export type StageViewState = ReturnType<typeof STAGE_VIEW.read>;
