import { useSyncExternalStore } from "react";

import { browserStore } from "./browser-store";
import { isTyping } from "./is-typing";

/**
 * What stands over the page and has the keys: the composer, the command menu,
 * an open list. A notice takes none, though Base UI gives it the role of a
 * dialog, and it may stay for a minute.
 */
const OVER =
  '[role="dialog"]:not([data-slot="toast"]), [role="listbox"], [role="menu"]';

/** Whether the page may answer a key: pressed without ⌘, Ctrl or Alt, not answered yet, with nothing open over the page. Escape on a notice is the notice's. */
export const isPageKey = (e: KeyboardEvent) =>
  !e.metaKey &&
  !e.ctrlKey &&
  !e.altKey &&
  !e.defaultPrevented &&
  // Enter picks the word there, as in Japanese
  !e.isComposing &&
  // Escape on a notice closes the notice
  !(
    e.key === "Escape" &&
    e.target instanceof Element &&
    e.target.closest('[data-slot="toast"]')
  ) &&
  !document.querySelector(OVER);

/**
 * The letter or the sign pressed as a shortcut, "c" or "?". None while typing
 * in a field, nor once the visitor turned the single keys off.
 */
export function singleKeyOf(e: KeyboardEvent): string {
  const { key, shiftKey } = e;
  // the others have a name, "Enter", except the space bar
  if (key.length !== 1 || key === " ") return "";
  if (!isOn() || !isPageKey(e) || isTyping(e.target)) return "";
  const letter = key.toLowerCase();
  // Shift makes another key of a letter; Caps Lock, which gives the same capital, doesn't
  return shiftKey && letter !== key ? "" : letter;
}

const KEY = "quest:single-keys";
const listeners = new Set<() => void>();
/** Off once turned off on this page, even where the browser refuses storage. */
let isOnHere = true;

/** Read each time, since another tab may have changed it. */
function isOn(): boolean {
  if (!isOnHere) return false;
  try {
    return browserStore()?.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

/**
 * Turns the single keys on or off in this browser. A letter that does
 * something by itself gets in the way of those who dictate, or whose hands
 * press more than they mean to, so there must be a way to do without
 * (WCAG 2.1.4).
 */
export function setSingleKeys(on: boolean): void {
  isOnHere = on;
  try {
    if (on) browserStore()?.removeItem(KEY);
    else browserStore()?.setItem(KEY, "off");
  } catch {
    // a full or refused storage: the choice lives for this page only
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Whether the single keys are on, as they are until the visitor turns them off. */
export function useSingleKeys(): boolean {
  return useSyncExternalStore(subscribe, isOn, () => true);
}
