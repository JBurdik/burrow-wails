import { describe, expect, it } from "vitest";
import { displayKeys, placeHints } from "./keyHints";
import { flightTarget } from "./archiveFlight";

const r = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h });

describe("placeHints", () => {
  it("centres a badge under its button", () => {
    expect(placeHints([{ rect: r(100, 10, 20, 20), keys: "⌘B" }], 800, 600)).toEqual([{ keys: "⌘B", x: 110, y: 26 }]);
  });
  it("skips unbound, sizeless and off-screen targets", () => {
    expect(placeHints([
      { rect: r(100, 10, 20, 20), keys: "" },
      { rect: r(0, 0, 0, 0), keys: "⌘P" },
      { rect: r(900, 10, 20, 20), keys: "⌘P" },
    ], 800, 600)).toEqual([]);
  });
  it("keeps the badge inside the window", () => {
    const [h] = placeHints([{ rect: r(0, 590, 10, 10), keys: "⌘," }], 800, 600);
    expect(h.x).toBe(17);
    expect(h.y).toBe(578);
  });
  it("shows named keys as glyphs", () => {
    expect(displayKeys("⌘⌥ArrowDown")).toBe("⌘⌥↓");
  });
});

describe("flightTarget", () => {
  const sidebar = { left: 0, top: 40, width: 220, height: 560 };
  it("lands on a heading that is on screen", () => {
    const heading = { left: 8, top: 500, width: 200, height: 20 };
    expect(flightTarget(heading, sidebar, 1000, 600)).toBe(heading);
  });
  it("falls back to the sidebar's bottom edge when the heading is missing or scrolled away", () => {
    const edge = { left: 8, top: 576, width: 204, height: 20 };
    expect(flightTarget(null, sidebar, 1000, 600)).toEqual(edge);
    expect(flightTarget({ left: 8, top: 700, width: 200, height: 20 }, sidebar, 1000, 600)).toEqual(edge);
  });
  it("goes to the window's corner when the sidebar is hidden", () => {
    expect(flightTarget(null, { left: 0, top: 0, width: 0, height: 0 }, 1000, 600)).toEqual({ left: 8, top: 572, width: 160, height: 20 });
  });
});
