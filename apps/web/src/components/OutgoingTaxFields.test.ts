import { type OutgoingTaxDetails, outgoingTaxIssues, section4Note, TAX_TREATMENTS, type TaxTreatment } from "@haben/core";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { befreiungsOptionen, OutgoingTaxFields, treatmentGroups } from "./OutgoingTaxFields.tsx";
import { KU_NACH_WECHSEL_HINT, treatmentHint } from "./treatment-hint.ts";

const details: OutgoingTaxDetails = { exemption: null, ancillary: null, foreignPlace: null, assetDisposal: false };

function render(overrides: Partial<ComponentProps<typeof OutgoingTaxFields>> = {}) {
  return renderToStaticMarkup(
    createElement(OutgoingTaxFields, {
      treatment: "kleinunternehmer",
      details: null,
      exemptionReason: "",
      kleinunternehmer: true,
      onTreatmentChange: () => {},
      onDetailsChange: () => {},
      onReasonChange: () => {},
      ...overrides,
    }),
  );
}

const options = (kleinunternehmer: boolean) => treatmentGroups(kleinunternehmer).flatMap((group) => group.options);
const selectable = (kleinunternehmer: boolean) => options(kleinunternehmer).flatMap((option) => (option.disabledReason ? [] : [option.value]));
const disabledReason = (kleinunternehmer: boolean) => options(kleinunternehmer).flatMap((option) => (option.disabledReason ? [option.value] : []));

