import { bruttoAnteile } from "./beleg-anteile.ts";
import type { InvoiceTotals } from "./invoice.ts";
import { formatEuro, prozentText, roundHalfAwayFromZero, type BasisPoints, type Cents, type Prozent } from "./money.ts";
import {
  ACCOUNTS,
  EXPENSE_CATEGORIES,
  inputTaxCode,
  istPrivatentnahme,
  PRIVATENTNAHME,
  REVERSE_CHARGE_IN,
  side,
  type ReverseChargeIn,
  type DocumentPayment,
  type ExpenseCategory,
  type Kontenrahmen,
  type PostingLine,
  type TaxCode,
  vatRate,
  inputTaxAccount,
} from "./posting.ts";
import { gegenkonto } from "./document-posting.ts";
import { distribute } from "./rabatt.ts";
import { privatZulaessig, type Rechtsform } from "./rechtsform.ts";
import { abziehbareSteuer, buchungsAnteil, verteileVorsteuer } from "./vorsteuerabzug.ts";

/*
 * Aufteilung eines Eingangsbelegs auf mehrere Kontierungszeilen (#271): Ein Beleg, eine Zahlung, ein offener Posten, aber
 * das Netto geht auf verschiedene Kategorien, z. B. Handelsware, Software und Bürobedarf auf derselben Rechnung.
 *
 * Maßgeblich bleiben die Beträge des Belegs je Steuersatz (document_amounts): Die Vorsteuer steht auf der Rechnung und
 * wird wie bisher nicht nachgerechnet. Die Zeilen tragen Kategorie, Steuersatz und Netto; ihr Netto muss je Satz genau
 * das Netto des Belegs ergeben. Die Vorsteuer eines Satzes teilt Haben zuerst zwischen Betrieb und Entnahme und dann
 * innerhalb jeder Gruppe auf ihre Zeilen, damit der abziehbare Teil nicht davon abhängt, an welcher Stelle die Entnahme
 * steht (#1976). Eine vom Brutto abgespaltene Entnahme bringt ihre Steuer mit (#1975), sonst zählt das Netto. Gewichtet
 * wird mit dem vorzeichenbehafteten Netto; eine Gutschrift ergibt gespiegelte Anteile. So ergeben die Zeilen je Satz exakt
 * Netto und Vorsteuer des Belegs.
 */

/**
 * Eine Kontierungszeile, wie sie eingegeben wird. Zur Entnahme gehört eine Zeile über ihre Kategorie privatentnahme
 * (#1976): Ihr Anteil an der Steuer des Satzes ist dann nicht abziehbar, die Steuer des Satzes wird zuerst zwischen
 * Betrieb und Entnahme geteilt, nicht über alle Zeilen hinweg.
 */
export interface DocumentSplitLine {
  category: ExpenseCategory;
  /** Eigenes Sachkonto (#270) der Kategorie: gebucht wird auf dessen Nummer statt auf das Konto der Kategorie */
  account?: string;
  kost1?: string | null;
  kost2?: string | null;
  taxRate: BasisPoints;
  net: Cents;
  /**
   * Zählt nur an einer Entnahme: ihr Anteil an der Steuer ihrer Position (privatanteilAbspalten), den allocateSplitTax ihr
   * lässt. Ohne Angabe und wenn sie nicht zur Steuer des Satzes passt, verteilt allocateSplitTax nach Netto; an den
   * übrigen Zeilen verteilt es die Steuer immer neu.
   */
  tax?: Cents;
}

/** Kontierungszeile mit ihrem Anteil an der Vorsteuer des Satzes */
export interface AllocatedSplitLine extends DocumentSplitLine {
  tax: Cents;
}

/** Beträge des Belegs je Steuersatz */
export interface DocumentRateAmount {
  taxRate: BasisPoints;
  net: Cents;
  tax: Cents;
  vorsteuerAnteil?: BasisPoints | null;
}

type Kostenstellen = Pick<PostingLine, "kost1" | "kost2">;

/** Aufwand gleicher Kontierung, je Kostenstellen ein Teil */
interface Aufwandsgruppe {
  account: string;
  code: TaxCode | null;
  teile: Map<string, { amount: Cents; kostenstellen: Kostenstellen }>;
}

