import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ContactInput } from "../server/modules/stammdaten/index.ts";
import { kontaktEingaben, personenkontenZuVergeben } from "./contact-form-eingaben.ts";
import { ContactPersonenkonten, type PersonenkontenProps, personenkontenKurz, personenkontoEingaben } from "./ContactPersonenkonten.tsx";

const KUNDE = { debitor: true, kreditor: false };
const LIEFERANT = { debitor: false, kreditor: true };
const BEIDE = { debitor: true, kreditor: true };
const NAECHSTE = { debitor: 10043, kreditor: 70006 };

function render({ initial = {}, ...props }: Partial<PersonenkontenProps> & { initial?: Partial<ContactInput> } = {}) {
  const werte = personenkontoEingaben(initial);
  return renderToStaticMarkup(
    createElement(ContactPersonenkonten, {
      gespeichert: initial,
      werte,
      onWerte: () => {},
      rollen: KUNDE,
      naechste: NAECHSTE,
      fehler: null,
      ...props,
    }),
  );
}
/** Der Teil des Markups mit dem Feld einer Rolle, samt der Hülle, die es ausblendet */
const feld = (html: string, name: "debitorNr" | "kreditorNr") =>
  html.split(/(?=<div(?: hidden="")?><div class="field">)/).find((teil) => teil.includes(`name="${name}"`))!;
const zuSehen = (html: string, name: "debitorNr" | "kreditorNr") => !feld(html, name).startsWith('<div hidden=""');

