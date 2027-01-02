import { DANGER_ZONE_SLOT } from "@intuition-box/ui/modal-layout";

/**
 * The controls a selector can name: the Tab key reaches those of them it is not
 * told to pass by.
 */
const CONTROLS =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]';

/**
 * Where a card's modal puts the focus as it opens (ADR 0209): on its first
 * control the Tab key reaches outside the danger zone, its close button when
 * the danger zone is all it holds, so a key pressed on opening never lands on
 * what cannot be undone. With no such control, the popup itself. The card
 * opens its modal from its own button, so a tap lands where a click does.
 * @returns the element to focus, or true for Base UI's own choice while the
 *   popup is not there.
 */
export function firstFocus(popup: HTMLElement | null): HTMLElement | true {
  if (!popup) return true;
  return (
    Array.from(popup.querySelectorAll<HTMLElement>(CONTROLS)).find(
      (control) =>
        control.tabIndex >= 0 &&
        !control.closest("[hidden], [inert]") &&
        !control.closest(`[data-slot="${DANGER_ZONE_SLOT}"]`),
    ) ?? popup
  );
}
