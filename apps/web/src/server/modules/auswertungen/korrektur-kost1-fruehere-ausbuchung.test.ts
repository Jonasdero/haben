import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { FAELLE, type Fall, kost1Korrektur, LEHRE, minus, type Position, PV } from "./test-kost1-korrektur.ts";
import { actor, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

/*
 * Ein Teil der Rechnung ist schon vor der Korrektur ausgebucht, danach kommen Zahlung und Rest in einem Schritt (#4180). Die
 * Ausbuchung des Schritts nimmt „LEHRE“ dann den Teil wieder ab, den das frühere Skonto ihr gegeben hat, bucht also auf „PV“ und
 * „LEHRE“ gegenläufig. Sie ist trotzdem kein Schritt von vor #4180: Die EÜR je Betrieb folgt auch hier der Voranmeldung.
 */
describe.skipIf(!testDatabaseUrl)("Frühere Ausbuchung, erstattete Korrektur, dann Zahlung und Rest in einem Schritt (Postgres, #4180)", () => {
  const u = umgebung();
  const { firma, rechnung, korrektur, zahle, kennzahlen, euer } = kost1Korrektur(u);

  async function ablauf(fall: Fall, weg: "Bank" | "Kasse", a: { positionen: Position[]; frueher: number; zurueck: Position; erstattet: number; rest: number }) {
    await firma(fall);
    const id = await rechnung(a.positionen);
    if (a.frueher) await u.bank.writeOff(actor, { kind: "skonto", invoiceId: id, amount: a.frueher, date: "2026-09-05" });
    await zahle(await korrektur(id, [a.zurueck]), -a.erstattet, "2026-09-20");
    const { gross } = (await u.sql<{ gross: number }[]>`select gross::int from invoices where id = ${id}`)[0]!;
    const [date, amount] = ["2026-10-06", gross - a.frueher - a.rest];
    if (weg === "Kasse") return u.bank.createCashInvoiceEntry(actor, { invoiceId: id, date, amount, skonto: true, restBetrag: a.rest }, "2026-12-31");
    const transactionId = await umsatz(u, amount, date);
    return u.bank.allocateWithRest(actor, { transactionId, offen: amount, target: { kind: "invoice", invoiceId: id }, rest: "skonto" });
  }

  const ganz = { positionen: [PV, LEHRE], zurueck: minus(LEHRE), erstattet: 11_900 };
  const ABLAEUFE = [
    { name: "119,00 € Skonto vorher, 23,80 € im Schritt", angaben: { ...ganz, frueher: 11_900, rest: 2_380 } },
    { name: "23,80 € Skonto vorher, 119,00 € im Schritt", angaben: { ...ganz, frueher: 2_380, rest: 11_900 } },
    {
      name: "ohne frühere Ausbuchung, Nachlass auf „LEHRE“, Korrektur nimmt 200,00 € „PV“ zurück",
      angaben: { positionen: [PV, { ...PV, netto: 20_000 }, minus(LEHRE)], zurueck: { ...PV, netto: -20_000 }, erstattet: 23_800, frueher: 0, rest: 2_380 },
    },
  ];
  const WEGE = FAELLE.flatMap((fall) => (["Bank", "Kasse"] as const).map((weg) => ({ ...fall, weg })));

  it.each(WEGE.flatMap((fall) => ABLAEUFE.map((a) => ({ ...fall, ...a }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung, $weg, $name: EÜR je Betrieb wie die Voranmeldung",
    async ({ weg, name: _, angaben, ...fall }) => {
      await ablauf(fall, weg, angaben);
      const [{ zusammen, ...voranmeldung }, einnahmen] = [await kennzahlen(), await euer()];
      expect(einnahmen.PV![0]! + einnahmen.LEHRE![0]!).toBe(zusammen[0]);
      const steuer = (je: Record<string, number[]>) => ({ PV: je.PV![1], LEHRE: je.LEHRE![1] });
      expect(steuer(einnahmen)).toEqual(steuer(voranmeldung));
    },
    60_000,
  );

  // 1.100,00 € − 100,00 € Skonto − 100,00 € Korrektur − 20,00 € Skonto = 880,00 €, dazu 167,20 € Umsatzsteuer. „LEHRE“ ist ganz zurückgenommen
  it.each(WEGE.flatMap((fall) => ABLAEUFE.slice(0, 2).map((a) => ({ ...fall, ...a }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung, $weg, $name: der zurückgenommenen Kostenstelle bleibt nichts",
    async ({ weg, name: _, angaben, ...fall }) => {
      await ablauf(fall, weg, angaben);
      const nahe = (je: Record<string, number[]>) => Object.fromEntries(["PV", "LEHRE"].map((b) => [b, [Math.round(je[b]![0]! / 10) * 10, je[b]![1]]]));
      const soll = { PV: [88_000, 16_720], LEHRE: [0, 0] };
      // Rundung des Entgelts bis 5 Cent; -0 aus dem Runden zählt als 0
      expect(JSON.parse(JSON.stringify({ voranmeldung: nahe(await kennzahlen()), euer: nahe(await euer()) }))).toEqual({ voranmeldung: soll, euer: soll });
    },
    60_000,
  );
});