/** Die EÜR behält die bisherige finanzielle Zeile als Rundungsgruppe, auch wenn das Journal sie auf Kostenstellen aufteilt. */
function sammleAufwandszeilen(jeSatz: boolean) {
  const gruppen = new Map<string, Aufwandsgruppe>();
  const add = (
    account: string,
    code: TaxCode | null,
    amount: Cents,
    { kostenstellen = {}, nichtAbziehbar = false, satz }: { kostenstellen?: Kostenstellen; nichtAbziehbar?: boolean; satz: BasisPoints },
  ) => {
    // Nicht abziehbare Vorsteuer und reguläre Beträge ohne Vorsteuer teilen sich einen Steuerschlüssel, nicht die Zeile.
    const key = JSON.stringify([account, code, nichtAbziehbar, jeSatz ? satz : null]);
    const gruppe: Aufwandsgruppe = gruppen.get(key) ?? { account, code, teile: new Map() };
    gruppen.set(key, gruppe);
    const kostKey = JSON.stringify([kostenstellen.kost1 ?? null, kostenstellen.kost2 ?? null]);
    const teil = gruppe.teile.get(kostKey);
    if (teil) teil.amount += amount;
    else gruppe.teile.set(kostKey, { amount, kostenstellen });
  };
  const zeilen = (): PostingLine[] =>
    [...gruppen.values()].flatMap(({ account, code, teile }, index) => {
      const nichtLeer = [...teile.values()].filter((teil) => teil.amount !== 0);
      return nichtLeer.map(({ amount, kostenstellen }) => ({
        ...side(account, amount, true, code),
        ...kostenstellen,
        ...(nichtLeer.length > 1 ? { euerGruppierung: index } : {}),
      }));
    });
  return { add, zeilen };
}

const sum = (values: Cents[]) => values.reduce((s, v) => s + v, 0);

/** Plus und Minus im selben Satz; eine Gutschrift hat nur negative Zeilen */
function gemischteVorzeichen(nettos: readonly Cents[]): boolean {
  return nettos.some((net) => net > 0) && nettos.some((net) => net < 0);
}

const istEntnahmezeile = (line: DocumentSplitLine) => istPrivatentnahme(line.category);

/** Liegt `teil` zwischen 0 und `ganz`, mit demselben Vorzeichen? */
const innerhalb = (teil: Cents, ganz: Cents) => teil === 0 || (Math.sign(teil) === Math.sign(ganz) && Math.abs(teil) <= Math.abs(ganz));

/**
 * Die Steuer der Entnahmen eines Satzes. Eine Entnahme mit eigener Steuer (abgespalten vom Brutto, privatanteilAbspalten)
 * behält sie (`fest`); für die übrigen (`frei`) gilt ihr kaufmännisch gerundeter Anteil nach Netto. Der Betrieb trägt den
 * Rest der Steuer des Satzes. Passen die eigenen Steuern nicht zu ihr (anderes Vorzeichen, zusammen mehr als die Steuer
 * des Satzes, etwa nach einer geänderten Steuer laut Rechnung) oder bliebe ein Rest ohne betriebliches Netto, der ihn
 * trägt, zählen auch diese Entnahmen nach Netto.
 */
function entnahmeAnteil(lines: readonly DocumentSplitLine[], entnahme: readonly number[], satzSteuer: Cents, base: Cents, betriebNetto: Cents) {
  const nachNetto = (zeilen: readonly number[]) =>
    zeilen.length === 0 ? 0 : roundHalfAwayFromZero((satzSteuer * sum(zeilen.map((i) => lines[i]!.net))) / base);
  const fest = entnahme.filter((i) => lines[i]!.tax !== undefined);
  const frei = entnahme.filter((i) => lines[i]!.tax === undefined);
  const steuer = sum(fest.map((i) => lines[i]!.tax!)) + nachNetto(frei);
  const passt = fest.every((i) => innerhalb(lines[i]!.tax!, satzSteuer)) && innerhalb(steuer, satzSteuer) && (betriebNetto !== 0 || steuer === satzSteuer);
  if (fest.length === 0 || passt) return { fest, frei, steuer };
  return { fest: [], frei: [...entnahme], steuer: nachNetto(entnahme) };
}

