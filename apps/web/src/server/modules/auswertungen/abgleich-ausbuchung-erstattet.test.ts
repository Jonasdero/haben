import type { TaxShare } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { alteAusbuchungen, ARTEN, TEILZAHLUNG } from "./test-alte-ausbuchung.ts";
import { actor, alteAusbuchung, firma, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";
import { neuerSatz, type Angaben } from "./test-neuer-satz.ts";

/*
 * Bis #4136 zählte eine Korrektur, die dem Kunden erstattet war, beim Ausbuchen nicht mit. Rechnung über 1.000,00 € zu 19 % und
 * 100,00 € zu 7 % netto, die Korrektur nimmt die 100,00 € zurück: 23,80 € Skonto, wie sie bis dahin gebucht wurden.
 */
const ALTES_SKONTO: TaxShare[] = [
  { rate: 1900, base: 1_835, tax: 348 },
  { rate: 700, base: 184, tax: 13 },
];
const SKONTO = 2_380;
const AUSBUCHUNG = [
  ["2025-10", "Ausbuchung 19", 1_835, 2_000],
  ["2025-10", "Ausbuchung 7", 184, 0],
];
/** Mit der Erstattung von −100,00 € zu 7 % zusammen bleibt richtig nur das Entgelt zu 19 % */
const ZAHLUNGEN = [
  ["2025-10", "Zahlung 19", 98_165, 98_000],
  ["2025-10", "Zahlung 7", 9_816, 10_000],
];

describe.skipIf(!testDatabaseUrl)("Abgleich: Ausbuchungen von früher nach einer erstatteten Korrektur (Postgres, #4136)", () => {
  const u = umgebung();
  const { beleg, verrechne, zahle } = neuerSatz(u);
  const { mitOffenerKorrektur, ausbuchen, aufheben, benannt } = alteAusbuchungen(u);

  async function mitErstatteter(angaben?: Angaben, bezahlt = 0) {
    const { id, korrekturId } = await mitOffenerKorrektur({ netto: 10_000, bezahlt, angaben });
    await zahle(korrekturId, -10_700, "2025-09-20");
    return id;
  }

  async function zuordnungAufheben(transactionId: string, datum: string) {
    const [zahlung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId} and reverses_id is null
      order by created_at desc limit 1`;
    await u.bank.reverseAllocation(actor, zahlung!.id, datum);
  }

  it.each(ARTEN)(
    "$kontenrahmen/$versteuerung, $leistungsdatum: Ein Skonto vor der Zahlung bleibt genannt, bis es neu gebucht ist",
    async ({ kontenrahmen, versteuerung, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const id = await mitErstatteter(angaben);
      await alteAusbuchung(id, ALTES_SKONTO, { date: "2025-10-05" });
      expect(await benannt()).toEqual(AUSBUCHUNG);
      const rest = 129_700 - SKONTO;
      const transactionId = await zahle(id, rest, "2025-10-08");
      expect(await benannt()).toEqual(versteuerung === "ist" ? ZAHLUNGEN : AUSBUCHUNG);
      expect(await benannt(2026)).toEqual([]);

      await zuordnungAufheben(transactionId, "2025-10-08");
      await aufheben(id, "2025-10-20");
      await ausbuchen("skonto", id, "2025-10-20", SKONTO);
      await u.bank.allocate(actor, { kind: "invoice", transactionId, invoiceId: id, amount: rest });
      expect(await benannt()).toEqual([]);
    },
    60_000,
  );

  it.each(ARTEN)(
    "$kontenrahmen/$versteuerung, $leistungsdatum: Rest als Skonto im Bankabgleich bleibt genannt, bis er neu gebucht ist",
    async ({ kontenrahmen, versteuerung, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { withActor } = await import("../../db/actor.ts");
      const { openBooks } = await import("../buchhaltung/index.ts");
      const id = await mitErstatteter(angaben);
      const amount = 129_700 - SKONTO;
      const transactionId = await umsatz(u, amount, "2025-10-06");
      // Wie bis #4136: erst die Zahlung für sich, dann im selben Schritt der Rest
      await withActor(actor, async (tx) => {
        await u.bank.allocateIn(tx, { kind: "invoice", transactionId, invoiceId: id, amount });
        const skonto = { kind: "skonto", invoiceId: id, date: "2025-10-06", transactionId, amount: SKONTO } as const;
        await u.bank.bookWriteOff(tx, await openBooks(tx), skonto, { taxShares: ALTES_SKONTO });
      });
      expect(await benannt()).toEqual(versteuerung === "ist" ? ZAHLUNGEN : AUSBUCHUNG);

      await zuordnungAufheben(transactionId, "2025-10-06");
      await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: id }, rest: "skonto" });
      expect(await benannt()).toEqual([]);
    },
    60_000,
  );

  it.each(ARTEN)(
    "$kontenrahmen/$versteuerung, $leistungsdatum: Richtig gebuchte Ausbuchungen nennt der Abgleich nicht",
    async ({ kontenrahmen, versteuerung, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung });
      // Krumme Beträge, damit jede Rundung vorkommt
      const eine = await mitErstatteter(angaben, TEILZAHLUNG);
      for (const [i, betrag] of [1_043, 777, 1_386].entries()) await ausbuchen("skonto", eine, `2025-10-0${i + 1}`, betrag);
      await zahle(eine, 11_111, "2025-10-07");
      await ausbuchen("forderungsausfall", eine, "2025-10-08");

      const zwei = await mitErstatteter(angaben, 33_333);
      const transactionId = await umsatz(u, 94_444, "2025-10-09");
      await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: zwei }, rest: "skonto" });

      // Zahlung und Rest gehen je Satz nur zusammen auf den Cent auf
      const { id: krumm, korrekturId: klein } = await mitOffenerKorrektur({ netto: 5_000, bezahlt: 20_000, angaben });
      await zahle(klein, -5_350, "2025-09-20");
      const knapp = await umsatz(u, 109_517, "2025-10-09");
      await u.bank.allocateWithRest(actor, { transactionId: knapp, target: { kind: "invoice", invoiceId: krumm }, rest: "skonto" });

      const drei = await mitErstatteter(angaben);
      const bar = { invoiceId: drei, date: "2025-10-10", amount: 127_321, skonto: true, restBetrag: 129_700 - 127_321 };
      await u.bank.createCashInvoiceEntry(actor, bar, "2025-12-31");

      // Mehr erstattet als bezahlt, alles fällt aus
      const vier = await mitErstatteter(angaben);
      await ausbuchen("skonto", vier, "2025-10-11", 2_019);
      await ausbuchen("forderungsausfall", vier, "2025-10-12");

      // Korrektur über beide Sätze, teils erstattet, teils verrechnet, teils offen
      const fuenf = await beleg(
        [
          { netto: 100_000, satz: 1900 },
          { netto: 10_000, satz: 700 },
        ],
        "2025-09-01",
        undefined,
        angaben,
      );
      const korrekturId = await beleg(
        [
          { netto: -3_333, satz: 1900 },
          { netto: -2_222, satz: 700 },
        ],
        "2025-09-10",
        fuenf,
        angaben,
      );
      await zahle(korrekturId, -1_234, "2025-09-20");
      await verrechne(fuenf, korrekturId, 1_003, "2025-10-01");
      for (const [i, betrag] of [98_765, 1_999, 503].entries()) await ausbuchen("skonto", fuenf, `2025-10-1${i + 3}`, betrag);
      expect(await benannt()).toEqual([]);
    },
    60_000,
  );
});
