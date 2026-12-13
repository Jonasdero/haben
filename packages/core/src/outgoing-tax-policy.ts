import { inEuVatArea, type TaxTreatment } from "./treatment.ts";
import type { OutgoingTaxDetails } from "./outgoing-tax.ts";
import { vatTerritory } from "./vat-territories.ts";

/**
 * Gemeinsame Firmen-/Belegregel für Rechnung, Angebot, Serie und API; die sachlichen Voraussetzungen
 * der gewählten Befreiung beurteilt der Unternehmer. § 19 Abs. 1 Satz 2 und § 3a UStG:
 * https://www.gesetze-im-internet.de/ustg_1980/__19.html
 * https://www.gesetze-im-internet.de/ustg_1980/__3a.html
 * Das Umsatzsteuergebiet schließt Monaco ein (§ 1 Abs. 2a UStG), auch beim ausdrücklich erfassten Leistungsort:
 * https://www.gesetze-im-internet.de/ustg_1980/__1.html
 *
 * `kleinunternehmer` ist der Stand heute. `kleinunternehmerAmLeistungstag` geben nur Rechnungen an, die eine Leistung
 * abrechnen (#2014): Umsätze, die vor dem Übergang zur Regelbesteuerung ausgeführt wurden, fallen weiter unter § 19 Abs. 1
 * UStG, auch wenn die Rechnung danach kommt (Abschn. 19.7 Abs. 1 Satz 1 UStAE, BMF-Schreiben vom 18.03.2025). Dann bleibt
 * auch die Regelbesteuerung wählbar. Wird die Grenze im laufenden Jahr überschritten, gilt sie schon für den Umsatz, der
 * sie überschreitet (Abschn. 19.7 Abs. 1 Satz 2 und 3 UStAE): Nach einem Wechsel mitten im Jahr ist § 19 deshalb für jede
 * Leistung dieses Jahres gesperrt (`kleinunternehmerFuerLeistungstag`).
 * https://www.bundesfinanzministerium.de/Content/DE/Downloads/BMF_Schreiben/Steuerarten/Umsatzsteuer/Umsatzsteuer-Anwendungserlass/2025-03-18-sonderregelung-kleinunternehmer.pdf
 */
export function outgoingTaxIssues(
  treatment: TaxTreatment,
  details: OutgoingTaxDetails | null | undefined,
  kleinunternehmer: boolean,
  kleinunternehmerAmLeistungstag?: boolean,
): string[] {
  if (treatment === "nicht_steuerbar") {
    return details?.assetDisposal
      ? [
          "Nicht steuerbarer Schadensersatz oder Mahnkosten können nicht zugleich als Anlagenverkauf erfasst werden; setze „Verkauf aus dem Anlagevermögen“ auf „Nein“",
        ]
      : [];
  }
  const issues: string[] = [];
  // Der Vorsteuerabzug bleibt nur bei § 4 Nr. 2 bis 7 (§ 15 Abs. 3 Nr. 1 Buchst. a UStG); ohne Zuordnung gilt der Hinweis
  const vorschrift = treatment === "steuerfrei_vorsteuer" ? details?.exemption : null;
  if (vorschrift && !/^[2-7][a-z]?$/.test(vorschrift.number)) {
    issues.push("Steuerfrei mit Vorsteuerabzug gilt nur für § 4 Nr. 2 bis 7 UStG; für andere Befreiungen bitte „Steuerfreie Leistung“ wählen");
  }
  const place = details?.foreignPlace;
  // Nur der ausdrücklich erfasste tatsächliche Ort zählt hier, niemals die Anschrift des Kunden.
  const territory = vatTerritory(place?.country, place?.postalCode);
  const euForeignPlace = place && place.country !== "DE" && inEuVatArea(place.country) && !territory;
  const foreignConfirmed = Boolean(
    place && /^[A-Z]{2}$/.test(place.country) && (place.country !== "DE" || (treatment === "drittland" && territory)) && place.noForeignVat,
  );
  if (place && ((treatment === "reverse_charge" && !euForeignPlace) || (treatment === "drittland" && inEuVatArea(place.country) && !territory))) {
    issues.push("Der tatsächliche Leistungsort passt nicht zur gewählten EU-/Drittland-Behandlung");
  }
  if (treatment === "eu_sonstige" && (!foreignConfirmed || !euForeignPlace)) {
    issues.push(
      "Für die sonstige EU-Leistung bitte den tatsächlichen Leistungsort im EU-Ausland und die Behandlung ohne auszuweisende ausländische Umsatzsteuer bestätigen",
    );
  }
  if (kleinunternehmer) {
    const exemption = details?.exemption;
    const allowedExemption = (exemption?.number === "14" && exemption.letter === "a") || (exemption?.number === "21" && !exemption.letter);
    if (treatment === "steuerfrei" && !allowedExemption) {
      issues.push("Als Kleinunternehmer bitte die eigene Vorschrift § 4 Nr. 14 Buchst. a oder Nr. 21 strukturiert zuordnen; alter Freitext bleibt ungeklärt");
    } else if ((treatment === "reverse_charge" || treatment === "drittland") && !foreignConfirmed) {
      issues.push(
        "Als Kleinunternehmer bitte den tatsächlichen ausländischen Leistungsort und die Behandlung ohne auszuweisende ausländische Umsatzsteuer bestätigen",
      );
    } else if (treatment === "bauleistung_13b") {
      // § 13b erfasst nur steuerpflichtige Umsätze; die eines Kleinunternehmers sind steuerfrei (§ 19 Abs. 1 UStG, #1934)
      issues.push("Als Kleinunternehmer gibt es keine Bauleistung nach § 13b: deine Umsätze sind steuerfrei (§ 19 Abs. 1 UStG); bitte § 19 wählen");
    } else if (treatment === "regulaer" || treatment === "ig_lieferung" || treatment === "ausfuhr" || treatment === "steuerfrei_vorsteuer") {
      issues.push("Als Kleinunternehmer bitte § 19, eine unterstützte eigene Befreiung oder einen geklärten ausländischen Leistungsort wählen");
    }
  } else if (treatment === "drittland" && territory && !foreignConfirmed) {
    issues.push("Für den tatsächlichen Leistungsort im Sondergebiet bitte die Behandlung ohne auszuweisende ausländische Umsatzsteuer bestätigen");
  } else if (treatment === "kleinunternehmer" && !kleinunternehmerAmLeistungstag) {
    issues.push(
      kleinunternehmerAmLeistungstag === undefined
        ? "Die Kleinunternehmerregelung ist in den Einstellungen nicht eingeschaltet; bitte eine andere Behandlung wählen"
        : "Die Kleinunternehmerregelung ist nicht eingeschaltet und gilt nur für Leistungen aus einem Jahr vor Beginn der Regelbesteuerung; bitte eine andere Behandlung wählen",
    );
  }
  return issues;
}
