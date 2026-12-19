import type { EuerPayment } from "./euer.ts";
import type { AllocatedSplitLine } from "./document-split.ts";
import { belegPrivat, betrieblicherAnteil, betrieblichNetto, betrieblichSteuer, privaterAnteil } from "./beleg-anteile.ts";
import { distribute } from "./rabatt.ts";
import { PRIVATENTNAHME } from "./kontenplan.ts";
import { roundHalfAwayFromZero, type BasisPoints, type Cents } from "./money.ts";
import { euerAusZeilen, leereEuerAusJournal, type EuerAusJournal, type EuerHerkunft } from "./journal-euer.ts";
import { zahlungsAnteil, type EuerJournalZeile } from "./journal-euer-zahlung.ts";
import { inputTaxCode, paidTaxShares, type ExpenseCategory, type Kontenrahmen, type TaxShare } from "./posting.ts";
import { abziehbareSteuer, abziehbareSteuerDesSatzes, gemischterAbzug, gespeicherterAnteil, verteileVorsteuer } from "./vorsteuerabzug.ts";

type DocumentPayment = Extract<EuerPayment, { kind: "document" }>;
/**
 * `journal`: der Aufwand der Zeile, aufgeteilt wie documentSplitPosting ihn bucht (Schlüssel aus Konto, Steuerschlüssel
 * und „nicht abziehbar“); nur mit Entnahmezeile (#1975), damit die 70-%-Grenze der Bewirtung je Journalzeile gilt.
 */
type Share = { category: ExpenseCategory; share: TaxShare; deductible: Cents; journal?: { key: string; amount: Cents }[] };

export interface DocumentEuerEffect {
  expenses: { category: ExpenseCategory; amount: Cents }[];
  vorsteuer: Cents;
  bewirtungNichtAbziehbar: Cents;
  /** Nicht abziehbare Geschenke, brutto (#2474) */
  geschenkeNichtAbziehbar: Cents;
  privateUst: Cents;
}

export interface DocumentEuerEvent {
  id: string;
  paid: Cents;
  reversesId: string | null;
}

/** Addiert bereits gerundete Wirkungen; Gegenzeilen nehmen exakt die Wirkung ihres Ursprungs zurück. */
export function addDocumentEffects(a: DocumentEuerEffect, b: DocumentEuerEffect, sign = 1): DocumentEuerEffect {
  const expenses = new Map<ExpenseCategory, Cents>();
  for (const e of a.expenses) expenses.set(e.category, (expenses.get(e.category) ?? 0) + e.amount);
  for (const e of b.expenses) expenses.set(e.category, (expenses.get(e.category) ?? 0) + sign * e.amount);
  return {
    expenses: [...expenses].map(([category, amount]) => ({ category, amount })),
    vorsteuer: a.vorsteuer + sign * b.vorsteuer,
    bewirtungNichtAbziehbar: a.bewirtungNichtAbziehbar + sign * b.bewirtungNichtAbziehbar,
    geschenkeNichtAbziehbar: a.geschenkeNichtAbziehbar + sign * b.geschenkeNichtAbziehbar,
    privateUst: a.privateUst + sign * b.privateUst,
  };
}

/**
 * Zahlungsanteil je Zeile eines Belegs mit Entnahmezeile (#1975): je Satz der betriebliche Teil von Netto und Steuer wie
 * in der Voranmeldung (betrieblichNetto, betrieblichSteuer), die Entnahme den Rest; innerhalb jeder Gruppe nach Netto
 * verteilt. So rechnen EÜR, Nebenbücher und Zwischenkonto mit derselben Funktion und runden gleich.
 */
function entnahmeAnteile(lines: readonly AllocatedSplitLine[], totals: DocumentPayment["totals"], paid: Cents, selbstGeschuldet: boolean): TaxShare[] {
  const privat = belegPrivat(0, lines);
  const result: TaxShare[] = lines.map((line) => ({ rate: line.taxRate, base: 0, tax: 0 }));
  for (const satz of paidTaxShares(totals, paid)) {
    const gesamt = totals.taxes.find((t) => t.rate === satz.rate)!;
    const steuer = selbstGeschuldet ? 0 : satz.tax;
    const betrieb = { base: betrieblichNetto(privat, satz.rate, satz.base, gesamt.base), tax: betrieblichSteuer(privat, satz.rate, steuer, gesamt.tax) };
    for (const [gruppe, base, tax] of [
      [false, betrieb.base, betrieb.tax],
      [true, satz.base - betrieb.base, steuer - betrieb.tax],
    ] as const) {
      const idx = lines.flatMap((line, i) => (line.taxRate === satz.rate && (line.category === PRIVATENTNAHME) === gruppe ? [i] : []));
      const gewichte = idx.map((i) => lines[i]!.net);
      const basen = distribute(base, gewichte);
      const steuern = verteileVorsteuer(
        idx.map((i) => lines[i]!),
        [{ taxRate: satz.rate, tax }],
      );
      idx.forEach((i, k) => {
        result[i] = { rate: satz.rate, base: basen[k]!, tax: steuern[k]! };
      });
    }
  }
  return result;
}

