import { join } from "node:path";
import { type ArbeitszimmerAufstellung, type AufstellungKostenzeile, formatHundredths, TRENNSATZ, zeitraumText } from "@haben/core";
import { formatDate } from "./format.ts";
import { compileWith, getCompiler, PACKAGE_DIR } from "./typst-compiler.ts";

/*
 * Jahresaufstellung des häuslichen Arbeitszimmers als PDF/A-3b (#2934, #3538). Die Zahlen und Texte kommen fertig aus
 * `arbeitszimmerAufstellung` in @haben/core; hier wird nur formatiert, templates/arbeitszimmer-aufstellung.typ setzt. Die
 * Vorlage rechnet nichts: Jede Summe auf dem Blatt ist die Summe, die die reine Funktion geliefert hat.
 */

/** Die Anschrift des Betriebs aus den Firmendaten (`company.strasse`, `company.plz`, `company.ort`), Leerteile entfallen */
export interface AufstellungFirma {
  name: string;
  strasse: string;
  plz: string;
  ort: string;
}

const MILLIMETER_ZEICHEN = "m²";

/** Quadratmeter mit zwei Nachkommastellen: 14.77 → „14,77“; die Kernfunktion liefert Meter, keine Tausendstel */
const qm = (meter: number) => formatHundredths(Math.round(meter * 100));

/** Anschriftzeile: „Beispielweg 12, 12345 Musterstadt“; fehlende Teile fallen weg, alle leer ergibt leer */
function anschriftText(firma: AufstellungFirma): string {
  const strasse = firma.strasse.trim();
  const ort = [firma.plz.trim(), firma.ort.trim()].filter((t) => t !== "").join(" ");
  return [strasse, ort].filter((t) => t !== "").join(", ");
}

/** Eine Fläche in Worten: „Arbeitszimmer 15,00 m² / Wohnung 75,00 m²“ */
const flaecheWorte = (flaeche: NonNullable<AufstellungKostenzeile["flaeche"]>): string =>
  `Arbeitszimmer ${qm(flaeche.arbeitszimmer)} ${MILLIMETER_ZEICHEN} / Wohnung ${qm(flaeche.wohnung)} ${MILLIMETER_ZEICHEN}`;

/** Flächenangaben im Band: je Fläche eine Zeile mit Anteil und Zeitraum, dazu Zeilen ohne Fläche */
function flaechenZeilen(a: ArbeitszimmerAufstellung): string[] {
  const zeilen = a.flaechen.map((f) => {
    const basis = `${flaecheWorte(f.flaeche)} · Flächenanteil ${formatHundredths(f.flaeche.prozent)} %`;
    return a.flaechen.length > 1 ? `${basis} · ${zeitraumText({ von: f.von, bis: f.bis })}` : basis;
  });
  if (a.zeilenOhneFlaeche > 0) zeilen.push(`${a.zeilenOhneFlaeche} ${a.zeilenOhneFlaeche === 1 ? "Buchung" : "Buchungen"} ohne Fläche`);
  return zeilen;
}

/** Zahl mit Einzahl und Mehrzahl: „1 Quelldokument“, „2 Quelldokumente“ */
const anzahl = (n: number, eins: string, viele: string): string => `${n} ${n === 1 ? eins : viele}`;

/**
 * Kopfzeile (#3576): Zeitraum und drei Zahlen statt der alten Zeilenzahl — Quelldokumente, Buchungsvorgänge,
 * Buchungspositionen. Ohne Zeilen bleibt sie leer; ein Jahr nur mit Pauschale hat keine.
 */
function kopfzeileText(a: ArbeitszimmerAufstellung): string {
  if (a.kopf.buchungspositionen === 0) return "";
  return [
    a.kopf.zeitraum ?? "",
    anzahl(a.kopf.quelldokumente, "Quelldokument", "Quelldokumente"),
    anzahl(a.kopf.buchungsvorgaenge, "Buchungsvorgang", "Buchungsvorgänge"),
    anzahl(a.kopf.buchungspositionen, "Buchungsposition", "Buchungspositionen"),
  ]
    .filter((t) => t !== "")
    .join(" · ");
}

