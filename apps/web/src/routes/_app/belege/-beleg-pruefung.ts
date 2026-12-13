import {
  amountError,
  convertForeignAmounts,
  CURRENCY_CODE,
  formatDecimal,
  formatEuro,
  isCustomRate,
  parseEuro,
  parseExchangeRate,
  PRIVATENTNAHME,
  saetzeOhneVorsteuerabzug,
  teilleistungenProblem,
  usesUsefulLife,
  type BasisPoints,
  type Cents,
} from "@haben/core";
import { parseVorsteuerAnteil } from "../../../components/VorsteuerAnteil.tsx";
import { isEuVatId, leistungsendeFehler, teilleistungenWaehlbar } from "../../../components/WeitereAngaben.tsx";
import { averageRateConfirmed, taxRateDate, taxRateFieldError } from "../../../lib/tax-rate-field.ts";
import { parseUsefulLifeMonths } from "../../../lib/format.ts";
import type { DocumentFields, DocumentRows } from "./-beleg-felder.ts";
import {
  gefuellt,
  gesamtLautBeleg,
  istAnteil,
  type PositionState,
  positionenFuerSpeichern,
  restFehlt,
  restZumBeleg,
  saetzeDerPositionen,
  type SteuerLautBeleg,
} from "./-beleg-positionen.ts";
import { anteilFehler, entnahmenJeSatz, positionVon, privatBetragFehler } from "./-beleg-privatanteil.ts";
import { ohnePosition, ohnePositionFehler, ohnePositionSchluessel } from "./-beleg-satz-vom-beleg.ts";
import type { Detail } from "./-beleg-vorschau.tsx";

// Aus dem Eingabestand des Belegformulars gerechnet: gelesene Beträge, Summen, Fehler je Feld und was gespeichert wird

