import { useState } from "react";

import type { Relation } from "@intuition-box/core/delegation/atlas-signals";
import {
  NO_FILTERS,
  filterCount,
  toggled,
  type DelegateFilters as Filters,
  type FilterOption,
  type FilterOptions,
} from "@intuition-box/core/delegation/delegate-filters";
import { Button } from "@waveso/ui/button";
import { Checkbox } from "@waveso/ui/checkbox";
import { Slider } from "@waveso/ui/slider";

import { RELATION_LABEL, RELATION_ORDER } from "@/delegation/relations";

/** The least number of people behind one relation, set on a slider that ends at the most any listed account has. */
function ProofSlider({
  relation,
  max,
  min,
  onChange,
}: {
  relation: Relation;
  max: number;
  min: number;
  onChange: (min: number, isMoving: boolean) => void;
}) {
  const on = min > 0;
  // a minimum set while the list was longer stays reachable
  const end = Math.max(max, min, 1);
  return (
    <div className={max === 0 && !on ? "opacity-40" : ""}>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className={on ? "text-contrast" : "text-muted"}>
          {RELATION_LABEL[relation]}
        </span>
        <output
          className={`font-mono text-xs tabular-nums ${on ? "text-primary" : "text-subtle"}`}
        >
          {on ? `${min} or more` : "any"}
        </output>
      </div>
      <Slider
        className="mt-2.5"
        min={0}
        max={end}
        step={1}
        // a list, or Wave UI gives it a second thumb
        value={[min]}
        disabled={max === 0 && !on}
        onValueChange={(value) => onChange([value].flat()[0], true)}
        onValueCommitted={(value) => onChange([value].flat()[0], false)}
        getThumbAriaLabel={() => RELATION_LABEL[relation]}
      />
      <div
        aria-hidden
        className="mt-1 flex justify-between font-mono text-xs text-subtle"
      >
        <span>0</span>
        <span>{end}</span>
      </div>
    </div>
  );
}
/** Skills or tools listed before "Show all". */
const SHOWN = 8;

function Group<T extends string>({
  title,
  options,
  ticked,
  onToggle,
  text = (v) => v,
  empty,
}: {
  title: string;
  options: FilterOption<T>[];
  ticked: readonly T[];
  onToggle: (value: T) => void;
  text?: (value: T) => string;
  empty: string;
}) {
  const [all, setAll] = useState(false);
  // a ticked value stays in view when the list is cut
  const listed = all
    ? options
    : options.filter((o, i) => i < SHOWN || ticked.includes(o.value));
  return (
    <fieldset>
      <legend className="text-sm text-muted">{title}</legend>
      {options.length === 0 ? (
        <p className="mt-2 text-xs text-subtle">{empty}</p>
      ) : (
        <ul className="mt-2 space-y-0.5">
          {listed.map((o) => {
            const on = ticked.includes(o.value);
            return (
              <li key={o.value}>
                <label
                  className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm motion-color hover:bg-highlighted ${on ? "text-contrast" : "text-muted"} ${o.accounts === 0 && !on ? "opacity-40" : ""}`}
                >
                  <Checkbox
                    checked={on}
                    onCheckedChange={() => onToggle(o.value)}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {text(o.value)}
                  </span>
                  <span className="font-mono text-xs text-subtle tabular-nums">
                    {o.accounts}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {options.length > SHOWN && (
        <button
          type="button"
          onClick={() => setAll(!all)}
          className="mt-1.5 ml-2 text-xs text-muted underline-offset-4 hover:text-contrast hover:underline focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
        >
          {all ? "Show fewer" : `Show all ${options.length}`}
        </button>
      )}
    </fieldset>
  );
}

/**
 * The filters beside the list of delegates (user, 2026-12-08): a minimum of
 * people behind each kind of social proof, set on a slider, then skills and
 * tools, each showing how many of the listed accounts have it. All as Atlas
 * attests them. Folded behind a button on a narrow screen.
 */
export function DelegateFilters({
  options,
  value,
  onChange,
  loading,
}: {
  options: FilterOptions;
  value: Filters;
  /** `isMoving` while a slider is held. */
  onChange: (value: Filters, isMoving?: boolean) => void;
  loading: boolean;
}) {
  const [open, setOpen] = useState(false);
  const active = filterCount(value);
  return (
    <aside
      aria-label="Filters"
      className="@3xl:sticky @3xl:top-4 @3xl:max-h-[calc(100vh-2rem)] @3xl:self-start @3xl:overflow-y-auto @3xl:pr-1"
    >
      <div className="flex items-center justify-between gap-3">
        <Button
          variant="outline"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="@3xl:hidden"
        >
          Filters{active > 0 ? ` (${active})` : ""}
        </Button>
        <h3 className="hidden text-sm font-medium text-contrast @3xl:block">
          Filter by Atlas data
        </h3>
        {active > 0 && (
          <button
            type="button"
            onClick={() => onChange(NO_FILTERS)}
            className="text-xs text-muted underline-offset-4 hover:text-contrast hover:underline focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
          >
            Clear {active}
          </button>
        )}
      </div>
      <div className={`mt-4 space-y-6 ${open ? "" : "hidden"} @3xl:block`}>
        {loading && <p className="text-xs text-subtle">Reading Atlas…</p>}
        <fieldset>
          <legend className="text-sm text-muted">Social proof, at least</legend>
          <div className="mt-3 space-y-4 px-2">
            {/* named and ordered as the counts on a card */}
            {RELATION_ORDER.flatMap((r) =>
              options.proof.filter((p) => p.value === r),
            ).map((p) => (
              <ProofSlider
                key={p.value}
                relation={p.value}
                max={p.max}
                min={value.proof[p.value]}
                onChange={(min, isMoving) =>
                  onChange(
                    { ...value, proof: { ...value.proof, [p.value]: min } },
                    isMoving,
                  )
                }
              />
            ))}
          </div>
        </fieldset>
        <Group
          title="Skills"
          options={options.skills}
          ticked={value.skills}
          onToggle={(s) =>
            onChange({ ...value, skills: toggled(value.skills, s) })
          }
          empty="No skill attested yet"
        />
        <Group
          title="Tools"
          options={options.tools}
          ticked={value.tools}
          onToggle={(t) =>
            onChange({ ...value, tools: toggled(value.tools, t) })
          }
          empty="No tool attested yet"
        />
      </div>
    </aside>
  );
}
