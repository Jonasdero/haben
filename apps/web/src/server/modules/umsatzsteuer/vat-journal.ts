import {
  bemessungAnZahlungen,
  bemessungNachSteuerteilen,
  IST_NACH_LEISTUNG,
  JOURNAL_KENNZAHLEN,
  kennzahlenAusJournal,
  kennzahlenAusJournalJeGruppe,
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
import { invoiceTaxReader, rechnungKost1Gewichte } from "../rechnungen/index.ts";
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
  kontenrahmen: Kontenrahmen;
  versteuerung: Versteuerung;
  alt: boolean;
  /** Buchung einer Kette über § 4 UStG oder Ausfuhr, die nach dem Leistungstag zählt (exempt_rule, #1312): Rechnung, Zahlung, Ausbuchung */
  nachLeistung: boolean;
  /** Darunter die Buchung einer Anzahlung samt Steuerplan, Storno, Korrektur und Ausbuchung */
  steuerfreieAnzahlung: boolean;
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
  const buchungen = await buchungenImZeitraum(period, versteuerung, q);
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
  const buchungen = await buchungenImZeitraum(period, versteuerung, q);
  const { kennzahlenJeGruppe, zahlungsanteil, anzahlungsanteil, zahlungOhneAnzahlung } = summeDerBuchungen(
    buchungen,
    (z) => z.kost1 ?? null,
    await erloeseDerRechnungen(buchungen, q),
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
 * Die Erlöse je KOST1 der Rechnungen, zu denen Buchungen des Zeitraums gehören, je Rechnung einmal geladen: damit teilt
 * bemessungNachSteuerteilen die Bemessung von Zeilen ohne KOST1 und ohne Steuerzeile (Skonto und Ausfall steuerfreier und
 * Zahlungen ohne KOST1), mit denselben Gewichten wie die Steuerzeilen der Ausbuchung (rechnungKost1Gewichte). Nur Rechnungen mit
 * einer Zeile ohne KOST1, die einen Steuerschlüssel trägt. Ohne Steuerzeile ist der Satz immer 0 (satzZumErloesSchluessel),
 * deshalb zählen nur die Erlöse zu 0 %: Die Erlöse zu 19 % und 7 % haben Steuerzeilen und teilen sich selbst.
 */
async function erloeseDerRechnungen(buchungen: readonly Buchung[], q: Db | Tx): Promise<Map<string, Kost1Betrag[]>> {
  const ids = new Set(buchungen.filter((b) => b.rechnung !== null && b.zeilen.some((z) => !z.kost1 && z.taxCode !== null)).map((b) => b.rechnung!));
  const erloese = new Map<string, Kost1Betrag[]>();
  for (const id of ids) erloese.set(id, (await rechnungKost1Gewichte(q, id)).get(0) ?? []);
  return erloese;
}

/** Die Buchungen des Zeitraums mit ihren Zeilen, Belege und Zahlungen alter Versionen mit der Bemessungsgrundlage wie heute */
async function buchungenImZeitraum(period: VatPeriod, versteuerung: Versteuerung, q: Db | Tx): Promise<Buchung[]> {
  const { start, end } = periodRange(period);
  const rows = await buchungszeilenImZeitraum(q, start, end);
  const buchungen = new Map<string, Buchung>();
  const taxes = invoiceTaxReader(q);
  const kette = kettenLeser(taxes, q);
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
      const anfang = rechnung ? await taxes.original(rechnung) : r.zahlungFuer ? await kette(r.zahlungFuer) : null;
      const steuerfrei = !!anfang?.taxTreatment && STEUERFREI_NACH_LEISTUNG.includes(anfang.taxTreatment);
      b = {
        id: r.id,
        sourceType: r.sourceType,
        sourceId: r.sourceId,
        reversesId: r.reversesId,
        kontenrahmen: r.kontenrahmen as Kontenrahmen,
        versteuerung: mode,
        alt: r.alt === true,
        nachLeistung: steuerfrei && anfang.exemptRule === "leistung",
        steuerfreieAnzahlung: rechnung !== null && steuerfrei && anfang.advanceType === "anzahlung",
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
function buchungszeilenImZeitraum(q: Db | Tx, start: string, end: string) {
  const e = schema.journalEntries;
  const l = schema.journalLines;
  const a = schema.allocations;
  const zeilen = () =>
    q
      .select({
        id: sql<string>`${e.id}`.as("journal_entry_id"),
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
  const journal = zeilen().where(
    and(gte(e.date, start), lt(e.date, end), notInArray(e.sourceType, ["eroeffnung", "asset", "fahrzeug"]), or(isNull(a.serviceDate), isNotNull(a.reversesId))),
  );
  // Direkte §-4-Erlöse zählen am Leistungstag. Gegenbuchungen bleiben an ihrem Journal-Datum (#782).
  const direkt = zeilen().where(and(eq(e.sourceType, "allocation"), isNull(a.reversesId), gte(a.serviceDate, start), lt(a.serviceDate, end)));
  return journal.unionAll(direkt).orderBy(sql`journal_entry_id`);
}

/** Kennzahlen je Gruppe und die Teile von Kz 43 und 48 über die Buchungen eines Zeitraums, je Kontenrahmen und Verfahren der Buchung */
const leererTeil = (): SteuerfreiTeil => ({ kz43: 0, kz48: 0 });

function summeDerBuchungen<K>(
  ungeteilt: readonly Buchung[],
  gruppe: (zeile: JournalZeile) => K,
  erloese: ReadonlyMap<string, readonly Kost1Betrag[]> = new Map(),
) {
  // Skonto und Ausfall buchen die Erlösschmälerung ohne KOST1: Ihre Bemessungsgrundlage folgt den Steuerzeilen, ohne diese den
  // Erlösen der Rechnung (immer, damit die Summe der Gruppen die Kennzahl insgesamt bleibt)
  const buchungen = ungeteilt.map((b) => ({
    ...b,
    zeilen: bemessungNachSteuerteilen(b.kontenrahmen, b.zeilen, b.rechnung ? erloese.get(b.rechnung) : undefined),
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

/** Anfang der Kette einer Rechnung, an der eine Zahlung hängt, je Leser einmal geladen */
function kettenLeser(taxes: ReturnType<typeof invoiceTaxReader>, q: Db | Tx) {
  const geladen = new Map<string, ReturnType<typeof taxes.original>>();
  return (id: string) => {
    let anfang = geladen.get(id);
    if (!anfang) {
      anfang = q
        .select({ id: schema.invoices.id, issueDate: schema.invoices.issueDate, correctsId: schema.invoices.correctsId })
        .from(schema.invoices)
        .where(eq(schema.invoices.id, id))
        .then(([rechnung]) => taxes.original(rechnung!));
      geladen.set(id, anfang);
    }
    return anfang;
  };
}
