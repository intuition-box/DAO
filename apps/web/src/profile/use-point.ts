import { useEffect, useRef, type RefObject } from "react";

/**
 * Tells when the pointer or the keyboard focus comes onto (true) or leaves
 * (false) an element. The element is only watched, to light the control band
 * (ADR 0097): it is not made a control, so the listeners are not React props.
 *
 * The pointer counts once it moves or presses on the element, not when the
 * element only comes under it, and its leaving counts only after that: the
 * page scrolls under a resting pointer on arrival (ADR 0214), and the card it
 * stopped on, or carried away, would change the band in place of the card the
 * focus reached.
 */
export function usePoint<T extends HTMLElement>(
  onPoint: ((on: boolean) => void) | undefined,
): RefObject<T | null> {
  const el = useRef<T>(null);
  const latest = useRef(onPoint);
  useEffect(() => {
    latest.current = onPoint;
  });
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    let isPointed = false;
    const point = () => {
      if (isPointed) return;
      isPointed = true;
      latest.current?.(true);
    };
    const leave = () => {
      if (!isPointed) return;
      isPointed = false;
      latest.current?.(false);
    };
    const on = () => latest.current?.(true);
    const off = () => latest.current?.(false);
    node.addEventListener("pointermove", point);
    node.addEventListener("pointerdown", point);
    node.addEventListener("pointerleave", leave);
    node.addEventListener("focusin", on);
    node.addEventListener("focusout", off);
    return () => {
      node.removeEventListener("pointermove", point);
      node.removeEventListener("pointerdown", point);
      node.removeEventListener("pointerleave", leave);
      node.removeEventListener("focusin", on);
      node.removeEventListener("focusout", off);
    };
  }, []);
  return el;
}
