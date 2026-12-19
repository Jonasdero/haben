import type { InvoiceTotals } from "./invoice.ts";
import type { BasisPoints, Cents } from "./money.ts";
import {
  ACCOUNTS,
  EXPENSE_CATEGORIES,
  inputTaxAccount,
  inputTaxCode,
  PRIVATENTNAHME,
  REVERSE_CHARGE_IN,
  side,
  vatRate,
  type DocumentPayment,
  type Kontenrahmen,
  type PostingLine,
  type ReverseChargeIn,
  type TaxCode,
} from "./posting.ts";
import { gegenkonto } from "./document-posting.ts";
import type { AllocatedSplitLine } from "./document-split.ts";
import { privatZulaessig, type Rechtsform } from "./rechtsform.ts";
import { steuerzeilen, summeJeKost1 } from "./steuer-kost1.ts";
import { abziehbareSteuer, buchungsAnteil, gemischterAbzug, verteileVorsteuer } from "./vorsteuerabzug.ts";

const sum = (values: Cents[]) => values.reduce((s, v) => s + v, 0);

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
  if (rcCode && totals.taxes.some((t) => t.rate !== 1900 && t.rate !== 700)) throw new RangeError("§ 13b: Steuersatz muss 19 % oder 7 % sein");
  // Abziehbar ist die Steuer des betrieblichen Teils (§ 15 Abs. 1 Satz 1 Nr. 1 UStG), davon der zugeordnete Anteil
  // (§ 15 Abs. 4 UStG): erst die Entnahme heraus, dann der Anteil, wie beim Privatanteil am Beleg und in den Nebenbüchern
  // (betrieblichSteuer). Je Satz gerundet, danach auf die betrieblichen Zeilen verteilt: deren Summe bleibt exakt die
  // abziehbare Steuer.
  const entnahme = (rate: BasisPoints, feld: "net" | "tax") =>
    sum(lines.filter((line) => line.category === PRIVATENTNAHME && line.taxRate === rate).map((line) => line[feld]));
  // Mehrere Betriebe (#484): Hat ein Satz Zeilen mit und ohne Abzug, zieht jede Zeile ihre eigene Steuer ganz oder gar nicht ab
  const gemischt = new Map<BasisPoints, NonNullable<ReturnType<typeof gemischterAbzug>>>();
  for (const t of totals.taxes) {
    const g = gemischterAbzug(lines, t.rate);
    if (g) gemischt.set(t.rate, g);
  }
  if (gemischt.size > 0 && (parken || rcCode))
    throw new RangeError("Verschiedene Vorsteueranteile gibt es nicht bei § 13b, geparkter oder erstatteter Vorsteuer; teile den Beleg auf");
  const abziehbar = new Map(
    totals.taxes.map(
      (t) =>
        [
          t.rate,
          gemischt.get(t.rate)?.abziehbar ?? abziehbareSteuer(t.tax - entnahme(t.rate, "tax"), buchungsAnteil(vorsteuerAbzug, t.vorsteuerAnteil)),
        ] as const,
    ),
  );
  const betrieb = lines.flatMap((line, i) => (line.category === PRIVATENTNAHME ? [] : [i]));
  const betriebAbzug = verteileVorsteuer(
    betrieb.map((i) => lines[i]!),
    totals.taxes.filter((t) => !gemischt.has(t.rate)).map((t) => ({ taxRate: t.rate, net: t.base - entnahme(t.rate, "net"), tax: abziehbar.get(t.rate)! })),
  );
  const deductible = new Map(betrieb.map((i, k) => [i, gemischt.has(lines[i]!.taxRate) ? (lines[i]!.vorsteuerAnteil ? lines[i]!.tax : 0) : betriebAbzug[k]!]));
  // § 13b geparkt bis zur Ausführung (#2181): die Zeilen ohne Steuerschlüssel wie in documentPosting, die Bemessungsgrundlage
  // trägt erst die Umbuchung
  const zeilenCode = parken ? null : rcCode;
  const result = aufwandszeilen({ totals, lines, kontenrahmen, vorsteuerAbzug, rcCode, zeilenCode, deductible, jeSatz, gemischt });
  // Entnahme und keine Betriebsausgabe (§ 4 Abs. 1 Satz 2, § 12 Nr. 1 EStG): brutto auf das Entnahmekonto, ohne
  // Vorsteuer, denn abziehbar ist nur die betriebliche Verwendung (§ 15 Abs. 1 Satz 1 Nr. 1 UStG). Bei § 13b trägt
  // das Netto den Steuerschlüssel, damit die Bemessungsgrundlage (Kz 46/84) bleibt (#542); die Steuer darauf steht
  // ohne Steuerschlüssel wie beim Privatanteil am Beleg (documentPosting): Sie geht mit der Voranmeldung ans
  // Finanzamt und zählt in der EÜR als Umsatzsteuer auf die Entnahme (journal-euer.ts).
  // Ohne § 13b steht sie brutto ohne Steuerschlüssel wie in documentPosting: Mit keineVSt hielte die Verprobung sie
  // für nicht abziehbare Vorsteuer und übersähe eine fehlende Vorsteuerbuchung (ust-verprobung.ts)
  const entnahmeOhneSchluessel = sum(lines.filter((line) => line.category === PRIVATENTNAHME).map((line) => (rcCode ? line.tax : line.net + line.tax)));
  if (entnahmeOhneSchluessel !== 0) result.push(side(accounts.privatentnahmen, entnahmeOhneSchluessel, true, null));
  result.push(...steuerJeSatz({ totals, lines, kontenrahmen, rcCode, parken, abziehbar, deductible }));
  result.push(side(gegenkonto(payment, kontenrahmen, rechtsform), totals.gross, false, null));
  return result.filter((line) => line.debit !== 0 || line.credit !== 0);
}

