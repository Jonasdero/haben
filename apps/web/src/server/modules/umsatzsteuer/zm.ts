import {
  aggregateZm,
  gemeldeterStand,
  frequencyAt,
  isValidGermanUstId,
  isZmJahr,
  monthsOfPeriod,
  periodKey,
  periodLabel,
  ustIdAufbauProblem,
  ustIdProblem,
  zmBerichtigung,
  zmEuro,
  zmFristVon,
  zmJaehrlich,
  zmZeitraumDesMonats,
  monthOfDate,
  type Cents,
  type VatFrequencySetting,
  type VatPeriod,
  type ZmZeile,
} from "@haben/core";
import { buildZmXml, type ElsterClient, type ElsterResult } from "@haben/elster";
import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { type Abgabeart, PRODUKT_VERSION, protokollSpalten, SPERRE, uebermitteln, type ElsterVorgang } from "../elster/index.ts";
import { loadCompany, loadFrequencies } from "../stammdaten/index.ts";
import { today } from "../../today.ts";
import { vatFiguresContext } from "./vat-figures.ts";
import { VatError } from "./vat.ts";
import { zmBestaetigung, zuBestaetigendeNummern } from "./zm-bestaetigung.ts";
import { gemeldeteZmZeitraeume } from "./zm-gemeldet.ts";
import { jahrLaeuftNoch, kennzahlenDerErklaerung, zmJahrGrenzen } from "./zm-jahr.ts";
import { zmQuellen, type ZmQuelle } from "./zm-quellen.ts";

export type { ZmQuelle };

/*
 * Zusammenfassende Meldung (§ 18a UStG) an das BZSt. Haben meldet die sonstigen Leistungen an Unternehmer im übrigen
 * Gemeinschaftsgebiet (§ 3a Abs. 2 UStG, Rechnungen mit Reverse Charge, Umsatzart S) und die innergemeinschaftlichen
 * Lieferungen (§ 18a Abs. 6 Nr. 1 UStG, Umsatzart L) je Kalendervierteljahr (§ 18a Abs. 1 und 2 UStG), bei Befreiung von der
 * Voranmeldung auf Wunsch je Kalenderjahr (§ 18a Abs. 9 UStG, zm-jahr.ts), aus denselben
 * Umsätzen und Zeiträumen wie Kz 21 und 41 der Voranmeldung (§ 18a Abs. 8 UStG). Stornos, Gutschriften,
 * Skonto und Forderungsausfall mindern im Zeitraum, in dem sie anfallen (§ 18a Abs. 7 Satz 2 mit § 17 UStG).
 * Dreiecksgeschäfte (Umsatzart D) und Monatsmeldungen bei Lieferungen über 50.000 € im Quartal unterstützt Haben nicht.
 */

/** Lieferungen über diesem Betrag im Quartal verlangen eine Monatsmeldung (§ 18a Abs. 1 Satz 2 UStG) */
const MONATSMELDUNG_AB: Cents = 50_000_00;

export interface ZmIssue {
  tone: "error" | "warn" | "info";
  text: string;
  /** Der Meldezeitraum, der stattdessen gilt; die Seite verlinkt ihn */
  zeitraum?: VatPeriod;
}

/**
 * Gemeldete Stände eines Zeitraums in der Reihenfolge der Abgabe: ein Vermerk über die Abgabe außerhalb von Haben
 * (zm-vermerk.ts) wie eine Erstmeldung, dann die echt übermittelten Meldungen. Der Vermerk steht immer vorn: Nach einer
 * Echtübermittlung lehnt Haben ihn ab.
 */
