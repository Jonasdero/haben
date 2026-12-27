import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { useJeMarke } from "./use-je-marke.ts";

interface Profil {
  id: string;
  text: string;
}
let marke: ReturnType<typeof useJeMarke<Profil, string>>;
function Probe({ profile }: { profile: Profil[] }) {
  marke = useJeMarke(
    profile,
    (p) => p.text,
    (p) => p.text !== "",
  );
  return null;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const document = { activeElement: null, addEventListener: () => {}, removeEventListener: () => {} };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { event: undefined, document, addEventListener: () => {}, removeEventListener: () => {} });
});

const container = () =>
  ({
    nodeType: 1,
    nodeName: "DIV",
    tagName: "DIV",
    namespaceURI: "http://www.w3.org/1999/xhtml",
    addEventListener: () => {},
    removeEventListener: () => {},
    ownerDocument: { addEventListener: () => {}, removeEventListener: () => {} },
  }) as unknown as HTMLElement;

async function karte(profile: Profil[]) {
  const root = createRoot(container());
  const zeichnen = (liste: Profil[]) => act(async () => root.render(createElement(Probe, { profile: liste })));
  await zeichnen(profile);
  return {
    zeichnen,
    waehlen: (id: string | null) => act(async () => marke.setProfil(id)),
    schreiben: (text: string) => act(async () => void marke.setWert(text)),
  };
}

const NORD = { id: "nord", text: "Nord" };
const SUED = { id: "sued", text: "" };

describe("Eigene Angaben je Markenprofil in einer Karte (#245, #4021)", () => {
  it("behält die Änderungen mehrerer Marken bis zum Speichern und meldet nur die geänderten", async () => {
    const { waehlen, schreiben } = await karte([NORD, SUED]);
    expect(marke).toMatchObject({ profil: null, wert: null, geaendert: [], waehlbar: true });
    await waehlen("nord");
    expect(marke.wert).toBe("Nord");
    expect(marke.geaendert).toEqual([]);
    await schreiben("");
    await waehlen("sued");
    await schreiben("Süd neu");
    await waehlen("nord");
    // Leer geräumt ist auch eine Änderung
    expect(marke.wert).toBe("");
    expect(marke.geaendert).toEqual([
      { id: "nord", wert: "" },
      { id: "sued", wert: "Süd neu" },
    ]);
  });

  it("ein inzwischen gelöschtes Profil fällt samt seiner Änderung weg", async () => {
    const { zeichnen, waehlen, schreiben } = await karte([NORD, SUED]);
    await waehlen("nord");
    await schreiben("Nord neu");
    await zeichnen([SUED]);
    expect(marke).toMatchObject({ profil: null, wert: null, geaendert: [], waehlbar: false });
  });

  it("ein einzelnes Profil ist nur wählbar, wenn es schon etwas Eigenes hat", async () => {
    await karte([SUED]);
    expect(marke.waehlbar).toBe(false);
    await karte([NORD]);
    expect(marke.waehlbar).toBe(true);
  });
});