/** Aufwandszeilen der Kontierungszeilen (und bei § 13b das Netto der Entnahmen) mit ihren Kostenstellen */
function aufwandszeilen(o: {
  totals: InvoiceTotals;
  lines: AllocatedSplitLine[];
  kontenrahmen: Kontenrahmen;
  vorsteuerAbzug: boolean | BasisPoints;
  rcCode: TaxCode | null;
  zeilenCode: TaxCode | null;
  deductible: ReadonlyMap<number, Cents>;
  jeSatz: boolean;
  gemischt: ReadonlyMap<BasisPoints, unknown>;
}): PostingLine[] {
  const { totals, lines, kontenrahmen, vorsteuerAbzug, rcCode, zeilenCode, deductible, jeSatz, gemischt } = o;
  const { add, zeilen } = sammleAufwandszeilen(jeSatz);
  for (const [i, line] of lines.entries()) {
    const account = line.account ?? EXPENSE_CATEGORIES[line.category][kontenrahmen];
    const anteil = gemischt.has(line.taxRate)
      ? (line.vorsteuerAnteil ?? 0)
      : buchungsAnteil(vorsteuerAbzug, totals.taxes.find((t) => t.rate === line.taxRate)?.vorsteuerAnteil);
    const tax = deductible.get(i) ?? 0;
    if (line.category === PRIVATENTNAHME) {
      // Bei § 13b trägt das Netto der Entnahme den Steuerschlüssel
      if (rcCode) add(ACCOUNTS[kontenrahmen].privatentnahmen, zeilenCode, line.net, { satz: line.taxRate });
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
  return zeilen();
}

/**
 * Steuerzeilen je Satz: die abziehbare Vorsteuer (bei § 13b mit der selbst geschuldeten Steuer) und die Umsatzsteuer aus
 * § 13b. Sie tragen die KOST1 ihrer Zeilen (#484): die Vorsteuer aus `deductible`, die selbst geschuldete Steuer aus
 * `line.tax`; KOST2 bleibt leer. Ohne KOST1 an den Zeilen bleibt es eine Zeile je Konto wie bisher.
 */
function steuerJeSatz(o: {
  totals: InvoiceTotals;
  lines: AllocatedSplitLine[];
  kontenrahmen: Kontenrahmen;
  rcCode: TaxCode | null;
  parken: boolean;
  abziehbar: ReadonlyMap<BasisPoints, Cents>;
  deductible: ReadonlyMap<number, Cents>;
}): PostingLine[] {
  const { totals, lines, kontenrahmen, rcCode, parken, abziehbar, deductible } = o;
  const accounts = ACCOUNTS[kontenrahmen];
  const result: PostingLine[] = [];
  for (const [index, { rate, tax }] of totals.taxes.entries()) {
    // Der Anteil der Entnahmezeilen ist nicht abziehbar; er steht brutto auf dem Entnahmekonto
    const abzugsfaehig = abziehbar.get(rate)!;
    if (tax === 0) continue;
    const jeKost1 = (summe: Cents, betrag: (i: number, line: AllocatedSplitLine) => Cents) =>
      summeJeKost1(
        lines.flatMap((line, i) => (line.taxRate === rate ? [{ kost1: line.kost1 ?? null, betrag: betrag(i, line) }] : [])),
        summe,
      );
    const vorsteuer = () => jeKost1(abzugsfaehig, (i) => deductible.get(i) ?? 0);
    if (rcCode) {
      // § 13b kennt nur 19 % und 7 % (vatRate lehnt einen eigenen Satz ab, #696)
      vatRate(rate);
      if (abzugsfaehig !== 0) {
        const konto = parken ? accounts.vorsteuerNochNichtAbziehbar : accounts.vorsteuerRc;
        result.push(...steuerzeilen(vorsteuer(), index, (betrag) => side(konto, betrag, true, "VSt13b")));
      }
      const ust = parken ? accounts.ustRcNochNichtEntstanden : accounts.ustRc;
      result.push(
        ...steuerzeilen(
          jeKost1(tax, (_, line) => line.tax),
          index,
          (betrag) => side(ust, betrag, false, rcCode),
        ),
      );
    } else if (abzugsfaehig !== 0) {
      const konto = parken ? accounts.vorsteuerNochNichtAbziehbar : inputTaxAccount(kontenrahmen, rate);
      result.push(...steuerzeilen(vorsteuer(), index, (betrag) => side(konto, betrag, true, inputTaxCode(rate))));
    }
  }
  return result;
}