export async function sentMeldungen(period: VatPeriod, q: Db | Tx) {
  const [vermerkt, gesendet] = await Promise.all([
    q
      .select({ zeilen: schema.zmFilings.zeilen })
      .from(schema.zmFilings)
      .where(and(eq(schema.zmFilings.year, period.year), eq(schema.zmFilings.month, period.month))),
    q
      .select({ berichtigt: schema.zmSubmissions.berichtigt, zeilen: schema.zmSubmissions.zeilen })
      .from(schema.zmSubmissions)
      .where(
        and(
          eq(schema.zmSubmissions.year, period.year),
          eq(schema.zmSubmissions.month, period.month),
          eq(schema.zmSubmissions.kind, "send"),
          eq(schema.zmSubmissions.ok, true),
        ),
      )
      .orderBy(asc(schema.zmSubmissions.createdAt)),
  ]);
  return [...vermerkt.map((v) => ({ berichtigt: false, zeilen: v.zeilen })), ...gesendet];
}

/**
 * Kz 21 (sonstige Leistungen) bzw. Kz 41 (Lieferungen) der zuletzt gesendeten Voranmeldungen, die im Quartal liegen (die drei
 * Monate oder das Quartal selbst); null, solange nicht für das ganze Quartal gesendet ist.
 */
async function kennzahlGesendet(period: VatPeriod, kz: "kz21" | "kz41", q: Db | Tx): Promise<Cents | null> {
  const months = monthsOfPeriod(period).map((m) => m.month);
  const rows = await q
    .select({ month: schema.vatReturns.month, value: schema.vatReturns[kz] })
    .from(schema.vatReturns)
    .where(and(eq(schema.vatReturns.year, period.year), eq(schema.vatReturns.status, "sent"), inArray(schema.vatReturns.month, [...months, period.month])))
    .orderBy(desc(schema.vatReturns.sentAt));
  const latest = new Map<number, Cents>();
  for (const row of rows) if (!latest.has(row.month)) latest.set(row.month, row.value);
  if (latest.has(period.month)) return latest.get(period.month)!;
  return months.every((m) => latest.has(m)) ? months.reduce((s, m) => s + latest.get(m)!, 0) : null;
}

/**
 * Vorprüfung: eigene USt-IdNr. und Anschrift, die USt-IdNr. jedes Kunden wie ERiC sie prüft und nach dem Aufbau je Land, und der Abgleich mit Kz 21
 * (sonstige Leistungen) und Kz 41 (Lieferungen) der gesendeten Voranmeldungen, für das Kalenderjahr der Umsatzsteuererklärung. Die Kennzahlen werden je Voranmeldung auf
 * volle Euro abgeschnitten, die Meldung je Zeile; bis zu einem Euro je Zeile und Voranmeldung ist deshalb Rundung.
 */