/**
 * USt- und Vorsteuer-Hinweis unter der Jahresübersicht (#3538, #3574, #3581): „USt betr.“ ist die Umsatzsteuer auf den
 * betrieblichen Anteil. Der zweite Satz nennt den Betrag, der als gebuchte Vorsteuer in den Vorsteuerzeilen derselben
 * Buchungen steht — aus den Zeilen gelesen, nicht aus der USt-Spalte abgeleitet. Ob sie abziehbar ist, richtet sich
 * nach § 15 UStG; weder die Buchung noch das Blatt entscheidet darüber. Der Klammerzusatz nennt den Mischbeleg: Bei
 * einem Beleg mit weiteren Positionen ist der Betrag die Vorsteuer der ganzen Buchung, auch wenn „USt betr.“ nur die
 * Arbeitszimmer-Position zeigt. Die Spalte gibt es nur mit Zeilen, ein Jahr nur mit Pauschale hat keinen Hinweis dazu
 * (N1); „ohne Vorsteuerabzug gebucht“ steht nur, wenn die Zeilen Umsatzsteuer tragen und trotzdem keine Vorsteuer
 * gebucht ist.
 */
function ustHinweisText(a: ArbeitszimmerAufstellung): string {
  if (a.kopf.zeilen === 0) return "";
  const vorsteuer = a.zusammenfassung.vorsteuerAbziehbar;
  const betrag = (cents: number) => formatHundredths(cents);
  const kopf = "Die Spalte „USt betr.“ zeigt die Umsatzsteuer auf den betrieblichen Anteil.";
  const gebucht = "Die gebuchte Vorsteuer aus den Vorsteuerzeilen derselben Buchungen beträgt";
  const abziehbar = "Ob sie abziehbar ist, richtet sich nach § 15 UStG.";
  const vorbehalt =
    "Kein zusätzlicher Abzug; die Zahlen des Blatts stehen so im Journal (bei Belegen mit weiteren Positionen die Vorsteuer der ganzen Buchung).";
  if (vorsteuer === 0) return `${kopf} ${gebucht} 0,00 €${a.zusammenfassung.steuer === 0 ? "" : " (ohne Vorsteuerabzug gebucht)"}. ${abziehbar}`;
  return `${kopf} ${gebucht} ${betrag(vorsteuer)} €. ${abziehbar} ${vorbehalt}`;
}

/** Eine Zeile der Tabellen mit fertig formatierten Beträgen */
function tabellenZeile(z: AufstellungKostenzeile) {
  return {
    datum: z.datum ? formatDate(z.datum) : "–",
    id: z.belegId,
    buchung: z.bezeichnung,
    netto: formatHundredths(z.netto),
    steuer: formatHundredths(z.steuer),
    brutto: formatHundredths(z.brutto),
    privat: formatHundredths(z.privat),
    gesamt: formatHundredths(z.brutto + z.privat),
  };
}

/** Summenzeile mit fertig formatierten Beträgen */
function summenZeile(s: { netto: number; steuer: number; brutto: number; privat: number; gesamt: number }) {
  return {
    netto: formatHundredths(s.netto),
    steuer: formatHundredths(s.steuer),
    brutto: formatHundredths(s.brutto),
    privat: formatHundredths(s.privat),
    gesamt: formatHundredths(s.gesamt),
  };
}

