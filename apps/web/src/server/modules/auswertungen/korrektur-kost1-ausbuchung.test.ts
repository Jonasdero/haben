import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { tamper } from "./test-anhaengbar.ts";
import { FAELLE, type Fall, kost1Korrektur, minus, NACHGETRAGEN, OHNE, PV, SIEBEN } from "./test-kost1-korrektur.ts";
import { actor, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

/*
 * Skonto, Forderungsausfall, Bareinnahme und Aufheben, wenn eine Korrektur die Position einer Kostenstelle zurücknimmt (#3909):
 * Umsatzsteuer und „Umsatzsteuer nicht fällig“ je KOST1, auf den Cent.
 */

describe.skipIf(!testDatabaseUrl)("Korrektur einer Kostenstelle: Ausbuchung, Kasse und Aufheben (Postgres, #3909)", () => {
  const u = umgebung();
  const { firma, rechnung, korrektur, verrechne, zahle, steuer, kennzahlen, genannt, steuerkonten } = kost1Korrektur(u);

  /** Nur auf `main` zwischen #2826 und #3380 (Dezember 2026) trugen Erlöse eine KOST1 und Umsatzsteuerzeilen noch keine: nimmt sie den schon gebuchten */
  const ohneKost1AnSteuer = () => u.sql.begin((tx) => tamper(tx, () => tx`update journal_lines set kost1 = null where account in ${tx(steuerkonten())}`));
  const NICHTS = { faellig: {}, nichtFaellig: {} };

  const skonto = (invoiceId: string, amount: number, date: string) => u.bank.writeOff(actor, { kind: "skonto", invoiceId, amount, date });
  const ausfall = (invoiceId: string, date: string) => u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId, date });

  /** Rechnung und Korrektur stornieren und beide Stornos erstatten, das der Rechnung zuerst oder zuletzt */
  async function stornieren(id: string, rechnungZuerst: boolean) {
    await u.invoices.cancelInvoice(actor, id, "2026-10-10");
    const stornos = await u.sql<{ id: string; bezahlt: number }[]>`
      select s.id, sum(a.amount)::int as bezahlt from invoices s join allocations a on a.invoice_id = s.corrects_id
      where s.kind = 'storno' group by s.id order by s.corrects_id = ${id} desc`;
    const [erstes, zweites] = rechnungZuerst ? stornos : stornos.toReversed();
    await zahle(erstes!.id, -erstes!.bezahlt, "2026-10-12");
    await zahle(zweites!.id, -zweites!.bezahlt, "2026-10-13");
  }

  /** Rechnung, Teilzahlung von 595,00 € und verrechnete Korrektur; offen bleiben 595,00 € */
  async function angezahlt(fall: Fall) {
    await firma(fall);
    const id = await rechnung();
    await zahle(id, 59_500, "2026-09-05");
    const verrechnung = await verrechne(id, await korrektur(id), 11_900);
    return { id, verrechnung };
  }

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Skonto nach der Verrechnung mindert nur, was bleibt",
    async (fall) => {
      const { id } = await angezahlt(fall);
      // 7,02 € sind 5,90 € und 1,12 € Umsatzsteuer
      await skonto(id, 702, "2026-10-05");
      await zahle(id, 58_798, "2026-10-06");
      expect(await steuer()).toEqual({ faellig: { PV: 18_888 }, nichtFaellig: {} });
      expect(await kennzahlen()).toEqual({ PV: [99_410, 18_888], LEHRE: [0, 0], zusammen: [99_410, 18_888] });
      expect(await genannt()).toEqual([]);
    },
    60_000,
  );

  // Das Skonto minderte noch beide Positionen, „LEHRE“ um 1,73 €; dort nimmt die Korrektur die vollen 19,00 € zurück. Das
  // Entgelt eines Skontos teilt der Bericht nach dessen Steuer (bemessungNachSteuerteilen), daher 9,11 € statt 9,09 €
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Skonto vor der Korrektur, danach der Rest bezahlt",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await skonto(id, 11_900, "2026-09-05");
      await verrechne(id, await korrektur(id), 11_900);
      await zahle(id, 107_100, "2026-10-05");
      expect(await steuer()).toEqual({ faellig: { PV: 17_273, LEHRE: -173 }, nichtFaellig: {} });
      expect(await kennzahlen()).toEqual({ PV: [90_911, 17_273], LEHRE: [-911, -173], zusammen: [90_000, 17_100] });
    },
    60_000,
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Skonto vor der Korrektur, danach fällt der Rest aus",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await skonto(id, 11_900, "2026-09-05");
      await verrechne(id, await korrektur(id), 11_900);
      await ausfall(id, "2026-11-05");
      expect(await steuer()).toEqual(NICHTS);
    },
    60_000,
  );

  // 59,00 € Skonto sind 9,42 € Umsatzsteuer, 8,56 € bei „PV“ und 0,86 € bei „LEHRE“; der Rest folgt der Korrektur
  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR04"))(
    "$versteuerung, Leistung $leistung: Skonto vor der Korrektur, diese teils verrechnet und teils erstattet",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await skonto(id, 5_900, "2026-09-04");
      await zahle(id, 119_100, "2026-09-05");
      const korrekturId = await korrektur(id);
      await verrechne(id, korrekturId, 5_900);
      await zahle(korrekturId, -6_000, "2026-10-05");
      expect(await steuer()).toEqual({ faellig: { PV: 18_144, LEHRE: -86 }, nichtFaellig: {} });
    },
    60_000,
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Skonto nach einer erstatteten Korrektur mindert nur, was bleibt",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 59_500, "2026-09-05");
      await zahle(await korrektur(id), -11_900, "2026-09-20");
      await skonto(id, 11_900, "2026-10-05");
      await zahle(id, 59_500, "2026-10-06");
      expect(await steuer()).toEqual({ faellig: { PV: 17_100 }, nichtFaellig: {} });
    },
    60_000,
  );

  // Die offene Korrektur nimmt 7 % und „LEHRE“ ganz zurück (#3906): 23,80 € Skonto sind 20,00 € und 3,80 € Umsatzsteuer bei „PV“
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Skonto nach Teilzahlung bei offener Korrektur eines ganzen Steuersatzes",
    async (fall) => {
      await firma(fall);
      const sieben = { netto: 10_000, satz: 700 as const, kost1: "LEHRE" as const };
      const id = await rechnung([PV, sieben]);
      await zahle(id, 59_500, "2026-09-05");
      const korrekturId = await korrektur(id, [minus(sieben)]);
      await skonto(id, 2_380, "2026-10-01");
      await verrechne(id, korrekturId, 10_700);
      await zahle(id, 57_120, "2026-10-05");
      expect(await steuer()).toEqual({ faellig: { PV: 18_620 }, nichtFaellig: {} });
      expect(await kennzahlen()).toEqual({ PV: [98_000, 18_620], LEHRE: [0, 0], zusammen: [98_000, 18_620] });
      expect(await genannt()).toEqual([]);
    },
    60_000,
  );

  // Die offene Korrektur hängt 100,00 € zu 19 % auf „LEHRE“ um und nimmt 50,00 € zu 7 % zurück. 27,25 € Skonto sind 2 % vom Rest:
  // zu 19 % 3,80 € Umsatzsteuer bei „PV“ und 0,38 € bei „LEHRE“, zu 7 % 0,07 € bei „PV“
  it.each(FAELLE.flatMap((fall) => [0, 59_500].map((angezahlt) => ({ ...fall, angezahlt }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung, angezahlt $angezahlt: Skonto, während die umhängende Korrektur offen ist (#3963)",
    async ({ angezahlt, ...fall }) => {
      await firma(fall);
      const id = await rechnung([PV, OHNE, SIEBEN]);
      if (angezahlt) await zahle(id, angezahlt, "2026-09-05");
      const korrekturId = await korrektur(id, NACHGETRAGEN);
      await skonto(id, 2_725, "2026-09-12");
      await verrechne(id, korrekturId, 5_350);
      await zahle(id, 133_525 - angezahlt, "2026-10-05");
      expect(await steuer()).toEqual({ faellig: { PV: 18_963, LEHRE: 1_862 }, nichtFaellig: {} });
      expect(await kennzahlen()).toEqual({ PV: [102_900, 18_963], LEHRE: [9_800, 1_862], zusammen: [112_700, 20_825] });
      expect(await genannt()).toEqual([]);
    },
    60_000,
  );

  // Nur die Kostenstelle: Wie viel des Skontos der zurückgenommene Satz trägt, entscheiden die Steueranteile (invoiceTaxSharesWithRecorded)
  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR03" && f.leistung === null))(
    "$versteuerung: Skonto nach einer Korrektur, die einen ganzen Steuersatz zurücknimmt, bleibt bei der Kostenstelle",
    async (fall) => {
      await firma(fall);
      const sieben = { netto: 10_000, satz: 700 as const, kost1: "PV" as const };
      const id = await rechnung([PV, sieben]);
      await zahle(id, 59_500, "2026-09-05");
      await zahle(await korrektur(id, [minus(sieben)]), -10_700, "2026-09-20");
      await skonto(id, 11_900, "2026-10-05");
      const { faellig, nichtFaellig } = await steuer();
      expect({ ...faellig, ...nichtFaellig }).not.toHaveProperty("ohne");
    },
    60_000,
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Forderungsausfall des Rests nach einer Teilzahlung",
    async (fall) => {
      const { id } = await angezahlt(fall);
      await ausfall(id, "2026-11-05");
      // Bei Ist meldet eine Ausbuchung keine Umsatzsteuer: Die Zahlung vor der Korrektur bleibt, wie sie gebucht ist
      const faellig = fall.versteuerung === "ist" ? { PV: 8_636, LEHRE: 864 } : { PV: 9_500 };
      expect(await steuer()).toEqual({ faellig, nichtFaellig: {} });
    },
    60_000,
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Forderungsausfall, während die Korrektur noch offen ist",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      const korrekturId = await korrektur(id);
      await ausfall(id, "2026-10-05");
      expect(await steuer()).toEqual(NICHTS);
      await verrechne(id, korrekturId, 11_900);
      expect(await steuer()).toEqual(NICHTS);
    },
    60_000,
  );

  // Zwei Skonti, zwei Korrekturen und zwei Zahlungen, jede für sich gerundet: Je Satz bleibt ein Cent, je KOST1 nicht mehr
  it("ist, ohne Leistungsdatum: ein Cent aus Rundung hält nicht den ganzen Rest je KOST1 fest", async () => {
    await firma({ kontenrahmen: "SKR03", versteuerung: "ist", leistung: null });
    const pv = { netto: 21_853, satz: 700 as const, kost1: "PV" as const };
    const lehre = { netto: 91_667, satz: 700 as const, kost1: "LEHRE" as const };
    const id = await rechnung([pv, lehre]);
    const korrekturen = [await korrektur(id, [minus(lehre)]), await korrektur(id, [{ ...pv, netto: -9_321 }])];
    await skonto(id, 704, "2026-10-03");
    await skonto(id, 1_225, "2026-10-04");
    await zahle(id, 21_025, "2026-10-05");
    await zahle(id, 7_639, "2026-10-06");
    await verrechne(id, korrekturen[0]!, 90_873);
    await zahle(korrekturen[0]!, -7_210, "2026-11-20");
    await zahle(korrekturen[1]!, -9_973, "2026-11-20");
    const reste = Object.values((await steuer()).nichtFaellig);
    expect(Math.max(0, ...reste.map(Math.abs))).toBeLessThanOrEqual(1);
  }, 60_000);

  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR03"))(
    "$versteuerung, Leistung $leistung: aufgehobenes Skonto und aufgehobene Zahlung hinterlassen nichts",
    async (fall) => {
      const { id } = await angezahlt(fall);
      await skonto(id, 702, "2026-10-05");
      const [zeile] = await u.sql<{ id: string }[]>`select id from write_offs where invoice_id = ${id}`;
      await u.bank.reverseWriteOff(actor, zeile!.id, "2026-10-06");
      const umsatz = await zahle(id, 30_000, "2026-10-07");
      const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${umsatz}`;
      await u.bank.reverseAllocation(actor, zuordnung!.id, "2026-10-08");
      await zahle(id, 59_500, "2026-10-09");
      expect(await steuer()).toEqual({ faellig: { PV: 19_000 }, nichtFaellig: {} });
      expect(await genannt()).toEqual([]);
    },
    60_000,
  );

  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR04"))(
    "$versteuerung, Leistung $leistung: Bankabgleich mit abgezogener Korrektur und Skonto, dann aufgehoben",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      const korrekturId = await korrektur(id);
      const transactionId = await umsatz(u, 107_100, "2026-10-05");
      const { allocateWithRest } = await import("../bank/allocation-rest.ts");
      await allocateWithRest(actor, {
        transactionId,
        offen: 107_100,
        target: { kind: "invoice", invoiceId: id },
        rest: "skonto",
        korrekturen: [korrekturId],
      });
      expect(await steuer()).toEqual({ faellig: { PV: 17_100 }, nichtFaellig: {} });
      const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId} limit 1`;
      await u.bank.reverseAllocation(actor, zuordnung!.id, "2026-10-08");
      await verrechne(id, korrekturId, 11_900);
      await zahle(id, 119_000, "2026-10-10");
      expect(await steuer()).toEqual({ faellig: { PV: 19_000 }, nichtFaellig: {} });
    },
    60_000,
  );

  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR04"))(
    "$versteuerung, Leistung $leistung: Bareinnahmen vor und nach der Verrechnung",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      const bar = (amount: number, date: string) => u.bank.createCashInvoiceEntry(actor, { invoiceId: id, date, amount }, "2026-12-31");
      await bar(59_500, "2026-09-05");
      await verrechne(id, await korrektur(id), 11_900);
      const zeile = await bar(20_000, "2026-10-05");
      await u.bank.reverseCashEntry(actor, zeile.id, "2026-10-06");
      await bar(59_500, "2026-10-07");
      expect(await steuer()).toEqual({ faellig: { PV: 19_000 }, nichtFaellig: {} });
      expect(await kennzahlen()).toEqual({ PV: [100_000, 19_000], LEHRE: [0, 0], zusammen: [100_000, 19_000] });
    },
    60_000,
  );

  // Alle Positionen haben denselben Satz; der Mix der Rechnung ändert sich durch die Korrektur nur je KOST1
  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR03"))(
    "$versteuerung, Leistung $leistung: Storno und Erstattung nach der Verrechnung",
    async (fall) => {
      const { id, verrechnung } = await angezahlt(fall);
      await zahle(id, 59_500, "2026-10-05");
      await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-10-10", "Auftrag geplatzt");
      const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-10");
      await zahle(storno.id, -119_000, "2026-10-12");
      expect(await steuer()).toEqual(NICHTS);
    },
    60_000,
  );

  // Die Zahlung nach dem Skonto gleicht aus, dass es nur „PV“ gemindert hat; ohne das Skonto muss auch das wieder weg
  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR03"))(
    "$versteuerung, Leistung $leistung: Skonto bei offener Korrektur aufgehoben, dann Storno und Erstattung",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await korrektur(id);
      await skonto(id, 11_900, "2026-10-05");
      await zahle(id, 59_500, "2026-10-06");
      const [zeile] = await u.sql<{ id: string }[]>`select id from write_offs where invoice_id = ${id}`;
      await u.bank.reverseWriteOff(actor, zeile!.id, "2026-10-07");
      const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-10");
      await zahle(storno.id, -59_500, "2026-10-12");
      expect(await steuer()).toEqual(NICHTS);
    },
    60_000,
  );

  // Die Erstattung der Korrektur gleicht beide Kostenstellen aus; die Erstattung auf das Storno nimmt auch das zurück
  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR03").flatMap((fall) => [true, false].map((rechnungZuerst) => ({ ...fall, rechnungZuerst }))))(
    "$versteuerung, Leistung $leistung, Rechnung zuerst $rechnungZuerst: Storno einer Rechnung, deren Korrektur erstattet ist",
    async ({ rechnungZuerst, ...fall }) => {
      await firma(fall);
      const mitSkonto = await rechnung();
      const offen = await korrektur(mitSkonto);
      await skonto(mitSkonto, 11_900, "2026-10-01");
      await zahle(mitSkonto, 59_500, "2026-10-02");
      const [zeile] = await u.sql<{ id: string }[]>`select id from write_offs where invoice_id = ${mitSkonto}`;
      await u.bank.reverseWriteOff(actor, zeile!.id, "2026-10-03");
      await zahle(offen, -11_900, "2026-10-04");
      await stornieren(mitSkonto, rechnungZuerst);
      expect(await steuer()).toEqual(NICHTS);
    },
    60_000,
  );

  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR03").flatMap((fall) => [true, false].map((rechnungZuerst) => ({ ...fall, rechnungZuerst }))))(
    "$versteuerung, Leistung $leistung, Rechnung zuerst $rechnungZuerst: Storno nach teils verrechneter, teils erstatteter Korrektur",
    async ({ rechnungZuerst, ...fall }) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 125_000, "2026-09-05");
      const korrekturId = await korrektur(id);
      const verrechnung = await verrechne(id, korrekturId, 5_900);
      await zahle(korrekturId, -6_000, "2026-10-04");
      await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-10-05", "Auftrag geplatzt");
      await stornieren(id, rechnungZuerst);
      expect(await steuer()).toEqual(NICHTS);
    },
    60_000,
  );

  it("ist, ohne Leistungsdatum: Storno räumt auch, was die Erstattung der Korrektur ohne KOST1 gebucht hat", async () => {
    await firma({ kontenrahmen: "SKR04", versteuerung: "ist", leistung: null });
    const id = await rechnung();
    const korrekturId = await korrektur(id);
    await zahle(korrekturId, -5_000, "2026-09-12");
    await ohneKost1AnSteuer();
    const verrechnung = await verrechne(id, korrekturId, 6_900);
    await zahle(id, 124_000, "2026-10-01");
    await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-10-05", "Auftrag geplatzt");
    await stornieren(id, false);
    expect((await steuer()).faellig).toEqual({});
  }, 60_000);

  // Die erste Zahlung bleibt stehen, wie sie ohne KOST1 gebucht ist; der Ausfall gehört ganz „PV“
  it.each([null, "2026-09-01"])(
    "ist, Leistung %s: Umsatzsteuer der ersten Zahlung ohne KOST1, danach fällt der Rest aus",
    async (leistung) => {
      await firma({ kontenrahmen: "SKR04", versteuerung: "ist", leistung });
      const id = await rechnung();
      await zahle(id, 59_500, "2026-09-05");
      await ohneKost1AnSteuer();
      await verrechne(id, await korrektur(id), 11_900);
      await ausfall(id, "2026-10-05");
      // Auch die Rechnung steht ohne KOST1 da: 209,00 € minus 95,00 €; „LEHRE“ nimmt die Korrektur zurück, „PV“ der Ausfall
      expect(await steuer()).toEqual({ faellig: { ohne: 9_500 }, nichtFaellig: { ohne: 11_400, LEHRE: -1_900, PV: -9_500 } });
    },
    60_000,
  );
});
