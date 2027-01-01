import { useEffect, useRef, useState } from "react";

import { Button } from "@waveso/ui/button";

import { cn } from "@/lib/misc";

export interface SubjectDescriptionProps {
  /** What is described, for assistive technology: the claim's subject. */
  subject: string;
  description: string;
}

/**
 * What a claim's subject is, on two lines. When they cut it, a button opens
 * the rest: only a mouse has it on hover.
 */
export function SubjectDescription({
  subject,
  description,
}: SubjectDescriptionProps) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [isCut, setIsCut] = useState(false);
  useEffect(() => {
    const el = paragraph.current;
    if (!el || isOpen) return;
    // two lines are 45.5 px high: a pixel of rounding is not a third line
    const observer = new ResizeObserver(() =>
      setIsCut(el.scrollHeight > el.clientHeight + 1),
    );
    observer.observe(el);
    return () => observer.disconnect();
    // observed again for another text, which may fill the same two lines
  }, [isOpen, description]);

  return (
    <>
      <p
        ref={paragraph}
        className={cn(
          "mt-1 max-w-prose text-sm leading-relaxed text-muted",
          // an ID has no space to break at, and the card would hide its end
          isOpen ? "wrap-break-word" : "line-clamp-2",
        )}
        title={isOpen ? undefined : description}
      >
        {description}
      </p>
      {(isOpen || isCut) && (
        <Button
          variant="ghost"
          size="xs"
          // its words start where the text does
          className="mt-1 -ml-2"
          onClick={() => setIsOpen(!isOpen)}
        >
          {isOpen ? "Show less" : "Show more"}
          <span className="sr-only"> about {subject}</span>
        </Button>
      )}
    </>
  );
}
