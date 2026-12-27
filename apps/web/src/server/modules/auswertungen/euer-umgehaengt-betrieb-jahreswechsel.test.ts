import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung } from "./test-korrektur-ausbuchung.ts";
import { FAELLE, SKR03_IST, SKR04_SOLL, umgehaengtJeBetrieb } from "./test-umgehaengt-betrieb.ts";

/*
 * EÜR je Betrieb, wenn eine Korrektur Umsatz umhängt und dazwischen das Jahr wechselt oder etwas mit früherem Datum gebucht ist: Ein
 * Jahr behält, was darin zugeflossen ist, und über beide Jahre hat „LEHRE“ nur den Umsatz, den ihr die Korrektur gibt.
 */
describe.skipIf(!testDatabaseUrl)("EÜR je Betrieb nach einer Umhängung über den Jahreswechsel (Postgres)", { timeout: 60_000 }, () => {
  const u = umgebung();
  const { beleg, verrechne, zahle, einnahmen, position, umgehaengt, entgelt, hebeAuf, hebeZahlungAuf, bucheAus } = umgehaengtJeBetrieb(u);

  /** 1.000,00 € „PV“ und 500,00 € „LEHRE“; die Korrektur hängt davon 400,00 € um und erlässt den Rest. Danach die erste Zahlung */
  async function halbBezahlt(betrag = 83_300) {
    const id = await beleg([position(100_000, 1900, "PV"), position(50_000, 1900, "LEHRE")], "2025-09-01");
    await verrechne(id, await beleg([position(-50_000, 1900, "LEHRE"), position(40_000, 1900)], "2025-09-10", id), 11_900, "2025-09-15");
    await zahle(id, betrag, "2025-10-05");
    return id;
  }

  // Der Umsatz zieht am Tag der Verrechnung um, auch ins neue Jahr. Die Zahlung davor verteilt sich noch auf die ganze Rechnung:
  // von 1.362,50 € zu 19 % 1.058,44 €, zu 7 % 96,22 €. Bei Soll berichtigt die Verrechnung das auf 1.150,00 € (#3907)
  it.each(FAELLE)("$kontenrahmen/$versteuerung $leistung: 2025 bezahlt, 2026 verrechnet", async ({ kontenrahmen, versteuerung, mitLeistung }) => {
    await firma(u, { kontenrahmen, versteuerung });
    const { id, korrektur } = await umgehaengt(mitLeistung, { jahr: 2025 });
    await zahle(id, 136_250, "2025-12-12");
    await verrechne(id, korrektur, 5_350, "2026-01-10");
    expect(await entgelt(2025)).toEqual({ PV: 115_466, LEHRE: 0 });
    expect(await entgelt(2026)).toEqual({ PV: versteuerung === "soll" ? -10_466 : -10_000, LEHRE: 10_000 });
    expect(await einnahmen()).toEqual(versteuerung === "soll" ? { einnahmenSteuerpflichtig: -466, vereinnahmteUst: 466 } : {});
  });

  // Ohne Zufluss keine Einnahme (§ 11 Abs. 1 Satz 1 EStG), auch wenn eine Buchung vor eine frühere datiert ist
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung $leistung: 2025 bezahlt, 2026 verrechnet, die Zuordnung zum Tag der Zahlung aufgehoben",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { jahr: 2025 });
      const umsatz = await zahle(id, 136_250, "2025-12-12");
      await verrechne(id, korrektur, 5_350, "2026-01-10");
      await hebeZahlungAuf(umsatz, "2025-12-12");
      expect(await entgelt(2025)).toEqual({ PV: 0, LEHRE: 0 });
      expect(await entgelt(2026)).toEqual({ PV: 0, LEHRE: 0 });
    },
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung $leistung: 2026 bezahlt, danach zum Dezember 2025 verrechnet",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { jahr: 2025 });
      await zahle(id, 136_250, "2026-01-05");
      await verrechne(id, korrektur, 5_350, "2025-12-20");
      expect(await entgelt(2025)).toEqual({ PV: 0, LEHRE: 0 });
      expect(await entgelt(2026)).toEqual({ PV: versteuerung === "soll" ? 105_000 : 105_466, LEHRE: 10_000 });
    },
  );

  // Nach Datum gibt es 2025 beides: die ganze Zahlung von 1.416,00 € und die Verrechnung. „LEHRE“ bekommt trotzdem nur 100,00 €
  it.each([SKR03_IST, SKR04_SOLL])(
    "$kontenrahmen/$versteuerung: Zahlung 2026 aufgehoben, danach zum Dezember 2025 verrechnet",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { jahr: 2025 });
      const umsatz = await zahle(id, 141_600, "2025-12-12");
      await hebeZahlungAuf(umsatz, "2026-01-10");
      await verrechne(id, korrektur, 5_350, "2025-12-20");
      expect(await entgelt(2025)).toEqual({ PV: 110_000, LEHRE: 10_000 });
      expect(await entgelt(2026)).toEqual({ PV: -110_000, LEHRE: -10_000 });
    },
  );

  // Zugeflossen sind 1.309,00 €; „LEHRE“ hat über beide Belege nur 100,00 € Umsatz
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung $leistung: 2025 aufgehoben und erstattet, 2026 nachgezahlt",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { jahr: 2025 });
      const verrechnung = await verrechne(id, korrektur, 5_350, "2025-09-15");
      await zahle(id, 136_250, "2025-10-05");
      await hebeAuf(verrechnung, "2025-12-10");
      await zahle(korrektur, -5_350, "2025-12-12");
      await zahle(id, 5_350, "2026-01-10");
      expect(await entgelt(2025)).toEqual({ PV: 100_000, LEHRE: 10_000 });
      expect(await entgelt(2026)).toEqual({ PV: 5_000, LEHRE: 0 });
    },
  );

  // 2026 fließt nichts, und „LEHRE“ hat seit der ersten Korrektur keinen Umsatz mehr
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung $leistung: umgehängt und verrechnet, halb bezahlt, im neuen Jahr den Rest erlassen",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const angaben = mitLeistung ? { serviceFrom: "2025-09-01" } : {};
      const id = await beleg([position(100_000, 1900, "PV"), position(50_000, 1900, "LEHRE")], "2025-09-01", undefined, angaben);
      const erste = await beleg([position(-50_000, 1900, "LEHRE"), position(40_000, 1900)], "2025-09-10", id, angaben);
      await verrechne(id, erste, 11_900, "2025-09-15");
      await zahle(id, 83_300, "2025-10-05");
      const zweite = await beleg([position(-70_000, 1900, "PV")], "2026-01-10", id, angaben);
      await verrechne(id, zweite, 83_300, "2026-01-12");
      expect([await entgelt(2025), await entgelt(2026)]).toEqual([
        { PV: 70_000, LEHRE: 0 },
        { PV: 0, LEHRE: 0 },
      ]);
    },
  );

  // Der Rest fällt aus oder eine Zahlung wird aufgehoben: Es zieht nur um, was dazu gehört, auch wenn nach der zweiten Korrektur
  // weniger offen ist als bei der Zahlung
  it.each([SKR03_IST, SKR04_SOLL])(
    "$kontenrahmen/$versteuerung: umgehängt, halb bezahlt, im neuen Jahr zum Teil erlassen, der Rest fällt aus",
    async ({ kontenrahmen, versteuerung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const id = await halbBezahlt();
      await verrechne(id, await beleg([position(-50_000, 1900, "PV")], "2026-01-10", id), 59_500, "2026-01-12");
      await bucheAus(id, "forderungsausfall", 23_800, "2026-01-20");
      expect([await entgelt(2025), await entgelt(2026)]).toEqual([
        { PV: 70_000, LEHRE: 0 },
        { PV: 0, LEHRE: 0 },
      ]);
    },
  );

  it.each([SKR03_IST, SKR04_SOLL])(
    "$kontenrahmen/$versteuerung: umgehängt, in Teilen bezahlt, im neuen Jahr zum Teil erlassen und eine Zahlung aufgehoben",
    async ({ kontenrahmen, versteuerung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const id = await halbBezahlt(41_650);
      const umsatz = await zahle(id, 41_650, "2025-10-06");
      await verrechne(id, await beleg([position(-50_000, 1900, "PV")], "2026-01-10", id), 59_500, "2026-01-12");
      await hebeZahlungAuf(umsatz, "2026-01-20");
      expect([await entgelt(2025), await entgelt(2026)]).toEqual([
        { PV: 70_000, LEHRE: 0 },
        { PV: -35_000, LEHRE: 0 },
      ]);
    },
  );

  // Nach Datum ist die Korrektur Ende 2025 verrechnet und erstattet; „LEHRE“ hat trotzdem nur 100,00 € Umsatz
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung $leistung: Korrektur 2025 erstattet, ihre Verrechnung erst 2026 aufgehoben",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { jahr: 2025 });
      const verrechnung = await verrechne(id, korrektur, 5_350, "2025-09-15");
      await zahle(id, 136_250, "2025-10-05");
      await hebeAuf(verrechnung, "2026-01-10");
      await zahle(korrektur, -5_350, "2025-12-12");
      await zahle(id, 5_350, "2026-01-20");
      expect([await entgelt(2025), await entgelt(2026)]).toEqual([
        { PV: 100_000, LEHRE: 10_000 },
        { PV: 5_000, LEHRE: 0 },
      ]);
    },
  );

  it.each([SKR03_IST, SKR04_SOLL])(
    "$kontenrahmen/$versteuerung: teils verrechnet, teils erstattet, die Verrechnung 2026 aufgehoben und mit früherem Datum neu gebucht",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { jahr: 2025 });
      const verrechnung = await verrechne(id, korrektur, 2_000, "2025-09-15");
      await zahle(id, 139_600, "2025-10-05");
      await zahle(korrektur, -3_350, "2025-10-06");
      const vorher = await entgelt(2025);
      expect(vorher).toEqual({ PV: 105_000, LEHRE: 10_000 });
      await hebeAuf(verrechnung, "2026-01-10");
      await verrechne(id, korrektur, 2_000, "2025-09-12");
      expect([await entgelt(2025), await entgelt(2026)]).toEqual([vorher, { PV: 0, LEHRE: 0 }]);
    },
  );

  // Auch umgekehrt: Die Erstattung war falsch zugeordnet, und die Korrektur war 2025 schon verrechnet
  it.each([SKR03_IST, SKR04_SOLL])(
    "$kontenrahmen/$versteuerung: Korrektur 2025 verrechnet, ihre Erstattung erst 2026 aufgehoben",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { jahr: 2025 });
      const umsatz = await zahle(korrektur, -5_350, "2025-10-01");
      await zahle(id, 136_250, "2025-10-05");
      await hebeZahlungAuf(umsatz, "2026-01-10");
      await verrechne(id, korrektur, 5_350, "2025-12-20");
      expect(await entgelt(2025)).toEqual({ PV: 100_466, LEHRE: 10_000 });
      // Bei Soll über beide Jahre 1.050,00 € und 100,00 €, wie gemeldet: Erst 2026 ist die Rechnung nach Datum erledigt
      expect(await entgelt(2026)).toEqual({ PV: versteuerung === "soll" ? 4_534 : 5_000, LEHRE: 0 });
    },
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung $leistung: Verrechnung im neuen Jahr aufgehoben: das alte Jahr bleibt, der Umsatz zieht 2026 zurück",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { jahr: 2025 });
      const verrechnung = await verrechne(id, korrektur, 5_350, "2025-09-15");
      await zahle(id, 136_250, "2025-10-05");
      await hebeAuf(verrechnung, "2026-01-10");
      expect([await entgelt(2025), await entgelt(2026)]).toEqual([
        { PV: 105_000, LEHRE: 10_000 },
        { PV: 10_000, LEHRE: -10_000 },
      ]);
    },
  );

  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung $leistung: storniert und erstattet, im neuen Jahr eine Zahlung aufgehoben: das alte Jahr bleibt je Betrieb",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const angaben = mitLeistung ? { serviceFrom: "2025-09-01" } : {};
      const id = await beleg([position(100_000, 1900, "PV"), position(50_000, 1900, "LEHRE")], "2025-09-01", undefined, angaben);
      const korrektur = await beleg([position(-50_000, 1900, "LEHRE")], "2025-09-10", id, angaben);
      const umsatz = await zahle(id, 59_500, "2025-10-01");
      const verrechnung = await verrechne(id, korrektur, 59_500, "2025-10-05");
      await zahle(id, 59_500, "2025-10-06");
      await hebeAuf(verrechnung, "2025-10-10");
      const storno = await u.invoices.cancelInvoice(actor, id, "2025-10-12");
      await zahle(storno.id, -119_000, "2025-10-20");
      expect.soft(await entgelt(2025)).toEqual({ PV: 0, LEHRE: 0 });
      await hebeZahlungAuf(umsatz, "2026-01-10");
      expect.soft(await entgelt(2025)).toEqual({ PV: 0, LEHRE: 0 });
      // Zwei Drittel „PV“, ein Drittel „LEHRE“, wie die Zahlung vor der Verrechnung
      expect.soft(await entgelt(2026)).toEqual({ PV: -33_333, LEHRE: -16_667 });
    },
  );

  // Nach Datum ist die Korrektur Ende 2025 zweimal erstattet und dazu verrechnet. Mehr als alles nimmt das der Verrechnung nicht
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung $leistung: Erstattung 2025 doppelt zugeordnet, die erste 2026 aufgehoben",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { jahr: 2025 });
      const verrechnung = await verrechne(id, korrektur, 5_350, "2025-09-15");
      await zahle(id, 136_250, "2025-10-05");
      await hebeAuf(verrechnung, "2026-01-10");
      await hebeZahlungAuf(await zahle(korrektur, -5_350, "2025-12-12"), "2026-01-15");
      await zahle(korrektur, -5_350, "2025-12-14");
      expect([await entgelt(2025), await entgelt(2026)]).toEqual([
        { PV: 85_000, LEHRE: 20_000 },
        { PV: 15_000, LEHRE: -10_000 },
      ]);
    },
  );

  // Beide Erstattungen zählen zusammen: Nach Datum bleibt Ende 2025 von der Verrechnung nichts
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung $leistung: Korrektur 2025 in zwei Teilen erstattet, ihre Verrechnung erst 2026 aufgehoben",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { jahr: 2025 });
      const verrechnung = await verrechne(id, korrektur, 5_350, "2025-09-15");
      await zahle(id, 136_250, "2025-10-05");
      await hebeAuf(verrechnung, "2026-01-10");
      await zahle(korrektur, -2_000, "2025-12-12");
      await zahle(korrektur, -3_350, "2025-12-14");
      expect([(await entgelt(2025)).LEHRE, (await entgelt(2026)).LEHRE]).toEqual([10_000, 0]);
    },
  );
});
