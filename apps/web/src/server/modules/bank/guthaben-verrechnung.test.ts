import { parseDatevBuchungsstapel } from "@haben/import";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { today } from "../../today.ts";
import {
  actor,
  aufladung,
  ausgabe,
  belegangaben,
  bucheBeleg,
  firma,
  keineAbweichung,
  summeAusgaben,
  umgebung,
  umsatz,
  verrechne,
} from "../auswertungen/test-aufladung.ts";
import { type KontierteEingabe, mitKontierung } from "../belege/test-kontierung.ts";

/*
 * Eine Aufladung mit der späteren Rechnung verrechnen (#1908): Die Rechnung verbraucht das Guthaben, es fließt kein Geld.
 * Gebucht wird Verbindlichkeiten an das Aufwandskonto der Aufladung. Der Aufwand zählt damit einmal, im Jahr der Zahlung
 * (§ 11 Abs. 2 Satz 1 EStG, R 4.5 Abs. 2 Satz 2 EStR); die Vorsteuer kommt aus der Rechnung (§ 3 Abs. 15, § 15 Abs. 1
 * Satz 1 Nr. 1 UStG).
 */
describe.skipIf(!testDatabaseUrl)("Aufladung mit einer Rechnung verrechnen (Postgres)", () => {
  const u = umgebung();
  /** Gebuchter Beleg über die Bank; `mehr` ersetzt einzelne Angaben */
  const beleg = (tag: string, netto: number, steuer: number, mehr: Partial<KontierteEingabe> = {}) =>
    bucheBeleg(u, mitKontierung({ ...belegangaben(tag, netto, steuer), ...mehr }));
  const rest = async (documentId: string, allocationId: string) => (await u.bank.topUpCandidates(documentId)).find((k) => k.id === allocationId)?.rest ?? 0;
  /** Buchungszeilen der Verrechnungen als Konto/Soll/Haben/Schlüssel */
  const buchungen = async () =>
    (
      await u.sql<{ z: string }[]>`select l.account || '/' || l.debit || '/' || l.credit || '/' || coalesce(l.tax_code, '') as z
        from journal_lines l join journal_entries e on e.id = l.entry_id where e.source_type = 'verrechnung' order by e.date, e.reverses_id nulls first, l.debit desc`
    ).map((r) => r.z);

  it.each([
    ["SKR03", "ist", { verbindlichkeit: "1600", telefon: "4920" }],
    ["SKR04", "soll", { verbindlichkeit: "3300", telefon: "6805" }],
  ] as const)("%s, %s: Rechnung im Folgejahr, Aufwand zählt einmal im Jahr der Aufladung", async (kr, versteuerung, konten) => {
    await firma(u, kr, versteuerung);
    const guthaben = await aufladung(u, "2025-12-10", 90_00);
    const rechnung = await beleg("2026-01-15", 25_21, 4_79);

    await verrechne(u, rechnung, guthaben, 30_00, "2026-01-15");

    expect(await u.bank.openAmount(rechnung)).toBe(0);
    expect(await rest(await beleg("2026-02-15", 25_21, 4_79), guthaben)).toBe(60_00);
    // Verbindlichkeit an das Aufwandskonto der Aufladung, brutto und ohne Vorsteuer
    expect(await buchungen()).toEqual([`${konten.verbindlichkeit}/3000/0/`, `${konten.telefon}/0/3000/`]);

    const vorher = await u.reports.euerForYear(2025);
    expect([ausgabe(vorher, "ausgabe:telefon"), ausgabe(vorher, "vorsteuer")]).toEqual([90_00, 0]);
    const jahr = await u.reports.euerForYear(2026);
    expect([ausgabe(jahr, "ausgabe:telefon"), ausgabe(jahr, "vorsteuer"), summeAusgaben(jahr)]).toEqual([-4_79, 4_79, 0]);

    // Die Vorsteuer kommt aus dem Beleg, nicht aus Aufladung oder Verrechnung
    expect((await u.figures.computeVatFigures({ year: 2025, month: 12 })).kz66).toBe(0);
    expect((await u.figures.computeVatFigures({ year: 2026, month: 1 })).kz66).toBe(4_79);
    await keineAbweichung(u, 2025, 12);
    await keineAbweichung(u, 2026, 1);
  });

  it("gleicht einen Beleg mit mehreren Aufladungen aus und höchstens bis zu deren Rest", async () => {
    await firma(u);
    const erste = await aufladung(u, "2026-03-02", 20_00);
    const zweite = await aufladung(u, "2026-03-20", 50_00);
    const rechnung = await beleg("2026-04-01", 50_00, 9_50);

    await expect(verrechne(u, rechnung, erste, 20_01, "2026-04-01")).rejects.toThrow(/Mehr als 20,00/);
    await verrechne(u, rechnung, erste, 20_00, "2026-04-01");
    await expect(verrechne(u, rechnung, erste, 1, "2026-04-01")).rejects.toThrow(/aufgebraucht/);
    // Höchstens der offene Rest des Belegs, auch wenn das Guthaben reicht
    await expect(verrechne(u, rechnung, zweite, 39_51, "2026-04-01")).rejects.toThrow(/Mehr als 39,50/);
    await verrechne(u, rechnung, zweite, 39_50, "2026-04-01");

    expect(await u.bank.openAmount(rechnung)).toBe(0);
    const naechste = await beleg("2026-05-01", 50_00, 9_50);
    expect((await u.bank.topUpCandidates(naechste)).map((k) => [k.id, k.rest])).toEqual([[zweite, 10_50]]);
    const euer = await u.reports.euerForYear(2026);
    expect(summeAusgaben(euer)).toBe(70_00);
    expect(ausgabe(euer, "vorsteuer")).toBe(9_50);
    await keineAbweichung(u, 2026, 4);
  });

  it("lässt den Rest des Belegs für die Bankzahlung offen", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2026-03-02", 20_00);
    const rechnung = await beleg("2026-04-01", 50_00, 9_50);
    await verrechne(u, rechnung, guthaben, 20_00, "2026-04-01");
    expect(await u.bank.openAmount(rechnung)).toBe(39_50);

    const transactionId = await umsatz(u, "2026-04-05", -39_50, "Rest");
    await u.bank.allocate(actor, { kind: "document", transactionId, amount: -39_50, documentId: rechnung });

    expect(await u.bank.openAmount(rechnung)).toBe(0);
    // Gezahlt sind 59,50 € in zwei Beträgen, der Aufwand zählt einmal: netto 50,00 € und Vorsteuer 9,50 €
    const euer = await u.reports.euerForYear(2026);
    expect([ausgabe(euer, "ausgabe:telefon"), ausgabe(euer, "vorsteuer")]).toEqual([50_00, 9_50]);
    await keineAbweichung(u, 2026, 4);
  });

  it("hebt die Verrechnung mit einer Gegenzeile am Tag der Aufhebung auf, auch im Folgejahr", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2025-11-10", 90_00);
    const rechnung = await beleg("2025-12-15", 25_21, 4_79);
    const { id } = await verrechne(u, rechnung, guthaben, 30_00, "2025-12-15");

    await u.bank.reverseSettlement(actor, id, "2026-01-08", "falsche Aufladung");

    expect(await u.bank.openAmount(rechnung)).toBe(30_00);
    expect(await rest(rechnung, guthaben)).toBe(90_00);
    const zeilen = await u.bank.listSettlements(rechnung);
    expect(zeilen.map((z) => [z.date, z.amount, z.reversesId, z.note])).toEqual([
      ["2025-12-15", -30_00, null, ""],
      ["2026-01-08", 30_00, id, "Aufhebung (falsche Aufladung)"],
    ]);
    expect(zeilen[0]).toMatchObject({ counterAllocationId: guthaben, topUpDate: "2025-11-10", topUpCounterparty: "Funknetz Mobil", topUpAmount: -90_00 });
    // Die Gegenbuchung dreht beide Zeilen um, das alte Jahr bleibt unverändert
    expect(await buchungen()).toEqual(["1600/3000/0/", "4920/0/3000/", "4920/3000/0/", "1600/0/3000/"]);
    expect(summeAusgaben(await u.reports.euerForYear(2025))).toBe(90_00);
    expect(summeAusgaben(await u.reports.euerForYear(2026))).toBe(0);
    await expect(u.bank.reverseSettlement(actor, id, "2026-01-08")).rejects.toThrow(/bereits aufgehoben/);
    // Danach lässt sich neu verrechnen, frühestens am Tag der Aufhebung; das gilt für den Beleg und für die Aufladung
    expect(await u.bank.topUpCandidates(rechnung)).toMatchObject([{ id: guthaben, earliest: "2026-01-08", suggested: "2026-01-08" }]);
    await expect(verrechne(u, rechnung, guthaben, 30_00, "2026-01-07")).rejects.toThrow(/vor dem 08\.01\.2026/);
    const andere = await aufladung(u, "2025-11-12", 30_00);
    await expect(verrechne(u, rechnung, andere, 30_00, "2025-12-15")).rejects.toThrow(/vor dem 08\.01\.2026/);
    const zweite = await beleg("2025-12-20", 25_21, 4_79);
    await expect(verrechne(u, zweite, guthaben, 30_00, "2025-12-20")).rejects.toThrow(/vor dem 08\.01\.2026/);
    await verrechne(u, rechnung, guthaben, 30_00, "2026-01-08");
    expect(await u.bank.openAmount(rechnung)).toBe(0);
    await keineAbweichung(u, 2025, 12);
    await keineAbweichung(u, 2026, 1);
  });

  it("sperrt das Aufheben der Aufladung und den Belegstorno, solange verrechnet ist", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2026-03-02", 90_00);
    const rechnung = await beleg("2026-04-01", 25_21, 4_79);
    const { id } = await verrechne(u, rechnung, guthaben, 30_00, "2026-04-01");

    await expect(u.bank.reverseAllocation(actor, guthaben, "2026-04-02")).rejects.toThrow(/hebe zuerst die Verrechnung auf/);
    await expect(u.documents.cancelDocument(actor, rechnung, { reason: "Doppelt erfasst" }, "2026-04-02")).rejects.toThrow(
      /Hebe erst die Verrechnung am Beleg auf/,
    );

    await u.bank.reverseSettlement(actor, id, "2026-04-02");
    await u.bank.reverseAllocation(actor, guthaben, "2026-04-02");
    await u.documents.cancelDocument(actor, rechnung, { reason: "Doppelt erfasst" }, "2026-04-02");
    // Eine aufgehobene Aufladung ist kein Guthaben mehr
    expect(await u.bank.topUpCandidates(await beleg("2026-05-01", 25_21, 4_79))).toEqual([]);
    expect(summeAusgaben(await u.reports.euerForYear(2026))).toBe(0);
  });

  it("lehnt ab, was sich nicht verrechnen lässt", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2026-03-02", 900_00);
    const rechnung = await beleg("2026-04-01", 25_21, 4_79);
    // Nicht vor dem späteren Tag von Beleg und Aufladung, nicht in der Zukunft
    await expect(verrechne(u, rechnung, guthaben, 30_00, "2026-03-31")).rejects.toThrow(/vor dem/);
    await expect(verrechne(u, rechnung, guthaben, 30_00, "2099-01-01")).rejects.toThrow(/Zukunft/);
    const spaeter = await aufladung(u, "2026-04-20", 30_00);
    await expect(verrechne(u, rechnung, spaeter, 30_00, "2026-04-19")).rejects.toThrow(/vor dem/);
    // Anlagegüter zählen über die AfA, nicht mit der Zahlung (§ 4 Abs. 3 Satz 3 EStG)
    const anlage = await beleg("2026-04-02", 700_00, 133_00, {
      category: "anlage",
      asset: { name: "Fräse", kind: "sonstiges", method: "linear", usefulLifeMonths: 60 },
    });
    // Ein geringwertiges ist auch eins, es zählt im Jahr der Anschaffung (§ 6 Abs. 2 Satz 1 EStG); ebenso neben Laufendem im selben Beleg
    const gwg = await beleg("2026-04-02", 100_00, 19_00, { category: "hardware" });
    const gemischt = await beleg("2026-04-02", 100_00, 19_00, {
      positions: [
        { category: "hardware", taxRate: 1900, net: 60_00 },
        { category: "buero", taxRate: 1900, net: 40_00 },
      ],
    });
    for (const id of [anlage, gwg, gemischt]) {
      await expect(verrechne(u, id, guthaben, 100_00, "2026-04-02")).rejects.toThrow(/Anlagegut/);
      expect(await u.bank.topUpCandidates(id)).toEqual([]);
    }
    // Eine Gutschrift verbraucht kein Guthaben
    const gutschrift = await beleg("2026-04-03", -10_00, -1_90);
    await expect(verrechne(u, gutschrift, guthaben, 11_90, "2026-04-03")).rejects.toThrow(/Gutschrift/);
    expect(await u.bank.topUpCandidates(gutschrift)).toEqual([]);
    // Bar bezahlt: kein offener Posten
    const bar = await beleg("2026-04-04", 10_00, 1_90, { payment: "privat" });
    await expect(verrechne(u, bar, guthaben, 11_90, "2026-04-04")).rejects.toThrow(/läuft nicht über die Bank/);
    // Eine andere Zuordnung ist keine Aufladung
    const transactionId = await umsatz(u, "2026-04-05", -50_00, "Direkt");
    await u.bank.allocate(actor, { kind: "kategorie", transactionId, amount: -50_00, kategorie: { kategorie: "telefon", steuersatz: 0 } });
    const [direkt] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId}`;
    await expect(verrechne(u, rechnung, direkt!.id, 30_00, "2026-04-05")).rejects.toThrow(/keine Aufladung/);
    // Abgeschlossenes Jahr
    await u.sql`insert into year_closings (year) values (2026)`;
    await expect(verrechne(u, rechnung, guthaben, 30_00, "2026-04-01")).rejects.toThrow(/abgeschlossen/);
    expect(await u.sql`select count(*)::int as n from document_settlements`).toEqual([{ n: 0 }]);
  });

  it("in GmbH und UG gibt es keine Verrechnung mit einer Aufladung", async () => {
    await firma(u);
    await u.sql`update company set rechtsform = 'gmbh'`;
    const rechnung = await beleg("2026-04-01", 25_21, 4_79);
    expect(await u.bank.topUpCandidates(rechnung)).toEqual([]);
    await expect(verrechne(u, rechnung, crypto.randomUUID(), 30_00, "2026-04-01")).rejects.toThrow(/GmbH und UG/);
  });

  it("verrechnet im Einzelunternehmen nur an Tagen, an denen die EÜR gilt, nach dem Wechsel zur Bilanz nicht mehr", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2025-12-02", 90_00);
    const alt = await beleg("2025-12-20", 25_21, 4_79);
    const neu = await beleg("2026-01-15", 25_21, 4_79);
    // Den Wechsel sperren Trigger, sobald gebucht ist; hier zählt nur, was die Verrechnung daraus macht
    await u.sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update company set bilanz_ab_jahr = 2026, bilanz_einstieg = 'wechsel'`;
    });
    expect(await u.bank.topUpCandidates(neu)).toEqual([]);
    await expect(verrechne(u, neu, guthaben, 30_00, "2026-01-15")).rejects.toThrow(/bilanzierst du/);
    await expect(verrechne(u, alt, guthaben, 30_00, "2026-01-02")).rejects.toThrow(/bilanzierst du/);
    expect(await u.bank.topUpCandidates(alt)).toMatchObject([{ id: guthaben, suggested: "2025-12-20" }]);
    await verrechne(u, alt, guthaben, 30_00, "2025-12-20");
    expect(await u.bank.openAmount(alt)).toBe(0);
  });

  it("schlägt den frühesten Tag vor, im abgeschlossenen Jahr heute, und kennzeichnet andere Anbieter", async () => {
    await firma(u);
    const fremd = await aufladung(u, "2025-11-10", 50_00, "telefon", "Hosting Beispiel GmbH");
    const eigen = await aufladung(u, "2025-12-10", 90_00);
    const rechnung = await beleg("2025-12-20", 25_21, 4_79);
    expect(await u.bank.topUpCandidates(rechnung)).toMatchObject([
      { id: eigen, sameSupplier: true, earliest: "2025-12-20", suggested: "2025-12-20" },
      { id: fremd, sameSupplier: false, earliest: "2025-12-20", suggested: "2025-12-20" },
    ]);
    await u.sql`insert into year_closings (year) values (2025)`;
    const [vorschlag] = await u.bank.topUpCandidates(rechnung);
    expect(vorschlag).toMatchObject({ id: eigen, earliest: "2025-12-20", suggested: today() });
    await verrechne(u, rechnung, eigen, 30_00, vorschlag!.suggested);
    expect(await u.bank.openAmount(rechnung)).toBe(0);
  });

  it("nimmt den privaten Teil einer Rechnung erst mit der Verrechnung aus dem Aufwand", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2025-12-02", 119_00);
    // 100,00 € netto + 19,00 €, zur Hälfte privat: Aufwand 50,00 €, Vorsteuer 9,50 €, Entnahme 59,50 €
    const rechnung = await beleg("2026-04-01", 100_00, 19_00, { privateShare: 50 });
    await verrechne(u, rechnung, guthaben, 119_00, "2026-04-01");
    expect(summeAusgaben(await u.reports.euerForYear(2025))).toBe(119_00);
    const euer = await u.reports.euerForYear(2026);
    expect([ausgabe(euer, "ausgabe:telefon"), ausgabe(euer, "vorsteuer")]).toEqual([50_00 - 119_00, 9_50]);
    await keineAbweichung(u, 2026, 4);
  });

  it("Kleinunternehmer: Aufwand brutto, einmal", async () => {
    await firma(u, "SKR03", "ist", true);
    const guthaben = await aufladung(u, "2026-03-02", 90_00);
    const rechnung = await beleg("2026-04-01", 25_21, 4_79);
    await verrechne(u, rechnung, guthaben, 30_00, "2026-04-01");
    const euer = await u.reports.euerForYear(2026);
    expect([ausgabe(euer, "ausgabe:telefon"), ausgabe(euer, "vorsteuer")]).toEqual([90_00, 0]);
    await keineAbweichung(u, 2026, 4);
  });

  it("zieht die Vorsteuer einer noch nicht ausgeführten Leistung mit der Verrechnung", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2026-03-02", 119_00);
    // Rechnung im April, Leistung im Juni: abziehbar, sobald Rechnung und Zahlung vorliegen (§ 15 Abs. 1 Satz 1 Nr. 1 Satz 3 UStG)
    const rechnung = await beleg("2026-04-01", 100_00, 19_00, { serviceFrom: "2026-06-01", serviceTo: "2026-06-30" });
    expect((await u.figures.computeVatFigures({ year: 2026, month: 4 })).kz66).toBe(0);
    await verrechne(u, rechnung, guthaben, 119_00, "2026-04-10");
    expect((await u.figures.computeVatFigures({ year: 2026, month: 4 })).kz66).toBe(19_00);
    expect((await u.figures.computeVatFigures({ year: 2026, month: 6 })).kz66).toBe(0);
    await keineAbweichung(u, 2026, 4);
  });

  it("§ 13b: Aufwand einmal, Steuer und Vorsteuer aus der Rechnung", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2025-12-10", 90_00, "software", "Beispiel Cloud Ltd.");
    const rechnung = await beleg("2026-01-15", 30_00, 0, { supplierName: "Beispiel Cloud Ltd.", category: "software", reverseCharge: "eu" });
    await verrechne(u, rechnung, guthaben, 30_00, "2026-01-15");

    expect(await u.bank.openAmount(rechnung)).toBe(0);
    expect(await u.figures.computeVatFigures({ year: 2026, month: 1 })).toMatchObject({ kz46: 30_00, kz47: 5_70, kz67: 5_70, kz66: 0 });
    expect([summeAusgaben(await u.reports.euerForYear(2025)), ausgabe(await u.reports.euerForYear(2026), "ausgabe:software")]).toEqual([90_00, 0]);
    await keineAbweichung(u, 2025, 12);
    await keineAbweichung(u, 2026, 1);
  });

  // Vor der Ausführung verrechnet: Dieselbe Buchung zieht auch die geparkte Steuer nach § 13b um (#2181)
  it.each([
    ["SKR03", "ist", false],
    ["SKR04", "soll", false],
    ["SKR03", "ist", true],
  ] as const)(
    "§ 13b mit späterer Leistung in %s bei %s, Kleinunternehmer %s: Aufwand einmal, auch nach dem Aufheben",
    async (kontenrahmen, versteuerung, ku) => {
      await firma(u, kontenrahmen, versteuerung, ku);
      const guthaben = await aufladung(u, "2026-04-01", 80_00, "telefon", "Beispiel Cloud Ltd.");
      const leistung = { serviceFrom: "2026-06-01", serviceTo: "2026-06-30" };
      const rechnung = await beleg("2026-05-01", 60_00, 0, { supplierName: "Beispiel Cloud Ltd.", category: "software", reverseCharge: "eu", ...leistung });
      const { id } = await verrechne(u, rechnung, guthaben, 60_00, "2026-05-01");

      const euer = await u.reports.euerForYear(2026);
      expect([ausgabe(euer, "ausgabe:telefon"), ausgabe(euer, "ausgabe:software"), summeAusgaben(euer)]).toEqual([20_00, 60_00, 80_00]);
      expect(euer.einnahmen.filter((zeile) => zeile.amount !== 0)).toEqual([]);
      expect(await u.figures.computeVatFigures({ year: 2026, month: 5 })).toMatchObject({ kz46: 60_00, kz47: 11_40, kz67: ku ? 0 : 11_40 });
      await keineAbweichung(u, 2026, 5);

      await u.bank.reverseSettlement(actor, id, "2026-05-02");
      const danach = await u.reports.euerForYear(2026);
      expect([ausgabe(danach, "ausgabe:telefon"), ausgabe(danach, "ausgabe:software"), summeAusgaben(danach)]).toEqual([80_00, 0, 80_00]);
      expect(danach.einnahmen.filter((einnahme) => einnahme.amount !== 0)).toEqual([]);
      await keineAbweichung(u, 2026, 5);
    },
  );

  it("sperrt die Aufladung: zwei Verrechnungen zugleich verbrauchen den Rest nur einmal", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2026-03-02", 40_00);
    const a = await beleg("2026-04-01", 25_21, 4_79);
    const b = await beleg("2026-04-02", 25_21, 4_79);
    const ergebnisse = await Promise.allSettled([verrechne(u, a, guthaben, 30_00, "2026-04-02"), verrechne(u, b, guthaben, 30_00, "2026-04-02")]);
    expect(ergebnisse.filter((e) => e.status === "fulfilled")).toHaveLength(1);
    expect(await u.sql`select sum(amount)::int as n from document_settlements`).toEqual([{ n: -30_00 }]);
  });

  it.each([
    ["19 %", 25_21, 4_79, {}],
    ["§ 13b mit späterer Leistung", 30_00, 0, { reverseCharge: "eu", serviceFrom: "2026-06-01", serviceTo: "2026-06-30" }],
  ] as const)("steht mit Belegnummer und ohne Steuerschlüssel im DATEV-Stapel: %s", async (_, netto, steuer, mehr) => {
    await firma(u);
    const guthaben = await aufladung(u, "2026-03-02", 90_00);
    const rechnung = await beleg("2026-04-01", netto, steuer, mehr);
    await verrechne(u, rechnung, guthaben, 30_00, "2026-04-01");
    const [nummer] = await u.sql<{ n: string }[]>`select invoice_number as n from documents where id = ${rechnung}`;

    const { datevExport } = await import("../auswertungen/datev-export.ts");
    const stapel = parseDatevBuchungsstapel((await datevExport(2026)).bytes);
    const zeile = stapel.bookings.find((z) => z.text.startsWith("Verrechnung Guthaben") && z.contraAccount === "4920");
    expect(zeile).toMatchObject({ account: "1600", side: "S", amount: 30_00, voucherField1: nummer!.n, buKey: "" });
    // Nicht als Aufladung zu lesen: daran erkennt das Archiv deren Zeile (#1356)
    expect(zeile!.text.startsWith("Aufladung Guthaben")).toBe(false);
  });
});
