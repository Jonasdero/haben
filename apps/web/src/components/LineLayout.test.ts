import { describe, expect, it } from "vitest";
import { lineLayoutActions } from "./LineLayout.tsx";

describe("lineLayoutActions", () => {
  const ohne = { key: 1, heading: null, subtotalAfter: false, hidePrice: false };
  it("bietet über einer Position eine Überschrift an", () => {
    expect(lineLayoutActions(ohne, () => {}).map((a) => a.key)).toContain("ueberschrift");
  });

  it("bietet über einer Alternative keine an: Die Überschrift trennte sie beim Sortieren von ihrer Hauptposition (#355)", () => {
    expect(lineLayoutActions(ohne, () => {}, undefined, { ueberschrift: false }).map((a) => a.key)).not.toContain("ueberschrift");
  });
});