/** Positionen, Summen je Satz, Brutto, Rest zum Beleg und Euro-Umrechnung des Eingabestands */
export function documentFigures(f: DocumentFields, rowState: DocumentRows, data: Detail, locked: boolean) {
  const { reverseCharge, exchangeRate } = f;
  const { positionen, steuerLautBeleg, vorsteuerAnteile, gesamt: gesamtText } = rowState;
  // Eine Kategorie für den ganzen Beleg, wenn alle betrieblichen Positionen sie haben (Anlage, Einfuhrumsatzsteuer); eine
  // Entnahme zählt nicht mit, auch ohne Verweis, wie beim Server (belegKategorie). Eine Position ohne Betrag zählt mit,
  // sobald sie eine Kategorie hat: Die Angaben zur Anlage stehen schon vor dem Betrag
  const betrieblich = positionen.filter((p) => !istAnteil(p) && p.category !== PRIVATENTNAHME && (p.category !== "" || gefuellt([p]).length > 0));
  const kategorien = [...new Set(betrieblich.map((p) => p.category))];
  const category = kategorien.length === 1 ? kategorien[0]! : "";
  const steuer = steuerDerSaetze(positionen, steuerLautBeleg, Boolean(reverseCharge));
  const gerechnet = saetzeDerPositionen(positionen, steuer, f.reverseCharge ? "netto" : rowState.basis);
  // Festgeschrieben gilt die gebuchte Steuer je Satz, auch eine früher von Hand geänderte bei § 13b; neu gerechnet wird nur
  // im Entwurf
  const gebucht = locked ? new Map(data.amounts.map((a) => [a.taxRate, data.document.currency !== "EUR" ? a.originalTax : a.tax])) : null;
  const saetze =
    gerechnet?.map((s) => {
      const tax = gebucht?.get(s.taxRate);
      return tax === undefined || tax === null ? s : { ...s, tax, berechnet: tax };
    }) ?? null;
  // Zahl der Positionen je Satz für die Toleranz, und ob die Steuer im Beleg steht: nur dann ist der Vergleich eine Aussage
  // über den Beleg und nicht über Habens eigene Rundung (siehe steuer-satz.ts)
  const belegt = gefuellt(positionen);
  const parsed = (saetze ?? []).map((s) => ({
    taxRate: s.taxRate,
    net: s.net,
    tax: reverseCharge ? s.berechnet : s.tax,
    anzahl: Math.max(1, belegt.filter((p) => p.taxRate === s.taxRate).length),
    ausBeleg: !reverseCharge && Boolean(steuerLautBeleg[s.taxRate]?.trim()) && !(rowState.steuerGehalten?.current?.has(s.taxRate) ?? false),
    vorsteuerAnteil: parseVorsteuerAnteil(vorsteuerAnteile[s.taxRate] ?? ""),
  }));
  // Entnahmen je Satz für die Vorschau der Vorsteuer; null, solange ein Privatanteil ungültig ist (#1221)
  const zaehlen = new Set(gefuellt(positionen).map((p) => p.key));
  const entnahmen = entnahmenJeSatz(positionen, f.reverseCharge ? "netto" : rowState.basis, (p) => zaehlen.has(p.key));
  const vorsteuerBeleg = {
    value: f.vorsteuerAnteil,
    company: data,
    booked: locked,
    storedDeduction: data.document.vorsteuerAbzug,
    prozentAmBeleg: data.privatanteilAmBeleg,
    // Wie beim Buchen nur aus Positionen mit Betrag (positionenFuerSpeichern)
    saetzeOhneAbzug: [...saetzeOhneVorsteuerabzug(gefuellt(positionen))],
  };
  // Privatanteil in Prozent am festgeschriebenen Altbestand (vor den Positionen); neue Belege tragen ihn als Entnahme
  const privateShareAmBeleg = data.privatanteilAmBeleg ? data.document.privateShare : 0;
  const currencyCode = f.currency.trim().toUpperCase();
  const foreign = currencyCode !== "EUR";
  const rate = exchangeRate.trim() ? parseExchangeRate(exchangeRate) : null;
  const currencyValid = CURRENCY_CODE.test(currencyCode) && (!foreign || !exchangeRate.trim() || rate !== null);
  const steuerLesbar = Object.values(steuer).every((text) => !text.trim() || parseEuro(text) !== null);
  const valid =
    saetze !== null &&
    steuerLesbar &&
    gesamtLautBeleg(gesamtText) !== undefined &&
    [f.vorsteuerAnteil, ...Object.values(nurSaetzeDerPositionen(positionen, vorsteuerAnteile))].every(
      (text) => text.trim() === "" || parseVorsteuerAnteil(text) !== null,
    ) &&
    currencyValid;
  // § 13b: gezahlt wird netto, die Steuer geht ans Finanzamt
  const gross = valid ? parsed.reduce((s, p) => s + p.net + (reverseCharge ? 0 : p.tax), 0) : null;
  const rest = valid ? restZumBeleg(parsed, gesamtText, Boolean(reverseCharge)) : null;
  // Fremdwährung: dieselbe Umrechnung wie beim Speichern, damit die Vorschau mit dem Gebuchten übereinstimmt
  const euroRows =
    valid && foreign && rate
      ? convertForeignAmounts(
          parsed.map((p) => ({ taxRate: p.taxRate, originalNet: p.net, originalTax: p.tax })),
          rate,
          Boolean(reverseCharge),
        )
      : null;
  const euroGross = euroRows ? euroRows.reduce((s, e) => s + e.net + (reverseCharge ? 0 : e.tax), 0) : null;
  // Lieferant mit USt-IdNr. aus einem anderen EU-Land und keine Steuer auf dem Beleg: vermutlich § 13b
  const looksLikeReverseCharge = !reverseCharge && isEuVatId(f.supplierUstId) && parsed.every((p) => p.tax === 0) && parsed.some((p) => p.net);
  return {
    category,
    saetze,
    entnahmen,
    privateShareAmBeleg,
    parsed,
    vorsteuerBeleg,
    currencyCode,
    foreign,
    rate,
    gross,
    rest,
    euroRows,
    euroGross,
    looksLikeReverseCharge,
  };
}

export type DocumentFigures = ReturnType<typeof documentFigures>;

