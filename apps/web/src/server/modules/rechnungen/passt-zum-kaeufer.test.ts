import { describe, expect, it } from "vitest";
import { passtZumKaeufer, zuordnungErlaubt } from "./passt-zum-kaeufer.ts";

// Zuordnung von Kontakt und Käufer der E-Rechnung (BT-44, BT-48): Vorschlag im Formular und „Alle eindeutigen übernehmen“
const kaeufer = (buyer: { name?: string; vatId?: string | null }) => ({ buyer }) as Parameters<typeof passtZumKaeufer>[0];

describe("passtZumKaeufer", () => {
  it("USt-IdNr. mit Leerzeichen und in Kleinbuchstaben gleicht der ohne", () => {
    expect(passtZumKaeufer(kaeufer({ name: "Hafenkontor GmbH", vatId: "DE123456789" }), { name: "Anderer Name", ustId: "de 123 456 789" })).toBe(true);
    expect(passtZumKaeufer(kaeufer({ name: "Hafenkontor GmbH", vatId: "de 123 456 789" }), { name: "Anderer Name", ustId: "DE123456789" })).toBe(true);
  });

  it("mit USt-IdNr. des Käufers entscheidet nur sie, nicht der Name", () => {
    expect(passtZumKaeufer(kaeufer({ name: "Hafenkontor GmbH", vatId: "DE123456789" }), { name: "Hafenkontor GmbH", ustId: "" })).toBe(false);
  });

  it("ohne USt-IdNr. der Name, ohne Groß- und Kleinschreibung und Leerzeichen am Rand", () => {
    expect(passtZumKaeufer(kaeufer({ name: " Hafenkontor GmbH ", vatId: null }), { name: "hafenkontor gmbh", ustId: "DE999999999" })).toBe(true);
    expect(passtZumKaeufer(kaeufer({ name: "", vatId: null }), { name: "", ustId: "" })).toBe(false);
  });
});

// Sammelkontakt (#3442): fasst Rechnungen an Privatkunden zusammen; passt nie von selbst, nur wenn man ihn nennt
describe("zuordnungErlaubt", () => {
  const sammel = { name: "Webshop-Kunden", ustId: "", isSammelkontakt: true };

  it("Sammelkontakt passt nicht von selbst zu einem Privatkunden", () => {
    expect(passtZumKaeufer(kaeufer({ name: "Erika Beispiel", vatId: null }), sammel)).toBe(false);
  });

  it("Käufer ohne USt-IdNr.: ein Sammelkontakt ist erlaubt, auch mit anderem Namen", () => {
    expect(zuordnungErlaubt(kaeufer({ name: "Erika Beispiel", vatId: null }), sammel)).toBe(true);
    expect(zuordnungErlaubt(kaeufer({ name: "Erika Beispiel", vatId: "  " }), sammel)).toBe(true);
    expect(zuordnungErlaubt(kaeufer({}), sammel)).toBe(true);
  });

  it("Käufer mit USt-IdNr. gehört an seinen eigenen Kontakt, nicht an den Sammelkontakt", () => {
    expect(zuordnungErlaubt(kaeufer({ name: "Hafenkontor GmbH", vatId: "DE123456789" }), sammel)).toBe(false);
    expect(zuordnungErlaubt(kaeufer({ name: "Hafenkontor GmbH", vatId: "DE123456789" }), { ...sammel, ustId: "DE123456789" })).toBe(true);
  });

  it("ohne Kennzeichen bleibt es bei der Prüfung auf den Käufer", () => {
    const normal = { name: "Webshop-Kunden", ustId: "", isSammelkontakt: false };
    expect(zuordnungErlaubt(kaeufer({ name: "Erika Beispiel", vatId: null }), normal)).toBe(false);
    expect(zuordnungErlaubt(kaeufer({ name: "webshop-kunden", vatId: null }), normal)).toBe(true);
    expect(zuordnungErlaubt(kaeufer({ name: "Erika Beispiel", vatId: null }), { name: "Webshop-Kunden", ustId: "" })).toBe(false);
  });
});
