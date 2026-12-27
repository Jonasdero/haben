import { describe, expect, it, vi } from "vitest";
import { fixedRate } from "@haben/core";
import { emptyLine } from "../lib/editor-lines.ts";
import { type LineState, parseLine } from "./RecurringLines.tsx";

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
  { id: "lang", taxTreatment: null, taxExemption: null, paymentTermDays: 60 },
  { id: "englisch", taxTreatment: null, taxExemption: null, language: "en" as const },
  { id: "wien", taxTreatment: null, taxExemption: null, land: "AT", plz: "1010" },
  { id: "lyon", taxTreatment: null, taxExemption: null, land: "FR", plz: "69002" },
];
const person = (id: string, contactId: string, deactivated = false, isDefault = false) => ({ id, contactId, name: id, anrede: "", isDefault, deactivated });
const contactPersons = [
  person("mara", "bau"),
  person("weg", "bau", true),
  person("eins", "ohne"),
  person("zwei", "ohne"),
  person("nord", "std"),
  person("chefin", "std", false, true),
];
const articles = [{ number: "W-100", description: "Wartung", detail: "", descriptionEn: "Maintenance", detailEn: "", requiredFields: [] }];

/** Eine Vorlage mit Formular- und Positionsstand; `hook()` rendert neu, wie React nach jedem Update */
function vorlage(gespeichert: boolean, kleinunternehmer = false) {
  zustand.werte = [];
  let v = {
    contactId: gespeichert ? "ohne" : "",
    contactPersonId: gespeichert ? "zwei" : "",
    taxTreatment: kleinunternehmer ? "kleinunternehmer" : "regulaer",
    taxDetails: null,
    exemptionReason: "",
    paymentTermDays: gespeichert ? "21" : "14",
  } as unknown as Form;
  let lines = [{ ...emptyLine("Std.", 1900), itemNumber: "W-100", description: "Wartung", unitPrice: "100,00" }];
  let kunden: Parameters<typeof useVorlageSteuer>[0]["contacts"] = contacts;
  const aufgeklappt: string[] = [];
  const hook = () => {
    zustand.index = 0;
    return useVorlageSteuer({
      gespeichert,
      contacts: kunden,
      contactPersons,
      articles,
      kleinunternehmer,
      firmenZahlungsziel: 14,
      steuerAufklappen: () => void aufgeklappt.push(v.contactId),
      v,
      set: (patch) => (v = { ...v, ...patch }),
      setLines: (neu) => (lines = typeof neu === "function" ? neu(lines) : neu),
    });
  };
  // Wie im Formular: 0 % setzt erst das Lesen der Position (RecurringForm.tsx)
  const rates = () => lines.map((line) => parseLine(line, fixedRate(v.taxTreatment) === 0).taxRate);
  return {
    hook,
    aufgeklappt,
    rates,
    setze: (taxRate: LineState["taxRate"]) => (lines = lines.map((line) => ({ ...line, taxRate }))),
    neuGeladen: (neu: typeof kunden) => (kunden = neu),
    ziel: () => v.paymentTermDays,
    ansprechpartner: () => v.contactPersonId,
    steuer: () => v.taxDetails,
    text: () => lines[0]!.description,
    tippe: (description: string) => (lines = lines.map((l) => ({ ...l, description }))),
    stand: () => ({ taxTreatment: v.taxTreatment, contactId: v.contactId, rates: rates() }),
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
    ["Umsatzsteuer", { taxTreatment: "steuerfrei" }, "steuerfrei", 0],
    ["Vorschrift und Angaben", { taxDetails: { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false } }, "regulaer", 1900],
    ["Hinweis", { exemptionReason: "Eigener Hinweis" }, "regulaer", 1900],
  ] as const)("selbst gewählt (%s) bleibt die Umsatzsteuer beim Kundenwechsel", (_name, patch, erwartet, satz) => {
    const { hook, stand } = vorlage(false);
    hook().setAbschnitte(patch as never);
    hook().chooseContact("bau");
    expect(stand()).toEqual({ taxTreatment: erwartet, contactId: "bau", rates: [satz] });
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

describe("Vorlage: Steuersatz eines Artikels beim Kundenwechsel (#3826)", () => {
  it("7 % gelten nach einem Kunden mit § 13b wieder, statt auf 19 % zu springen", () => {
    const { hook, rates, setze } = vorlage(false);
    setze(700);
    hook().chooseContact("bau");
    expect(rates()).toEqual([0]);
    hook().chooseContact("ohne");
    expect(rates()).toEqual([700]);
  });

  it("ebenso, wenn unter „Steuer“ von Hand wieder „Regulär“ gewählt wird", () => {
    const { hook, rates, setze } = vorlage(false);
    setze(700);
    hook().chooseContact("bau");
    hook().setAbschnitte({ taxTreatment: "regulaer" });
    expect(rates()).toEqual([700]);
  });
});

describe("Vorlage: Zahlungsziel beim Kundenwechsel (#2585)", () => {
  it("eine neue Vorlage nimmt das Ziel des Kunden, ein Kunde ohne eigenes bringt das aus den Firmendaten zurück", () => {
    const { hook, ziel } = vorlage(false);
    hook().chooseContact("lang");
    expect(ziel()).toBe("60");
    hook().chooseContact("ohne");
    expect(ziel()).toBe("14");
  });

  it("selbst eingetragen bleibt es, auch wenn die Umsatzsteuer weiter dem Kunden folgt", () => {
    const { hook, ziel, stand } = vorlage(false);
    hook().setAbschnitte({ paymentTermDays: "30" });
    hook().chooseContact("lang");
    expect(ziel()).toBe("30");
    hook().chooseContact("bau");
    expect(stand().taxTreatment).toBe("bauleistung_13b");
  });

  it("folgt dem Kunden auch, wenn die Umsatzsteuer selbst gewählt ist", () => {
    const { hook, ziel } = vorlage(false);
    hook().setAbschnitte({ taxTreatment: "steuerfrei" });
    hook().chooseContact("lang");
    expect(ziel()).toBe("60");
  });

  it("eine gespeicherte Vorlage behält ihr Ziel", () => {
    const { hook, ziel } = vorlage(true);
    hook().chooseContact("lang");
    expect(ziel()).toBe("21");
  });
});

describe("Vorlage: Sprache der Artikeltexte beim Kundenwechsel (#3826)", () => {
  it.each([false, true])("eine Position aus dem Katalog folgt der Sprache des Kunden (gespeichert: %s)", (gespeichert) => {
    const { hook, text } = vorlage(gespeichert);
    expect(hook().language).toBe("de");
    hook().chooseContact("englisch");
    expect([hook().language, text()]).toEqual(["en", "Maintenance"]);
    hook().chooseContact("lang");
    expect([hook().language, text()]).toEqual(["de", "Wartung"]);
  });

  it("ein eigener Text bleibt", () => {
    const { hook, text, tippe } = vorlage(false);
    tippe("Wartung im Altbau");
    hook().chooseContact("englisch");
    expect(text()).toBe("Wartung im Altbau");
  });

  it("ein gerade angelegter Kunde steht noch nicht in der Liste, seine Sprache gilt trotzdem", () => {
    const { hook, text } = vorlage(false);
    hook().chooseContact("neu", { language: "en" });
    expect([hook().language, text()]).toEqual(["en", "Maintenance"]);
  });

  it("folgt der Sprache, wenn der gewählte Kunde im Formular bearbeitet und neu geladen wird", () => {
    const { hook, neuGeladen, text } = vorlage(false);
    hook().chooseContact("lang");
    neuGeladen(contacts.map((c) => (c.id === "lang" ? { ...c, language: "en" as const } : c)));
    expect(hook().language).toBe("en");
    // Die Position trägt noch den deutschen Text; der nächste englische Kunde bringt trotzdem den englischen
    hook().chooseContact("englisch");
    expect(text()).toBe("Maintenance");
  });
});

describe("Vorlage: Ansprechpartner beim Kundenwechsel (#3465)", () => {
  it.each([
    ["neue", false],
    ["gespeicherte", true],
  ])("%s Vorlage: Der einzige aktive ist gleich gewählt, bei mehreren oder ohne Personen keiner", (_name, gespeichert) => {
    const { hook, ansprechpartner } = vorlage(gespeichert);
    hook().chooseContact("bau");
    expect(ansprechpartner()).toBe("mara");
    hook().chooseContact("ohne");
    expect(ansprechpartner()).toBe("");
    hook().chooseContact("bau");
    hook().chooseContact("gerade-angelegt", { taxTreatment: null, taxExemption: null });
    expect(ansprechpartner()).toBe("");
  });

  it("der Standard des Kunden ist gleich gewählt, wie in Rechnung und Angebot (#3880)", () => {
    const { hook, ansprechpartner } = vorlage(false);
    hook().chooseContact("std");
    expect(ansprechpartner()).toBe("chefin");
  });

  it("derselbe Kunde noch einmal gewählt ändert die Auswahl nicht", () => {
    const { hook, ansprechpartner } = vorlage(true);
    hook().chooseContact("ohne");
    expect(ansprechpartner()).toBe("zwei");
  });
});

describe("Vorlage: Privatkunde im EU-Ausland (#3656)", () => {
  const digital = {
    exemption: null,
    ancillary: null,
    foreignPlace: null,
    assetDisposal: false,
    euConsumer: { isPrivateCustomer: true, supplyKind: "electronic_or_distance" as const },
  };

  it("fragt je Kunde neu, auch wenn die Umsatzsteuer der gespeicherten Vorlage feststeht", () => {
    const { hook, steuer } = vorlage(true);
    expect(hook().euKunde).toBeNull();
    hook().chooseContact("wien");
    expect(hook().euKunde).toEqual({ land: "AT", offen: true, ohneSchwelle: false });
    hook().setAbschnitte({ taxDetails: digital });
    expect(hook().euKunde).toEqual({ land: "AT", offen: false, ohneSchwelle: false });
    hook().chooseContact("lyon");
    expect(hook().euKunde).toEqual({ land: "FR", offen: true, ohneSchwelle: false });
    expect(steuer()).not.toHaveProperty("euConsumer");
  });

  it.each([
    ["neuen", false],
    ["gespeicherten", true],
  ])("klappt in einer %s Vorlage „Steuer“ auf, wenn der neue Kunde die Frage auslöst, wie der Rechnungseditor", (_name, gespeichert) => {
    const { hook, aufgeklappt } = vorlage(gespeichert);
    hook().chooseContact("lang");
    expect(aufgeklappt).toHaveLength(0);
    hook().chooseContact("wien");
    expect(aufgeklappt).toHaveLength(1);
  });

  it("hält mit der Antwort allein die Umsatzsteuer nicht fest", () => {
    const { hook, stand } = vorlage(false);
    hook().chooseContact("wien");
    hook().setAbschnitte({ taxDetails: digital });
    hook().chooseContact("bau");
    expect(stand().taxTreatment).toBe("bauleistung_13b");
  });
});
