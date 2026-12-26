import { Button } from "@waveso/ui/button";
import { Kbd } from "@waveso/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@waveso/ui/tooltip";
import { PanelRightOpen } from "lucide-react";

import { useViewPeek } from "./view-peek-context";

export interface PeekButtonProps {
  id: string;
  /** What it peeks at, by its name. */
  title: string;
  /** Pressing the item does something else than open it, so on a touch screen, where a page opens in place of a peek, the button stays. */
  isOnTouch?: boolean;
}

/** The button at the end of a row that peeks at it, which shows where one points. Out of a view there is none. */
export function PeekButton({ id, title, isOnTouch = false }: PeekButtonProps) {
  const peek = useViewPeek();
  if (!peek) return null;
  const isShown = peek.peeked === id;
  return (
    <Tooltip>
      <TooltipTrigger>
        <Button
          variant="ghost"
          size="icon-xs"
          data-view-peek=""
          aria-label={`Peek at ${title}`}
          aria-expanded={isShown}
          onClick={() => peek.onPeek(isShown ? "" : id)}
          className={`absolute top-2 right-2 opacity-0 group-hover/view-item:opacity-100 focus-visible:opacity-100 ${isOnTouch ? "pointer-coarse:opacity-100" : "pointer-coarse:hidden"}`}
        >
          <PanelRightOpen aria-hidden className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        Peek <Kbd>Space</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}