/**
 * Verteilt die Vorsteuer je Satz auf die Zeilen: zuerst zwischen Betrieb und Entnahme, dann innerhalb jeder Gruppe
 * anteilig nach Netto. Eine Entnahme mit eigener Steuer (vom Brutto abgespalten, #1975) behält sie, sonst trägt sie ihren
 * Anteil nach Netto (entnahmeAnteil); der Betrieb trägt den Rest. So hängt der abziehbare Teil nicht davon ab, wo die
 * Entnahme steht, und übersteigt nie die Steuer des Belegs (#1976); die Summe je Satz bleibt exakt die Steuer des Belegs.
 * Stimmt das Netto der Zeilen (noch)
 * nicht, wird nach ihrem eigenen Netto verteilt; ohne Netto bleibt die Steuer bei 0, das meldet splitIssues.
 *
 * Ein Satz mit Entnahme und gemischten Vorzeichen bekommt keine Zuteilung: Der Anteil der Entnahme hätte einen
 * Nenner, in dem sich Plus und Minus aufheben, und bei Netto 0 fiele die Steuer des Satzes still auf 0. Gespeichert
 * wird so keine erfundene Zuteilung; splitIssues weist den Satz beim Buchen ab.
 */
export function allocateSplitTax(lines: DocumentSplitLine[], amounts: DocumentRateAmount[]): AllocatedSplitLine[] {
  const result: AllocatedSplitLine[] = lines.map((line) => ({ ...line, tax: 0 }));
  for (const amount of amounts) {
    const indexes = lines.flatMap((line, i) => (line.taxRate === amount.taxRate ? [i] : []));
    const base = sum(indexes.map((i) => lines[i]!.net));
    if (indexes.length === 0 || base === 0) continue;
    const betrieb = indexes.filter((i) => !istEntnahmezeile(lines[i]!));
    const entnahme = indexes.filter((i) => istEntnahmezeile(lines[i]!));
    // Riegel vor der Verteilung (#1976): Mit Entnahme hebt sich im Nenner ihres Anteils Plus und Minus auf, bei Netto 0
    // fiele die Steuer des Satzes still auf 0. Ohne Entnahme bleibt es beim bisherigen Verfahren über das ganze Netto.
    if (entnahme.length > 0 && gemischteVorzeichen(indexes.map((i) => lines[i]!.net))) continue;
    const { fest, frei, steuer: entnahmeSteuer } = entnahmeAnteil(lines, entnahme, amount.tax, base, sum(betrieb.map((i) => lines[i]!.net)));
    for (const i of fest) result[i]!.tax = lines[i]!.tax!;
    for (const [gruppe, steuer] of [
      [betrieb, amount.tax - entnahmeSteuer],
      [frei, entnahmeSteuer - sum(fest.map((i) => lines[i]!.tax!))],
    ] as const) {
      // Innerhalb der Gruppe das bisherige Verfahren: kaufmännisch gerundet, Rest auf die betragsmäßig größte Zeile
      const teile = distribute(
        steuer,
        gruppe.map((i) => lines[i]!.net),
      );
      gruppe.forEach((i, k) => {
        result[i]!.tax = teile[k]!;
      });
    }
  }
  return result;
}

const percent = (rate: BasisPoints) => `${rate / 100} %`;

/**
 * Was gegen die Aufteilung spricht; leere Liste = sie passt zum Beleg. Geprüft wird je Steuersatz: Netto der Zeilen
 * gleich Netto des Belegs, die verteilte Vorsteuer gleich der Vorsteuer des Belegs, und jede Zeile mit demselben
 * Vorzeichen wie der Beleg (eine Gutschrift hat nur negative Zeilen).
 */
