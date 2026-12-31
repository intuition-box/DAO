import { DANGER_ZONE_SLOT } from "@intuition-box/ui/modal-layout";
import { afterEach, describe, expect, it } from "vitest";

import { firstFocus } from "./first-focus";

/** A card's modal as the browser holds it: `html` is its content. */
function popupWith(html: string) {
  const popup = document.createElement("div");
  popup.innerHTML = html;
  document.body.append(popup);
  return popup;
}
const dangerZone = (html: string) =>
  `<section data-slot="${DANGER_ZONE_SLOT}">${html}</section>`;

afterEach(() => {
  document.body.innerHTML = "";
});

describe("firstFocus: where a card's modal puts the focus as it opens (ADR 0209)", () => {
  it("is the first control outside the danger zone", () => {
    const popup = popupWith(
      `<input aria-label="Key gas" />${dangerZone("<button>Remove this browser’s key</button>")}<button>Close</button>`,
    );
    expect(firstFocus(popup)).toBe(popup.querySelector("input"));
  });

  it("passes the danger zone by, to the close button after it", () => {
    const popup = popupWith(
      `${dangerZone("<button>Revoke everything</button>")}<button>Close</button>`,
    );
    expect(firstFocus(popup)).toBe(popup.querySelector("section + button"));
  });

  it("is the popup itself when nothing outside the danger zone takes the focus, never the danger zone's action", () => {
    const popup = popupWith(dangerZone("<button>Revoke everything</button>"));
    expect(firstFocus(popup)).toBe(popup);
  });

  it("passes by what the Tab key does not reach: a tabindex of -1, a hidden or inert part, a disabled control", () => {
    const popup = popupWith(
      `<a href="/docs" tabindex="-1">Docs</a><div hidden><button>Hidden</button></div><div inert><button>Inert</button></div><button disabled>Disabled</button><button>Close</button>`,
    );
    const close = popup.lastElementChild;
    expect(close?.textContent).toBe("Close");
    expect(firstFocus(popup)).toBe(close);
  });

  it("counts a summary, which the Tab key reaches", () => {
    const popup = popupWith(
      `<details><summary>Details</summary><p>Facts</p></details><button>Close</button>`,
    );
    expect(firstFocus(popup)).toBe(popup.querySelector("summary"));
  });

  it("leaves Base UI its own choice while the popup is not there", () => {
    expect(firstFocus(null)).toBe(true);
  });
});