/** Nur die Einträge je Satz, den eine Position hat: Fällt ein Satz weg, verschwindet sein Feld und mit ihm sein Fehler */
function nurSaetzeDerPositionen<T>(positionen: readonly PositionState[], jeSatz: Record<number, T>): Record<number, T> {
  const saetze = new Set(gefuellt(positionen).map((p) => p.taxRate));
  return Object.fromEntries(Object.entries(jeSatz).filter(([satz]) => saetze.has(Number(satz))));
}

/** Sätze laut Beleg ohne Position (-beleg-satz-vom-beleg.ts); bei § 13b und Erwerb gibt es keine Steuer laut Beleg */
export function saetzeOhnePosition(rowState: Pick<DocumentRows, "positionen" | "zusatzSaetze">, reverseCharge: boolean) {
  return reverseCharge
    ? []
    : ohnePosition(
        rowState.zusatzSaetze,
        gefuellt(rowState.positionen).map((p) => p.taxRate),
      );
}

/** Steuer laut Beleg, die zählt: je Satz einer Position, bei § 13b und Erwerb keine (Haben rechnet sie) */
function steuerDerSaetze(positionen: readonly PositionState[], steuerLautBeleg: SteuerLautBeleg, reverseCharge: boolean): SteuerLautBeleg {
  return reverseCharge ? {} : nurSaetzeDerPositionen(positionen, steuerLautBeleg);
}

/** Ein eigener Satz (#696), der nach einem Wechsel zu § 13b, Erwerb oder Fremdwährung stehen blieb */
function customRateError(rate: number, reverseCharge: string | null, foreign: boolean, date: string): string | null {
  if (!isCustomRate(rate, date, Boolean(reverseCharge))) return null;
  if (reverseCharge) return "Bei § 13b und innergemeinschaftlichem Erwerb gelten nur der Regelsatz und der ermäßigte Satz.";
  return foreign ? "Einen eigenen Satz gibt es nur bei Belegen in Euro." : null;
}

/** Fehler, die nur das Buchen anhalten; ein Entwurf speichert ohne Kategorie und mit Rest */
export const NUR_BEIM_BUCHEN = (positionen: readonly { key: number }[], gelesenOhnePosition: readonly BasisPoints[] = []) => [
  "rest",
  ...positionen.map((p) => `position-kategorie-${p.key}`),
  // Ein gelesener Satz ohne Position bleibt mit der Auslesung gespeichert; ein getippter ginge beim Speichern verloren
  ...gelesenOhnePosition.map(ohnePositionSchluessel),
];