export function splitIssues(lines: AllocatedSplitLine[], amounts: DocumentRateAmount[]): string[] {
  const issues: string[] = [];
  // Ein ganz privater Beleg besteht nur aus Entnahmen, auch aus einer einzigen: Er bucht brutto auf das Entnahmekonto ohne
  // Vorsteuer, wie früher 100 % Privatanteil am Beleg, den der Belegeditor nicht mehr kennt (#1975)
  const ganzPrivat = lines.length > 0 && lines.every((line) => line.category === PRIVATENTNAHME);
  if (lines.length < 2 && !ganzPrivat) issues.push("Eine Aufteilung braucht mindestens zwei Zeilen; für eine Kategorie wähle sie direkt");
  if (lines.some((line) => line.category === "anlage")) issues.push("Anlagegüter lassen sich nicht aufteilen; erfasse sie als eigenen Beleg");
  if (lines.some((line) => line.net === 0)) issues.push("Jede Zeile der Aufteilung braucht einen Nettobetrag");
  return [...issues, ...satzIssues(lines, amounts)];
}

/**
 * Passen die Positionen je Satz zu den Beträgen des Belegs? Netto und Steuer der Positionen gleich denen des Satzes, und
 * keine Plus- und Minuszeilen gemischt. Für jeden Beleg, auch mit einer Kategorie (#1975); splitIssues prüft dazu, was nur
 * eine Aufteilung braucht.
 */
export function satzIssues(lines: readonly AllocatedSplitLine[], amounts: readonly DocumentRateAmount[]): string[] {
  const issues: string[] = [];
  const rates = [...new Set([...amounts.map((a) => a.taxRate), ...lines.map((l) => l.taxRate)])].sort((a, b) => b - a);
  for (const rate of rates) {
    const amount = amounts.find((a) => a.taxRate === rate) ?? { taxRate: rate, net: 0, tax: 0 };
    const own = lines.filter((line) => line.taxRate === rate);
    const net = sum(own.map((line) => line.net));
    if (net !== amount.net) {
      issues.push(`Aufteilung ${percent(rate)}: Zeilen zusammen ${formatEuro(net)} netto, Beleg ${formatEuro(amount.net)}`);
      continue;
    }
    const tax = sum(own.map((line) => line.tax));
    if (tax !== amount.tax) issues.push(`Aufteilung ${percent(rate)}: Vorsteuer der Zeilen ${formatEuro(tax)}, Beleg ${formatEuro(amount.tax)}`);
    // Nicht am Vorzeichen des Belegs gemessen: In einem Satz, den der Beleg nicht hat (Netto 0), höben sich +x und −x sonst auf
    if (gemischteVorzeichen(own.map((line) => line.net))) {
      issues.push(`Aufteilung ${percent(rate)}: Zeilen mit Plus und Minus gemischt; eine Gutschrift hat nur negative Zeilen`);
    }
  }
  return issues;
}

/**
 * Eine Position zum Abspalten, mit ihrer Steuer (allocateSplitTax): Der Anteil an der Steuer wird von ihr gerechnet.
 * `parentId` ist an einem Privatanteil der Platz (ab 1) seiner Ausgangsposition.
 */
export interface AbspaltbarePosition extends AllocatedSplitLine {
  parentId?: number | null;
}

/**
 * Spaltet von der Position auf `platz` (ab 1) einmalig den Privatanteil ab (#1975), nach der Regel der Steuerberatung
 * (bruttoAnteile): der private Teil kaufmännisch gerundet vom Brutto der Position, seine Steuer der gerundete Anteil an
 * ihrer Steuer, der betriebliche Teil der Rest. Die Entnahme steht direkt hinter ihrer Position, verweist auf sie
 * (`parentId`) und trägt ihre Steuer mit, damit allocateSplitTax sie ihr lässt; spätere Verweise rücken mit. Gespeichert
 * wird so der Betrag, kein Prozentsatz; den rechnet die Ansicht aus Anteil / (Position + Anteil). Wer korrigieren will,
 * löscht den Anteil, stellt den Betrag richtig und spaltet neu ab. Das eigene Konto bleibt an der Position.
 *
 * Einen Produktionsaufruf hat die Funktion derzeit nicht: Der Editor spaltet über `privatSatz` und `bruttoAnteile` ab
 * (-beleg-privatanteil.ts). Beide Wege rechnen damit über dieselbe Regel (ADR `privatanteil-rundung.md`: Brutto der
 * Entnahme kaufmännisch gerundet, betrieblich der Rest), deshalb derselbe Vertrag einschließlich der Nachkommastellen
 * (#2391).
 */