describe("Gemeinsame Steuerfelder der Ausgangsbelege", () => {
  it("erfasst den tatsächlichen Sondergebiets-Leistungsort gesondert von der Kundenanschrift", () => {
    const html = render({ treatment: "drittland", details: { ...details, foreignPlace: { country: "DE", postalCode: "27498", noForeignVat: true } } });
    expect(html).toContain("PLZ des tatsächlichen Leistungsorts (optional)");
    expect(html).toContain('value="27498"');
    expect(html).toContain("Helgoland: umsatzsteuerlich Drittland");
  });

  it("kennzeichnet die Bestätigung für einen tatsächlichen Sondergebiets-Leistungsort auch bei Regelbesteuerung als Pflichtfeld", () => {
    const html = render({
      treatment: "drittland",
      kleinunternehmer: false,
      details: { ...details, foreignPlace: { country: "ES", postalCode: "38002", noForeignVat: false } },
    });
    expect(html).toMatch(/aria-required="true"[^>]*><span class="select-value">Noch nicht bestätigt<\/span>/);
    expect(html).toContain('class="field-error"');
  });

  it("lässt Kleinunternehmer § 19, eigene Befreiungen und geklärte Auslandsfälle wählen; was die Einstellung ausschließt, steht gesperrt mit Grund darunter", () => {
    expect(selectable(true).sort()).toEqual(["drittland", "eu_sonstige", "kleinunternehmer", "nicht_steuerbar", "reverse_charge", "steuerfrei"]);
    expect(disabledReason(true).sort()).toEqual(["ausfuhr", "bauleistung_13b", "ig_lieferung", "regulaer", "steuerfrei_vorsteuer"]);
    // Der Normalfall zuerst, Gesperrtes am Ende seiner Gruppe
    expect(treatmentGroups(true).map((group) => group.options.map((option) => option.value))).toEqual([
      ["kleinunternehmer", "nicht_steuerbar", "steuerfrei", "regulaer", "bauleistung_13b", "steuerfrei_vorsteuer"],
      ["reverse_charge", "eu_sonstige", "ig_lieferung"],
      ["drittland", "ausfuhr"],
    ]);
    // Der Grund ist derselbe Satz wie der Fehler beim Speichern und sagt, was zu tun ist
    for (const option of options(true).filter((option) => option.disabledReason)) {
      expect(option.disabledReason).toBe(outgoingTaxIssues(option.value as TaxTreatment, null, true)[0]);
    }
    expect(options(true).find((option) => option.value === "bauleistung_13b")?.disabledReason).toMatch(/bitte § 19 wählen$/);
  });

  it("zeigt jede Behandlung genau einmal, gruppiert nach Inland, EU und außerhalb der EU", () => {
    const groups = treatmentGroups(false);
    expect(groups.map((group) => group.title)).toEqual(["Inland", "EU", "Außerhalb der EU"]);
    expect(
      options(false)
        .map((option) => option.value)
        .sort(),
    ).toEqual(Object.keys(TAX_TREATMENTS).sort());
    expect(groups[2]!.options.map((option) => option.value)).toEqual(["drittland", "ausfuhr"]);
  });

  it("nennt in der Auswahl den Klartext mit einem Satz, den Paragrafen im Hinweis darunter", () => {
    for (const option of options(false)) {
      expect(option.label).toBe(TAX_TREATMENTS[option.value as TaxTreatment].label);
      // Die kurze Form mit Ort steht im geschlossenen Feld und überall, wo der Name ohne Gruppe steht (#2223)
      expect(option.closedLabel).toBe(TAX_TREATMENTS[option.value as TaxTreatment].kurz);
      expect(option.description).toMatch(/^[A-ZÄÖÜ].*\.$/);
      expect(`${option.label} ${option.description}`).not.toContain("§");
      // Am Handy bricht „USt-IdNr.“ sonst am Bindestrich um: geschützter Bindestrich (U+2011)
      expect(option.description).not.toContain("USt-IdNr.");
    }
    const sentence = (value: TaxTreatment) => options(false).find((option) => option.value === value)?.description as string;
    expect(sentence("reverse_charge")).toContain("USt\u2011IdNr.");
    // Auch der Hinweis unter dem Feld bricht am Handy nicht am Bindestrich um
    for (const value of ["reverse_charge", "ig_lieferung"] as const) {
      expect(treatmentHint(value, false)).toContain("USt\u2011IdNr.");
      expect(treatmentHint(value, false)).not.toContain("USt-IdNr.");
    }
    // Reverse Charge und die nicht steuerbare Leistung im EU-Ausland unterscheidet schon der Satz, nicht erst der Hinweis nach der Wahl
    expect(sentence("eu_sonstige")).toMatch(/^Nur wenn kein Reverse Charge gilt/);
    expect(sentence("drittland")).toContain("in Deutschland ohne Umsatzsteuer");
    expect(sentence("kleinunternehmer")).not.toMatch(/Kleinunternehmer\.$/);
    expect(render({ kleinunternehmer: false, treatment: "ig_lieferung" })).toContain("§ 4 Nr. 1 Buchst. b, § 6a UStG");
    expect(render({ kleinunternehmer: false, treatment: "reverse_charge" })).toContain("sonstige Leistungen, § 3 Abs. 9 UStG");
    expect(render()).toContain("nach § 19 UStG");
  });

  it("nennt bei Auslandsleistungen auch das Nutzungsrecht, nicht nur die Dienstleistung (§ 3 Abs. 9 UStG); die Namen bleiben unterscheidbar", () => {
    for (const key of ["reverse_charge", "drittland", "eu_sonstige"] as const) {
      const option = options(false).find((value) => value.value === key)!;
      expect(option.description, key).toContain("Dienstleistung oder Nutzungsrecht");
      expect(treatmentHint(key, false), key).toContain("Nutzungsrecht");
    }
    // Der Ort steht in der Gruppe; innerhalb einer Gruppe unterscheiden sich die Namen in den ersten 30 Zeichen
    for (const group of treatmentGroups(false)) {
      const labels = group.options.map((option) => option.label);
      expect(new Set(labels.map((label) => label.slice(0, 30))).size, group.title).toBe(labels.length);
    }
    // Eine Liste, alle Gruppen: gleiche Namen würden Tastatur und Screenreader nicht unterscheiden
    const alle = treatmentGroups(false).flatMap((group) => group.options.map((option) => option.label));
    expect(new Set(alle).size).toBe(alle.length);
  });

  it("zeigt im Knopf die gewählte Behandlung", () => {
    const html = render({ kleinunternehmer: false, treatment: "drittland" });
    expect(html).toMatch(/<button[^>]*role="combobox"[^>]*aria-haspopup="listbox"[^>]*aria-expanded="false"/);
    // Das geschlossene Feld zeigt die kurze Form mit Ort; die Liste trägt den Ort in der Gruppe (#2223)
    expect(html).toContain(`>${TAX_TREATMENTS.drittland.kurz}</span></button>`);
  });

  it("behält bei Kleinunternehmern unter „steuerfrei“ den Satz zur eigenen Befreiung, sonst nicht", () => {
    const satz = "Die Kleinunternehmerregelung lässt eine eigene Befreiung oder einen geklärten ausländischen Leistungsort zu.";
    expect(render({ treatment: "steuerfrei" })).toContain(satz);
    expect(render({ treatment: "regulaer", kleinunternehmer: true })).toContain(satz);
    expect(render({ treatment: "steuerfrei", kleinunternehmer: false })).not.toContain("Kleinunternehmerregelung");
  });

  it("zeigt eine unzulässige bisherige Behandlung schon geschlossen als Fehler direkt unter dem Feld, im selben Wortlaut wie den Grund in der Liste", () => {
    const html = render({ treatment: "ig_lieferung" });
    const reason = outgoingTaxIssues("ig_lieferung", null, true)[0]!;
    expect(html).toContain(`>${TAX_TREATMENTS.ig_lieferung.kurz}</span></button>`);
    expect(html).toMatch(/<button[^>]*role="combobox"[^>]*aria-invalid="true"/);
    expect(options(true).find((option) => option.value === "ig_lieferung")?.disabledReason).toBe(reason);
    // Einmal, unter dem Feld, nicht noch einmal am Ende der Steuerangaben
    expect(html.split(reason)).toHaveLength(2);
    expect(html.indexOf(reason)).toBeLessThan(html.indexOf("Verkauf aus dem Anlagevermögen"));
  });

  it("widerspricht sich beim alten Entwurf mit § 19 ohne Kleinunternehmerregelung nicht: Hinweis, Grund und Fehler", () => {
    const html = render({ treatment: "kleinunternehmer", kleinunternehmer: false });
    const reason = "Die Kleinunternehmerregelung ist in den Einstellungen nicht eingeschaltet; bitte eine andere Behandlung wählen";
    expect(outgoingTaxIssues("kleinunternehmer", null, false)).toEqual([reason]);
    expect(options(false).find((option) => option.value === "kleinunternehmer")?.disabledReason).toBe(reason);
    expect(treatmentHint("kleinunternehmer", false)).not.toContain("eingetragen");
    expect(treatmentHint("kleinunternehmer", true)).toContain("in den Einstellungen eingetragen");
    expect(html.split(reason)).toHaveLength(2);
    expect(html).toMatch(/<button[^>]*role="combobox"[^>]*aria-invalid="true"/);
  });

  it("bietet ohne Kleinunternehmerstatus die regulären Behandlungen an, § 19 nur gesperrt mit Grund", () => {
    expect(selectable(false).sort()).toEqual([
      "ausfuhr",
      "bauleistung_13b",
      "drittland",
      "eu_sonstige",
      "ig_lieferung",
      "nicht_steuerbar",
      "regulaer",
      "reverse_charge",
      "steuerfrei",
      "steuerfrei_vorsteuer",
    ]);
    expect(disabledReason(false)).toEqual(["kleinunternehmer"]);
  });

  it("Steuerfrei mit Vorsteuerabzug: die Vorschrift aus der Liste setzt einen festen Hinweis, sonst bleibt er frei (#2883)", () => {
    const hinweis = "Steuerfrei nach § 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG.";
    const gewaehlt = render({ treatment: "steuerfrei_vorsteuer", details, exemptionReason: hinweis, kleinunternehmer: false });
    expect(gewaehlt).toContain('<option value="luftfahrt" selected="">Luftfahrt (§ 4 Nr. 2 i. V. m. § 8 Abs. 2 UStG)</option>');
    expect(gewaehlt).toContain(`value="${hinweis}"`);
    expect(gewaehlt).toMatch(/readonly=""/i);
    const eigen = render({ treatment: "steuerfrei_vorsteuer", details, exemptionReason: "Steuerfrei nach § 4 Nr. 3 UStG.", kleinunternehmer: false });
    expect(eigen).toContain('<option value="" selected="">Andere Vorschrift (Hinweis selbst eintragen)</option>');
    expect(eigen).not.toMatch(/readonly/i);
  });

  it("nennt in der Auswahl der Befreiungsvorschrift zuerst die Sache, dann den Paragrafen (#1253)", () => {
    const [, heil, bildung] = befreiungsOptionen(null);
    expect(heil).toMatchObject({
      value: "14a",
      label: "Heilbehandlung",
      description: "§ 4 Nr. 14 Buchst. a UStG",
      closedLabel: "Heilbehandlung (§ 4 Nr. 14 Buchst. a UStG)",
    });
    expect(bildung).toMatchObject({
      value: "21",
      label: "Unterricht und Bildung",
      description: "§ 4 Nr. 21 UStG",
      closedLabel: "Unterricht und Bildung (§ 4 Nr. 21 UStG)",
    });
    // Geschlossen steht die gewählte mit Paragraf
    expect(render({ treatment: "steuerfrei", details: { ...details, exemption: { number: "21" } } })).toContain(
      ">Unterricht und Bildung (§ 4 Nr. 21 UStG)</span></button>",
    );
  });

  it.each([{ number: "14", letter: "a" }, { number: "21" }])("zeigt die ausdrücklich gewählte Vorschrift %j als festen Belegtext", (exemption) => {
    const html = render({ treatment: "steuerfrei", details: { ...details, exemption }, exemptionReason: "Alter Text" });
    expect(html).toContain(`value="${section4Note(exemption)}"`);
    expect(html).toContain('readonly=""');
    expect(html).not.toContain('value="Alter Text"');
    expect(html).not.toContain("Vorschrift ungeklärt");
    expect(html).not.toContain('class="field-error"');
  });

  it("deutet selbst einen passenden alten Freitext nicht in eine Vorschrift um", () => {
    const oldText = "Steuerfrei nach § 4 Nr. 14 Buchst. a UStG";
    const html = render({ treatment: "steuerfrei", exemptionReason: oldText });
    expect(html).toContain(`value="${oldText}"`);
    expect(html).toContain(">Nicht zugeordnet (ungeklärt)</span></button>");
    expect(html).toContain("Gesamtumsatz: Vorschrift ungeklärt");
    expect(html).toContain("alter Freitext bleibt ungeklärt");
  });

  it("zeigt EU-Privatleistungen getrennt von Reverse Charge und verlangt eine ausdrückliche Bestätigung", () => {
    const html = render({ treatment: "eu_sonstige" });
    expect(html).toContain("auch an Privatkunden");
    expect(html).toContain("Kein B2B-Reverse-Charge");
    expect(html).toMatch(/<input[^>]*value=""[^>]*pattern="\[A-Z\]\{2\}"[^>]*required=""/);
    expect(html).toContain("Kundenanschrift allein genügt nicht");
    expect(html).toContain('class="field-error"');
  });

  it.each(["eu_sonstige", "reverse_charge", "drittland"] as const)("übernimmt bei %s den festgestellten Ort und die gesonderte Bestätigung", (treatment) => {
    const html = render({ treatment, details: { ...details, foreignPlace: { country: treatment === "drittland" ? "CH" : "AT", noForeignVat: true } } });
    expect(html).toContain(">Geprüft: keine ausländische Umsatzsteuer</span></button>");
    expect(html).not.toContain('class="field-error"');
  });

  it("hält einen erfassten EU-Ort ohne bestätigte ausländische Behandlung gesperrt", () => {
    const html = render({ treatment: "eu_sonstige", details: { ...details, foreignPlace: { country: "AT", noForeignVat: false } } });
    expect(html).toContain('value="AT"');
    expect(html).toContain('class="field-error"');
    expect(html).toContain("ohne auszuweisende ausländische Umsatzsteuer bestätigen");
  });

  it("zeigt ausdrücklich gespeicherte Angaben für Anlageverkauf und Hilfsumsatz", () => {
    const html = render({
      treatment: "steuerfrei",
      kleinunternehmer: false,
      details: { ...details, exemption: { number: "8", letter: "a" }, ancillary: false, assetDisposal: true },
    });
    expect(html).toContain("Bisherige Vorschrift: § 4 Nr. 8 Buchst. a UStG");
    // Anlageverkauf „Ja“, Hilfsumsatz „Nein“: geschlossen steht der gewählte Eintrag
    expect(html).toMatch(/>Ja<\/span><\/button>.*>Nein<\/span><\/button>/s);
  });

  it.each([
    ["regulaer", false],
    ["kleinunternehmer", true],
    ["ausfuhr", false],
  ] as const)(
    "%s: „Verkauf aus dem Anlagevermögen“ steht sichtbar bei den Steuerangaben, mit Hinweis auf Zeile 19 und die Anlage (#2022)",
    (treatment, kleinunternehmer) => {
      const html = render({ treatment, kleinunternehmer });
      const ausserhalb = html.replace(/<details\b.*?<\/details>/gs, "");
      expect(ausserhalb).toContain(">Verkauf aus dem Anlagevermögen</label>");
      expect(ausserhalb).toContain("Der Erlös zählt in der EÜR in Zeile 19 und nicht im Gesamtumsatz. Den Abgang trägst du zusätzlich an der Anlage ein.");
      // Ohne Befreiung nach § 4 bleibt nichts für den eingeklappten Bereich
      expect(html).not.toContain("<details");
    },
  );

  it("sperrt übernommene Steuerangaben einer Rechnungskorrektur vollständig", () => {
    const html = render({ treatment: "steuerfrei", exemptionReason: "Bisheriger Belegtext", disabled: true });
    const auswahlen = html.match(/<button[^>]*role="combobox"[^>]*>/g) ?? [];
    expect(auswahlen.length).toBeGreaterThan(1);
    expect(auswahlen.every((auswahl) => auswahl.includes('disabled=""'))).toBe(true);
    expect(html).toContain('readonly=""');
    expect(html).toContain('value="Bisheriger Belegtext"');
  });

  it("zeigt an gesperrten Steuerangaben (Korrektur, Storno, festgeschrieben) keinen Fehler, auch wenn die Behandlung nicht mehr zur Einstellung passt", () => {
    // Etwa eine reguläre Rechnung aus der Zeit vor dem Wechsel zur Kleinunternehmerregelung: Storno und Korrektur
    // übernehmen die Behandlung des Originals (invoice-finalize.ts), das Feld lässt sich nicht ändern
    const reason = outgoingTaxIssues("regulaer", null, true)[0]!;
    const html = render({ treatment: "regulaer", kleinunternehmer: true, disabled: true });
    expect(html).not.toContain(reason);
    expect(html).not.toContain('aria-invalid="true"');
    expect(html).not.toContain('class="field-error"');
  });
});

