import {
  bemessungAnZahlungen,
  bemessungNachSteuerteilen,
  istAusbuchung,
  IST_NACH_LEISTUNG,
  JOURNAL_KENNZAHLEN,
  kalenderjahrZeitraum,
  kennzahlenAusJournal,
  kennzahlenAusJournalJeGruppe,
  kz83WieGebucht,
  leereJournalKennzahlen,
  periodRange,
  STEUERFREI_NACH_LEISTUNG,
  type Cents,
  type JournalKennzahlen,
  type JournalZeile,
  type Kost1Betrag,
  type Kontenrahmen,
  type VatPeriod,
  type Versteuerung,
} from "@haben/core";
import { and, eq, gte, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { invoiceTaxReader, korrekturUmgehaengt, rechnungKost1Gewichte } from "../rechnungen/index.ts";
import { schema, type Db, type Tx } from "../../db/index.ts";
import { steuerfreiNachLeistungJeKost1 } from "./steuerfrei-nach-leistung.ts";
import { belegAusAlterVersion } from "./alte-version.ts";
import { belegeWieHeute } from "./beleg-alte-version.ts";
import { zahlungenWieHeute } from "./zahlung-alte-version.ts";

/** Kz 43 und 48 eines Teils der Buchungen */
type SteuerfreiTeil = Record<(typeof IST_NACH_LEISTUNG)[number], Cents>;

interface Buchung {
  id: string;
  sourceType: string;
  sourceId: string;
  /** Bei einer Gegenbuchung (Storno, Aufhebung): die gegengebuchte Buchung */
  reversesId: string | null;
  /** Der Tag, an dem die Buchung zählt: ihr Datum, bei direkten §-4-Erlösen der Leistungstag (#782) */
  tag: string;
  kontenrahmen: Kontenrahmen;
  versteuerung: Versteuerung;
  alt: boolean;
  /** Buchung einer Kette über § 4 UStG oder Ausfuhr, die nach dem Leistungstag zählt (exempt_rule, #1312): Rechnung, Zahlung, Ausbuchung */
  nachLeistung: boolean;
  /** Darunter die Buchung einer Anzahlung samt Steuerplan, Storno, Korrektur und Ausbuchung */
  steuerfreieAnzahlung: boolean;
  /** Der Beleg der Buchung storniert oder korrigiert einen anderen */
  folgebeleg: boolean;
  /** Die Rechnung der Buchung: sie selbst, ihre Ausbuchung, eine Zahlung oder Bareinnahme darauf */
  rechnung: string | null;
  zeilen: JournalZeile[];
}

/*
 * Kennzahlen der Voranmeldung aus dem Journal (#542, #1116, docs/adr/journal-als-quelle.md): die Quelle der Voranmeldung,
 * wie bei DATEV aus Konto und Steuerschlüssel der Buchungen im Zeitraum (kennzahlenAusJournal). Ohne
 * Eröffnungen (vorgetragen, im Vorjahr angemeldet) und ohne die Buchungen des Anlagenverzeichnisses: Die Privatnutzung von
 * Fahrzeugen rechnet die Voranmeldung je Monat aus dem Anlagenverzeichnis, das Journal bucht sie erst mit der AfA.
 * Dazu zwei Teile von Kz 43 und 48, die die Voranmeldung im Zeitraum der Leistung anders zählt (#1312,
 * steuerfrei-nach-leistung.ts), nur aus Ketten mit dem Kennzeichen exempt_rule: `zahlungsanteil` trägt die
 * Bemessungsgrundlage an Zahlungen (bemessungAnZahlungen), `anzahlungsanteil` die Buchungen steuerfreier Anzahlungen samt
 * ihrem Steuerplan. Vorher festgeschriebene Ketten zählen wie gebucht.
 */
export async function kennzahlenAusDemJournal(
  period: VatPeriod,
  versteuerung: Versteuerung,
  q: Db | Tx,
): Promise<{ kennzahlen: JournalKennzahlen; zahlungsanteil: SteuerfreiTeil; anzahlungsanteil: SteuerfreiTeil; nullsatzOhneKennzahl: Set<string> }> {
  const buchungen = await buchungenVonBis(periodRange(period), versteuerung, q);
  const { kennzahlenJeGruppe, zahlungsanteil, anzahlungsanteil } = summeDerBuchungen(buchungen, () => 0);
  return {
    kennzahlen: kennzahlenJeGruppe.get(0) ?? leereJournalKennzahlen(),
    zahlungsanteil: zahlungsanteil.get(0) ?? leererTeil(),
    anzahlungsanteil: anzahlungsanteil.get(0) ?? leererTeil(),
    nullsatzOhneKennzahl: nullsatzOhneKennzahl(buchungen),
  };
}

/**
 * Die Kennzahlen aus dem Journal je KOST1 der Zeile (#484), `null` für Zeilen ohne KOST1: dieselben Buchungen und dieselbe
 * Schleife wie `kennzahlenAusDemJournal`. Kz 43 und 48 ohne den Teil, den die Voranmeldung im Zeitraum der Leistung zählt
 * (bei Ist die Bemessungsgrundlage an Zahlungen, bei Soll die steuerfreien Anzahlungen), je Gruppe abgezogen. Die
 * Summe über die Gruppen ist deshalb die Kennzahl der Voranmeldung ohne das, was sie dazu rechnet (Fahrzeugnutzung,
 * Kleinunternehmer, Rechnungen nach dem Leistungstag ohne KOST1); das ist der Rest des Berichts. Die Rechnungen nach dem
 * Leistungstag stehen bei der KOST1 ihrer Erlöse (steuerfreiNachLeistungJeKost1).
 */
export async function kennzahlenJeKost1(period: VatPeriod, versteuerung: Versteuerung, q: Db | Tx): Promise<Map<string | null, JournalKennzahlen>> {
  const buchungen = await korrekturenNachLeistung(await buchungenVonBis(periodRange(period), versteuerung, q), q);
  const { kennzahlenJeGruppe, zahlungsanteil, anzahlungsanteil, zahlungOhneAnzahlung } = summeDerBuchungen(
    buchungen,
    (z) => z.kost1 ?? null,
    await erloeseDerAusbuchungen(buchungen, q),
  );
  // Bei Soll fallen die steuerfreien Anzahlungen heraus und alle anderen Buchungen nach dem Leistungstag (Belege, Zahlungen
  // und Kursdifferenzen eines Ist-Jahres nach dem Wechsel); den gehaltenen Betrag und die Rechnungen nach dem Leistungstag
  // rechnet steuerfreiNachLeistungJeKost1 dazu. Der Steuerplan einer Anzahlung trägt auch eine Bemessungsgrundlage, zählt aber nur einmal
  const wert = (m: Map<string | null, SteuerfreiTeil>, g: string | null, feld: (typeof IST_NACH_LEISTUNG)[number]) => m.get(g)?.[feld] ?? 0;
  for (const [g, k] of kennzahlenJeGruppe)
    for (const feld of IST_NACH_LEISTUNG)
      k[feld] -= versteuerung === "ist" ? wert(zahlungsanteil, g, feld) : wert(anzahlungsanteil, g, feld) + wert(zahlungOhneAnzahlung, g, feld);
  // Was die Voranmeldung nach dem Leistungstag dazurechnet, steht bei der KOST1 seiner Rechnung
  for (const [g, t] of await steuerfreiNachLeistungJeKost1(period, versteuerung, q)) {
    const k = kennzahlenJeGruppe.get(g) ?? kennzahlenJeGruppe.set(g, leereJournalKennzahlen()).get(g)!;
    for (const feld of IST_NACH_LEISTUNG) k[feld] += t[feld];
  }
  return kennzahlenJeGruppe;
}

/**
 * Bei Soll zählen Kz 43 und 48 eine Korrektur, wie sie gebucht ist. Die einer Schlussrechnung steht bei EÜR zum Teil dort, wo der
 * Erlös der Anzahlung steht (#4140), diese zählt aber mit der Schlussrechnung: Zwei Zeilen je Unterschied, zusammen 0, hängen die
 * Korrektur zu deren KOST1 um (korrekturUmgehaengt). Bei Ist teilt sie steuerfreiNachLeistungJeKost1.
 */
async function korrekturenNachLeistung(buchungen: readonly Buchung[], q: Db | Tx): Promise<Buchung[]> {
  const result: Buchung[] = [];
  for (const b of buchungen) {
    const erloes = b.zeilen.find(({ taxCode }) => taxCode);
    const zaehlt = b.sourceType === "invoice" && b.folgebeleg && b.nachLeistung && b.versteuerung === "soll";
    const umgehaengt = zaehlt && erloes ? await korrekturUmgehaengt(q, b.sourceId) : [];
    const zeilen = umgehaengt.map(({ kost1, betrag }) => ({ ...erloes!, debit: 0, credit: betrag, basis: null, kost1 }));
    result.push({ ...b, zeilen: [...b.zeilen, ...zeilen] });
  }
  return result;
}

/**
 * Die gebuchte Steuer (Umsatzsteuer minus Vorsteuer) je KOST1 für die Zeiträume eines Jahres (#3925): liest die Buchungen des Jahres
 * einmal und verteilt sie danach auf den gefragten Monat oder das Quartal, mit derselben Schleife wie `kennzahlenJeKost1`. Was dort
 * nur Bemessungsgrundlagen betrifft (Kz 43 und 48 nach dem Leistungstag, Erlöse zu Zeilen ohne KOST1), fehlt hier.
 */
export async function steuerJeKost1ImJahr(year: number, versteuerung: Versteuerung, q: Db | Tx): Promise<(period: VatPeriod) => Map<string | null, Cents>> {
  const jahr = { start: kalenderjahrZeitraum(year).von, end: kalenderjahrZeitraum(year + 1).von };
  const buchungen = await buchungenVonBis(jahr, versteuerung, q);
  return (period) => {
    const { start, end } = periodRange(period);
    const { kennzahlenJeGruppe } = summeDerBuchungen(
      buchungen.filter((b) => b.tag >= start && b.tag < end),
      (z) => z.kost1 ?? null,
    );
    return new Map([...kennzahlenJeGruppe].map(([kost1, k]) => [kost1, kz83WieGebucht(k)]));
  };
}

/**
 * Zu jeder Ausbuchung (Skonto, Forderungsausfall) die Erlöse ihrer Rechnung je KOST1, je Rechnung einmal geladen: Damit teilt
 * bemessungNachSteuerteilen eine Erlösschmälerung ohne Steuerzeile, nach den Erlösen, die ihre Verrechnungen lassen
 * (rechnungKost1Gewichte). Nur Ausbuchungen: Rechnung, Zahlung und Umbuchung tragen ihre KOST1 selbst, eine Zeile ohne KOST1
 * gehört dort zu einer Position ohne (#4241). Es zählen nur die Erlöse zu 0 % (satzZumErloesSchluessel): Zu 19 % und 7 % hat
 * die Ausbuchung Steuerzeilen und teilt sich nach ihnen, außer bei Cent-Beträgen, deren Steuer auf 0 rundet.
 */
async function erloeseDerAusbuchungen(buchungen: readonly Buchung[], q: Db | Tx): Promise<Map<string, readonly Kost1Betrag[]>> {
  const jeRechnung = new Map<string, readonly Kost1Betrag[]>();
  const jeBuchung = new Map<string, readonly Kost1Betrag[]>();
  for (const { id, rechnung, kontenrahmen, zeilen } of buchungen) {
    if (rechnung === null || !istAusbuchung(kontenrahmen, zeilen)) continue;
    const erloese = jeRechnung.get(rechnung) ?? (await rechnungKost1Gewichte(q, rechnung)).get(0) ?? [];
    jeRechnung.set(rechnung, erloese);
    jeBuchung.set(id, erloese);
  }
  return jeBuchung;
}

/** Die Buchungen von `start` bis vor `end` mit ihren Zeilen, Belege und Zahlungen alter Versionen mit der Bemessungsgrundlage wie heute */
async function buchungenVonBis({ start, end }: ReturnType<typeof periodRange>, versteuerung: Versteuerung, q: Db | Tx): Promise<Buchung[]> {
  const rows = await buchungszeilenVonBis(q, start, end);
  const buchungen = new Map<string, Buchung>();
  const taxes = invoiceTaxReader(q);
  await taxes.preload(rows.flatMap((r) => [r.invoiceId, r.zahlungFuer]));
  for (const r of rows) {
    let b = buchungen.get(r.id);
    if (!b) {
      // Auch Storno und Korrektur folgen der ursprünglichen Rechnung.
      const rechnung = r.invoiceDate
        ? {
            issueDate: r.invoiceDate,
            correctsId: r.correctsId,
            advanceType: r.advanceType,
            id: r.invoiceId ?? undefined,
            variant: r.variant,
            serviceFrom: r.serviceFrom,
            serviceTo: r.serviceTo,
            taxTreatment: r.treatment ?? "regulaer",
          }
        : null;
      const mode = rechnung ? await taxes.postingMode(rechnung) : versteuerung;
      const anfang = rechnung ? await taxes.original(rechnung) : r.zahlungFuer ? await taxes.originalById(r.zahlungFuer) : null;
      const steuerfrei = !!anfang?.taxTreatment && STEUERFREI_NACH_LEISTUNG.includes(anfang.taxTreatment);
      b = {
        id: r.id,
        sourceType: r.sourceType,
        sourceId: r.sourceId,
        reversesId: r.reversesId,
        tag: r.tag,
        kontenrahmen: r.kontenrahmen as Kontenrahmen,
        versteuerung: mode,
        alt: r.alt === true,
        nachLeistung: steuerfrei && anfang.exemptRule === "leistung",
        steuerfreieAnzahlung: rechnung !== null && steuerfrei && anfang.advanceType === "anzahlung",
        folgebeleg: r.correctsId !== null,
        rechnung: r.invoiceId ?? r.zahlungFuer,
        zeilen: [],
      };
      buchungen.set(r.id, b);
    }
    b.zeilen.push({ account: r.account, debit: r.debit, credit: r.credit, taxCode: r.taxCode as JournalZeile["taxCode"], basis: r.basis, kost1: r.kost1 });
  }
  // Belege mit § 13b oder Erwerb von vor #551 (#1396) und Zahlungen bei Ist von vor #552 (#1502) mit der
  // Bemessungsgrundlage wie heute
  return belegeWieHeute(await zahlungenWieHeute([...buchungen.values()], q), q);
}

/**
 * Rechnungen, deren Buchungen im Zeitraum 0 % ohne Kennzahl tragen (Schlüssel „frei“) und nichts in Kz 87: übernommene
 * Rechnungen und Buchungen von vor #3407. Ihre Quellen zu 0 % stehen dann nicht unter Kz 87 (#3407).
 */
function nullsatzOhneKennzahl(buchungen: readonly Buchung[]): Set<string> {
  const jeRechnung = new Map<string, { frei: Cents; kz87: Cents }>();
  for (const b of buchungen) {
    if (b.rechnung === null) continue;
    const k = kennzahlenAusJournal(b.kontenrahmen, b.versteuerung, [b.zeilen]);
    const summe = jeRechnung.get(b.rechnung) ?? { frei: 0, kz87: 0 };
    jeRechnung.set(b.rechnung, { frei: summe.frei + k.steuerfrei, kz87: summe.kz87 + k.kz87 });
  }
  return new Set([...jeRechnung].filter(([, s]) => s.frei !== 0 && s.kz87 === 0).map(([id]) => id));
}

/** Die getrennten Datumsbereiche halten die Suche im Journal und in den §-4-Zuordnungen indexierbar. */
function buchungszeilenVonBis(q: Db | Tx, start: string, end: string) {
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const a = schema.allocations;
  const zeilen = (tag: typeof e.date | typeof a.serviceDate) =>
    q
      .select({
        id: sql<string>`${e.id}`.as("journal_entry_id"),
        tag: sql<string>`${tag}`.as("tag"),
        sourceType: e.sourceType,
        sourceId: e.sourceId,
        reversesId: e.reversesId,
        kontenrahmen: e.kontenrahmen,
        alt: belegAusAlterVersion,
        account: l.account,
        debit: l.debit,
        credit: l.credit,
        taxCode: l.taxCode,
        basis: l.basis,
        kost1: l.kost1,
        invoiceDate: schema.invoices.issueDate,
        correctsId: schema.invoices.correctsId,
        advanceType: schema.invoices.advanceType,
        invoiceId: schema.invoices.id,
        variant: schema.invoices.variant,
        serviceFrom: schema.invoices.serviceFrom,
        serviceTo: schema.invoices.serviceTo,
        treatment: schema.invoices.taxTreatment,
        // Zahlung oder Bareinnahme auf eine Rechnung
        zahlungFuer: sql<string | null>`coalesce(${schema.allocations.invoiceId}, ${schema.cashEntries.invoiceId})`,
      })
      .from(l)
      .innerJoin(e, eq(e.id, l.entryId))
      .leftJoin(schema.writeOffs, and(eq(e.sourceType, "ausbuchung"), eq(e.sourceId, schema.writeOffs.id)))
      .leftJoin(schema.allocations, and(eq(e.sourceType, "allocation"), eq(e.sourceId, schema.allocations.id)))
      .leftJoin(schema.cashEntries, and(eq(e.sourceType, "kasse"), eq(e.sourceId, schema.cashEntries.id)))
      .leftJoin(schema.invoices, or(eq(schema.invoices.id, schema.writeOffs.invoiceId), and(eq(e.sourceType, "invoice"), eq(e.sourceId, schema.invoices.id))));
  const journal = zeilen(e.date).where(
    and(gte(e.date, start), lt(e.date, end), notInArray(e.sourceType, ["eroeffnung", "asset", "fahrzeug"]), or(isNull(a.serviceDate), isNotNull(a.reversesId))),
  );
  // Direkte §-4-Erlöse zählen am Leistungstag. Gegenbuchungen bleiben an ihrem Journal-Datum (#782).
  const direkt = zeilen(a.serviceDate).where(and(eq(e.sourceType, "allocation"), isNull(a.reversesId), gte(a.serviceDate, start), lt(a.serviceDate, end)));
  return journal.unionAll(direkt).orderBy(sql`journal_entry_id`);
}

const leererTeil = (): SteuerfreiTeil => ({ kz43: 0, kz48: 0 });

/**
 * Kennzahlen je Gruppe und die Teile von Kz 43 und 48 über die Buchungen eines Zeitraums, je Kontenrahmen und Verfahren der
 * Buchung. `erloese`: je Ausbuchung die Erlöse ihrer Rechnung (erloeseDerAusbuchungen)
 */
function summeDerBuchungen<K>(
  ungeteilt: readonly Buchung[],
  gruppe: (zeile: JournalZeile) => K,
  erloese: ReadonlyMap<string, readonly Kost1Betrag[]> = new Map(),
) {
  // Skonto und Ausfall buchen die Erlösschmälerung ohne KOST1: Ihre Bemessungsgrundlage folgt den Steuerzeilen, ohne diese den
  // Erlösen der Rechnung (immer, damit die Summe der Gruppen die Kennzahl insgesamt bleibt)
  const buchungen = ungeteilt.map((b) => ({
    ...b,
    zeilen: bemessungNachSteuerteilen(b.kontenrahmen, b.zeilen, erloese.get(b.id)),
  }));
  const imZeitraum = new Set(buchungen.map((b) => b.id));
  const kennzahlenJeGruppe = new Map<K, JournalKennzahlen>();
  const zahlungsanteil = new Map<K, SteuerfreiTeil>();
  const anzahlungsanteil = new Map<K, SteuerfreiTeil>();
  const zahlungOhneAnzahlung = new Map<K, SteuerfreiTeil>();
  const teil = (m: Map<K, SteuerfreiTeil>, g: K) => m.get(g) ?? m.set(g, leererTeil()).get(g)!;
  const je = (g: K) => kennzahlenJeGruppe.get(g) ?? kennzahlenJeGruppe.set(g, leereJournalKennzahlen()).get(g)!;
  // Ein Jahr hat einen Kontenrahmen; je Kontenrahmen gerechnet, falls ein Zeitraum doch beide sieht
  for (const kr of ["SKR03", "SKR04"] as const)
    for (const mode of ["ist", "soll"] as const) {
      const eigene = buchungen.filter((b) => b.kontenrahmen === kr && b.versteuerung === mode);
      if (eigene.length === 0) continue;
      const zeilen = eigene.map((b) => b.zeilen);
      for (const [g, k] of kennzahlenAusJournalJeGruppe(kr, mode, zeilen, gruppe)) for (const feld of JOURNAL_KENNZAHLEN) je(g)[feld] += k[feld];
      // Kz 50 nennt nur Minderungen nach § 17 Abs. 2 Nr. 1 Satz 1 UStG (Anleitung zur UStVA 2026, Kz 50). Die Gegenbuchung
      // einer Buchung aus einem früheren Zeitraum, etwa der Wiedereingang nach einem Forderungsausfall (Satz 2), erhöht
      // Kz 81/86, mindert Kz 50 aber nicht; im selben Zeitraum heben sich beide auf. Je Gruppe, weil die Gegenbuchung die
      // KOST1 der Ursprungszeile trägt.
      const frueher = eigene.filter((b) => b.reversesId !== null && !imZeitraum.has(b.reversesId)).map((b) => b.zeilen);
      for (const [g, k] of kennzahlenAusJournalJeGruppe(kr, mode, frueher, gruppe)) je(g).kz50 -= k.kz50;
      const nachLeistung = eigene.filter((b) => b.nachLeistung);
      for (const b of nachLeistung)
        for (const zeile of b.zeilen) {
          const z = bemessungAnZahlungen(kr, [[zeile]]);
          for (const feld of IST_NACH_LEISTUNG) {
            teil(zahlungsanteil, gruppe(zeile))[feld] += z[feld];
            if (!b.steuerfreieAnzahlung) teil(zahlungOhneAnzahlung, gruppe(zeile))[feld] += z[feld];
          }
        }
      const anzahlungen = nachLeistung.filter((b) => b.steuerfreieAnzahlung).map((b) => b.zeilen);
      for (const [g, k] of kennzahlenAusJournalJeGruppe(kr, mode, anzahlungen, gruppe))
        for (const feld of IST_NACH_LEISTUNG) teil(anzahlungsanteil, g)[feld] += k[feld];
    }
  return { kennzahlenJeGruppe, zahlungsanteil, anzahlungsanteil, zahlungOhneAnzahlung };
}
