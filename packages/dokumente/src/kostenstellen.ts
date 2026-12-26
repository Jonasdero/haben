import {
  formatDecimal,
  KOSTENSTELLEN_DATUM_ERKLAERUNG,
  kostenstellenKopf,
  kostenstellenSpalten,
  kostenstellenSumme,
  kostenstelleText,
  type Kostenstelle,
  type KostenstellenBetraege,
  type KostenstellenExport,
} from "@haben/core";
import { formatDate } from "./format.ts";
import { renderLohnPdf } from "./pdf.ts";
import { printableText } from "./printable-text.ts";
import { getCompiler } from "./typst-compiler.ts";

/*
 * Kostenstellenauswertung als PDF/A-3b (#3669), quer auf A4: derselbe Inhalt wie die CSV (@haben/core, kostenstellen-export.ts),
 * also der Kopf mit Datumsbezug und Filtern, die Summen und die Buchungen. Hier wird nur formatiert,
 * templates/kostenstellen.typ setzt.
 */

/** Druckfertige Texte für templates/kostenstellen.typ */
export function kostenstellenPdfData(e: KostenstellenExport, heute: string) {
  const firma = printableText(e.firma);
  const titel = `Kostenstellen ${e.zeitraum}`;
  const betragsspalten = kostenstellenSpalten(e.modus);
  const { ertrag, aufwand } = kostenstellenSumme(e.gruppen);
  // Je Kennung nur einmal: Eine Auswertung über viele Jahre hat tausende Buchungen mit denselben Kostenstellen
  const texte = { kost1: new Map<string | null, string>(), kost2: new Map<string | null, string>() };
  const stelle = (dimension: "kost1" | "kost2", code: string | null, liste: readonly Kostenstelle[]) => {
    const text = texte[dimension].get(code) ?? printableText(kostenstelleText(code, liste));
    texte[dimension].set(code, text);
    return text;
  };
  const stellen = (z: KostenstellenBetraege) => [stelle("kost1", z.kost1, e.auswahl.kost1), stelle("kost2", z.kost2, e.auswahl.kost2)];
  return {
    docTitle: firma ? `${titel} ${firma}` : titel,
    author: firma,
    title: titel,
    kopf: kostenstellenKopf(e).map(([label, wert]) => ({ label, wert: printableText(wert) })),
    hinweis: KOSTENSTELLEN_DATUM_ERKLAERUNG[e.modus],
    // Wie auf der Seite
    summenTitel: `${e.modus === "euer" ? "Einnahmen und Ausgaben" : "Erträge und Aufwendungen"} in Euro`,
    summenSpalten: ["KOST1", "KOST2", ...betragsspalten, "Ergebnis"],
    summen: e.gruppen.map((g) => [...stellen(g), formatDecimal(g.ertrag), formatDecimal(g.betrag), formatDecimal(g.ertrag - g.betrag)]),
    gesamt: ["Gesamt", "", formatDecimal(ertrag), formatDecimal(aufwand), formatDecimal(ertrag - aufwand)],
    buchungenSpalten: ["Datum", "Buchung", "Konto", "KOST1", "KOST2", ...betragsspalten],
    buchungen: e.buchungen.map((b) => [
      b.datum ? formatDate(b.datum) : "",
      printableText(b.text),
      b.konto ?? "",
      ...stellen(b),
      formatDecimal(b.ertrag),
      formatDecimal(b.betrag),
    ]),
    leer: e.buchungen.length === 0 ? `Keine Beträge ${e.kost1 === undefined && e.kost2 === undefined ? "in diesem Zeitraum" : "für diese Auswahl"}.` : null,
    erstellt: `Erstellt am ${formatDate(heute)}`,
  };
}

export function buildKostenstellenPdf(e: KostenstellenExport, heute: string): Uint8Array {
  const pdf = renderLohnPdf("kostenstellen.typ", kostenstellenPdfData(e, heute), heute, "Kostenstellenauswertung", {});
  // Typst behielte sonst die letzten zehn PDFs: bei je 2.000 Buchungen über 1 GB
  getCompiler().evictCache(0);
  return pdf;
}