/** Betrieblicher Teil eines Zahlungsanteils: nach Prozent am Beleg oder laut Entnahme der Abrechnung (#3005) */
function betrieblicherZahlungsanteil(p: DocumentPayment, share: TaxShare): TaxShare {
  if (p.entnahme?.length) {
    const privat = { privateShare: 0, entnahme: p.entnahme };
    const gesamt = p.totals.taxes.find((t) => t.rate === share.rate);
    return {
      rate: share.rate,
      base: betrieblichNetto(privat, share.rate, share.base, gesamt?.base ?? share.base),
      tax: betrieblichSteuer(privat, share.rate, share.tax, gesamt?.tax ?? share.tax),
    };
  }
  const privateShare = p.privateShare ?? 0;
  return { rate: share.rate, base: betrieblicherAnteil(share.base, privateShare), tax: betrieblicherAnteil(share.tax, privateShare) };
}

/**
 * Die Originalsteuer bleibt Grundlage der Zahlungsaufteilung; nur der nach § 15 Abs. 4 UStG zugeordnete Anteil ist
 * gezahlte Vorsteuer. Der Rest gehört zum Aufwand (§ 9b Abs. 1 EStG). Privatanteil und Abzugsanteil sind getrennt.
 * https://www.gesetze-im-internet.de/ustg_1980/__15.html; https://www.gesetze-im-internet.de/estg/__9b.html
 */
