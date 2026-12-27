import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung } from "./test-korrektur-ausbuchung.ts";
import { neuerSatz } from "./test-neuer-satz.ts";
import { LEISTUNG, zweiSaetze } from "./test-zwei-saetze.ts";

/*
 * Korrektur und Ausbuchung zu einer Rechnung (#3907), wenn danach Ausbuchung oder Verrechnung aufgehoben oder die Rechnung
 * storniert wird: Die EÜR nennt am Ende weiter, was die Voranmeldung meldet.
 */
describe.skipIf(!testDatabaseUrl)("EÜR nach aufgehobener Ausbuchung oder Verrechnung (Postgres, #3907)", () => {
  const u = umgebung();
  const { beleg, rechnung, korrektur, ausbuchen, hebeAusbuchungAuf, verrechne, zahle, gemeldet, einnahmen } = zweiSaetze(u);
  const VERSTEUERUNG = ["soll", "ist"] as const;

  it.each(VERSTEUERUNG)("%s: Ausbuchung aufgehoben und der Rest bezahlt, dann Verrechnung aufgehoben und neu gebucht", async (versteuerung) => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung });
    const id = await rechnung();
    await zahle(id, 59_500, "2026-09-05");
    const korrekturId = await korrektur(id);
    await ausbuchen("forderungsausfall", id, 59_500, "2026-10-05");
    const verrechnung = await verrechne(id, korrekturId, 10_700, "2026-10-06");
    await hebeAusbuchungAuf("2026-10-07");
    await zahle(id, 59_500, "2026-10-20");
    expect(await einnahmen()).toEqual(await gemeldet());
    await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-11-02", "falsches Datum");
    await verrechne(id, korrekturId, 10_700, "2026-11-03");
    expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 100_000, vereinnahmteUst: 19_000 });
    expect(await gemeldet()).toEqual({ einnahmenSteuerpflichtig: 100_000, vereinnahmteUst: 19_000 });
  });

  it.each(VERSTEUERUNG)("%s: Ausbuchung nach der Zahlung aufgehoben, die Korrektur teils verrechnet, teils erstattet", async (versteuerung) => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung });
    const id = await rechnung();
    const korrekturId = await korrektur(id);
    await ausbuchen("forderungsausfall", id, 5_000, "2026-10-05");
    await zahle(id, 124_700, "2026-10-06");
    await hebeAusbuchungAuf("2026-10-07");
    await verrechne(id, korrekturId, 5_000, "2026-10-08");
    await zahle(korrekturId, -5_700, "2026-10-09");
    if (versteuerung === "soll") expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 100_000, vereinnahmteUst: 19_000 });
    expect(await einnahmen()).toEqual(await gemeldet());
  });

  // Die Berichtigung bei Soll entsteht 2026 und darf mit der Aufhebung nicht in das Jahr der ersten Zahlung rutschen
  it.each(VERSTEUERUNG)("%s: Zuordnung aus dem Vorjahr zum Tag der Zahlung aufgehoben: im Vorjahr keine Einnahmen", async (versteuerung) => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung });
    const id = await rechnung(undefined, "2025-11-01");
    const umsatz = await zahle(id, 115_000, "2025-12-12");
    const korrekturId = await korrektur(id, "2026-01-05");
    await verrechne(id, korrekturId, 10_700, "2026-01-10");
    await ausbuchen("skonto", id, 4_000, "2026-01-15");
    const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${umsatz} and reverses_id is null`;
    await u.bank.reverseAllocation(actor, zuordnung!.id, "2025-12-12");
    expect([await einnahmen(2025), await einnahmen(2026)]).toEqual([{}, {}]);
  });

  it.each(VERSTEUERUNG)("%s: 2026 bezahlt, Skonto danach zum Vorjahr gebucht: im Vorjahr keine Einnahmen", async (versteuerung) => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung });
    const id = await rechnung(undefined, "2025-11-01");
    const korrekturId = await korrektur(id, "2025-11-10");
    await zahle(id, 115_000, "2026-01-05");
    await verrechne(id, korrekturId, 10_700, "2026-01-10");
    await ausbuchen("skonto", id, 4_000, "2025-12-15");
    expect(await einnahmen(2025)).toEqual({});
    expect(await einnahmen(2026)).toMatchObject(versteuerung === "soll" ? { einnahmenSteuerpflichtig: 96_639, vereinnahmteUst: 18_361 } : {});
  });

  // Bis zur Aufhebung im Januar gibt es nach Datum beide Verrechnungen, zusammen mehr als die Korrektur
  it.each(VERSTEUERUNG)("%s: Verrechnung im neuen Jahr aufgehoben und mit früherem Datum neu gebucht: das alte Jahr stimmt", async (versteuerung) => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung });
    const id = await rechnung(undefined, "2025-11-01");
    await zahle(id, 115_000, "2025-11-20");
    const korrekturId = await korrektur(id, "2025-11-25");
    const verrechnung = await verrechne(id, korrekturId, 10_700, "2025-12-20");
    await ausbuchen("skonto", id, 4_000, "2025-12-21");
    const vorher = await einnahmen(2025);
    if (versteuerung === "soll") expect(vorher).toEqual({ einnahmenSteuerpflichtig: 96_639, vereinnahmteUst: 18_361 });
    await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-01-15", "falsches Datum");
    await verrechne(id, korrekturId, 10_700, "2025-12-05");
    expect([await einnahmen(2025), await einnahmen(2026)]).toEqual([vorher, {}]);
  });

  it("soll: Verrechnung nach dem Skonto im neuen Jahr aufgehoben: die Berichtigung fällt 2026 weg", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const id = await rechnung(undefined, "2025-11-01");
    await zahle(id, 115_000, "2025-11-20");
    const verrechnung = await verrechne(id, await korrektur(id, "2025-11-25"), 10_700, "2025-12-20");
    await ausbuchen("skonto", id, 4_000, "2025-12-21");
    await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-01-15", "doch erstattet");
    expect([await einnahmen(2025), await einnahmen(2026)]).toEqual([
      { einnahmenSteuerpflichtig: 96_639, vereinnahmteUst: 18_361 },
      { einnahmenSteuerpflichtig: 894, vereinnahmteUst: -894 },
    ]);
  });

  // Verrechnet und erstattet ist die ganze Korrektur, das Skonto mindert nur die 1.190,00 € zu 19 % (#4136): 190,00 € − 6,39 €
  // Umsatzsteuer, vor und nach dem neuen Datum
  it.each(["SKR03", "SKR04"] as const)("%s/soll: teils verrechnet, teils erstattet, Verrechnung mit früherem Datum neu gebucht", async (kontenrahmen) => {
    await firma(u, { kontenrahmen, versteuerung: "soll" });
    const id = await rechnung(undefined, "2025-11-01");
    const korrekturId = await korrektur(id, "2025-11-10");
    await zahle(id, 120_700, "2025-11-20");
    const verrechnung = await verrechne(id, korrekturId, 5_000, "2025-12-20");
    await zahle(korrekturId, -5_700, "2025-12-20");
    await ausbuchen("skonto", id, 4_000, "2025-12-21");
    const vorher = await einnahmen(2025);
    expect(vorher).toEqual({ einnahmenSteuerpflichtig: 96_639, vereinnahmteUst: 18_361 });
    await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-01-15", "falsches Datum");
    await verrechne(id, korrekturId, 5_000, "2025-12-05");
    expect([await einnahmen(2025), await einnahmen(2026)]).toEqual([vorher, {}]);
  });

  // Erst das Skonto von 2026 löst eine Berichtigung aus, nicht die Erstattung, auch wenn sie danach und mit Datum 2025 zugeordnet ist
  it("soll: Erstattung der Korrektur nachträglich mit Datum vor dem Skonto zugeordnet: 2025 zählt nur sie selbst", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll" });
    const id = await rechnung(undefined, "2025-11-01");
    await zahle(id, 110_000, "2025-11-20");
    const rest = await zahle(id, 14_700, "2025-11-21");
    const korrekturId = await korrektur(id, "2025-11-25");
    await verrechne(id, korrekturId, 5_000, "2025-12-05");
    const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${rest} and reverses_id is null`;
    await u.bank.reverseAllocation(actor, zuordnung!.id, "2026-01-10");
    await ausbuchen("skonto", id, 4_000, "2026-01-15");
    const vorher = await einnahmen(2025);
    await zahle(korrekturId, -5_700, "2025-12-12");
    expect(await einnahmen(2025)).toEqual({
      einnahmenSteuerpflichtig: vorher.einnahmenSteuerpflichtig! - 5_327,
      vereinnahmteUst: vorher.vereinnahmteUst! - 373,
    });
  });

  // Mit 50,00 € bleibt nach der Korrektur ein Rest zu 7 %, und die Ausbuchung trägt beide Sätze
  it.each([10_000, 5_000])("Soll: Ausbuchung aufgehoben, Rechnung mit Korrektur über %i Cent storniert und erstattet: keine Einnahmen", async (netto) => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const id = await rechnung();
    await korrektur(id, "2026-09-10", netto);
    await ausbuchen("forderungsausfall", id, 59_500, "2026-10-05");
    await zahle(id, 70_200, "2026-10-06");
    await hebeAusbuchungAuf("2026-10-07");
    const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-10");
    await zahle(storno.id, -30_000, "2026-10-12");
    await zahle(storno.id, -40_200, "2026-10-13");
    expect(await einnahmen()).toEqual({});
  });

  it.each(VERSTEUERUNG)("%s mit Leistungsdatum: Nach Storno und voller Erstattung ist auch jedes Konto leer", async (versteuerung) => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung });
    const positionen = [60_000, 40_000].map((netto) => ({ netto, satz: 1900 as const }));
    const id = await beleg(positionen, "2026-09-01", undefined, LEISTUNG);
    await zahle(id, 20_000, "2026-09-05");
    const korrekturId = await beleg([{ netto: -40_000, satz: 1900 }], "2026-09-10", id, LEISTUNG);
    const verrechnung = await verrechne(id, korrekturId, 47_600, "2026-09-15");
    await ausbuchen("skonto", id, 2_142, "2026-10-05");
    await zahle(id, 40_000, "2026-10-06");
    await hebeAusbuchungAuf("2026-10-10");
    await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-10-11", "doch erstattet");
    const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-12");
    await zahle(storno.id, -60_000, "2026-10-13");
    expect(await einnahmen()).toEqual({});

    const { euerAusJournal } = await import("./euer-journal.ts");
    const { db } = await import("../../db/index.ts");
    const jeKonto = new Map<string, number>();
    const zaehle = (_: unknown, { konten = [] }: { konten?: { konto: string; betrag: number }[] }) => {
      for (const { konto, betrag } of konten) jeKonto.set(konto, (jeKonto.get(konto) ?? 0) + betrag);
    };
    await euerAusJournal(2026, db, false, zaehle, true);
    expect([...jeKonto.keys()].sort()).toEqual(["1776", "8400"]);
    // Vor der Ausbuchung steht jede Steuerzeile für sich, dabei bleibt durch Rundung höchstens ein Cent
    for (const betrag of jeKonto.values()) expect(Math.abs(betrag)).toBeLessThanOrEqual(1);
  });

  // Ohne Korrektur teilt die Erstattung sich nach dem Storno auf. Nach den Zahlungen wären es 47,12 € / 8,44 €
  it.each(VERSTEUERUNG)("%s: Ohne Korrektur ändert ein aufgehobenes Skonto die Erstattung auf ein Storno nicht", async (versteuerung) => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung });
    const id = await rechnung();
    await ausbuchen("skonto", id, 5_000, "2026-09-03");
    await zahle(id, 12_345, "2026-09-05");
    await hebeAusbuchungAuf("2026-09-07");
    const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-10");
    await zahle(storno.id, -6_789, "2026-10-12");
    expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 4_711, vereinnahmteUst: 845 });
  });

  it("Soll: Wird eine Zahlung nach dem Storno im neuen Jahr aufgehoben, bleibt das Jahr der Erstattung, wie es war", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const id = await rechnung(undefined, "2025-09-01");
    await zahle(id, 20_000, "2025-09-05");
    await korrektur(id, "2025-09-10", 5_000);
    await ausbuchen("forderungsausfall", id, 59_500, "2025-10-05");
    await zahle(id, 50_200, "2025-10-06");
    await hebeAusbuchungAuf("2025-10-08");
    const storno = await u.invoices.cancelInvoice(actor, id, "2025-10-10");
    await zahle(storno.id, -10_000, "2025-10-12");
    const vorher = await einnahmen(2025);
    const [zahlung] = await u.sql<{ id: string }[]>`select id from allocations where amount = 50200`;
    await u.bank.reverseAllocation(actor, zahlung!.id, "2026-02-01");
    expect(await einnahmen(2025)).toEqual(vorher);
  });

  describe("Korrektur mit neuem Steuersatz (1.309,00 € zu 19 %, 100,00 € davon berichtigt auf 7 %)", () => {
    const neu = neuerSatz(u);

    it.each(VERSTEUERUNG.flatMap((versteuerung) => (["SKR03", "SKR04"] as const).map((kontenrahmen) => ({ versteuerung, kontenrahmen }))))(
      "$kontenrahmen/$versteuerung: Skonto vor und nach der aufgehobenen Verrechnung",
      async ({ versteuerung, kontenrahmen }) => {
        await firma(u, { kontenrahmen, versteuerung });
        const id = await neu.rechnung();
        const korrekturId = await neu.korrektur(id);
        const verrechnung = await verrechne(id, korrekturId, 1_200);
        await zahle(id, 50_000, "2026-09-16");
        await ausbuchen("skonto", id, 5_000, "2026-09-17");
        await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-09-18", "wird erstattet");
        await zahle(korrekturId, -1_200, "2026-09-19");
        await ausbuchen("skonto", id, 10_000, "2026-09-20");
        await zahle(id, 65_900, "2026-10-06");
        expect(await gemeldet()).toEqual({ einnahmenSteuerpflichtig: 97_395, vereinnahmteUst: 17_305 });
        expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 97_395, vereinnahmteUst: 17_305 });
      },
    );
  });
});
