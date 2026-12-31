import type { LucideIcon } from "lucide-react";

import type { Ring } from "./orbit";

/** The three heights one looks from: oneself, the DAO, all of Intuition. */
export const HEIGHTS = ["you", "dao", "intuition"] as const;
export type Height = (typeof HEIGHTS)[number];

export const HEIGHT_LABEL: Record<Height, string> = {
  you: "You",
  dao: "The DAO",
  intuition: "Intuition",
};

/** How something looks in the sky. */
export type Look =
  | {
      kind: "person";
      address: string;
      isMember: boolean;
      image?: string | null;
    }
  | { kind: "item"; icon: LucideIcon; isLive?: boolean }
  | { kind: "app"; name: string; image?: string }
  | { kind: "dao" }
  | { kind: "network" };

/** Something in the sky, around whoever the scene is about: it has a page of the app, or a site of its own. */
export type Body = BodyLook & ({ to: string } | { href: string });

interface BodyLook {
  id: string;
  name: string;
  look: Look;
  ring: Ring;
  /** The claim that puts it there, when there is one: its three names. */
  claim?: readonly [string, string, string];
  /** What there is to say of it, when no claim does. */
  note?: string;
}

/** What one sees from a height. */
export interface Scene {
  height: Height;
  middle: Pick<Body, "name" | "look">;
  bodies: readonly Body[];
  /** Who was in the middle one height below: one goes up from there. */
  from?: string;
  /** Accounts that staked in the last week, each a star. */
  stars?: readonly string[];
  /** What one is looking at, in a sentence. */
  caption: string;
}