function documentShares(p: DocumentPayment, paid: Cents): Share[] {
  const anteil = (rate: BasisPoints) => gespeicherterAnteil(p, p.totals.taxes.find((t) => t.rate === rate)?.vorsteuerAnteil);
  if (!p.splits?.length) {
    return paidTaxShares(p.totals, paid).map((share) => ({
      category: p.category,
      share,
      deductible: abziehbareSteuer(betrieblicherZahlungsanteil(p, share).tax, anteil(share.rate)),
    }));
  }
  const lines = p.splits;
  // § 13b und Erwerb: gezahlt ist nur netto, auch je Zeile. Die Steuer der Zeilen bleibt trotzdem in p.splits, weil die
  // Steuer der Entnahmezeilen als Umsatzsteuer auf die Entnahme zählt (documentTarget, #1975)
  const selbstGeschuldet = (p.selbstGeschuldet?.length ?? 0) > 0;
  const mitEntnahme = lines.some((line) => line.category === PRIVATENTNAHME);
  const shares = mitEntnahme
    ? entnahmeAnteile(lines, p.totals, paid, selbstGeschuldet)
    : paidTaxShares({ ...p.totals, taxes: lines.map((l) => ({ rate: l.taxRate, base: l.net, tax: selbstGeschuldet ? 0 : l.tax })) }, paid);
  // Der Abzug wird je Satz gerundet und auf die Kontierungszeilen verteilt, wie die Originalsteuer: Zwei kleine Zeilen
  // dürfen zusammen keinen zusätzlichen Cent Vorsteuer bekommen. Die größte Zeile trägt den Rundungsrest. Abziehbar ist
  // nur die Steuer der betrieblichen Zeilen; die Entnahme (#1975) trägt keine Vorsteuer, wie in documentSplitPosting.
  const betrieb = lines.flatMap((line, i) => (line.category === PRIVATENTNAHME ? [] : [i]));
  const gemischteSaetze = new Set(p.totals.taxes.flatMap((t) => (gemischterAbzug(lines, t.rate) ? [t.rate] : [])));
  const amounts = p.totals.taxes.map((t) => {
    const steuer = betrieb.filter((i) => shares[i]!.rate === t.rate).reduce((sum, i) => sum + shares[i]!.tax, 0);
    return {
      taxRate: t.rate,
      net: betrieb.filter((i) => lines[i]!.taxRate === t.rate).reduce((sum, i) => sum + lines[i]!.net, 0),
      tax: gemischteSaetze.has(t.rate) ? abziehbareSteuerDesSatzes(steuer, anteil(t.rate), lines, t.rate) : abziehbareSteuer(steuer, anteil(t.rate)),
    };
  });
  // Bei einem gemischten Satz verteilt sich der abziehbare Teil nur auf die Positionen mit vollem Abzug. Die übrigen
  // Sätze behalten die bisherige Verteilung über alle betrieblichen Zeilen.
  const stelle = new Map(betrieb.map((i, k) => [i, k]));
  const betriebAbzug = betrieb.map(() => 0);
  const einheitlich = betrieb.filter((i) => !gemischteSaetze.has(lines[i]!.taxRate));
  const einheitlicheAnteile = verteileVorsteuer(
    einheitlich.map((i) => ({ ...lines[i]!, tax: shares[i]!.tax })),
    amounts.filter((a) => !gemischteSaetze.has(a.taxRate)),
  );
  einheitlich.forEach((i, k) => {
    betriebAbzug[stelle.get(i)!] = einheitlicheAnteile[k]!;
  });
  for (const rate of gemischteSaetze) {
    const voll = betrieb.filter((i) => lines[i]!.taxRate === rate && lines[i]!.vorsteuerAnteil === 10_000);
    const anteile = verteileVorsteuer(
      voll.map((i) => ({ ...lines[i]!, tax: shares[i]!.tax })),
      amounts.filter((a) => a.taxRate === rate),
    );
    voll.forEach((i, k) => {
      betriebAbzug[stelle.get(i)!] = anteile[k]!;
    });
  }
  const deductible = new Map(betrieb.map((i, k) => [i, betriebAbzug[k]!]));
  return shares.map((share, i) => {
    const gemischt = gemischteSaetze.has(share.rate);
    const abzug = !gemischt && anteil(share.rate) === 10_000 ? share.tax : (deductible.get(i) ?? 0);
    if (!mitEntnahme) return { category: lines[i]!.category, share, deductible: abzug };
    // Wie documentSplitPosting: mit Abzug Netto mit Steuerschlüssel und der nicht abziehbare Teil eigens, ohne Abzug
    // bei § 13b Netto und Steuer getrennt, sonst brutto mit keineVSt
    const konto = lines[i]!.account ?? lines[i]!.category;
    const code = selbstGeschuldet ? "rc" : inputTaxCode(share.rate);
    const zeilenAnteil = gemischt ? (lines[i]!.vorsteuerAnteil ?? anteil(share.rate)) : anteil(share.rate);
    // Eine gebuchte Zeile ohne Steuer hat keine Zeile für den nicht abziehbaren Teil; ein Rundungscent der Teilzahlung
    // bleibt dann bei ihrem Aufwand
    const journal =
      zeilenAnteil > 0
        ? lines[i]!.tax === 0
          ? [{ key: `${konto}|${code}|false`, amount: share.base + share.tax - abzug }]
          : [
              { key: `${konto}|${code}|false`, amount: share.base },
              { key: `${konto}|keineVSt|true`, amount: share.tax - abzug },
            ]
        : selbstGeschuldet
          ? [
              { key: `${konto}|rc|false`, amount: share.base },
              { key: `${konto}|keineVSt|false`, amount: share.tax },
            ]
          : [{ key: `${konto}|keineVSt|false`, amount: share.base + share.tax }];
    return { category: lines[i]!.category, share, deductible: abzug, journal };
  });
}

/**
 * Wirkung eines Anteils auf die EÜR. Bewirtung mit Journal (`bewirtungJournal`) hat noch keine: Ihre 70-%-Grenze gilt
 * erst für die Summe je Journalzeile (documentTarget).
 */
interface AnteilWirkung {
  vorsteuer: Cents;
  bewirtungNichtAbziehbar: Cents;
  geschenkeNichtAbziehbar: Cents;
  expense?: { category: ExpenseCategory; amount: Cents };
  bewirtungJournal?: { key: string; amount: Cents }[];
}

/** § 4 Abs. 5 Satz 1 Nr. 2 EStG: Bei Bewirtung sind 70 % des Aufwands abziehbar; der Rest ist nicht abziehbar. */
const nichtAbziehbareBewirtung = (ausgabe: Cents): Cents => ausgabe - roundHalfAwayFromZero((ausgabe * 7) / 10);