export function privatanteilAbspalten(positionen: readonly AbspaltbarePosition[], platz: number, prozent: Prozent): AbspaltbarePosition[] {
  const line = Number.isInteger(platz) ? positionen[platz - 1] : undefined;
  if (!line) throw new RangeError(`Position ${platz} gibt es auf diesem Beleg nicht`);
  if (istEntnahmezeile(line)) throw new RangeError("Von einer Privatentnahme lässt sich kein Anteil abspalten");
  if (positionen.some((p) => p.parentId === platz)) throw new RangeError(`Position ${platz} hat schon einen Privatanteil; ändere ihn dort`);
  // Nachkommastellen gehören dazu: Der Editor rechnet über privatSatz und bruttoAnteile ohnehin mit 81,63 (#2623), nur diese
  // Sperre stand auf ganzen Prozenten. Sie hielt die exportierte Funktion enger als den Weg, den die Ansicht nimmt (#2391).
  if (!Number.isFinite(prozent) || prozent <= 0 || prozent >= 100) throw new RangeError("Der Privatanteil muss über 0 und unter 100 % liegen");
  const { business, private: privat } = bruttoAnteile(line, prozent);
  // Eine Zeile mit Netto 0 meldete splitIssues erst beim Buchen als fehlenden Nettobetrag
  if (privat.net === 0 || business.net === 0) {
    throw new RangeError(
      `${prozentText(prozent)} % von ${formatEuro(line.net + line.tax)} ergeben gerundet eine Zeile mit 0 Cent; dafür lässt sich nichts abspalten`,
    );
  }
  const { account: _konto, parentId: _von, ...ohneKonto } = line;
  const nachher = (p: AbspaltbarePosition): AbspaltbarePosition =>
    p.parentId !== undefined && p.parentId !== null && p.parentId > platz ? { ...p, parentId: p.parentId + 1 } : p;
  return [
    ...positionen.slice(0, platz - 1).map(nachher),
    { ...line, ...business },
    { ...ohneKonto, category: PRIVATENTNAHME, ...privat, parentId: platz },
    ...positionen.slice(platz).map(nachher),
  ];
}

/**
 * Buchung eines aufgeteilten Belegs: Aufwandszeilen mit gleicher Kontierung und Kostenstellen werden zusammengefasst,
 * Vorsteuer je Satz in Höhe des Belegs, an Verbindlichkeiten, Privateinlage bzw.
 * Gesellschafter oder Kasse über den ganzen Betrag. Ohne Vorsteuerabzug (Kleinunternehmer) gehört der Steueranteil jeder
 * Zeile zu ihrem Aufwand. Gutschriften (negativ) drehen die Seiten. Privatanteil, innergemeinschaftlicher Erwerb und
 * Anlagegüter gibt es mit Aufteilung nicht (siehe bookingIssues); totals sind die Beträge des Belegs je Satz.
 *
 * § 13b (#508) wie in documentPosting: Der Aufwand jeder Zeile trägt RC13bEU, RC13bDrittland bzw. RC13bInland, die selbst geschuldete
 * Steuer steht je Satz einmal als Umsatzsteuer und, mit Vorsteuerabzug, im selben Betrag als Vorsteuer (VSt13b); gezahlt
 * wird nur netto (totals.gross = Netto). Ohne Vorsteuerabzug ist die Steuer Aufwand: je Zeile ihr Anteil aus
 * allocateSplitTax, so ergibt die Summe centgenau die Steuer des Belegs; er steht als eigene Zeile mit keineVSt neben dem
 * Netto, damit die Bemessungsgrundlage (Kz 46/84) im Journal stimmt.
 */
