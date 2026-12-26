import { useId } from "react";

import { Button } from "@waveso/ui/button";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@waveso/ui/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@waveso/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@waveso/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@waveso/ui/toggle-group";
import { Search, SlidersHorizontal } from "lucide-react";

import { cn } from "@/lib/misc";

import { VIEW_SEARCH } from "./use-view-keys";
import type { ViewChoice, ViewOption } from "./view-choice";

export interface ViewBarProps {
  /** What the view lists, in the plural, "quests". */
  noun: string;
  /** What it can be narrowed to first, one tab each: the stages, the types. */
  tabs?: ViewChoice;
  /** The words searched. */
  q: string;
  onSearch: (q: string) => void;
  /** What one can type there, when it isn't only the words of what it lists. */
  placeholder?: string;
  /** What else it can be narrowed to, "Whose quests". */
  filter?: ViewChoice;
  /** What Display changes: how the view is laid out, grouped and ordered. */
  display?: {
    layout?: ViewChoice;
    group?: ViewChoice;
    order?: ViewChoice;
  };
}

/** A button's own value, which can't be empty: the option for everything has none. */
const valueOf = ({ value }: Pick<ViewOption, "value">) => value ?? "all";

/** The option pressed. None when the current one is pressed again, which would leave nothing on. */
const pick = (choice: ViewChoice, [pressed]: readonly string[]) => {
  const option = choice.options.find((o) => valueOf(o) === pressed);
  if (option) choice.onPick(option.value);
};

/** The controls above a view, the same for every one of them: its tabs, its search, its filter and its display. */
export function ViewBar({
  noun,
  tabs,
  q,
  onSearch,
  placeholder = `Search ${noun}…`,
  filter,
  display = {},
}: ViewBarProps) {
  const { layout, group, order } = display;
  const rows = [group, order].filter((row) => row !== undefined);
  return (
    <div className="flex flex-col gap-3 @4xl:flex-row @4xl:items-center @4xl:justify-between">
      {tabs && (
        // wider than a phone: the tabs scroll sideways, out to the page's edges;
        // the vertical padding leaves room for the focus ring
        <div className="-mx-4 -my-1 [scrollbar-width:none] overflow-x-auto px-4 py-1">
          <ToggleGroup
            aria-label={tabs.label}
            size="sm"
            spacing={1}
            value={[valueOf(tabs)]}
            onValueChange={(pressed) => pick(tabs, pressed)}
          >
            {tabs.options.map((tab) => (
              <ToggleGroupItem key={valueOf(tab)} value={valueOf(tab)}>
                {tab.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      )}

      {/* without the tabs, the search starts the line and the rest ends it */}
      <div
        className={`flex flex-wrap items-center gap-2 ${tabs ? "" : "@4xl:flex-1"}`}
      >
        <div
          className={`min-w-28 flex-1 @4xl:w-52 @4xl:flex-none ${tabs ? "" : "@4xl:mr-auto"}`}
        >
          <InputGroup size="sm">
            <InputGroupAddon>
              <Search aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              {...VIEW_SEARCH}
              type="search"
              placeholder={placeholder}
              aria-label={`Search ${noun}`}
              value={q}
              onChange={(e) => onSearch(e.target.value)}
            />
          </InputGroup>
        </div>

        {filter && <ChoiceSelect choice={filter} />}

        {(layout || rows.length > 0) && (
          <Popover>
            <PopoverTrigger render={<Button variant="outline" size="sm" />}>
              <SlidersHorizontal aria-hidden />
              {/* on a phone the three controls share a line */}
              <span className="sr-only @xl:not-sr-only">Display</span>
            </PopoverTrigger>
            <PopoverContent align="end" className="flex w-72 flex-col gap-4">
              <PopoverTitle className="sr-only">Display</PopoverTitle>
              {layout && <LayoutToggle choice={layout} />}
              {rows.map((row) => (
                <DisplayRow key={row.label} choice={row} />
              ))}
            </PopoverContent>
          </Popover>
        )}
      </div>
    </div>
  );
}

function LayoutToggle({ choice }: { choice: ViewChoice }) {
  return (
    <ToggleGroup
      aria-label={choice.label}
      variant="outline"
      size="sm"
      className="w-full"
      value={[valueOf(choice)]}
      onValueChange={(pressed) => pick(choice, pressed)}
    >
      {choice.options.map(({ icon: Icon, ...option }) => (
        <ToggleGroupItem
          key={valueOf(option)}
          value={valueOf(option)}
          className="flex-1"
        >
          {Icon && <Icon aria-hidden />}
          {option.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** A line of Display, "Order", and what it is. */
function DisplayRow({ choice }: { choice: ViewChoice }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3 text-sm text-muted">
      <span id={id}>{choice.label}</span>
      <ChoiceSelect choice={choice} labelledBy={id} />
    </div>
  );
}

function ChoiceSelect({
  choice: { label, value, options, onPick },
  labelledBy,
}: {
  choice: ViewChoice;
  /** The words beside it that say what it picks, by their ID; its own label without them. */
  labelledBy?: string;
}) {
  return (
    <Select items={options} value={value} onValueChange={onPick}>
      <SelectTrigger
        size="sm"
        aria-label={labelledBy ? undefined : label}
        aria-labelledby={labelledBy}
        // a filter shares its line with the search and Display, on a phone too:
        // a longer name, a quest's, is cut there
        className={cn(
          "*:data-[slot=select-value]:block *:data-[slot=select-value]:truncate",
          !labelledBy && "max-w-42 @xl:max-w-72",
        )}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={valueOf(option)} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
