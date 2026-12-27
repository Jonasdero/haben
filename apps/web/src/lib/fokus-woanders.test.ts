import { afterEach, describe, expect, it, vi } from "vitest";
import { fokusWoanders, meldungMitFokus } from "./fokus-woanders.ts";
import { zuletztFokussiert } from "./zuletzt-fokussiert.ts";

vi.mock(import("./zuletzt-fokussiert.ts"), () => ({ zuletztFokussiert: vi.fn(() => null) }));

/** Ein Element mit diesem Tag; `matches` kennt nur Listen von Tags, mehr fragt `fokusWoanders` nicht */
const element = (tag: string) => ({ matches: (selektor: string) => selektor.split(", ").includes(tag) }) as unknown as Element;
const bereichMit = (...inhalt: Element[]) => ({ contains: (gesucht: Element) => inhalt.includes(gesucht) }) as unknown as Element;
const fokusAuf = (aktiv: Element | null) => vi.stubGlobal("document", { activeElement: aktiv });

const zuletztAuf = (was: { isConnected: boolean; gesperrt: boolean }) => {
  const knopf = { isConnected: was.isConnected, matches: (selektor: string) => selektor === ":disabled" && was.gesperrt } as unknown as HTMLElement;
  vi.mocked(zuletztFokussiert).mockReturnValue(knopf);
  return knopf;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(zuletztFokussiert).mockReturnValue(null);
});

describe("fokusWoanders: Wer woanders arbeitet, behält den Fokus", () => {
  // <main> und der offene Dialog: Safari gibt den Fokus nach einem Klick nicht dem Knopf
  it.each(["body", "main", "dialog"])("auf %s ist der Fokus nur verloren", (tag) => {
    fokusAuf(element(tag));
    expect(fokusWoanders(null)).toBe(false);
    expect(fokusWoanders(bereichMit())).toBe(false);
  });

  it("ohne Element mit Fokus ist er verloren", () => {
    fokusAuf(null);
    expect(fokusWoanders(null)).toBe(false);
  });

  it("im Bereich, der verschwindet, geht er gleich verloren", () => {
    const knopf = element("button");
    fokusAuf(knopf);
    expect(fokusWoanders(bereichMit(knopf))).toBe(false);
  });

  it("in einem Feld außerhalb des Bereichs, oder wenn es keinen Bereich mehr gibt, bleibt er dort", () => {
    fokusAuf(element("input"));
    expect(fokusWoanders(bereichMit(element("button")))).toBe(true);
    expect(fokusWoanders(null)).toBe(true);
  });
});

describe("fokusWoanders: Läuft woanders eine zweite Aktion, gehört der Fokus ihr (#4246)", () => {
  it("wartet ein gesperrter Knopf außerhalb des Bereichs auf ihn, ist er nicht verloren", () => {
    fokusAuf(element("body"));
    zuletztAuf({ isConnected: true, gesperrt: true });
    expect(fokusWoanders(null)).toBe(true);
    expect(fokusWoanders(bereichMit(element("button")))).toBe(true);
  });

  it("der eigene gesperrte Knopf, ein entfernter und ein freier zählen nicht", () => {
    fokusAuf(element("body"));
    const eigener = zuletztAuf({ isConnected: true, gesperrt: true });
    expect(fokusWoanders(bereichMit(eigener))).toBe(false);
    zuletztAuf({ isConnected: false, gesperrt: true });
    expect(fokusWoanders(null)).toBe(false);
    zuletztAuf({ isConnected: true, gesperrt: false });
    expect(fokusWoanders(null)).toBe(false);
  });
});

describe("meldungMitFokus: Die Meldung holt den Fokus nur, wenn er sonst verloren wäre", () => {
  it("nimmt ihn, wenn er mit dem Auslöser verschwindet oder schon weg ist", () => {
    const knopf = element("button");
    fokusAuf(knopf);
    expect(meldungMitFokus("Gelöscht.", bereichMit(knopf))).toEqual({ tone: "ok", text: "Gelöscht.", fokus: true });
    fokusAuf(element("body"));
    expect(meldungMitFokus("Gelöscht.", null)).toEqual({ tone: "ok", text: "Gelöscht.", fokus: true });
  });

  it("lässt ihn, wo man inzwischen weiterarbeitet, und die Seite rollt nicht zu ihr", () => {
    fokusAuf(element("input"));
    expect(meldungMitFokus("Gelöscht.", bereichMit(element("button")))).toEqual({ tone: "ok", text: "Gelöscht.", ruhig: true });
  });
});
