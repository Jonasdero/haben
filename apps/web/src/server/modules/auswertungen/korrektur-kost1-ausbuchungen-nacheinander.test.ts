import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { FAELLE, kost1Korrektur, LEHRE, minus, OHNE, type Position, PV } from "./test-kost1-korrektur.ts";
import { actor, umgebung } from "./test-korrektur-ausbuchung.ts";

/*
 * Eine Ausbuchung auf der Korrektur teilt nach deren Erlösen, eine auf der Rechnung nach dem, was die Korrekturen ihr lassen (#4280).
 * Verglichen wird die Bemessungsgrundlage der Umbuchungen je KOST1. Bei EÜR zu 7 % liest die Umbuchung die Ausbuchung aus dem Journal.
 */
describe.skipIf(!testDatabaseUrl)("Ausbuchungen auf Rechnung und Korrektur nacheinander (Postgres, #4280)", () => {
  const u = umgebung();
  const { firma, beleg, zahle } = kost1Korrektur(u);
  const buche = (invoiceId: string, amount: number, date: string) => u.bank.writeOff(actor, { kind: "skonto", invoiceId, amount, date });

  async function umgebucht(satz: 0 | 700) {
    const rows = await u.sql<{ kost1: string | null; basis: string }[]>`
      select l.kost1, sum(l.basis) as basis from journal_lines l join journal_entries e on e.id = l.entry_id
       where e.source_type = 'invoice' and e.description like 'Umsatzsteuer %' and l.basis is not null
         and l.tax_code <> 'USt19' and (l.tax_code = 'USt7') = ${satz === 700} group by l.kost1 having sum(l.basis) <> 0`;
    return Object.fromEntries(rows.map((r) => [r.kost1 ?? "ohne", Number(r.basis)]));
  }

  const SOLL = FAELLE.filter(({ leistung, versteuerung }) => leistung && versteuerung === "soll");
  const IST = FAELLE.filter(({ leistung, versteuerung }) => leistung && versteuerung === "ist");

  // „LEHRE“ 100,00 €, ohne Kostenstelle 300,00 €. 10 % Skonto: 10,00 € und 30,00 €. Die Korrektur mindert beide um 50,00 €, davon
  // werden 20,00 € ausgebucht, je 10,00 €: „LEHRE“ 100 − 10 − 50 + 10 = 50,00 €, ohne Kostenstelle 300 − 30 − 50 + 10 = 230,00 €
  const FORMEN = [{ form: "einzelunternehmen", satz: 0 } as const, { form: "gmbh", satz: 0 } as const, { form: "gmbh", satz: 700 } as const];
  it.each(SOLL.flatMap((fall) => FORMEN.map((form) => ({ ...fall, ...form }))))(
    "$kontenrahmen, $form, $satz: Skonto auf der Rechnung, dann eine Ausbuchung auf der Korrektur",
    async ({ form, satz, ...fall }) => {
      await firma(fall);
      if (form === "gmbh") await u.sql`update company set rechtsform = 'gmbh', mehrere_betriebe = false`;
      const zeile = (p: Position, netto: number): Position => ({ ...p, satz, netto });
      const id = await beleg([PV, zeile(LEHRE, 10_000), zeile(OHNE, 30_000)], "2026-09-01");
      await buche(id, satz === 0 ? 15_900 : 16_180, "2026-09-05");
      const korrektur = await beleg([zeile(LEHRE, -5_000), zeile(OHNE, -5_000)], "2026-09-10", id);
      await buche(korrektur, satz === 0 ? -2_000 : -2_140, "2026-09-12");
      expect(await umgebucht(satz)).toEqual({ LEHRE: 5_000, ohne: 23_000 });
    },
    60_000,
  );

  // Die Korrektur nimmt „LEHRE“ ganz zurück, 25,00 € davon sind ausgebucht. Ein Skonto auf der Rechnung trifft zu 0 % danach nur noch die
  // Position ohne Kostenstelle; bei „LEHRE“ bleiben die 25,00 €
  it.each(SOLL)(
    "$kontenrahmen: Ausbuchung auf der Korrektur, dann Skonto auf der Rechnung",
    async (fall) => {
      await firma(fall);
      const lehre: Position = { ...LEHRE, satz: 0 };
      const id = await beleg([PV, lehre, { ...OHNE, satz: 0 }], "2026-09-01");
      await buche(await beleg([minus(lehre)], "2026-09-10", id), -2_500, "2026-09-12");
      await buche(id, 13_900, "2026-09-14");
      expect((await umgebucht(0)).LEHRE).toBe(2_500);
    },
    60_000,
  );

  // Ist: Das Skonto über den ganzen Rest räumt nach der Ausbuchung auf der Korrektur. Die Korrektur nur bei „PV“ bewegt danach nichts
  it.each(IST)(
    "$kontenrahmen: Ausbuchung auf der Korrektur, erstattet, bezahlt, Skonto über den ganzen Rest",
    async (fall) => {
      await firma(fall);
      const lehre: Position = { ...LEHRE, satz: 0 };
      const id = await beleg([PV, lehre, { ...OHNE, satz: 0 }], "2026-09-01");
      const korrektur = await beleg([minus(lehre)], "2026-09-03", id);
      await buche(korrektur, -2_500, "2026-09-04");
      await zahle(korrektur, -7_500, "2026-09-05");
      await zahle(id, 125_100, "2026-09-10");
      await buche(id, 13_900, "2026-09-11");
      const vorher = await umgebucht(0);
      await zahle(await beleg([{ ...PV, netto: -10_000 }], "2026-10-01", id), -11_900, "2026-10-06");
      expect(await umgebucht(0)).toEqual(vorher);
    },
    60_000,
  );
});