export function zmIssues(input: {
  company: { ustId: string; name: string; strasse: string; plz: string; ort: string };
  quellen: readonly ZmQuelle[];
  zeilen: readonly ZmZeile[];
  kz21: Cents | null;
  /** Kz 41 der gesendeten Voranmeldungen; ohne Angabe kein Abgleich der Lieferungen */
  kz41?: Cents | null;
  voranmeldungen: number;
  /** Von der Voranmeldung befreit: Es kommen keine, auf die der Abgleich warten könnte */
  befreit?: boolean;
  /** Meldung für das Kalenderjahr: abgeglichen wird mit der Umsatzsteuererklärung */
  jahr?: boolean;
}): ZmIssue[] {
  const issues: ZmIssue[] = [];
  if (!isValidGermanUstId(input.company.ustId)) {
    issues.push({ tone: "error", text: `Eigene USt-IdNr. ${input.company.ustId ? `${input.company.ustId} ist ungültig` : "fehlt"} (Firmendaten).` });
  }
  if (!input.company.name || !input.company.strasse || !/^\d{5}$/.test(input.company.plz) || !input.company.ort) {
    issues.push({ tone: "error", text: "Anschrift in den Firmendaten unvollständig." });
  }
  // Nur Kunden mit einer Zeile in der Meldung: hebt sich ein Umsatz im Quartal auf (Storno im selben Quartal), ist nichts
  // zu melden, und die festgeschriebene Rechnung ließe sich ohnehin nicht mehr ändern
  const gemeldeteIds = new Set(input.zeilen.map((z) => z.ustId));
  const seen = new Set<string>();
  for (const quelle of input.quellen.filter((q) => gemeldeteIds.has(q.ustId))) {
    // Was ERiC abweist, sperrt; ein falscher Aufbau je Land (#1413) nur als Warnung, die Rechnung ist festgeschrieben
    const fehler = ustIdProblem(quelle.ustId, quelle.art);
    const problem = fehler ?? ustIdAufbauProblem(quelle.ustId);
    if (!problem || seen.has(`${quelle.invoiceId} ${problem}`)) continue;
    seen.add(`${quelle.invoiceId} ${problem}`);
    issues.push({ tone: fehler ? "error" : "warn", text: `Rechnung ${quelle.number} an ${quelle.customer}: ${problem}.` });
  }
  const gemeldet = input.zeilen.filter((z) => z.art === "S").reduce((s, z) => s + zmEuro(z.betrag), 0);
  if (input.kz21 === null) {
    if (!input.befreit && !input.jahr)
      issues.push({ tone: "info", text: "Die Voranmeldungen des Quartals sind noch nicht alle gesendet; der Abgleich mit Kz 21 folgt danach." });
  } else if (Math.abs(gemeldet - zmEuro(input.kz21)) > input.zeilen.length + input.voranmeldungen) {
    issues.push({
      tone: "warn",
      text: input.jahr
        ? `Sonstige Leistungen in der Meldung ${gemeldet} € weichen von der gesendeten Umsatzsteuererklärung (${zmEuro(input.kz21)} €) ab. Stimmt die Erklärung noch, oder fehlt eine Berichtigung?`
        : `Summe der Meldung ${gemeldet} € weicht von Kz 21 der gesendeten Voranmeldungen (${zmEuro(input.kz21)} €) ab. Stimmt die Voranmeldung noch, oder fehlt eine Berichtigung?`,
    });
  }
  issues.push(...lieferungIssues(input));
  return issues;
}

/**
 * Innergemeinschaftliche Lieferungen: Abgleich mit Kz 41, die Grenze für Monatsmeldungen (§ 18a Abs. 1 Satz 2 UStG: mehr
 * als 50.000 € im Quartal oder in einem der vier vorangegangenen) und der Gelangensnachweis (§ 17a UStDV) als Erinnerung
 */
function lieferungIssues(input: { zeilen: readonly ZmZeile[]; kz41?: Cents | null; voranmeldungen: number; jahr?: boolean }): ZmIssue[] {
  const lieferungen = input.zeilen.filter((z) => z.art === "L");
  if (lieferungen.length === 0 && !input.kz41) return [];
  const issues: ZmIssue[] = [];
  const summe = lieferungen.reduce((s, z) => s + zmEuro(z.betrag), 0);
  if (input.kz41 !== undefined && input.kz41 !== null && Math.abs(summe - zmEuro(input.kz41)) > lieferungen.length + input.voranmeldungen) {
    issues.push({
      tone: "warn",
      text: input.jahr
        ? `Lieferungen in der Meldung ${summe} € weichen von der gesendeten Umsatzsteuererklärung (${zmEuro(input.kz41)} €) ab. Stimmt die Erklärung noch, oder fehlt eine Berichtigung?`
        : `Lieferungen in der Meldung ${summe} € weichen von Kz 41 der gesendeten Voranmeldungen (${zmEuro(input.kz41)} €) ab. Stimmt die Voranmeldung noch, oder fehlt eine Berichtigung?`,
    });
  }
  if (input.jahr) {
    // Die Grenze für Monatsmeldungen gilt je Quartal; weit darunter endet schon die jährliche Abgabe (zmJahrGrenzen)
    if (lieferungen.length > 0) issues.push({ tone: "info", text: "Für jede Lieferung gehört der Gelangensnachweis (§ 17a UStDV) zu den Unterlagen." });
    return issues;
  }
  // Die Grenze gilt für die Summe der Bemessungsgrundlagen, nicht für die je Zeile auf volle Euro abgeschnittenen Beträge
  if (lieferungen.reduce((s, z) => s + z.betrag, 0) > MONATSMELDUNG_AB) {
    issues.push({
      tone: "error",
      text: "Mehr als 50.000 € innergemeinschaftliche Lieferungen im Quartal: Die Meldung ist monatlich abzugeben (§ 18a Abs. 1 Satz 2 UStG). Monatsmeldungen unterstützt Haben nicht; gib sie im BZStOnline-Portal ab.",
    });
  } else if (lieferungen.length > 0) {
    issues.push({
      tone: "info",
      text: "Lagen die Lieferungen im laufenden oder in einem der vier vorangegangenen Quartale über 50.000 €, ist monatlich zu melden (§ 18a Abs. 1 Satz 2 UStG); das unterstützt Haben nicht. Für jede Lieferung gehört der Gelangensnachweis (§ 17a UStDV) zu den Unterlagen.",
    });
  }
  return issues;
}