// #2014: Nach dem Wechsel zur Regelbesteuerung bleibt § 19 für eine Leistung aus der Kleinunternehmerzeit (Abschn. 19.7 Abs. 1 UStAE)
describe("§ 19 nach dem Wechsel zur Regelbesteuerung (#2014)", () => {
  const ku = (amLeistungstag: boolean) =>
    treatmentGroups(false, amLeistungstag)
      .flatMap((group) => group.options)
      .find((o) => o.value === "kleinunternehmer")!;

  it("gibt § 19 frei, wenn die Leistung in die Kleinunternehmerzeit fällt, mit Hinweis und ohne Fehler", () => {
    expect(ku(true).disabledReason).toBeUndefined();
    const html = render({ treatment: "kleinunternehmer", kleinunternehmer: false, kleinunternehmerAmLeistungstag: true });
    expect(html).toContain(KU_NACH_WECHSEL_HINT.slice(0, 40));
    expect(html).not.toContain('class="field-error"');
    expect(html).not.toMatch(/aria-invalid="true"/);
  });

  it("sperrt § 19 für eine Leistung nach dem Wechsel und nennt als Grund das Jahr vor Beginn der Regelbesteuerung", () => {
    const reason = outgoingTaxIssues("kleinunternehmer", null, false, false)[0]!;
    expect(reason).toContain("Jahr vor Beginn der Regelbesteuerung");
    expect(ku(false).disabledReason).toBe(reason);
    const html = render({ treatment: "kleinunternehmer", kleinunternehmer: false, kleinunternehmerAmLeistungstag: false });
    expect(html.split(reason)).toHaveLength(2);
    expect(treatmentHint("kleinunternehmer", false, false)).toContain("Jahr vor Beginn der Regelbesteuerung");
  });

  it("lässt die anderen Behandlungen und die Reihenfolge der Regelbesteuerung, wie sie sind", () => {
    const werte = (amLeistungstag?: boolean) => treatmentGroups(false, amLeistungstag).map((g) => g.options.map((o) => o.value));
    expect(werte(true)[0]![0]).toBe("regulaer");
    expect(werte(true).flat().sort()).toEqual(werte().flat().sort());
  });
});
