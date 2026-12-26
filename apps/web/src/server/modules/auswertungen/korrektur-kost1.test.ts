import { parseDatevBuchungsstapel } from "@haben/import";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { tamper } from "./test-anhaengbar.ts";
import { FAELLE, kost1Korrektur, LEHRE, minus, NACHGETRAGEN, OHNE, PV, SIEBEN } from "./test-kost1-korrektur.ts";
import { umgebung } from "./test-korrektur-ausbuchung.ts";

/*
 * Umsatzsteuer je KOST1 und je Betrieb, wenn eine Korrektur die Position einer Kostenstelle zurücknimmt (#3909): Danach steht
 * sie ganz bei der Kostenstelle, die bleibt, auch wenn der Kunde vorher schon einen Teil bezahlt hat.
 */

describe.skipIf(!testDatabaseUrl)("Korrektur einer Kostenstelle: Zahlung und Erstattung (Postgres, #3909)", () => {
  const u = umgebung();
  const { firma, beleg, rechnung, korrektur, verrechne, zahle, steuer, kennzahlen, einnahmen, genannt, steuerkonten } = kost1Korrektur(u);

  /** Nur auf `main` zwischen #2826 und #3380 (Dezember 2026) trugen Erlöse eine KOST1 und Umsatzsteuerzeilen noch keine: nimmt sie den schon gebuchten */
  const ohneKost1AnSteuer = () => u.sql.begin((tx) => tamper(tx, () => tx`update journal_lines set kost1 = null where account in ${tx(steuerkonten())}`));

  const NUR_PV = { faellig: { PV: 19_000 }, nichtFaellig: {} };
  const JE_BETRIEB = { PV: [100_000, 19_000], LEHRE: [0, 0], zusammen: [100_000, 19_000] };

  async function allesBeiPv() {
    expect(await steuer()).toEqual(NUR_PV);
    expect(await kennzahlen()).toEqual(JE_BETRIEB);
    expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 100_000, vereinnahmteUst: 19_000 });
    expect(await genannt()).toEqual([]);
  }

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Teilzahlung vor der Verrechnung (Beispiel aus dem Issue)",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 59_500, "2026-09-05");
      await verrechne(id, await korrektur(id), 11_900);
      await zahle(id, 59_500, "2026-10-05");
      await allesBeiPv();
    },
    60_000,
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: voll bezahlt, dann die Korrektur erstattet",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 130_900, "2026-09-05");
      const korrekturId = await korrektur(id);
      // Bis zur Rückzahlung bleibt die Steuer auf „LEHRE“ stehen, wo die Korrektur sie wegnimmt (§ 17 Abs. 1 Satz 1 UStG, UStAE 17.1 Abs. 2 Satz 3)
      expect((await steuer()).faellig).toEqual({ PV: 19_000, LEHRE: 1_900 });
      await zahle(korrekturId, -11_900, "2026-10-05");
      await allesBeiPv();
    },
    60_000,
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Rest bezahlt, solange die Korrektur noch offen ist",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 59_500, "2026-09-05");
      const korrekturId = await korrektur(id);
      await zahle(id, 59_500, "2026-10-05");
      await verrechne(id, korrekturId, 11_900);
      await allesBeiPv();
    },
    60_000,
  );

  // 1.250,00 € bezahlt, offen sind 59,00 €: So viel wird verrechnet, die übrigen 60,00 € bekommt der Kunde zurück
  it.each(FAELLE.flatMap((fall) => [true, false].map((erstVerrechnet) => ({ ...fall, erstVerrechnet }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Korrektur teils verrechnet, teils erstattet (erst verrechnet: $erstVerrechnet)",
    async ({ erstVerrechnet, ...fall }) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 125_000, "2026-09-05");
      const korrekturId = await korrektur(id);
      if (erstVerrechnet) await verrechne(id, korrekturId, 5_900);
      await zahle(korrekturId, -6_000, "2026-10-05");
      if (!erstVerrechnet) await verrechne(id, korrekturId, 5_900);
      await allesBeiPv();
    },
    60_000,
  );

  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR03"))(
    "$versteuerung, Leistung $leistung: Verrechnung in zwei Teilen, dazwischen Zahlungen",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 33_333, "2026-09-05");
      const korrekturId = await korrektur(id);
      await verrechne(id, korrekturId, 5_000);
      await zahle(id, 25_001, "2026-09-20");
      await verrechne(id, korrekturId, 6_900);
      await zahle(id, 60_666, "2026-10-05");
      await allesBeiPv();
    },
    60_000,
  );

  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR04"))(
    "$versteuerung, Leistung $leistung: Verrechnung aufgehoben, dann beide Beträge bezahlt",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 59_500, "2026-09-05");
      const korrekturId = await korrektur(id);
      const verrechnung = await verrechne(id, korrekturId, 11_900);
      await zahle(id, 59_500, "2026-10-05");
      const { reverseInvoiceSettlement } = await import("../rechnungen/verrechnung.ts");
      await reverseInvoiceSettlement("test-user", verrechnung, "2026-10-10", "Der Kunde will die 119,00 € erstattet");
      await zahle(id, 11_900, "2026-11-05");
      await zahle(korrekturId, -11_900, "2026-11-06");
      await allesBeiPv();
    },
    60_000,
  );

  // Die Position zu 7 % fällt ganz weg: Zu diesem Satz bleibt kein Entgelt, nach dem sich die Rücknahme teilen ließe
  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR03"))(
    "$versteuerung, Leistung $leistung: zwei Sätze, die Korrektur nimmt die Position zu 7 % zurück",
    async (fall) => {
      await firma(fall);
      const lehre = { ...LEHRE, satz: 700 as const };
      const id = await rechnung([PV, lehre]);
      await zahle(id, 59_500, "2026-09-05");
      await verrechne(id, await korrektur(id, [minus(lehre)]), 10_700);
      await zahle(id, 59_500, "2026-10-05");
      await allesBeiPv();
    },
    60_000,
  );

  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR03"))(
    "$versteuerung, Leistung $leistung: Position ohne KOST1 zurückgenommen",
    async (fall) => {
      await firma(fall);
      const ohne = { netto: 10_000, satz: 1900 as const };
      const id = await rechnung([PV, ohne]);
      await zahle(id, 59_500, "2026-09-05");
      await verrechne(id, await korrektur(id, [minus(ohne)]), 11_900);
      await zahle(id, 59_500, "2026-10-05");
      expect(await steuer()).toEqual(NUR_PV);
    },
    60_000,
  );

  // Nur die Korrektur hat eine Position ohne KOST1: Ihr Betrag ist kein Altbestand
  it.each(FAELLE.flatMap((fall) => [true, false].map((verrechnet) => ({ ...fall, verrechnet }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung, verrechnet $verrechnet: Korrektur gibt einen Teil ohne KOST1 zurück",
    async ({ verrechnet, ...fall }) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 59_500, "2026-09-05");
      const korrekturId = await korrektur(id, [minus(LEHRE), { netto: 2_000, satz: 1900 }]);
      if (verrechnet) await verrechne(id, korrekturId, 9_520);
      else await zahle(korrekturId, -9_520, "2026-09-20");
      await zahle(id, verrechnet ? 61_880 : 71_400, "2026-10-05");
      expect(await steuer()).toEqual({ faellig: { PV: 19_000, ohne: 380 }, nichtFaellig: {} });
    },
    60_000,
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Rest bezahlt, solange die Korrektur mit einem Teil ohne KOST1 offen ist",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 59_500, "2026-09-05");
      const korrekturId = await korrektur(id, [minus(LEHRE), { netto: 2_000, satz: 1900 }]);
      await zahle(id, 61_880, "2026-10-05");
      await verrechne(id, korrekturId, 9_520);
      expect(await steuer()).toEqual({ faellig: { PV: 19_000, ohne: 380 }, nichtFaellig: {} });
    },
    60_000,
  );

  // Rechnung über 1.000,00 € ganz ohne KOST1; die Korrektur setzt 900,00 € davon bei „PV“ neu an (−119,00 €)
  it.each(
    FAELLE.filter((f) => f.kontenrahmen === "SKR04").flatMap((fall) =>
      (["erst verrechnet", "erst bezahlt", "angezahlt", "erstattet"] as const).map((art) => ({ ...fall, art })),
    ),
  )(
    "$versteuerung, Leistung $leistung, $art: erst die Korrektur trägt eine KOST1",
    async ({ art, ...fall }) => {
      await firma(fall);
      const ohne = { netto: 100_000, satz: 1900 as const };
      const id = await rechnung([ohne]);
      if (art === "angezahlt") await zahle(id, 59_500, "2026-09-05");
      if (art === "erstattet") await zahle(id, 119_000, "2026-09-05");
      const korrekturId = await korrektur(id, [minus(ohne), { ...PV, netto: 90_000 }]);
      if (art === "erst verrechnet" || art === "angezahlt") await verrechne(id, korrekturId, 11_900);
      if (art === "erstattet") await zahle(korrekturId, -11_900, "2026-10-05");
      else await zahle(id, art === "angezahlt" ? 47_600 : 107_100, "2026-10-05");
      if (art === "erst bezahlt") await verrechne(id, korrekturId, 11_900);
      expect(await steuer()).toEqual({ faellig: { PV: 17_100 }, nichtFaellig: {} });
      expect((await kennzahlen()).PV).toEqual([90_000, 17_100]);
    },
    60_000,
  );

  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR03" && f.versteuerung === "ist"))(
    "$versteuerung, Leistung $leistung: schon eine Teilzahlung folgt der umgehängten Kostenstelle",
    async (fall) => {
      await firma(fall);
      const ohne = { netto: 10_000, satz: 1900 as const };
      const sieben = { netto: 10_000, satz: 700 as const, kost1: "PV" as const };
      const id = await rechnung([PV, ohne, sieben]);
      await verrechne(id, await korrektur(id, [minus(ohne), LEHRE, { ...sieben, netto: -5_000 }]), 5_350);
      await zahle(id, 68_125, "2026-10-05");
      const { faellig } = await steuer();
      expect(faellig.ohne ?? 0).toBe(0);
      expect(Math.abs(faellig.LEHRE! - 950)).toBeLessThanOrEqual(1);
    },
    60_000,
  );

  // Zu 19 % hebt sich die Korrektur auf; die Zahlung folgt trotzdem der neuen Kostenstelle
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Kostenstelle zu 19 % nachgetragen, zu 7 % gemindert",
    async (fall) => {
      await firma(fall);
      const id = await rechnung([PV, OHNE, SIEBEN]);
      await verrechne(id, await korrektur(id, NACHGETRAGEN), 5_350);
      await zahle(id, 136_250, "2026-10-05");
      expect(await steuer()).toEqual({ faellig: { PV: 19_350, LEHRE: 1_900 }, nichtFaellig: {} });
      expect(await kennzahlen()).toEqual({ PV: [105_000, 19_350], LEHRE: [10_000, 1_900], zusammen: [115_000, 21_250] });
    },
    60_000,
  );

  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR04"))(
    "$versteuerung, Leistung $leistung: Kostenstelle nachgetragen, danach Storno und Erstattung",
    async (fall) => {
      await firma(fall);
      const id = await rechnung([PV, OHNE, SIEBEN]);
      await zahle(id, 141_600, "2026-09-05");
      const korrekturId = await korrektur(id, NACHGETRAGEN);
      await zahle(korrekturId, -5_350, "2026-09-20");
      await u.invoices.cancelInvoice("test-user", id, "2026-10-10");
      const stornos = await u.sql<{ id: string; gross: number }[]>`select id, gross::int from invoices where kind = 'storno' order by number`;
      for (const storno of stornos) await zahle(storno.id, storno.gross, "2026-10-12");
      expect(await steuer()).toEqual({ faellig: {}, nichtFaellig: {} });
    },
    60_000,
  );

  // Die erste Zahlung bleibt stehen, wie sie ohne KOST1 gebucht ist, die zweite gehört ganz „PV“
  it.each(FAELLE.filter((f) => f.versteuerung === "ist"))(
    "$kontenrahmen/$versteuerung, Leistung $leistung: Umsatzsteuer der ersten Zahlung ohne KOST1",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 59_500, "2026-09-05");
      await ohneKost1AnSteuer();
      await verrechne(id, await korrektur(id), 11_900);
      await zahle(id, 59_500, "2026-10-05");
      expect((await steuer()).faellig).toEqual({ ohne: 9_500, PV: 9_500 });
    },
    60_000,
  );

  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR04"))(
    "$versteuerung, Leistung $leistung: von zwei Korrekturen ist erst eine erstattet",
    async (fall) => {
      await firma(fall);
      const id = await rechnung();
      await zahle(id, 130_900, "2026-09-05");
      const lehre = await korrektur(id);
      const pv = await korrektur(id, [{ ...PV, netto: -5_000 }]);
      await zahle(lehre, -11_900, "2026-10-05");
      expect((await steuer()).faellig).toEqual({ PV: 19_000 });
      await zahle(pv, -5_950, "2026-11-05");
      expect(await steuer()).toEqual({ faellig: { PV: 18_050 }, nichtFaellig: {} });
    },
    60_000,
  );

  // Überzahlt ist erst nach der zweiten Korrektur; Haben hält die Steuer dann nach beiden Korrekturen, auch zu 7 %
  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR04" && f.versteuerung === "soll"))(
    "$versteuerung, Leistung $leistung: gehaltene Steuer steht bei der KOST1, auch wenn die Korrektur ihres Satzes verrechnet ist",
    async (fall) => {
      await firma(fall);
      const lehre = { netto: 60_000, satz: 700 as const, kost1: "LEHRE" as const };
      const id = await rechnung([PV, lehre]);
      await zahle(id, 80_000, "2026-09-05");
      await verrechne(id, await korrektur(id, [minus(lehre)]), 64_200);
      const zweite = await korrektur(id, [{ ...PV, netto: -80_000 }]);
      const { faellig, nichtFaellig } = await steuer();
      expect({ ...faellig, ...nichtFaellig }).not.toHaveProperty("ohne");
      await zahle(zweite, -56_200, "2026-10-05");
      await verrechne(id, zweite, 39_000);
      expect(await steuer()).toEqual({ faellig: { PV: 3_800 }, nichtFaellig: {} });
    },
    60_000,
  );

  // Vor der Leistung versteuert auch Soll die Zahlungen, am Leistungstag den Rest (§ 13 Abs. 1 Nr. 1 Buchst. a UStG)
  it.each(["ist", "soll"] as const)(
    "%s: beide Zahlungen vor der Leistung",
    async (versteuerung) => {
      await firma({ kontenrahmen: "SKR03", versteuerung, leistung: "2026-12-01" });
      const id = await rechnung();
      await zahle(id, 59_500, "2026-09-05");
      const korrekturId = await korrektur(id);
      await zahle(id, 20_000, "2026-09-20");
      await verrechne(id, korrekturId, 11_900);
      await zahle(id, 39_500, "2026-10-05");
      await allesBeiPv();
    },
    60_000,
  );

  it.each(["ist", "soll"] as const)(
    "%s: die Korrektur gehört zur Ersatzrechnung, die erste Zahlung zur ersetzten",
    async (versteuerung) => {
      await firma({ kontenrahmen: "SKR04", versteuerung, leistung: "2026-09-01" });
      const ersetzt = await rechnung();
      await zahle(ersetzt, 59_500, "2026-09-05");
      await u.invoices.cancelInvoice("test-user", ersetzt, "2026-09-06");
      const id = await beleg([PV, LEHRE], "2026-09-07", undefined, { replacesInvoiceId: ersetzt });
      await verrechne(id, await korrektur(id), 11_900);
      await zahle(id, 59_500, "2026-10-05");
      expect(await steuer()).toEqual(NUR_PV);
    },
    60_000,
  );

  it("DATEV bekommt die Steuer der ausgleichenden Zahlung in einem Satz", async () => {
    await firma({ kontenrahmen: "SKR03", versteuerung: "ist", leistung: null });
    await u.sql`update company set datev_berater_nr = '29098', datev_mandant_nr = '55003'`;
    const id = await rechnung();
    await zahle(id, 59_500, "2026-09-05");
    await verrechne(id, await korrektur(id), 11_900);
    await zahle(id, 59_500, "2026-10-05");
    expect((await steuer()).faellig).toEqual({ PV: 19_000 });
    const { datevExport } = await import("./datev-export.ts");
    const { bookings } = parseDatevBuchungsstapel((await datevExport(2026)).bytes);
    const umbuchungen = bookings.filter((b) => [b.account, b.contraAccount].sort().join() === "1766,1776");
    expect(umbuchungen.map((b) => b.amount)).toEqual([9_500, 9_500]);
  }, 60_000);

  it.each(FAELLE.filter((f) => f.kontenrahmen === "SKR03"))(
    "$versteuerung, Leistung $leistung: ohne Korrektur teilt jede Zahlung wie bisher nach den Erlösen",
    async (fall) => {
      await firma(fall);
      const id = await beleg([PV, LEHRE], "2026-09-01");
      await zahle(id, 59_500, "2026-09-05");
      if (fall.versteuerung === "ist") expect(await steuer()).toEqual({ faellig: { PV: 8_636, LEHRE: 864 }, nichtFaellig: { PV: 10_364, LEHRE: 1_036 } });
      await zahle(id, 71_400, "2026-10-05");
      expect(await steuer()).toEqual({ faellig: { PV: 19_000, LEHRE: 1_900 }, nichtFaellig: {} });
    },
    60_000,
  );
});