export async function zmSubmissions(period: VatPeriod) {
  return db
    .select({
      id: schema.zmSubmissions.id,
      kind: schema.zmSubmissions.kind,
      berichtigt: schema.zmSubmissions.berichtigt,
      zeilen: schema.zmSubmissions.zeilen,
      ok: schema.zmSubmissions.ok,
      code: schema.zmSubmissions.code,
      message: schema.zmSubmissions.message,
      transferTicket: schema.zmSubmissions.transferTicket,
      hasPdf: sql<boolean>`${schema.zmSubmissions.protocolPdf} is not null`,
      createdAt: schema.zmSubmissions.createdAt,
    })
    .from(schema.zmSubmissions)
    .where(and(eq(schema.zmSubmissions.year, period.year), eq(schema.zmSubmissions.month, period.month)))
    .orderBy(desc(schema.zmSubmissions.createdAt));
}

const zmZeilen = (quellen: readonly ZmQuelle[]) => aggregateZm(quellen.map((r) => ({ ustId: r.ustId, art: r.art, base: r.base })));

/** Quartal oder Kalenderjahr, je nach Einstellung; für den anderen Zeitraum nur noch Berichtigungen */
export function zmZeitraumProblem(settings: readonly VatFrequencySetting[], period: VatPeriod): ZmIssue | null {
  if (zmJaehrlich(settings, period.year) === isZmJahr(period)) return null;
  const text = isZmJahr(period)
    ? `Für ${period.year} ist die Zusammenfassende Meldung je Quartal eingestellt.`
    : `Für ${period.year} ist die jährliche Zusammenfassende Meldung eingestellt (§ 18a Abs. 9 UStG); das Quartal meldest du nicht einzeln.`;
  return { tone: "error", text, zeitraum: zmZeitraumDesMonats(settings, monthsOfPeriod(period)[0]!) };
}

/** Was nur für das Kalenderjahr oder nur für den falschen Zeitraum zu sagen ist */
async function zeitraumIssues(settings: readonly VatFrequencySetting[], period: VatPeriod, sent: boolean, q: Db | Tx): Promise<ZmIssue[]> {
  const problem = sent ? null : zmZeitraumProblem(settings, period);
  if (problem) return [problem];
  if (!isZmJahr(period)) return [];
  const laeuft = sent ? null : jahrLaeuftNoch(period.year, today());
  return [
    ...(laeuft ? [{ tone: "info" as const, text: laeuft }] : []),
    ...(await zmJahrGrenzen(period.year, q)).map((text) => ({ tone: "warn" as const, text })),
  ];
}

