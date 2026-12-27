// Bilanzierung mit Leistungsdatum: Umsatzsteuer, die eine Version vor #4242 ohne KOST1 gebucht hat
import { ACCOUNTS } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { tamper } from "./test-anhaengbar.ts";
import { kost1Korrektur, LEHRE, minus, OHNE, PV } from "./test-kost1-korrektur.ts";
import { actor, umgebung } from "./test-korrektur-ausbuchung.ts";

/*
 * Umsatzsteuer aus Zahlung, Skonto und Ausfall trug keine KOST1. Das bleibt so gebucht. Was es zurücknimmt, tut es ohne KOST1, alles
 * andere trägt sie. Rechnung über 1.000,00 € „PV“ und 100,00 € „LEHRE“ zu 19 %; der Kontenrahmen ändert nur die Kontonummern.
 */
describe.skipIf(!testDatabaseUrl)("Früher ohne KOST1 gebuchte Umsatzsteuer bei Bilanzierung (Postgres, #4242)", () => {
  const u = umgebung();
  const { firma, rechnung, korrektur, steuer, zahle, verrechne, steuerkonten } = kost1Korrektur(u);
  const BEIDE = { PV: 19_000, LEHRE: 1_900 };

  async function gmbh(versteuerung: "ist" | "soll", leistung = "2026-09-01") {
    await firma({ kontenrahmen: versteuerung === "ist" ? "SKR03" : "SKR04", versteuerung, leistung });
    await u.sql`update company set rechtsform = 'gmbh', mehrere_betriebe = false`;
  }

  const skonto = (invoiceId: string, amount: number, date: string) => u.bank.writeOff(actor, { kind: "skonto", invoiceId, date, amount });
  async function hebeSkontoAuf(invoiceId: string, date: string) {
    const [ausbuchung] = await u.sql<{ id: string }[]>`select id from write_offs where invoice_id = ${invoiceId}`;
    await u.bank.reverseWriteOff(actor, ausbuchung!.id, date);
  }

  /** Nimmt den Steuerzeilen dieser Tage die KOST1, bei Soll nur den Minderungen: Die Leistung selbst trug sie schon */
  const ohneKost1 = (...tage: string[]) =>
    u.sql.begin((tx) =>
      tamper(
        tx,
        () => tx`update journal_lines l set kost1 = null, euer_gruppierung = null from journal_entries e
          where e.id = l.entry_id and l.account in ${tx(steuerkonten())} and e.date in ${tx(tage)}
            and not exists (select 1 from journal_lines x where x.entry_id = e.id and x.account = ${ACCOUNTS[u.kr].ust[1900]} and x.credit > 0 and ${u.kr === "SKR04"})`,
      ),
    );

  /** Fällige Umsatzsteuer der Buchungen im Oktober */
  async function imOktober() {
    const rows = await u.sql<{ kost1: string; saldo: number }[]>`
      select coalesce(l.kost1, 'ohne') as kost1, sum(l.credit - l.debit)::int as saldo from journal_lines l join journal_entries e on e.id = l.entry_id
       where l.account = ${ACCOUNTS[u.kr].ust[1900]} and to_char(e.date, 'YYYY-MM') = '2026-10' group by 1 having sum(l.credit - l.debit) <> 0`;
    return Object.fromEntries(rows.map((r) => [r.kost1, r.saldo]));
  }

  describe("Ist", () => {
    it("die Restzahlung trägt sie, das Gebuchte bleibt, und nach der Erstattung ist alles null", async () => {
      await gmbh("ist");
      const id = await rechnung();
      await zahle(id, 65_450, "2026-09-05");
      await ohneKost1("2026-09-05");
      expect((await steuer()).faellig).toEqual({ ohne: 10_450 });
      await zahle(id, 65_450, "2026-10-05");
      expect(await steuer()).toEqual({ faellig: { ohne: 10_450, PV: 9_500, LEHRE: 950 }, nichtFaellig: {} });
      const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-10");
      // Die erste Erstattung nimmt das Alte ganz zurück, die zweite darf es nicht noch einmal zählen
      await zahle(storno.id, -80_000, "2026-10-20");
      await zahle(storno.id, -50_900, "2026-10-21");
      expect(await steuer()).toEqual({ faellig: {}, nichtFaellig: {} });
    });

    it("ebenso, wenn ein Erlös keine KOST1 trägt", async () => {
      await gmbh("ist");
      const id = await rechnung([PV, LEHRE, OHNE]);
      await zahle(id, 71_400, "2026-09-05");
      await ohneKost1("2026-09-05");
      await zahle(id, 71_400, "2026-10-05");
      expect((await steuer()).faellig).toEqual({ ohne: 11_400 + 950, PV: 9_500, LEHRE: 950 });
      const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-10");
      await zahle(storno.id, -80_000, "2026-10-20");
      await zahle(storno.id, -62_800, "2026-10-21");
      expect(await steuer()).toEqual({ faellig: {}, nichtFaellig: {} });
    });

    it("trägt ein Erlös keine KOST1, gleicht die Zahlung nach einer Korrektur das Alte aus", async () => {
      await gmbh("ist");
      const id = await rechnung([PV, LEHRE, OHNE]);
      await zahle(id, 71_400, "2026-09-05");
      await ohneKost1("2026-09-05");
      await verrechne(id, await korrektur(id), 11_900);
      await zahle(id, 59_500, "2026-10-05");
      expect(await steuer()).toEqual({ faellig: { PV: 19_000, ohne: 1_900 }, nichtFaellig: {} });
    });

    it("eine Korrektur erstattet ohne KOST1", async () => {
      await gmbh("ist");
      const id = await rechnung();
      await zahle(id, 130_900, "2026-09-05");
      await ohneKost1("2026-09-05");
      await zahle(await korrektur(id), -11_900, "2026-10-05");
      expect(await steuer()).toEqual({ faellig: { ohne: 19_000 }, nichtFaellig: {} });
    });

    it("geht die Erstattung über das Alte hinaus, bleibt übrig, was die Korrektur übrig lässt", async () => {
      await gmbh("ist");
      const id = await rechnung();
      await zahle(id, 11_900, "2026-09-05");
      await ohneKost1("2026-09-05");
      await zahle(id, 119_000, "2026-09-25");
      await zahle(await korrektur(id, [{ ...PV, netto: -50_000 }, minus(LEHRE)]), -71_400, "2026-10-06");
      expect((await steuer()).faellig).toEqual({ PV: 9_500 });
    });

    it("die Zahlung nach der Korrektur trägt den Rest", async () => {
      await gmbh("ist");
      const id = await rechnung();
      await zahle(id, 65_450, "2026-09-05");
      await ohneKost1("2026-09-05");
      await verrechne(id, await korrektur(id), 11_900);
      await zahle(id, 53_550, "2026-10-05");
      expect(await steuer()).toEqual({ faellig: { ohne: 10_450, PV: 8_550 }, nichtFaellig: {} });
    });
  });

  describe("Soll", () => {
    it("eine Korrektur nach dem Skonto mindert nur ihre KOST1", async () => {
      await gmbh("soll");
      const id = await rechnung();
      await skonto(id, 13_090, "2026-09-05");
      await ohneKost1("2026-09-05");
      await korrektur(id);
      expect((await steuer()).faellig).toEqual({ PV: 19_000, ohne: -2_090 });
    });

    it("ein aufgehobenes Skonto geht genau zurück", async () => {
      await gmbh("soll");
      const id = await rechnung();
      await skonto(id, 13_090, "2026-10-05");
      await ohneKost1("2026-10-05");
      expect((await steuer()).faellig).toEqual({ ...BEIDE, ohne: -2_090 });
      await hebeSkontoAuf(id, "2026-10-06");
      expect(await steuer()).toEqual({ faellig: BEIDE, nichtFaellig: {} });
    });

    // Bis zur Rückzahlung bleiben die 19,00 € aus „LEHRE“ geschuldet; das Skonto mindert beide, wie bei EÜR
    it("zahlt der Kunde trotz Korrektur den ganzen Rest, steht alles bei seiner KOST1", async () => {
      await gmbh("soll");
      const id = await rechnung();
      await skonto(id, 5_950, "2026-09-05");
      await ohneKost1("2026-09-05");
      await korrektur(id);
      await zahle(id, 124_950, "2026-10-06");
      expect((await steuer()).faellig).toEqual({ PV: 18_136, LEHRE: 1_814 });
    });

    // Je 11,40 € zu 500,00 € „PV“ und 100,00 € „LEHRE“; das alte zählt so, wie es nach der Korrektur zu teilen war
    it("nach Skonto, Korrektur und zweitem Skonto trägt das dritte nur seinen Anteil", async () => {
      await gmbh("soll");
      const id = await rechnung();
      await skonto(id, 13_090, "2026-09-05");
      await korrektur(id, [{ ...PV, netto: -50_000 }]);
      await skonto(id, 7_140, "2026-09-12");
      await ohneKost1("2026-09-05", "2026-09-12");
      expect((await steuer()).faellig).toEqual({ PV: 9_500, LEHRE: 1_900, ohne: -3_230 });
      await skonto(id, 7_140, "2026-10-05");
      expect((await steuer()).faellig).toEqual({ PV: 9_500 - 950, LEHRE: 1_900 - 190, ohne: -3_230 });
    });

    it("Skonto aufgehoben, storniert, in zwei Teilen erstattet: Es bleibt nichts stehen", async () => {
      await gmbh("soll");
      const id = await rechnung();
      await skonto(id, 5_950, "2026-09-05");
      await korrektur(id, [{ ...PV, netto: -50_000 }]);
      await zahle(id, 124_950, "2026-10-05");
      await ohneKost1("2026-09-05");
      expect((await steuer()).faellig).toEqual({ ...BEIDE, ohne: -950 });
      await hebeSkontoAuf(id, "2026-10-08");
      const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-10");
      await zahle(storno.id, -50_000, "2026-10-20");
      await zahle(storno.id, -74_950, "2026-10-21");
      expect(await steuer()).toEqual({ faellig: {}, nichtFaellig: {} });
    });

    // 19,00 € bleiben bis zur Rückzahlung geschuldet und nehmen das Skonto zurück: am Leistungstag, nicht mit der Zahlung davor
    it("zahlt der Kunde trotz Korrektur vor der Leistung, geht das alte Skonto erst mit ihr zurück", async () => {
      await gmbh("soll", "2026-12-01");
      const id = await rechnung();
      await skonto(id, 5_950, "2026-09-05");
      await ohneKost1("2026-12-01");
      await korrektur(id);
      await zahle(id, 124_950, "2026-10-06");
      expect(await imOktober()).toEqual({ PV: 18_136, LEHRE: 1_814 });
      expect((await steuer()).faellig).toEqual({ PV: 18_136, LEHRE: 1_814 });
    });

    // Die Zahlung zieht die Steuer nur vor: Zum Leistungstag geht zurück, was sie im Oktober meldet
    it.each([
      { name: "jeder Erlös mit KOST1", positionen: [PV, LEHRE], oktober: { PV: 17_100, LEHRE: 1_710 } },
      { name: "ein Erlös ohne KOST1", positionen: [PV, LEHRE, OHNE], oktober: { PV: 17_258, LEHRE: 1_726, ohne: 1_726 } },
    ])("eine Zahlung vor der Leistung nimmt vom alten Skonto nichts zurück, $name", async ({ positionen, oktober }) => {
      await gmbh("soll", "2026-12-01");
      const id = await rechnung(positionen);
      const [{ gross } = { gross: 0 }] = await u.sql<{ gross: number }[]>`select gross::int from invoices where id = ${id}`;
      await skonto(id, 13_090, "2026-09-05");
      await ohneKost1("2026-12-01");
      const vorher = await steuer();
      const transactionId = await zahle(id, gross - 13_090, "2026-10-06");
      expect(await imOktober()).toEqual(oktober);
      const [zahlung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId}`;
      await u.bank.reverseAllocation(actor, zahlung!.id, "2026-10-06");
      expect(await imOktober()).toEqual({});
      expect(await steuer()).toEqual(vorher);
      await hebeSkontoAuf(id, "2026-12-01");
      await u.invoices.cancelInvoice(actor, id, "2026-12-10");
      expect((await steuer()).faellig).toEqual({});
    });
  });
});