function anteilWirkung(p: DocumentPayment, { category, share, deductible, journal }: Share): AnteilWirkung {
  const keine = { vorsteuer: 0, bewirtungNichtAbziehbar: 0, geschenkeNichtAbziehbar: 0 };
  // Die Privatentnahme ist keine Betriebsausgabe (#1975): brutto auf dem Entnahmekonto, ohne Vorsteuer und ohne
  // EÜR-Zeile. Sie steckt im Zahlbetrag, aber nicht im Aufwand.
  if (category === PRIVATENTNAHME) return keine;
  const { base, tax } = betrieblicherZahlungsanteil(p, share);
  // Die reine Bescheidkategorie verlangt vollen Abzug; nicht abziehbare Einfuhrumsatzsteuer gehört zur Ware/Anlage.
  if (category === "einfuhrumsatzsteuer") return { ...keine, vorsteuer: share.base + share.tax };
  // Der nicht abziehbare Teil einer Anlage gehört in die Anschaffungskosten und wirkt über die AfA.
  if (category === "anlage") return { ...keine, vorsteuer: deductible };
  const ausgabe = base + tax - deductible;
  // Geschenke über der Freigrenze mindern den Gewinn nicht (§ 4 Abs. 5 Satz 1 Nr. 1 EStG); ihr Satz trägt keine
  // Vorsteuer (wirksameVorsteuer beim Buchen), die Ausgabe ist also brutto
  if (category === "geschenkeNichtAbziehbar") return { ...keine, vorsteuer: deductible, geschenkeNichtAbziehbar: ausgabe };
  if (category === "bewirtung" && journal) return { ...keine, vorsteuer: deductible, bewirtungJournal: journal };
  const nichtAbziehbar = category === "bewirtung" ? nichtAbziehbareBewirtung(ausgabe) : 0;
  return { ...keine, vorsteuer: deductible, bewirtungNichtAbziehbar: nichtAbziehbar, expense: { category, amount: ausgabe - nichtAbziehbar } };
}

/** Wirkung eines kumulierten Zahlbetrags, ohne AfA und Zahlungen ans Finanzamt */
function documentTarget(p: DocumentPayment, paid: Cents): DocumentEuerEffect {
  const wirkungen = documentShares(p, paid).map((share) => anteilWirkung(p, share));
  // Bewirtung je Journalzeile: Fasst das Journal Zeilen gleichen Kontos und Schlüssels zusammen, gilt die 70-%-Grenze
  // für die Summe, nicht je Zeile der Aufteilung (§ 4 Abs. 5 Satz 1 Nr. 2 EStG)
  const bewirtung = new Map<string, Cents>();
  for (const { key, amount } of wirkungen.flatMap((w) => w.bewirtungJournal ?? [])) bewirtung.set(key, (bewirtung.get(key) ?? 0) + amount);
  const bewirtungJeJournalzeile = [...bewirtung.values()].map((ausgabe) => ({ ausgabe, nichtAbziehbar: nichtAbziehbareBewirtung(ausgabe) }));
  const expenses = [
    ...wirkungen.flatMap((w) => (w.expense ? [w.expense] : [])),
    ...bewirtungJeJournalzeile.map(({ ausgabe, nichtAbziehbar }) => ({ category: "bewirtung" as const, amount: ausgabe - nichtAbziehbar })),
  ];
  const vorsteuer = wirkungen.reduce((sum, w) => sum + w.vorsteuer, 0);
  const bewirtungNichtAbziehbar =
    wirkungen.reduce((sum, w) => sum + w.bewirtungNichtAbziehbar, 0) + bewirtungJeJournalzeile.reduce((sum, b) => sum + b.nichtAbziehbar, 0);
  const geschenkeNichtAbziehbar = wirkungen.reduce((sum, w) => sum + w.geschenkeNichtAbziehbar, 0);
  // Selbst geschuldete Steuer steckt nicht im Zahlbetrag an den Lieferanten; sie wirkt mit der Finanzamtszahlung.
  // Nur der private Teil zählt wie bisher als Umsatzsteuer auf die Entnahme (Anlage EÜR, Zeile 17).
  // Mit Aufteilung ist es die Steuer der Entnahmezeilen (#1975)
  const entnahmeSteuer = p.selbstGeschuldet?.length
    ? p.splits
      ? p.splits.filter((line) => line.category === PRIVATENTNAHME).reduce((sum, line) => sum + line.tax, 0)
      : (p.entnahme ?? []).reduce((sum, satz) => sum + satz.tax, 0)
    : 0;
  const privat = (p.selbstGeschuldet ?? []).reduce((sum, steuer) => sum + privaterAnteil(steuer, p.privateShare ?? 0), 0) + entnahmeSteuer;
  const privateUst = p.totals.gross === 0 ? 0 : roundHalfAwayFromZero((privat * paid) / p.totals.gross);
  return { expenses, vorsteuer, bewirtungNichtAbziehbar, geschenkeNichtAbziehbar, privateUst };
}