/** Stand eines Quartals oder Kalenderjahres: was zu melden ist, was gemeldet ist, und was eine Übermittlung jetzt senden würde */
export async function zmOverview(period: VatPeriod, q: Db | Tx = db) {
  const jahr = isZmJahr(period);
  const [quellen, company, meldungen, settings, erklaerung] = await Promise.all([
    zmQuellen(period, q),
    loadCompany(q),
    sentMeldungen(period, q),
    loadFrequencies(q),
    jahr ? kennzahlenDerErklaerung(period.year, q) : null,
  ]);
  const kennzahl = async (kz: "kz21" | "kz41") => (jahr ? (erklaerung?.[kz] ?? null) : kennzahlGesendet(period, kz, q));
  const zeilen = zmZeilen(quellen);
  const sent = meldungen.length > 0;
  const gemeldet = gemeldeterStand(meldungen);
  const naechsteZeilen = sent ? zmBerichtigung(gemeldet, zeilen) : zeilen;
  // Nur was als Nächstes gesendet würde: eine Bestätigung von heute belegt ein schon gemeldetes Quartal nicht (FAQ des BZSt)
  const [kz21, kz41, vomZeitraum, bestaetigung] = await Promise.all([
    kennzahl("kz21"),
    kennzahl("kz41"),
    zeitraumIssues(settings, period, sent, q),
    naechsteZeilen.length ? zmBestaetigung([...zuBestaetigendeNummern(naechsteZeilen)]) : { moeglich: false, offen: 0, issues: [] },
  ]);
  // Die Umsatzsteuererklärung schneidet einmal auf volle Euro ab, jede Voranmeldung für sich
  const voranmeldungen = jahr ? 1 : monthsOfPeriod(period).length;
  const befreit = monthsOfPeriod(period).every((m) => frequencyAt(settings, m) === "keine");
  return {
    period,
    frist: zmFristVon(period),
    quellen,
    /** Aktuelle Zeilen aus den Rechnungen */
    zeilen,
    sent,
    /** Stand beim BZSt nach dem Vermerk und allen echt übermittelten Meldungen */
    gemeldet,
    /** Was als Nächstes gesendet würde: die Erstmeldung oder die geänderten Zeilen als Berichtigung */
    naechste: { berichtigt: sent, zeilen: naechsteZeilen },
    kz21,
    kz41,
    /** Bestätigung der gemeldeten USt-IdNrn. beim BZSt (#1385) */
    bestaetigung: { moeglich: bestaetigung.moeglich, offen: bestaetigung.offen },
    issues: [...vomZeitraum, ...zmIssues({ company, quellen, zeilen, kz21, kz41, voranmeldungen, befreit, jahr }), ...bestaetigung.issues],
  };
}

export type ZmOverview = Awaited<ReturnType<typeof zmOverview>>;

/**
 * Quartale, bei jährlicher Meldung Kalenderjahre, mit Umsätzen für die Meldung: Rechnungen mit Reverse Charge oder
 * innergemeinschaftlicher Lieferung oder Ausbuchungen dazu (ohne aus Lexoffice übernommene, deren Steuer dort gemeldet ist),
 * sofern sie eine Meldezeile ergeben, dazu jeder Zeitraum, für den schon eine Meldung übermittelt oder die Abgabe außerhalb
 * von Haben vermerkt ist.
 */
export async function zmZeitraeume(q: Db | Tx = db): Promise<(VatPeriod & { sent: boolean })[]> {
  const rc = and(inArray(schema.invoices.taxTreatment, ["reverse_charge", "ig_lieferung"]), isNull(schema.invoices.lexofficeVoucherId));
  const [issued, writeOffs, gemeldet, settings] = await Promise.all([
    q
      .selectDistinct({
        date: schema.invoices.issueDate,
        serviceFrom: schema.invoices.serviceFrom,
        serviceTo: schema.invoices.serviceTo,
        igDeliveryReportDate: schema.invoices.igDeliveryReportDate,
      })
      .from(schema.invoices)
      .where(and(rc, eq(schema.invoices.status, "final"))),
    q
      .selectDistinct({ date: schema.writeOffs.date })
      .from(schema.writeOffs)
      .innerJoin(schema.invoices, eq(schema.invoices.id, schema.writeOffs.invoiceId))
      .where(and(rc, ne(schema.writeOffs.kind, "kursdifferenz"))),
    gemeldeteZmZeitraeume(q),
    loadFrequencies(q),
  ]);
  const zeitraeume = new Map<string, VatPeriod & { sent: boolean }>();
  // Die Folgemonatsfrist einer Lieferung kann in ein drittes Quartal zwischen Leistung und Rechnung fallen.
  for (const date of [...issued.flatMap((i) => [i.date, i.serviceFrom, i.serviceTo, i.igDeliveryReportDate]), ...writeOffs.map((r) => r.date)]) {
    if (!date) continue;
    const zeitraum = zmZeitraumDesMonats(settings, monthOfDate(date));
    zeitraeume.set(periodKey(zeitraum), { ...zeitraum, sent: false });
  }
  // Heben sich die Umsätze eines Zeitraums auf, ist keine Meldung abzugeben (keine Nullmeldung, § 18a Abs. 1 UStG)
  const context = vatFiguresContext(q);
  for (const [k, zeitraum] of zeitraeume) if (zmZeilen(await zmQuellen(zeitraum, q, context)).length === 0) zeitraeume.delete(k);
  for (const s of gemeldet) zeitraeume.set(periodKey(s), { ...s, sent: true });
  return [...zeitraeume.values()].sort((a, b) => a.year - b.year || a.month - b.month);
}