/** Druckfertige Texte für templates/arbeitszimmer-aufstellung.typ */
export function arbeitszimmerAufstellungPdfData(a: ArbeitszimmerAufstellung, firma: AufstellungFirma, stand: string) {
  const betrag = (cents: number) => formatHundredths(cents);
  const anschrift = anschriftText(firma);
  const titel = "Häusliches Arbeitszimmer";
  const hatZeilen = a.kopf.zeilen > 0;
  // Abzugsmethode (#3523): eigener Satz, wenn vorhanden; sind beide Wege gebucht, trägt der Trenn-Satz die Einordnung
  const abzugsmethode = a.hinweise.find((h) => h.startsWith("Gewählte Abzugsmethode")) ?? "";
  const kontoZeile =
    a.konten.length === 1
      ? `Konto ${a.konten[0]} / Anlage EÜR E6003101`
      : a.konten.length > 1
        ? `Konten ${a.konten.join(", ")} / Anlage EÜR E6003101`
        : "Anlage EÜR E6003101";
  const objektzeile = [anschrift, kopfzeileText(a)].filter((t) => t !== "").join(" / ");
  const ustHinweis = ustHinweisText(a);

  const halbjahre = hatZeilen
    ? a.halbjahre.map((h) => ({
        titel: h.titel,
        leer: h.monate.length === 0,
        monate: h.monate.map((m) => ({
          name: m.name,
          zeilen: m.zeilen.map(tabellenZeile),
          summe: summenZeile(m.summe),
        })),
        summe: summenZeile(h.summe),
      }))
    : [];

  return {
    docTitle: `${a.kopf.titel} ${firma.name}`.trim(),
    kopfLinks: `${a.kopf.titel} / EÜR ${a.kopf.jahr}`,
    standText: `Stand ${formatDate(stand)}`,
    title: titel,
    objektzeile,
    firma: firma.name,
    objektAnschrift: anschrift,
    // #3573: Der Trenn-Satz steht nur im gesperrten Fehlerfall über den Blöcken; die Jahrespauschale wird erst gezeigt,
    // wenn sie gebucht ist, und dann trägt der Pauschale-Block sie
    leitung: a.hinweise.includes(TRENNSATZ) ? TRENNSATZ : "",
    betrieblicherAnteil: hatZeilen
      ? {
          titel: "BETRIEBLICHER ANTEIL NETTO",
          betrag: betrag(a.zusammenfassung.netto),
          flaechen: flaechenZeilen(a),
        }
      : null,
    abzugsmethode,
    kontoZeile,
    jahresuebersicht: hatZeilen
      ? {
          titel: "Jahresübersicht nach Kostenart",
          zeilen: a.jahresuebersicht.map((j) => ({ kostenart: j.buchung, ...summenZeile(j.summe) })),
          summe: { kostenart: "Summe in Euro", ...summenZeile(a.zusammenfassung) },
        }
      : null,
    ustHinweis,
    belegverzeichnis: {
      titel: "Belegverzeichnis",
      zeilen: a.belege.map((b) => ({ id: b.id, referenz: b.referenz, kurztext: b.kurztext })),
    },
    umfang: {
      titel: "Umfang der Aufstellung",
      // #3591: Den Block „Ohne Zahlung“ nennt der Umfang nur, wenn es Belege ohne Zahlung gibt; sonst fehlt er auf dem Blatt
      text:
        "Dieses Blatt weist die gebuchten Aufwendungen des häuslichen Arbeitszimmers aus. Maßgeblich ist das Zahlungsdatum nach § 11 Abs. 2 EStG, nicht das Buchungsdatum." +
        (a.ohneZahlung.length > 0 ? " Belege ohne Zahlung stehen ohne Datum im Block „Ohne Zahlung“ und zählen in keine Summe." : "") +
        " Aufwendungen für das häusliche Arbeitszimmer sind nach § 4 Abs. 7 EStG „einzeln und getrennt von den sonstigen Betriebsausgaben aufzuzeichnen“.",
    },
    pauschale: a.pauschale
      ? {
          titel: "Jahrespauschale statt tatsächlicher Kosten",
          zeile: `Jahrespauschale ${a.kopf.jahr}, gebuchte Monate: ${a.pauschale.monate.join(", ")}`,
          monate: a.pauschale.monate.join(", "),
          betrag: betrag(a.pauschale.betrag),
          satz: a.pauschale.satz,
        }
      : null,
    halbjahre,
    leerHalbjahr: "Keine Buchungen in diesem Halbjahr.",
    ohneZahlung: {
      titel: "Ohne Zahlung",
      zeilen: a.ohneZahlung.map(tabellenZeile),
    },
    ausserhalb: a.ausserhalb ? { titel: a.ausserhalb.titel, zeilen: a.ausserhalb.zeilen.map(tabellenZeile) } : null,
    // Der Trenn-Satz und die Abzugsmethode stehen oben; alles andere steht gesammelt unter den Tabellen
    hinweise: a.hinweise.filter((h) => h !== abzugsmethode && h !== TRENNSATZ),
    hinweiseTitel: "Hinweise",
    fussnote: "Erstellt mit Haben auf Grundlage der erfassten Journalbuchungen.",
    fussLinks: [titel, firma.ort.trim(), String(a.kopf.jahr)].filter((t) => t !== "").join(" / "),
    erstellt: `Erstellt am ${formatDate(stand)}`,
  };
}

/** Die Aufstellung als PDF/A-3b; `stand` ist das Datum, das die Fußzeile und der Zeitstempel tragen */
export function buildArbeitszimmerAufstellungPdf(a: ArbeitszimmerAufstellung, firma: AufstellungFirma, stand: string): Uint8Array {
  return compileWith(
    getCompiler(),
    join(PACKAGE_DIR, "templates", "arbeitszimmer-aufstellung.typ"),
    arbeitszimmerAufstellungPdfData(a, firma, stand),
    stand,
    "Die Jahresaufstellung",
  );
}