/** Teilabzüge mit Zahlstand werden kumuliert gerundet; alte 100-/0-%-Wege rechnen weiter je Zahlung. */
export function documentEuer(p: DocumentPayment, paid: Cents): DocumentEuerEffect {
  if (p.effect) return p.effect;
  if (p.paidBefore === undefined) return documentTarget(p, paid);
  return addDocumentEffects(documentTarget(p, p.paidBefore + paid), documentTarget(p, p.paidBefore), -1);
}

/**
 * Wirkungen aus der vorhandenen Zahlungshistorie, ohne neue Speicherung. Jede reguläre Zahlung ergänzt das kumulierte
 * Ziel um den noch fehlenden Rest. Eine Rücknahme dreht die ursprüngliche Wirkung exakt um; die nächste Zahlung
 * berücksichtigt auch deren Rundungsrest, wie settlementTaxShares bei der Umsatzsteuer.
 */
export function documentEuerEffects(p: DocumentPayment, events: readonly DocumentEuerEvent[]): Map<string, DocumentEuerEffect> {
  return kumulierteWirkungen(events, (paid) => documentTarget(p, paid), documentTarget(p, 0));
}

/**
 * Wirkung je Ereignis, kumuliert über die Zahlungshistorie: Eine reguläre Zahlung ergänzt das Ziel des kumulierten
 * Zahlbetrags (`ziel`) um den Rest zum bisher Erfassten, eine Rücknahme dreht die Wirkung ihres Ursprungs exakt um.
 * `leer` ist die Wirkung ohne Zahlung; `anpassen` ändert eine Wirkung, bevor sie zählt.
 */
function kumulierteWirkungen(
  events: readonly DocumentEuerEvent[],
  ziel: (paid: Cents) => DocumentEuerEffect,
  leer: DocumentEuerEffect,
  anpassen: (effect: DocumentEuerEffect, event: DocumentEuerEvent) => DocumentEuerEffect = (effect) => effect,
): Map<string, DocumentEuerEffect> {
  const result = new Map<string, DocumentEuerEffect>();
  let paid = 0;
  let recorded = leer;
  for (const event of events) {
    paid += event.paid;
    const original = event.reversesId ? result.get(event.reversesId) : undefined;
    const effect = anpassen(original ? addDocumentEffects(leer, original, -1) : addDocumentEffects(ziel(paid), recorded, -1), event);
    result.set(event.id, effect);
    recorded = addDocumentEffects(recorded, effect);
  }
  return result;
}

const LEERE_WIRKUNG: DocumentEuerEffect = { expenses: [], vorsteuer: 0, bewirtungNichtAbziehbar: 0, geschenkeNichtAbziehbar: 0, privateUst: 0 };

function effectAusJournal(euer: EuerAusJournal): DocumentEuerEffect {
  return {
    expenses: Object.entries(euer.zeilen)
      .filter(([key, betrag]) => key.startsWith("ausgabe:") && (betrag ?? 0) !== 0)
      .map(([key, betrag]) => ({ category: key.slice("ausgabe:".length) as ExpenseCategory, amount: betrag! })),
    vorsteuer: euer.zeilen.vorsteuer ?? 0,
    bewirtungNichtAbziehbar: euer.bewirtungNichtAbziehbar,
    geschenkeNichtAbziehbar: euer.geschenkeNichtAbziehbar,
    privateUst: euer.zeilen.vereinnahmteUst ?? 0,
  };
}

/**
 * Wirkungen aus der Zahlungshistorie, gerundet aus den gebuchten Journalzeilen (#2041): wie `documentEuerEffects`
 * kumuliert über den bisherigen Stand, wobei eine Rücknahme (`reversesId`) exakt die Wirkung ihres Ursprungs umkehrt
 * (§ 11 Abs. 2 EStG). Mit `geparkteVorsteuer` bleibt die Vorsteuer der kumulierte Satzanteil aus dem Ausgleich.
 */
export function journalDocumentEuerEffects(
  kontenrahmen: Kontenrahmen,
  zeilen: readonly EuerJournalZeile[],
  gesamt: Cents,
  herkunft: EuerHerkunft,
  events: readonly DocumentEuerEvent[],
  geparkteVorsteuer?: ReadonlyMap<string, Cents>,
): Map<string, DocumentEuerEffect> {
  const ziel = (ausgeglichen: Cents) =>
    effectAusJournal(euerAusZeilen(kontenrahmen, zahlungsAnteil(kontenrahmen, zeilen, gesamt, -ausgeglichen), herkunft, leereEuerAusJournal()));
  return kumulierteWirkungen(events, ziel, LEERE_WIRKUNG, (basis, event) =>
    geparkteVorsteuer ? { ...basis, vorsteuer: geparkteVorsteuer.get(event.id) ?? 0 } : basis,
  );
}