export interface ZmSubmitOptions {
  kind: ElsterVorgang;
  period: VatPeriod;
  pin?: string;
  herstellerId?: string;
}

export const zmAbgabe: Abgabeart<{ period: VatPeriod; berichtigt: boolean; zeilen: ZmZeile[] }, "zm"> = {
  art: "zm",
  titel: ({ period }) => `Zusammenfassende Meldung ${periodLabel(period)}`,
  protokollieren: async (tx, versuch) => {
    const { period, berichtigt, zeilen } = versuch.daten;
    await tx.insert(schema.zmSubmissions).values({ year: period.year, month: period.month, berichtigt, zeilen, ...protokollSpalten(versuch) });
  },
};

/**
 * Prüft oder übermittelt die Meldung eines Quartals oder Kalenderjahres. Nach der ersten Echtübermittlung geht jede weitere als Berichtigung
 * mit den geänderten Zeilen; stimmt der gemeldete Stand, gibt es nichts mehr zu senden. Jeder Versuch landet in
 * zm_submissions, das nur anhängt.
 */
export function submitZm(actor: string, client: ElsterClient, options: ZmSubmitOptions): Promise<ElsterResult> {
  const { period } = options;
  return uebermitteln(client, {
    actor,
    sperre: SPERRE.zm(period),
    vorgang: options.kind,
    herstellerId: options.herstellerId,
    pin: options.pin,
    vorbereiten: async ({ test, herstellerId }) => {
      const [overview, company] = await Promise.all([zmOverview(period), loadCompany()]);
      const fehler = overview.issues.filter((i) => i.tone === "error");
      if (fehler.length > 0) throw new VatError(fehler.map((i) => i.text).join(" "));
      if (overview.sent && overview.naechste.zeilen.length === 0) {
        throw new VatError("Die Meldung ist übermittelt und stimmt mit den Rechnungen überein; es gibt nichts zu berichtigen.");
      }
      const gesendet = overview.naechste;
      const xml = buildZmXml({
        period,
        ustId: company.ustId,
        anschrift: { name: company.name, strasse: company.strasse, plz: company.plz, ort: company.ort },
        zeilen: gesendet.zeilen,
        berichtigt: gesendet.berichtigt,
        herstellerId,
        produktVersion: PRODUKT_VERSION,
        test,
      });
      return { xml, daten: { period, berichtigt: gesendet.berichtigt, zeilen: gesendet.zeilen } };
    },
    abgabe: zmAbgabe,
  });
}

export async function loadZmProtocol(id: string) {
  const [row] = await db
    .select({
      pdf: schema.zmSubmissions.protocolPdf,
      year: schema.zmSubmissions.year,
      month: schema.zmSubmissions.month,
      berichtigt: schema.zmSubmissions.berichtigt,
    })
    .from(schema.zmSubmissions)
    .where(eq(schema.zmSubmissions.id, id));
  if (!row?.pdf) return null;
  return { pdf: row.pdf, filename: `ZM-${periodKey(row)}${row.berichtigt ? "-Berichtigung" : ""}-Protokoll.pdf` };
}
