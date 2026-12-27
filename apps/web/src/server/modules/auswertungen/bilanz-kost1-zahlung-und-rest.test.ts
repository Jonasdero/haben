import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { type Fall, FAELLE, kost1Korrektur, LEHRE, minus, OHNE, type Position, PV } from "./test-kost1-korrektur.ts";
import { actor, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

/*
 * Zahlung und Rest nach einer erstatteten Korrektur (#4180), bei Rechnungen mit Leistungsdatum: Eine GmbH meldet je KOST1 dieselbe
 * Umsatzsteuer wie die EÜR, obwohl ihre Ausbuchungen im Journal keine KOST1 tragen (#4242).
 */

/** Jeder Kontenrahmen und jede Versteuerung einmal; der Kontenrahmen ändert nur die Kontonummern */
const JE_EINMAL = FAELLE.filter((f) => f.leistung && f.kontenrahmen === (f.versteuerung === "ist" ? "SKR03" : "SKR04"));
const RECHTSFORMEN = ["gmbh", "einzelunternehmen"] as const;
const WEGE = ["Bank", "Kasse", "Ausbuchung zuerst"] as const;

describe.skipIf(!testDatabaseUrl)("Bilanzierung: Zahlung und Rest nach einer erstatteten Korrektur (Postgres, #4180, #4242)", () => {
  const u = umgebung();
  const { firma, rechnung, korrektur, zahle, steuer, genannt } = kost1Korrektur(u);

  async function richteEin(fall: Fall, rechtsform: (typeof RECHTSFORMEN)[number]) {
    await firma(fall);
    if (rechtsform === "gmbh") await u.sql`update company set rechtsform = 'gmbh', mehrere_betriebe = false`;
  }

  const brutto = async (id: string) => (await u.sql<{ gross: number }[]>`select gross::int from invoices where id = ${id}`)[0]!.gross;
  const skonto = (invoiceId: string, amount: number, date: string) => u.bank.writeOff(actor, { kind: "skonto", invoiceId, amount, date });

  /** Zahlt `amount` und bucht 23,80 € Skonto aus, bis auf „Ausbuchung zuerst“ in einem Schritt */
  async function begleiche(weg: (typeof WEGE)[number], invoiceId: string, amount: number) {
    const date = "2026-10-06";
    if (weg === "Kasse") return u.bank.createCashInvoiceEntry(actor, { invoiceId, date, amount, skonto: true, restBetrag: 2_380 }, "2026-12-31");
    if (weg === "Ausbuchung zuerst") {
      await skonto(invoiceId, 2_380, date);
      return zahle(invoiceId, amount, date);
    }
    const transactionId = await umsatz(u, amount, date);
    return u.bank.allocateWithRest(actor, { transactionId, offen: amount, target: { kind: "invoice", invoiceId }, rest: "skonto" });
  }

  interface Erstattet {
    name: string;
    positionen?: Position[];
    zurueck?: Position[];
    /** Skonto vor der Korrektur und nach ihrer Erstattung */
    davor?: number;
    danach?: number;
    faellig: Record<string, number>;
  }
  const ERSTATTET: Erstattet[] = [
    { name: "ganz zurückgenommen", faellig: { PV: 18_620 } },
    { name: "zum Teil zurückgenommen", zurueck: [{ ...LEHRE, netto: -4_000 }], faellig: { PV: 18_642, LEHRE: 1_118 } },
    { name: "neuer Steuersatz", zurueck: [minus(LEHRE), { ...LEHRE, satz: 700 }], faellig: { PV: 18_620, LEHRE: 700 } },
    // Der Rest gleicht aus, was das Skonto vor der Korrektur bei „LEHRE“ gemindert hat
    { name: "130,90 € Skonto davor", davor: 13_090, faellig: { PV: 16_530 } },
    { name: "Skonto davor und danach", davor: 13_090, danach: 1_190, faellig: { PV: 16_340 } },
    { name: "Skonto davor, nur Umsatz ohne KOST1 bleibt", positionen: [LEHRE, OHNE], davor: 2_380, faellig: { ohne: 1_140 } },
    { name: "Skonto davor, Umsatz ohne KOST1 zurückgenommen", positionen: [PV, OHNE], zurueck: [minus(OHNE)], davor: 13_090, faellig: { PV: 16_530 } },
  ];

  it.each(JE_EINMAL.flatMap((fall) => RECHTSFORMEN.flatMap((rechtsform) => WEGE.flatMap((weg) => ERSTATTET.map((e) => ({ ...fall, rechtsform, weg, ...e }))))))(
    "$rechtsform, $kontenrahmen/$versteuerung, $weg: $name",
    async ({ rechtsform, weg, positionen, zurueck, davor = 0, danach = 0, faellig, ...fall }) => {
      await richteEin(fall, rechtsform);
      const id = await rechnung(positionen);
      if (davor) await skonto(id, davor, "2026-09-05");
      const korrekturId = await korrektur(id, zurueck);
      await zahle(korrekturId, await brutto(korrekturId), "2026-09-20");
      if (danach) await skonto(id, danach, "2026-09-25");
      await begleiche(weg, id, (await brutto(id)) - davor - danach - 2_380);
      expect(await steuer()).toEqual({ faellig, nichtFaellig: {} });
      expect(await genannt()).toEqual([]);
    },
    60_000,
  );
});