describe("DATEV-Personenkonten im Kontaktformular (#1439)", () => {
  it("zeigt beim Kunden nur den Debitor, beim Lieferanten nur den Kreditor, bei beiden Rollen beide", () => {
    const sichtbar = (rollen: PersonenkontenProps["rollen"]) => [zuSehen(render({ rollen }), "debitorNr"), zuSehen(render({ rollen }), "kreditorNr")];
    expect(sichtbar(KUNDE)).toEqual([true, false]);
    expect(sichtbar(LIEFERANT)).toEqual([false, true]);
    expect(sichtbar(BEIDE)).toEqual([true, true]);
  });

  it("nennt die nächste freie Nummer als Platzhalter, je Rolle eine, und bietet an, sie zu vergeben", () => {
    const html = render({ rollen: BEIDE });
    expect(feld(html, "debitorNr")).toContain('placeholder="nächste freie: 10043"');
    expect(feld(html, "kreditorNr")).toContain('placeholder="nächste freie: 70006"');
    // Zwei gleiche Knöpfe: Der Name nennt die Rolle und beginnt mit dem sichtbaren Text (WCAG 2.5.3)
    expect(html).toContain('aria-label="Nummer vergeben: Debitor"');
    expect(html).toContain('aria-label="Nummer vergeben: Kreditor"');
  });

  it("bietet auch dann nichts an, wenn man die gespeicherte Nummer im Feld geleert hat", () => {
    const html = render({ initial: { debitorNr: 10001 }, werte: { debitor: { text: "", vergeben: false }, kreditor: { text: "", vergeben: false } } });
    expect(feld(html, "debitorNr")).toContain('placeholder="optional, 10000 bis 69999"');
    expect(feld(html, "debitorNr")).not.toContain("Nummer vergeben");
  });

  it("nennt optional und den Bereich der sichtbaren Rollen im Hinweis, auch wenn der Platzhalter den Vorschlag zeigt", () => {
    expect(render({ rollen: KUNDE })).toContain("Optional, Debitor 10000 bis 69999.");
    expect(render({ rollen: LIEFERANT })).toContain("Optional, Kreditor 70000 bis 99999.");
    expect(render({ rollen: BEIDE })).toContain("Optional, Debitor 10000 bis 69999, Kreditor 70000 bis 99999.");
  });

  it("zeigt ohne gewählte Rolle auch den Hinweis zu den Feldern nicht", () => {
    expect(render({ rollen: { debitor: false, kreditor: false } })).toContain('<p id="personenkonten-hint" hidden=""');
    expect(render({ rollen: KUNDE })).not.toContain('<p id="personenkonten-hint" hidden=""');
  });

  it("bietet „Nummer vergeben“ neben einer getippten Nummer nicht an, damit der Klick sie nicht ersetzt; nach einem Fehler schon", () => {
    const werte = { debitor: { text: "", vergeben: false }, kreditor: { text: "71234", vergeben: false } };
    expect(render({ rollen: LIEFERANT, werte })).not.toContain("Nummer vergeben: Kreditor");
    const fehler = { rolle: "kreditor", text: "Kreditor 71234 hat schon „Alt GmbH“.", kontaktId: null, ansagen: false } as const;
    expect(render({ rollen: LIEFERANT, werte, fehler })).toContain("Nummer vergeben: Kreditor");
  });

  it("nennt in der Überschrift die Eingabe der gewählten Rolle, bei einer abgewählten die gespeicherte Nummer statt des Getippten", () => {
    const werte = { debitor: { text: "10099", vergeben: false }, kreditor: { text: "70099", vergeben: false } };
    expect(personenkontenKurz({ debitorNr: 10001 }, werte, { rollen: LIEFERANT, naechste: null })).toEqual({ debitorNr: "10001", kreditorNr: "70099" });
    expect(personenkontenKurz({ debitorNr: 10001 }, werte, { rollen: KUNDE, naechste: null })).toEqual({ debitorNr: "10099", kreditorNr: "" });
  });

  it("folgt bei gewähltem „Nummer vergeben“ dem aktuellen Vorschlag, im Feld und in der Überschrift (#4174)", () => {
    const werte = { debitor: { text: "10000", vergeben: true }, kreditor: { text: "70099", vergeben: false } };
    expect(feld(render({ werte }), "debitorNr")).toContain('value="10043"');
    expect(personenkontenKurz({}, werte, { rollen: BEIDE, naechste: NAECHSTE })).toEqual({ debitorNr: "10043", kreditorNr: "70099" });
  });

  it("sagt, wenn der Vorschlag die Kunden- bzw. Lieferantennummer ist (#4174)", () => {
    const html = render({ rollen: BEIDE, eigene: { debitor: "10043", kreditor: "" } });
    expect(feld(html, "debitorNr")).toContain('placeholder="wie Kundennr.: 10043"');
    expect(feld(html, "kreditorNr")).toContain('placeholder="nächste freie: 70006"');
    expect(feld(render({ rollen: BEIDE, eigene: { debitor: "", kreditor: "70006" } }), "kreditorNr")).toContain('placeholder="wie Lieferantennr.: 70006"');
  });

  it("nennt den Bereich, solange der Vorschlag lädt oder keine Nummer mehr frei ist, ohne Knopf", () => {
    for (const naechste of [null, { debitor: 10043, kreditor: null }]) {
      const html = render({ rollen: LIEFERANT, naechste });
      expect(feld(html, "kreditorNr")).toContain('placeholder="optional, 70000 bis 99999"');
      expect(feld(html, "kreditorNr")).not.toContain("Nummer vergeben");
    }
  });

  it("bietet an einem Kontakt mit Nummer nichts an: Sie bleibt, wie sie ist", () => {
    const html = render({ initial: { debitorNr: 10001 } });
    expect(html).toContain('value="10001"');
    expect(feld(html, "debitorNr")).not.toContain("Nummer vergeben");
  });

  it("sagt nach „Nummer vergeben“, dass erst das Speichern sie vergibt, und merkt sich den Wunsch im Formular", () => {
    const html = render({ rollen: LIEFERANT, werte: { debitor: { text: "", vergeben: false }, kreditor: { text: "70006", vergeben: true } } });
    expect(feld(html, "kreditorNr")).toContain('value="70006"');
    expect(html).toContain("Haben vergibt die Nummer beim Speichern. Nimmt sie vorher ein anderer Kontakt, wird es die nächste freie.");
    expect(html).toContain('<input type="hidden" name="kreditorNrVergeben" value="ja"/>');
    expect(html).not.toContain("debitorNrVergeben");
    expect(html).not.toContain("Nummer vergeben: Kreditor");
  });

  it("zeigt eine doppelte Nummer am Feld, mit Link zum Kontakt, der sie hat", () => {
    const text = "Kreditor 70001 hat schon „Bürobedarf Schmidt KG“.";
    const html = render({ rollen: BEIDE, fehler: { rolle: "kreditor", text, kontaktId: "k1", ansagen: false } });
    expect(feld(html, "kreditorNr")).toContain('aria-invalid="true"');
    expect(feld(html, "kreditorNr")).toMatch(new RegExp(`class="field-error">${text} <a href="/kontakte/k1"[^>]*>Kontakt öffnen`));
    expect(feld(html, "debitorNr")).not.toContain("aria-invalid");
    // Freigehalten oder außerhalb des Bereichs: Es gibt keinen Kontakt, zu dem ein Link führte
    const ohne = render({ rollen: BEIDE, fehler: { rolle: "kreditor", text, kontaktId: null, ansagen: false } });
    expect(ohne).toContain(text);
    expect(ohne).not.toContain("Kontakt öffnen");
  });

  it("sagt, dass die gespeicherte Nummer einer abgewählten Rolle bleibt", () => {
    const initial = { debitorNr: 10001, kreditorNr: 70001 };
    expect(render({ initial, rollen: LIEFERANT })).toContain("DATEV-Debitor 10001 bleibt gespeichert; das Feld dazu erscheint mit der Rolle Kunde.");
    expect(render({ initial, rollen: KUNDE })).toContain("DATEV-Kreditor 70001 bleibt gespeichert; das Feld dazu erscheint mit der Rolle Lieferant.");
    expect(render({ initial, rollen: BEIDE })).not.toContain("bleibt gespeichert");
    expect(render({ rollen: KUNDE })).not.toContain("bleibt gespeichert");
  });
});