/** Fehler je Feld; Felder unter den Positionen heißen wie am Beleg, damit abschnittVon (-beleg-felder.ts) sie erkennt */
export function documentFieldErrors(f: DocumentFields, rowState: DocumentRows, figures: DocumentFigures): Record<string, string | null> {
  const { currencyCode, foreign, rate, rest } = figures;
  const { positionen, steuerLautBeleg, vorsteuerAnteile, gesamt } = rowState;
  const BETRAG_FEHLER = amountError("den Betrag", 12_050);
  const zaehlen = new Set(gefuellt(positionen).map((p) => p.key));
  const basis = f.reverseCharge ? "netto" : rowState.basis;
  return {
    currency: CURRENCY_CODE.test(currencyCode) ? null : "Trag den Code der Währung mit drei Buchstaben ein, etwa USD.",
    exchangeRate: foreign && f.exchangeRate.trim() && rate === null ? "Trag den Kurs als Zahl ein, etwa 1,0812." : null,
    serviceTo: leistungsendeFehler(f.serviceFrom, f.serviceTo),
    // Wie das Schema des Servers; zu sehen ist das Häkchen nur, wo es gilt, offen bleibt die Grenze von 60 Teilleistungen
    teilleistungen13b:
      f.teilleistungen13b && teilleistungenWaehlbar(f.reverseCharge, f.serviceFrom, f.serviceTo, foreign, figures.gross)
        ? teilleistungenProblem({ reverseCharge: f.reverseCharge, von: f.serviceFrom, bis: f.serviceTo })
        : null,
    ...Object.fromEntries(
      positionen.flatMap((p) => [
        [`position-betrag-${p.key}`, p.net === null ? BETRAG_FEHLER : null],
        [`position-satz-${p.key}`, taxRateFieldError(p.taxRate) ?? customRateError(p.taxRate, f.reverseCharge, foreign, taxRateDate(f))],
        [`position-kategorie-${p.key}`, zaehlen.has(p.key) && p.category === "" ? "Wähle die Kategorie." : null],
        // Die Unterzeile „davon privat“ einer Position, die zählt (#1975)
        ...(p.parentKey === null
          ? []
          : [
              [
                `position-privat-${p.key}`,
                zaehlen.has(p.parentKey)
                  ? anteilFehler(positionVon(positionen, p), p, basis)
                  : // Eingegebene Flächen unter einer leeren Position gingen beim Speichern still verloren
                    p.flaeche && (p.flaeche.business.trim() || p.flaeche.total.trim())
                    ? "Trag zuerst den Betrag der Position darüber ein."
                    : null,
              ],
              [
                `position-privat-betrag-${p.key}`,
                zaehlen.has(p.parentKey)
                  ? privatBetragFehler(positionVon(positionen, p), p, basis)
                  : // Ein eingegebener Betrag unter einer leeren Position ginge beim Speichern still verloren
                    p.privatBetrag?.trim()
                    ? "Trag zuerst den Betrag der Position darüber ein."
                    : null,
              ],
            ]),
      ]),
    ),
    ...Object.fromEntries(
      Object.entries(steuerDerSaetze(positionen, steuerLautBeleg, Boolean(f.reverseCharge))).map(([satz, text]) => [
        `steuer-${satz}`,
        !text.trim() || parseEuro(text) !== null ? null : BETRAG_FEHLER,
      ]),
    ),
    ...Object.fromEntries(
      Object.entries(nurSaetzeDerPositionen(positionen, vorsteuerAnteile)).map(([satz, text]) => [
        `vorsteuer-${satz}`,
        text.trim() === "" || parseVorsteuerAnteil(text) !== null ? null : "Trag einen Vorsteueranteil von 0 bis 100 % ein.",
      ]),
    ),
    ...Object.fromEntries(
      saetzeOhnePosition(rowState, Boolean(f.reverseCharge)).map((satz) => [ohnePositionSchluessel(satz), ohnePositionFehler(satz, steuerLautBeleg[satz])]),
    ),
    gesamt: gesamtLautBeleg(gesamt) === undefined ? BETRAG_FEHLER : null,
    rest: restFehler(rest, gesamtLautBeleg(gesamt) ?? 0, figures.foreign ? figures.currencyCode : null),
    vorsteuer: f.vorsteuerAnteil.trim() === "" || parseVorsteuerAnteil(f.vorsteuerAnteil) !== null ? null : "Trag einen Vorsteueranteil von 0 bis 100 % ein.",
  };
}

/** Vor dem Buchen: Die Positionen ergeben das Gesamt laut Beleg auf den Cent */
function restFehler(rest: Cents | null, gesamt: Cents, waehrung: string | null): string | null {
  if (rest === null || rest === 0) return null;
  const betrag = waehrung ? `${formatDecimal(Math.abs(rest))} ${waehrung}` : formatEuro(Math.abs(rest));
  return restFehlt(rest, gesamt)
    ? `${betrag} sind noch nicht verteilt. Trag eine Position dafür ein oder korrigiere das Gesamt laut Beleg.`
    : `${betrag} zu viel verteilt. Korrigiere die Positionen oder das Gesamt laut Beleg.`;
}

/**
 * Kurs, den das Formular speichert: keinen, solange der beim Öffnen übernommene USt-Kurs unverändert im Feld steht. Der
 * Server ermittelt ihn dann neu; hat Haben den Beleg inzwischen auf einen anderen Kurs umgestellt (neuer Kurs, Monat der
 * Leistung), würde der alte sonst als eigener Kurs gespeichert (#2138). Wie der Rechnungseditor, der einen USt-Kurs gar
 * nicht ins Feld schreibt.
 */
