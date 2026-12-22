import { describe, expect, it, vi } from "vitest";
import type { LineState } from "./RecurringLines.tsx";

/*
 * Kundenwechsel in einer Vorlage (#2512): Eine neue Vorlage folgt der Vorgabe des Kunden; selbst gewählt oder schon
 * gespeichert bleibt die Umsatzsteuer. Ohne DOM: useState hält den Wert in einer Variablen, Updates gelten sofort.
 */

const zustand = vi.hoisted(() => ({ werte: [] as unknown[], index: 0 }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (init: unknown) => {
    const i = zustand.index++;
    if (!(i in zustand.werte)) zustand.werte[i] = init;
    return [zustand.werte[i], (neu: unknown) => (zustand.werte[i] = typeof neu === "function" ? (neu as (p: unknown) => unknown)(zustand.werte[i]) : neu)];
  },
}));

const { useVorlageSteuer } = await import("./use-vorlage-steuer.ts");
type Form = Parameters<typeof useVorlageSteuer>[0]["v"];

const contacts = [
  { id: "bau", taxTreatment: "bauleistung_13b" as const, taxExemption: null },
  { id: "ohne", taxTreatment: null, taxExemption: null },
];

/** Eine Vorlage mit Formular- und Positionsstand; `hook()` rendert neu, wie React nach jedem Update */
function vorlage(gespeichert: boolean, kleinunternehmer = false) {
  zustand.werte = [];
  let v = {
    contactId: gespeichert ? "ohne" : "",
    taxTreatment: kleinunternehmer ? "kleinunternehmer" : "regulaer",
    taxDetails: null,
    exemptionReason: "",
  } as unknown as Form;
  let lines = [{ taxRate: 1900 }] as unknown as LineState[];
  const hook = () => {
    zustand.index = 0;
    return useVorlageSteuer({
      gespeichert,
      contacts,
      kleinunternehmer,
      v,
      set: (patch) => (v = { ...v, ...patch }),
      setLines: (neu) => (lines = typeof neu === "function" ? neu(lines) : neu),
    });
  };
  return {
    hook,
    stand: () => ({ taxTreatment: v.taxTreatment, contactId: v.contactId, rates: lines.map((l) => (l as unknown as { taxRate: number }).taxRate) }),
  };
}

describe("Vorlage: Umsatzsteuer beim Kundenwechsel (#2512)", () => {
  it("eine neue Vorlage übernimmt die Vorgabe § 13b mit 0 %, ein Kunde ohne Vorgabe bringt Regulär und 19 % zurück", () => {
    const { hook, stand } = vorlage(false);
    hook().chooseContact("bau");
    expect(stand()).toEqual({ taxTreatment: "bauleistung_13b", contactId: "bau", rates: [0] });
    hook().chooseContact("ohne");
    expect(stand()).toEqual({ taxTreatment: "regulaer", contactId: "ohne", rates: [1900] });
  });

  it.each([
    ["Umsatzsteuer", { taxTreatment: "steuerfrei" }, "steuerfrei"],
    ["Vorschrift und Angaben", { taxDetails: { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false } }, "regulaer"],
    ["Hinweis", { exemptionReason: "Eigener Hinweis" }, "regulaer"],
  ] as const)("selbst gewählt (%s) bleibt die Umsatzsteuer beim Kundenwechsel", (_name, patch, erwartet) => {
    const { hook, stand } = vorlage(false);
    hook().setAbschnitte(patch as never);
    hook().chooseContact("bau");
    expect(stand()).toEqual({ taxTreatment: erwartet, contactId: "bau", rates: [1900] });
  });

  it("eine gespeicherte Vorlage behält ihre Umsatzsteuer", () => {
    const { hook, stand } = vorlage(true);
    hook().chooseContact("bau");
    expect(stand()).toEqual({ taxTreatment: "regulaer", contactId: "bau", rates: [1900] });
  });

  it("nach dem Wechsel zur Kleinunternehmerregelung gilt § 19 statt der Vorgabe § 13b, mit Hinweis (#3502)", () => {
    const { hook, stand } = vorlage(false, true);
    hook().chooseContact("bau");
    expect(stand()).toEqual({ taxTreatment: "kleinunternehmer", contactId: "bau", rates: [0] });
    expect(hook().vorgabeHinweis).toContain("gilt nicht, weil du die Kleinunternehmerregelung nutzt");
    hook().chooseContact("ohne");
    expect(hook().vorgabeHinweis).toBeUndefined();
  });

  it("ohne Hinweis, wenn die Vorgabe passt oder die Umsatzsteuer der Vorlage feststeht (#3502)", () => {
    const passt = vorlage(false).hook;
    passt().chooseContact("bau");
    expect(passt().vorgabeHinweis).toBeUndefined();
    const gespeichert = vorlage(true, true).hook;
    gespeichert().chooseContact("bau");
    expect(gespeichert().vorgabeHinweis).toBeUndefined();
  });
});