describe("Kontaktformular beim Speichern: Personenkonten nach Rolle (#1439)", () => {
  function eingaben(felder: Record<string, string>) {
    const form = new FormData();
    for (const [name, wert] of Object.entries({ name: "Muster", land: "DE", ...felder })) form.set(name, wert);
    return { form, kontakt: kontaktEingaben(form, false, [], []) };
  }

  it("schickt nur die Nummer der gewählten Rolle; die andere fehlt und bleibt damit am Kontakt, wie sie ist", () => {
    const beide = { debitorNr: "10001", kreditorNr: "70001" };
    expect(eingaben({ ...beide, isCustomer: "on" }).kontakt).toMatchObject({ debitorNr: 10001 });
    expect(eingaben({ ...beide, isCustomer: "on" }).kontakt).not.toHaveProperty("kreditorNr");
    expect(eingaben({ ...beide, isSupplier: "on" }).kontakt).toMatchObject({ kreditorNr: 70001 });
    expect(eingaben({ ...beide, isSupplier: "on" }).kontakt).not.toHaveProperty("debitorNr");
    expect(eingaben({ ...beide, isCustomer: "on", isSupplier: "on" }).kontakt).toMatchObject({ debitorNr: 10001, kreditorNr: 70001 });
    // Ein geleertes Feld der gewählten Rolle nimmt die Nummer weg, wie zuvor
    expect(eingaben({ debitorNr: "", kreditorNr: "", isCustomer: "on" }).kontakt).toMatchObject({ debitorNr: null });
  });

  it("meldet keine ungültige Nummer in einem ausgeblendeten Feld", () => {
    expect(eingaben({ debitorNr: "123", kreditorNr: "70001", isSupplier: "on" }).kontakt).toMatchObject({ kreditorNr: 70001 });
    expect(eingaben({ debitorNr: "123", isCustomer: "on" }).kontakt).toMatchObject({ felder: ["debitorNr"] });
  });

  it("überlässt eine Nummer zum Vergeben dem Server: Die Rolle geht mit, der Vorschlag nicht", () => {
    const { form, kontakt } = eingaben({ kreditorNr: "70006", kreditorNrVergeben: "ja", debitorNr: "10001", isCustomer: "on", isSupplier: "on" });
    expect(personenkontenZuVergeben(form)).toEqual(["kreditor"]);
    expect(kontakt).toMatchObject({ debitorNr: 10001 });
    expect(kontakt).not.toHaveProperty("kreditorNr");
    // Rolle danach abgewählt: nichts zu vergeben
    expect(personenkontenZuVergeben(eingaben({ kreditorNr: "70006", kreditorNrVergeben: "ja", isCustomer: "on" }).form)).toEqual([]);
  });
});