export function kursFuerSpeichern(f: Pick<DocumentFields, "exchangeRate" | "exchangeRateGeladen">): string | null {
  const unveraendert = f.exchangeRateGeladen !== null && parseExchangeRate(f.exchangeRate) === parseExchangeRate(f.exchangeRateGeladen);
  return unveraendert ? null : f.exchangeRate;
}

/** Was saveDocument als Beleg bekommt */
export function documentInput(f: DocumentFields, rowState: DocumentRows, figures: DocumentFigures) {
  const { exchangeRate, assetMethod } = f;
  const { parsed, foreign, gross, category } = figures;
  const positions = positionenFuerSpeichern(rowState.positionen, f.reverseCharge ? "netto" : rowState.basis);
  return {
    supplierName: f.supplierName,
    supplierUstId: f.supplierUstId,
    supplierContactId: f.supplierContactId,
    invoiceNumber: f.invoiceNumber,
    documentDate: f.documentDate || null,
    dueDate: f.dueDate || null,
    serviceFrom: f.serviceFrom || null,
    serviceTo: f.serviceTo || null,
    // Kontierung steht in den Positionen (#1975)
    category: null,
    ownAccountId: null,
    privateShare: 0,
    payment: f.payment,
    note: f.note,
    vorsteuerAnteil: parseVorsteuerAnteil(f.vorsteuerAnteil),
    // Nur an einer Gutschrift über die Bank sinnvoll; sonst schickt der Editor immer „nein“ (#786)
    erstattetBezahltes: gross !== null && gross < 0 && f.payment === "bank" ? f.erstattetBezahltes : false,
    // Nur für den Satz, dem der Haken gilt (#696); ohne eigenen Satz oder mit einem anderen schickt der Editor „nein“
    averageTaxRateApplies: averageRateConfirmed(
      f.confirmedRate,
      parsed.map((p) => p.taxRate),
      taxRateDate(f),
    ),
    // Der Satz, dem der Haken gilt: Der Server hält den Haken nur für ihn (average-rate-confirmation.ts)
    averageTaxRate: f.confirmedRate,
    reverseCharge: f.reverseCharge,
    // Ausgeblendet gilt das Häkchen nicht, auch wenn es vorher gesetzt war (#2182)
    teilleistungen13b: teilleistungenWaehlbar(f.reverseCharge, f.serviceFrom, f.serviceTo, foreign, gross) && f.teilleistungen13b,
    currency: figures.currencyCode,
    exchangeRate: foreign ? kursFuerSpeichern(f) : null,
    exchangeRateDate: foreign && exchangeRate.trim() && f.exchangeRateDate ? f.exchangeRateDate : null,
    asset:
      category === "anlage"
        ? {
            name: f.assetName.trim() || f.supplierName.trim() || "Anlage",
            kind: f.assetKind,
            method: assetMethod,
            usefulLifeMonths: usesUsefulLife(assetMethod) ? parseUsefulLifeMonths(f.assetYears) : null,
          }
        : null,
    positions,
    statedGross: gesamtLautBeleg(rowState.gesamt) ?? null,
    // Gelesene Sätze ohne Position, die korrigiert, entfernt oder geleert sind; einer mit Position ist nicht mehr verworfen.
    // Ein angelegter Satz steht nicht in der Auslesung, dort ändert er nichts
    lautBelegVerworfen: [
      ...new Set([
        ...rowState.verworfeneSaetze,
        ...saetzeOhnePosition(rowState, Boolean(f.reverseCharge)).filter((satz) => !rowState.steuerLautBeleg[satz]?.trim()),
      ]),
    ].filter((satz) => !parsed.some((p) => p.taxRate === satz)),
    // Je Satz die Steuer wie gerechnet bzw. laut Beleg; bei § 13b rechnet Haben sie aus dem Netto
    amounts: parsed.map((p) =>
      foreign
        ? { taxRate: p.taxRate, net: 0, tax: 0, originalNet: p.net, originalTax: f.reverseCharge ? null : p.tax, vorsteuerAnteil: p.vorsteuerAnteil }
        : { taxRate: p.taxRate, net: p.net, tax: p.tax, vorsteuerAnteil: p.vorsteuerAnteil },
    ),
  };
}