export function documentSplitPosting(
  totals: InvoiceTotals,
  lines: AllocatedSplitLine[],
  kontenrahmen: Kontenrahmen,
  rechtsform: Rechtsform,
  payment: DocumentPayment,
  vorsteuerAbzug: boolean | BasisPoints = true,
  reverseCharge: ReverseChargeIn | null = null,
  /** Gutschrift erstattet bereits Bezahltes (#786): Vorsteuerminderung erst mit dem Ausgleich, bis dahin Zwischenkonto */
  erstattetBezahltes = false,
  /** Leistung beim Buchen noch nicht ausgeführt (#693, bei § 13b Abs. 1 #2181): Steuer auf die Parkkonten bis zur Freigabe oder Zahlung */
  vorsteuerNochNichtAbziehbar = false,
  /** Entstand erst durch unterschiedliche Kostenstellen eine Aufteilung, rechnete die EÜR bisher je Satz. */
  jeSatz = false,
): PostingLine[] {
  const accounts = ACCOUNTS[kontenrahmen];
  // Eine Entnahme gibt es nur im Einzelunternehmen: In GmbH und UG ist privat Genutztes Arbeitslohn oder verdeckte
  // Gewinnausschüttung (§ 12 Nr. 1 EStG gilt dort nicht)
  if (lines.some((line) => line.category === PRIVATENTNAHME) && !privatZulaessig(rechtsform))
    throw new RangeError("Privatentnahmen gibt es nur im Einzelunternehmen; GmbH und UG kennen kein Privat");
  if (erstattetBezahltes) {
    if (totals.gross >= 0) throw new RangeError("„Erstattet bereits Bezahltes“ gibt es nur an einer Gutschrift, also an einem negativen Beleg");
    if (reverseCharge) throw new RangeError("„Erstattet bereits Bezahltes“ gibt es nicht bei § 13b oder innergemeinschaftlichem Erwerb");
  }
  if (vorsteuerNochNichtAbziehbar && reverseCharge && reverseCharge !== "eu")
    throw new RangeError("Noch nicht abziehbare Vorsteuer gibt es nicht bei § 13b aus dem Drittland; er hat seinen eigenen Zeitpunkt");
  const parken = erstattetBezahltes || vorsteuerNochNichtAbziehbar;
  if (reverseCharge && !(reverseCharge in REVERSE_CHARGE_IN)) throw new RangeError(`${reverseCharge} mit Aufteilung wird nicht unterstützt`);
  const rcCode = reverseCharge ? REVERSE_CHARGE_IN[reverseCharge].code : null;
  // § 13b geparkt bis zur Ausführung (#2181): die Zeilen ohne Steuerschlüssel wie in documentPosting, die Bemessungsgrundlage
  // trägt erst die Umbuchung
  const zeilenCode = parken ? null : rcCode;
  if (rcCode && totals.taxes.some((t) => t.rate !== 1900 && t.rate !== 700)) throw new RangeError("§ 13b: Steuersatz muss 19 % oder 7 % sein");
  const { add, zeilen } = sammleAufwandszeilen(jeSatz);
  // Abziehbar ist die Steuer des betrieblichen Teils (§ 15 Abs. 1 Satz 1 Nr. 1 UStG), davon der zugeordnete Anteil
  // (§ 15 Abs. 4 UStG): erst die Entnahme heraus, dann der Anteil, wie beim Privatanteil am Beleg und in den Nebenbüchern
  // (betrieblichSteuer). Je Satz gerundet, danach auf die betrieblichen Zeilen verteilt: deren Summe bleibt exakt die
  // abziehbare Steuer.
  const entnahme = (rate: BasisPoints, feld: "net" | "tax") =>
    sum(lines.filter((line) => line.category === PRIVATENTNAHME && line.taxRate === rate).map((line) => line[feld]));
  const abziehbar = new Map(
    totals.taxes.map((t) => [t.rate, abziehbareSteuer(t.tax - entnahme(t.rate, "tax"), buchungsAnteil(vorsteuerAbzug, t.vorsteuerAnteil))] as const),
  );
  const betrieb = lines.flatMap((line, i) => (line.category === PRIVATENTNAHME ? [] : [i]));
  const betriebAbzug = verteileVorsteuer(
    betrieb.map((i) => lines[i]!),
    totals.taxes.map((t) => ({ taxRate: t.rate, net: t.base - entnahme(t.rate, "net"), tax: abziehbar.get(t.rate)! })),
  );
  const deductible = new Map(betrieb.map((i, k) => [i, betriebAbzug[k]!]));
  // Entnahme und keine Betriebsausgabe (§ 4 Abs. 1 Satz 2, § 12 Nr. 1 EStG): brutto auf das Entnahmekonto, ohne
  // Vorsteuer, denn abziehbar ist nur die betriebliche Verwendung (§ 15 Abs. 1 Satz 1 Nr. 1 UStG). Bei § 13b trägt
  // das Netto den Steuerschlüssel, damit die Bemessungsgrundlage (Kz 46/84) bleibt (#542); die Steuer darauf steht
  // ohne Steuerschlüssel wie beim Privatanteil am Beleg (documentPosting): Sie geht mit der Voranmeldung ans
  // Finanzamt und zählt in der EÜR als Umsatzsteuer auf die Entnahme (journal-euer.ts).
  // Ohne § 13b steht sie brutto ohne Steuerschlüssel wie in documentPosting: Mit keineVSt hielte die Verprobung sie
  // für nicht abziehbare Vorsteuer und übersähe eine fehlende Vorsteuerbuchung (ust-verprobung.ts)
  const entnahmeOhneSchluessel = sum(lines.filter((line) => line.category === PRIVATENTNAHME).map((line) => (rcCode ? line.tax : line.net + line.tax)));
  for (const [i, line] of lines.entries()) {
    const account = line.account ?? EXPENSE_CATEGORIES[line.category][kontenrahmen];
    const anteil = buchungsAnteil(vorsteuerAbzug, totals.taxes.find((t) => t.rate === line.taxRate)?.vorsteuerAnteil);
    const tax = deductible.get(i) ?? 0;
    if (line.category === PRIVATENTNAHME) {
      // Bei § 13b trägt das Netto der Entnahme den Steuerschlüssel (Begründung bei entnahmeOhneSchluessel)
      if (rcCode) add(accounts.privatentnahmen, zeilenCode, line.net, { satz: line.taxRate });
      continue;
    }
    const kostenstellen: Kostenstellen = {
      ...(line.kost1 != null ? { kost1: line.kost1 } : {}),
      ...(line.kost2 != null ? { kost2: line.kost2 } : {}),
    };
    const zuordnung = { kostenstellen, satz: line.taxRate };
    if (anteil > 0) {
      add(account, rcCode ? zeilenCode : inputTaxCode(line.taxRate), line.net, zuordnung);
      add(account, "keineVSt", line.tax - tax, { ...zuordnung, nichtAbziehbar: true });
    } else if (rcCode) {
      // § 13b ohne Vorsteuerabzug: Netto mit dem Steuerschlüssel, die Steuer als Aufwand daneben, damit das Journal die
      // Bemessungsgrundlage trägt (#542)
      add(account, zeilenCode, line.net, zuordnung);
      add(account, "keineVSt", line.tax, zuordnung);
    } else add(account, "keineVSt", line.net + line.tax, zuordnung);
  }
  const result = zeilen();
  if (entnahmeOhneSchluessel !== 0) result.push(side(accounts.privatentnahmen, entnahmeOhneSchluessel, true, null));
  for (const row of totals.taxes) {
    const { rate, tax } = row;
    // Der Anteil der Entnahmezeilen ist nicht abziehbar; er steht brutto auf dem Entnahmekonto
    const abzugsfaehig = abziehbar.get(rate)!;
    if (tax === 0) continue;
    if (rcCode) {
      // § 13b kennt nur 19 % und 7 % (vatRate lehnt einen eigenen Satz ab, #696)
      vatRate(rate);
      if (abzugsfaehig !== 0) result.push(side(parken ? accounts.vorsteuerNochNichtAbziehbar : accounts.vorsteuerRc, abzugsfaehig, true, "VSt13b"));
      result.push(side(parken ? accounts.ustRcNochNichtEntstanden : accounts.ustRc, tax, false, rcCode));
    } else if (abzugsfaehig !== 0) {
      const konto = parken ? accounts.vorsteuerNochNichtAbziehbar : inputTaxAccount(kontenrahmen, rate);
      result.push(side(konto, abzugsfaehig, true, inputTaxCode(rate)));
    }
  }
  result.push(side(gegenkonto(payment, kontenrahmen, rechtsform), totals.gross, false, null));
  return result.filter((line) => line.debit !== 0 || line.credit !== 0);
}
