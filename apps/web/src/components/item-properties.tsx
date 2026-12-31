import type { ReactNode } from "react";

import { STAGE_LABEL, type Stage } from "@intuition-box/core/dao/stage";

import { LOCALE } from "@/lib/locale";

import { ItemProperty } from "./item-page";
import { PersonLink } from "./person-link";
import { StageIcon } from "./stage-icon";
import { SupportBar, type SupportBarProps } from "./support-bar";

/** The properties every content type has in its item's panel, worded once. */

export interface StagePropertyProps {
  stage: Stage;
  /** Its type's own word for it, "Nominated". */
  label?: string;
  /** What the stage means now, under it. */
  children?: ReactNode;
}

export function StageProperty({
  stage,
  label = STAGE_LABEL[stage],
  children,
}: StagePropertyProps) {
  return (
    <ItemProperty label="Stage">
      <span className="flex items-center gap-2">
        <StageIcon stage={stage} />
        {label}
      </span>
      {children && <span className="mt-0.5 block text-muted">{children}</span>}
    </ItemProperty>
  );
}

/** What is staked on it, and by how many. */
export function SupportProperty({ support }: SupportBarProps) {
  const backers = support?.backers ?? 0;
  return (
    <ItemProperty label="Support">
      <SupportBar support={support} />
      {backers > 0 && (
        <span className="block text-muted">
          From {backers} {backers === 1 ? "account" : "accounts"}
        </span>
      )}
    </ItemProperty>
  );
}

export interface ProposedPropertiesProps {
  /** The account that put it forward. */
  by: string;
  /** Its name on Intuition, or its short address. */
  name: string;
  /** Its profile image, when it has one. */
  image?: string | null;
  at: string;
  /** What it did, "Nominated". */
  verb?: string;
}

/** Who put it forward, and the day they did. */
export function ProposedProperties({
  by,
  name,
  image,
  at,
  verb = "Proposed",
}: ProposedPropertiesProps) {
  return (
    <>
      <ItemProperty label={`${verb} by`}>
        <PersonLink address={by} name={name} image={image} />
      </ItemProperty>
      <ItemProperty label={`${verb} on`}>
        {new Date(at).toLocaleDateString(LOCALE, {
          day: "numeric",
          month: "short",
          year: "numeric",
        })}
      </ItemProperty>
    </>
  );
}
