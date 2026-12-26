import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import {
  actor,
  aufladung,
  ausgabe,
  belegangaben,
  bucheBeleg,
  euerStimmt,
  firma,
  summeAusgaben,
  umgebung,
  umsatz,
  verrechne,
} from "../auswertungen/test-aufladung.ts";
import { type KontierteEingabe, mitKontierung } from "../belege/test-kontierung.ts";

/*
 * Verrechnung mit einer Aufladung (#1908), wenn sich danach etwas ändert: Aufheben und Belegstorno im Folgejahr, umgebuchte
 * Zahlung, spätere Leistung. Maßstab ist das Geld: Es fließt mit der Aufladung ab, die Ausgaben eines Jahres sind genau
 * seine Zahlungen (§ 11 Abs. 2 Satz 1 EStG).
 */
describe.skipIf(!testDatabaseUrl)("Verrechnete Aufladung: Storno, Umbuchen und Auswertungen (Postgres)", () => {
  const u = umgebung();
  /** Gebuchter Beleg über die Bank; `mehr` ersetzt einzelne Angaben */
  const beleg = (tag: string, netto: number, steuer: number, mehr: Partial<KontierteEingabe> = {}) =>
    bucheBeleg(u, mitKontierung({ ...belegangaben(tag, netto, steuer), ...mehr }));
  const ausgaben = async (year: number) => summeAusgaben(await u.reports.euerForYear(year));

  /** Aufladung 90 € und verrechneter Beleg in 2025, aufgehoben und storniert im Januar 2026 */
  async function aufgehobenUndStorniert(betrag: number, mehr: Partial<KontierteEingabe> = {}) {
    const guthaben = await aufladung(u, "2025-11-10", 90_00);
    const rechnung = await beleg("2025-12-15", 25_21, 4_79, mehr);
    const { id } = await verrechne(u, rechnung, guthaben, betrag, "2025-12-15");
    const vorher = await ausgaben(2025);
    await u.sql`insert into year_closings (year) values (2025)`;
    await u.bank.reverseSettlement(actor, id, "2026-01-08", "Falscher Beleg");
    await u.documents.cancelDocument(actor, rechnung, { reason: "Falscher Beleg" }, "2026-01-08");
    return vorher;
  }

  it.each([
    ["SKR03", "ist", 30_00],
    ["SKR04", "soll", 30_00],
    ["SKR03", "soll", 10_01],
  ] as const)("%s, %s: Aufheben und Belegstorno im Folgejahr ändern das abgeschlossene Jahr nicht (%i Cent)", async (kr, versteuerung, betrag) => {
    await firma(u, kr, versteuerung);
    expect(await aufgehobenUndStorniert(betrag)).toBe(90_00);
    expect([await ausgaben(2025), await ausgaben(2026)]).toEqual([90_00, 0]);
    await euerStimmt(u, 2025);
    await euerStimmt(u, 2026);
  });

  // Der private Teil war 2025 keine Ausgabe, mit der Aufhebung ist er 2026 wieder eine
  it.each([30_00, 10_01])("mit privatem Teil bleibt das abgeschlossene Jahr nach dem Belegstorno ebenso gleich (%i Cent)", async (betrag) => {
    await firma(u);
    const vorher = await aufgehobenUndStorniert(betrag, { privateShare: 40 });
    expect([await ausgaben(2025), await ausgaben(2026)]).toEqual([vorher, 90_00 - vorher]);
    await euerStimmt(u, 2025);
    await euerStimmt(u, 2026);
  });

  it.each([
    ["SKR03", "ist"],
    ["SKR04", "soll"],
  ] as const)("%s, %s: auch nach der Verrechnung mit einer Gutschrift bleibt das abgeschlossene Jahr gleich", async (kr, versteuerung) => {
    await firma(u, kr, versteuerung);
    const rechnung = await beleg("2025-12-01", 25_21, 4_79);
    const gutschrift = await beleg("2025-12-10", -25_21, -4_79, { category: "software" });
    const { ids } = await u.bank.settleDocuments(actor, {
      documentId: rechnung,
      counterDocumentId: gutschrift,
      amount: 30_00,
      date: "2025-12-15",
      note: "Gutschrift",
    });
    const jahr = async (year: number) => {
      const euer = await u.reports.euerForYear(year);
      return [ausgabe(euer, "ausgabe:telefon"), ausgabe(euer, "ausgabe:software"), summeAusgaben(euer)];
    };
    expect(await jahr(2025)).toEqual([25_21, -25_21, 0]);
    await u.sql`insert into year_closings (year) values (2025)`;

    await u.bank.reverseSettlement(actor, ids[0]!, "2026-01-08", "Falscher Beleg");
    await u.documents.cancelDocument(actor, rechnung, { reason: "Falscher Beleg" }, "2026-01-08");

    expect([await jahr(2025), await jahr(2026)]).toEqual([
      [25_21, -25_21, 0],
      [-25_21, 25_21, 0],
    ]);
    await euerStimmt(u, 2025);
    await euerStimmt(u, 2026);
  });

  it("stornierte Belege und Entwürfe verbrauchen kein Guthaben", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2026-03-02", 90_00);
    const storniert = await beleg("2026-04-01", 25_21, 4_79);
    await u.documents.cancelDocument(actor, storniert, { reason: "Doppelt erfasst" }, "2026-04-02");
    const { id: entwurf } = await u.documents.uploadDocument(actor, { bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9, 250, 250]), filename: "entwurf.jpg" });

    expect([await u.bank.topUpCandidates(storniert), await u.bank.topUpCandidates(entwurf)]).toEqual([[], []]);
    await expect(verrechne(u, storniert, guthaben, 30_00, "2026-04-02")).rejects.toThrow(/storniert/);
    await expect(verrechne(u, entwurf, guthaben, 10_00, "2026-04-02")).rejects.toThrow(/nicht gebucht/);
  });

  it("nach dem Umbuchen einer Zahlung zählt der Tag, an dem sie Aufladung wurde", async () => {
    await firma(u);
    const transactionId = await umsatz(u, "2026-03-02", -90_00, "Guthaben aufladen");
    const kategorie = { kategorie: "telefon", steuersatz: 0 } as const;
    await u.bank.allocate(actor, { kind: "kategorie", transactionId, amount: -90_00, kategorie });
    const [falsch] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId}`;
    await u.bank.reverseAllocation(actor, falsch!.id, "2026-05-04");
    await u.bank.allocate(actor, { kind: "aufladung", transactionId, amount: -90_00, kategorie });
    const rechnung = await beleg("2026-04-01", 25_21, 4_79);

    const [kandidat] = await u.bank.topUpCandidates(rechnung);
    expect(kandidat).toMatchObject({ earliest: "2026-05-04", rest: 90_00 });
    await expect(verrechne(u, rechnung, kandidat!.id, 30_00, "2026-05-03")).rejects.toThrow(/vor dem/);
    await verrechne(u, rechnung, kandidat!.id, 30_00, "2026-05-04");
    expect(await ausgaben(2026)).toBe(90_00);
    await euerStimmt(u, 2026);
  });

  it("Leistung noch nicht ausgeführt: Vorsteuer mit der Verrechnung, zurück mit dem Aufheben, sonst zur Leistung", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2026-03-02", 119_00);
    const rechnung = await beleg("2026-04-01", 100_00, 19_00, { serviceFrom: "2026-06-01", serviceTo: "2026-06-30" });
    const { id } = await verrechne(u, rechnung, guthaben, 59_50, "2026-04-10");
    const kz66 = async (month: number) => (await u.figures.computeVatFigures({ year: 2026, month })).kz66;
    expect([await kz66(4), await kz66(5), await kz66(6)]).toEqual([9_50, 0, 9_50]);

    await u.bank.reverseSettlement(actor, id, "2026-05-04");
    expect([await kz66(4), await kz66(5), await kz66(6)]).toEqual([9_50, -9_50, 19_00]);
    await euerStimmt(u, 2026);
  });

  it("Kostenstellen: Die Zeile an der Kategorie der Aufladung führt zur Buchung, die am Beleg zum Beleg", async () => {
    await firma(u);
    const guthaben = await aufladung(u, "2026-03-02", 90_00);
    const rechnung = await beleg("2026-04-01", 25_21, 4_79);
    await verrechne(u, rechnung, guthaben, 30_00, "2026-04-01");
    const [buchung] = await u.sql<{ id: string }[]>`select id from journal_entries where source_type = 'verrechnung'`;

    const [{ kostenstellenEuer }, { db }] = await Promise.all([import("../auswertungen/kostenstellen-euer.ts"), import("../../db/index.ts")]);
    const zeilen = await kostenstellenEuer("2026-04-01", "2026-04-30", db);
    expect(zeilen.filter((z) => z.betrag < 0).map((z) => [z.betrag, z.buchungId, z.belegId])).toEqual([[-30_00, buchung!.id, null]]);
    expect(new Set(zeilen.filter((z) => z.betrag > 0).map((z) => z.belegId))).toEqual(new Set([rechnung]));
  });
});
