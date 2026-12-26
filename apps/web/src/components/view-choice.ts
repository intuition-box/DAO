import type { LucideIcon } from "lucide-react";

export interface ViewOption<V extends string | null = string | null> {
  value: V;
  label: string;
  /** For a layout, which shows what it looks like. */
  icon?: LucideIcon;
}

/** One thing a view lets the visitor pick, among a few: its stage, its order, its groups. */
export interface ViewChoice {
  /** What it picks, "Stage of the quests". */
  label: string;
  value: string | null;
  options: readonly ViewOption[];
  onPick: (value: string | null) => void;
}

/** A choice among values that are known: a control gives back a text, which is one of them or is left out. */
export const viewChoice = <V extends string | null>({
  onPick,
  ...choice
}: {
  label: string;
  value: V;
  options: readonly ViewOption<V>[];
  onPick: (value: V) => void;
}): ViewChoice => ({
  ...choice,
  onPick: (value) => {
    const option = choice.options.find((o) => o.value === value);
    if (option) onPick(option.value);
  },
});
