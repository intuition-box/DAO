import * as matchers from "@testing-library/jest-dom/matchers";
import { cleanup } from "@testing-library/react";
import { afterEach, expect } from "vitest";

expect.extend(matchers);

// jsdom has no PointerEvent, which Base UI's components create: a MouseEvent
// carrying the pointer fields stands in for it.
if (typeof window !== "undefined" && !("PointerEvent" in window)) {
  class PointerEventStandIn extends MouseEvent {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
      this.pointerType = init.pointerType ?? "mouse";
      this.isPrimary = init.isPrimary ?? true;
    }
  }
  Object.defineProperty(window, "PointerEvent", {
    value: PointerEventStandIn,
    writable: true,
  });
}

// jsdom has no ResizeObserver, which Wave UI's table uses to tell whether it
// scrolls: one that never reports a size stands in for it.
if (typeof window !== "undefined" && !("ResizeObserver" in window)) {
  class ResizeObserverStandIn {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(window, "ResizeObserver", {
    value: ResizeObserverStandIn,
    writable: true,
  });
  Object.defineProperty(globalThis, "ResizeObserver", {
    value: ResizeObserverStandIn,
    writable: true,
  });
}

// jsdom has no screen, so no media query matches, as on the server.
if (typeof window !== "undefined" && !window.matchMedia) {
  Object.defineProperty(window, "matchMedia", {
    value: (media: string) => ({
      media,
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
    writable: true,
  });
}

// jsdom lays nothing out, so an item brought into sight stays where it is.
if (typeof window !== "undefined") Element.prototype.scrollIntoView = () => {};

// jsdom captures no pointer, which a slider does as one presses it.
if (typeof window !== "undefined") {
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.hasPointerCapture = () => false;
}

afterEach(() => {
  cleanup();
});
