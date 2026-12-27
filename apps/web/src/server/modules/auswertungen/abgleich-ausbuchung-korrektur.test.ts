import type { TaxShare } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import {
  alteAusbuchungen,
  ARTEN,
  AUSBUCHUNG,
  LEISTUNG,
  MIT_UNTERSCHIED,
  NUR_19,
  OHNE_NEUEN_SATZ,
  SKONTO,
  TEILZAHLUNG,
  ZAHLUNGEN,
} from "./test-alte-ausbuchung.ts";
import { actor, alteAusbuchung, firma, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";
import { neuerSatz } from "./test-neuer-satz.ts";

describe.skipIf(!testDatabaseUrl)("Abgleich: Ausbuchungen von früher nach einer Korrektur (Postgres, #3906)", () => {
  const u = umgebung();
  const { beleg, rechnung, korrektur, verrechne, zahle, kennzahlen, genannt } = neuerSatz(u);
  const { rechnungMitTeilzahlung, mitOffenerKorrektur, korrigiere, aufNull, ausbuchen, alteZahlung, aufheben, benannt } = alteAusbuchungen(u);

  it.each(ARTEN)(
    "$kontenrahmen/$versteuerung, $leistungsdatum: Ein Skonto nach einer Teilzahlung bleibt genannt, bis es neu gebucht ist",
    async ({ kontenrahmen, versteuerung, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung });
      // Ob die Korrektur beim Ausbuchen noch offen (#3906) oder schon verrechnet war (#3862), ändert nichts
      for (const zuerst of ["ausbuchen", "verrechnen"] as const) {
        const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000, angaben });
        if (zuerst === "verrechnen") await verrechne(id, korrekturId, 5_350, "2025-10-04");
        await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
        expect(await benannt()).toEqual(AUSBUCHUNG);
        if (zuerst === "ausbuchen") await verrechne(id, korrekturId, 5_350, "2025-10-06");
        expect(await benannt()).toEqual(AUSBUCHUNG);
        const rest = 124_350 - TEILZAHLUNG - SKONTO;
        const transactionId = await zahle(id, rest, "2025-10-08");
        expect(await benannt()).toEqual(versteuerung === "ist" ? ZAHLUNGEN : AUSBUCHUNG);
        expect(await benannt(2026)).toEqual([]);

        const [zahlung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId}`;
        await u.bank.reverseAllocation(actor, zahlung!.id, "2025-10-08");
        await aufheben(id, "2025-10-20");
        await ausbuchen("skonto", id, "2025-10-20", SKONTO);
        await u.bank.allocate(actor, { kind: "invoice", transactionId, invoiceId: id, amount: rest });
        expect(await benannt()).toEqual([]);
      }
    },
    60_000,
  );

  it.each(ARTEN)(
    "$kontenrahmen/$versteuerung, $leistungsdatum: Fehlt nur die Zeile zum zurückgenommenen Satz, zählt, ob die Umsatzsteuer falsch steht",
    async ({ kontenrahmen, versteuerung, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung });
      // Bei Soll mit Leistungsdatum verteilt der Anzahlungsplan das Skonto bis zur Verrechnung über die volle Rechnung
      const falsch = versteuerung === "soll" && angaben !== undefined;
      for (const bezahlt of [0, TEILZAHLUNG]) {
        const { id, korrekturId } = await mitOffenerKorrektur({ netto: 10_000, bezahlt, angaben });
        await alteAusbuchung(id, NUR_19, { date: "2025-10-05" });
        expect(await benannt()).toEqual(
          falsch
            ? [
                ["2025-10", "Ausbuchung 19", 1_835, 2_000],
                ["2025-10", "Ausbuchung 7", 184, 0],
              ]
            : [],
        );
        await verrechne(id, korrekturId, 10_700, "2025-10-06");
        expect(await benannt()).toEqual([]);
        await zahle(id, 119_000 - 2_380 - bezahlt, "2025-10-08");
        expect(await benannt()).toEqual([]);
      }
    },
    60_000,
  );

  it.each(ARTEN)(
    "$kontenrahmen/$versteuerung, $leistungsdatum: Eine zweite Ausbuchung von früher lässt die erste nicht verschwinden",
    async ({ kontenrahmen, versteuerung, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000, angaben });
      await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
      await verrechne(id, korrekturId, 5_350, "2025-10-06");
      // 10,00 € verteilt wie der ganze Rest von 1.243,50 €
      const zweites = [
        { rate: 1900, base: 804, tax: 152 },
        { rate: 700, base: 41, tax: 3 },
      ] satisfies TaxShare[];
      await alteAusbuchung(id, zweites, { date: "2025-10-20" });
      await zahle(id, 124_350 - TEILZAHLUNG - SKONTO - 1_000, "2025-11-05");
      expect(await benannt()).toEqual(
        versteuerung === "ist"
          ? [
              ["2025-11", "Zahlung 19", 96_026 - 804, 98_000 - 804],
              ["2025-11", "Zahlung 7", 7_096 - 41, 4_900 - 41],
            ]
          : [
              ["2025-10", "Ausbuchung 19", 3_974 + 804, 2_000 + 804],
              ["2025-10", "Ausbuchung 7", -2_096 + 41, 100 + 41],
            ],
      );
    },
    60_000,
  );

  it("Soll: Der Forderungsausfall des Rests von früher gleicht das Skonto nicht aus", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000 });
    await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
    await verrechne(id, korrekturId, 5_350, "2025-10-06");
    // 623,63 €, je Satz der Rest nach dem schon Erfassten: 1.000,00 − 458,75 − 39,74 € und 50,00 − 45,87 + 20,96 €
    const ausfall = [
      { rate: 1900, base: 50_151, tax: 9_528 },
      { rate: 700, base: 2_508, tax: 176 },
    ] satisfies TaxShare[];
    await alteAusbuchung(id, ausfall, { kind: "forderungsausfall", date: "2025-11-05" });
    // Bezahlt sind 595,00 € von 1.243,50 €, also 478,49 € zu 19 % und 23,92 € zu 7 %; den Rest dürfen die Ausbuchungen mindern
    expect(await benannt()).toEqual([
      ["2025-10", "Ausbuchung 19", 3_974 + 50_151, 100_000 - 47_849],
      ["2025-10", "Ausbuchung 7", -2_096 + 2_508, 5_000 - 2_392],
    ]);
  }, 60_000);

  it("Soll: Ein Cent Unterschied aus der alten Rundung ist kein Fehler", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const id = await beleg([{ netto: 30_887, satz: 1900 }], "2025-09-01");
    await zahle(id, 20_000, "2025-09-05");
    await beleg([{ netto: -5_000, satz: 1900 }], "2025-09-10", id);
    // Neu gebucht wären es 90,81 € und 17,25 €
    await alteAusbuchung(id, [{ rate: 1900, base: 9_080, tax: 1_726 }], { kind: "forderungsausfall", date: "2025-10-05" });
    expect(await benannt()).toEqual([]);
  }, 60_000);

  it.each(["soll", "ist"] as const)(
    "%s: Eine Korrektur, die erst nach der Ausbuchung kam, zählt für sie nicht",
    async (versteuerung) => {
      await firma(u, { kontenrahmen: "SKR04", versteuerung });
      const id = await rechnungMitTeilzahlung();
      await ausbuchen("skonto", id, "2025-09-08", 2_594);
      await korrigiere(id, 5_000);
      await ausbuchen("skonto", id, "2025-09-12", 1_000);
      expect(await benannt()).toEqual([]);
    },
    60_000,
  );

  it("Soll mit Leistungsdatum: Ist die Korrektur erstattet statt verrechnet, bleibt die alte Ausbuchung nach einem neuen Skonto genannt", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const { id, korrekturId } = await mitOffenerKorrektur({ netto: 10_000, bezahlt: 0, angaben: LEISTUNG });
    await alteAusbuchung(id, NUR_19, { date: "2025-10-05" });
    await zahle(korrekturId, -10_700, "2025-10-06");
    await ausbuchen("skonto", id, "2025-10-07", 2_380);
    expect(await benannt()).toHaveLength(2);
    await aufheben(id, "2025-10-08", 1);
    await aufheben(id, "2025-10-08");
    await ausbuchen("skonto", id, "2025-10-08", 2 * 2_380);
    expect(await benannt()).toEqual([]);
    // Die erstattete Korrektur zählt wie eine verrechnete (#4136): 47,60 € sind 40,00 € zu 19 %
    const { kz81, kz86 } = await kennzahlen(10, 2025);
    expect([kz81, kz86]).toEqual([-4_000, 0]);
  }, 60_000);

  it.each(ARTEN)(
    "$kontenrahmen/$versteuerung, $leistungsdatum: Richtig gebuchte Ausbuchungen nennt der Abgleich nicht",
    async ({ kontenrahmen, versteuerung, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung });
      // Krumme Beträge, damit jede Rundung vorkommt
      const eine = await mitOffenerKorrektur({ netto: 5_000, bezahlt: 33_333, angaben });
      for (const [i, betrag] of [1_043, 777, 1_386].entries()) await ausbuchen("skonto", eine.id, `2025-10-0${i + 1}`, betrag);
      await verrechne(eine.id, eine.korrekturId, 2_111, "2025-10-05");
      await ausbuchen("skonto", eine.id, "2025-10-06", 997);
      await zahle(eine.id, 11_111, "2025-10-07");
      await ausbuchen("forderungsausfall", eine.id, "2025-10-08");

      const zwei = await mitOffenerKorrektur({ netto: 3_333, angaben });
      const zweite = await korrigiere(zwei.id, 6_667, angaben);
      await zahle(zweite, -1_234, "2025-10-01");
      await ausbuchen("skonto", zwei.id, "2025-10-02", 2_019);
      await zahle(zwei.id, 10_001, "2025-10-03");
      await ausbuchen("skonto", zwei.id, "2025-10-04", 503);

      // Korrektur über beide Sätze, teils verrechnet und teils erstattet: Beides ist einzeln gerundet gebucht
      for (const { erstattet, skonto } of [
        { erstattet: 374, skonto: 98_765 },
        { erstattet: 538, skonto: 98_765 },
        { erstattet: 784, skonto: 100_003 },
      ]) {
        const drei = await beleg(
          [
            { netto: 100_000, satz: 1900 },
            { netto: 10_000, satz: 700 },
          ],
          "2025-09-01",
          undefined,
          angaben,
        );
        const dritte = await beleg(
          [
            { netto: -3_333, satz: 1900 },
            { netto: -2_222, satz: 700 },
          ],
          "2025-09-10",
          drei,
          angaben,
        );
        await verrechne(drei, dritte, 1_003, "2025-10-01");
        await zahle(dritte, -erstattet, "2025-10-02");
        await ausbuchen("skonto", drei, "2025-10-03", skonto);
      }
      expect(await benannt()).toEqual([]);
    },
    60_000,
  );

  it.each(ARTEN)(
    "$kontenrahmen/$versteuerung, $leistungsdatum: Zieht der Kunde Korrektur und Skonto in einer Zahlung ab, stimmt die Verteilung",
    async ({ kontenrahmen, versteuerung, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrekturId } = await mitOffenerKorrektur({ netto: 3_333, bezahlt: 0, angaben });
      const transactionId = await umsatz(u, 122_787, "2025-10-05");
      await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: id }, rest: "skonto", korrekturen: [korrekturId] });
      expect(await benannt()).toEqual([]);
    },
    60_000,
  );

  it.each([
    { versteuerung: "soll", leistungsdatum: "ohne Leistungsdatum", angaben: undefined },
    { versteuerung: "soll", leistungsdatum: "mit Leistungsdatum", angaben: LEISTUNG },
    { versteuerung: "ist", leistungsdatum: "ohne Leistungsdatum", angaben: undefined },
  ] as const)(
    "$versteuerung, $leistungsdatum: Hat ein neues Skonto das alte ausgeglichen und wird nur das alte aufgehoben, ist das neue falsch",
    async ({ versteuerung, angaben }) => {
      await firma(u, { kontenrahmen: "SKR04", versteuerung });
      const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000, angaben });
      await verrechne(id, korrekturId, 5_350, "2025-09-15");
      await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
      await ausbuchen("skonto", id, "2025-11-01", 1_000);
      expect(await benannt()).toEqual([]);
      await aufheben(id, "2025-11-15");
      // 10,00 € sind 8,04 € zu 19 % und 0,41 € zu 7 %; gebucht ist dazu der Ausgleich von 19,74 € und 21,96 €
      const skonto = [
        ["2025-11", "Ausbuchung 19", 804 - 1_974, 804],
        ["2025-11", "Ausbuchung 7", 41 + 2_196, 41],
      ];
      expect(await benannt()).toEqual(skonto);
      await zahle(id, 124_350 - TEILZAHLUNG - 1_000, "2025-12-01");
      const gemeldet = [
        ["2025-12", "Zahlung 19", 99_196 + 1_974, 99_196],
        ["2025-12", "Zahlung 7", 4_959 - 2_196, 4_959],
      ];
      expect(await benannt()).toEqual(versteuerung === "ist" ? gemeldet : skonto);
    },
    60_000,
  );

  it("Soll in Fremdwährung: Die Kursdifferenz meldet keine Umsatzsteuer und zählt nicht zum genannten Entgelt", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const usd = { currency: "USD", exchangeRate: "1.0837" };
    const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000, bezahlt: 55_000, angaben: usd });
    await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-04" });
    expect(await benannt()).toEqual(AUSBUCHUNG);
    const [gutschrift] = await u.sql<{ gross: number }[]>`select gross from invoices where id = ${korrekturId}`;
    await zahle(korrekturId, Number(gutschrift!.gross), "2025-10-05");
    const transactionId = await umsatz(u, 55_000, "2025-10-06");
    await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: id }, rest: "kursdifferenz" });
    expect(await benannt()).toEqual(AUSBUCHUNG);
  }, 60_000);

  it("Ist: Fehlt nur dem Skonto der neue Satz einer verrechneten Korrektur, nennt der Abgleich das Skonto", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "ist" });
    const id = await rechnung();
    await verrechne(id, await korrektur(id));
    // 2 % von 1.297,00 €; richtig sind 20,00 € zu 19 % und 2,00 € zu 7 %
    await alteAusbuchung(id, [{ rate: 1900, base: 2_180, tax: 414 }]);
    expect(await benannt(2026)).toEqual([
      ["2026-10", "Ausbuchung 19", 2_180, 2_000],
      ["2026-10", "Ausbuchung 7", 0, 200],
    ]);
  }, 60_000);

  it.each(["soll", "ist"] as const)(
    "%s: Fehlt einer zweiten Buchung auch der neue Satz, steht die Rechnung nur einmal da; ohne diese wieder das Skonto",
    async (versteuerung) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000 });
      await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
      await verrechne(id, korrekturId, 5_350, "2025-10-06");
      await verrechne(id, await aufNull(id, "2025-10-10"), 1_900, "2025-10-11");
      if (versteuerung === "soll") await alteAusbuchung(id, OHNE_NEUEN_SATZ, { date: "2025-10-12" });
      else await alteZahlung(await zahle(id, 1_190, "2025-10-12"), OHNE_NEUEN_SATZ);
      const name = versteuerung === "soll" ? "Ausbuchung nach der Korrektur" : "Zahlung nach der Verrechnung";
      expect((await genannt(2025)).map((z) => z.posten.replace(/^Rechnung \S+ /, ""))).toEqual([19, 7, 0].map((satz) => `(${name}): Entgelt zu ${satz} %`));

      if (versteuerung === "soll") await aufheben(id, "2025-10-13", 1);
      else {
        const [zahlung] = await u.sql<{ id: string }[]>`select id from allocations where invoice_id = ${id} order by created_at desc limit 1`;
        await u.bank.reverseAllocation(actor, zahlung!.id, "2025-10-13");
      }
      expect(await benannt()).toEqual(AUSBUCHUNG);
    },
    60_000,
  );

  it.each([
    { kontenrahmen: "SKR03", versteuerung: "soll", zweite: "auf 7 %", satz: 700, brutto: 1_200, angaben: undefined },
    { kontenrahmen: "SKR04", versteuerung: "soll", zweite: "auf 7 %, mit Leistungsdatum", satz: 700, brutto: 1_200, angaben: LEISTUNG },
    { kontenrahmen: "SKR03", versteuerung: "soll", zweite: "auf 0 %", satz: 0, brutto: 1_900, angaben: undefined },
    { kontenrahmen: "SKR04", versteuerung: "ist", zweite: "auf 7 %", satz: 700, brutto: 1_200, angaben: undefined },
  ] as const)(
    "$versteuerung, $kontenrahmen: Fehlt der neue Satz der verrechneten Korrektur, bleibt das Skonto genannt, auch wenn eine zweite $zweite offen war (bis v0.16)",
    async ({ satz, brutto, angaben, ...art }) => {
      await firma(u, art);
      const position = (netto: number, steuersatz: 1900 | 700 | 0) => ({ netto, satz: steuersatz });
      const id = await beleg([position(100_000, 1900), position(10_000, 1900), position(10_000, 1900)], "2025-09-01", undefined, angaben);
      const umstellen = (auf: 700 | 0, datum: string) => beleg([position(-10_000, 1900), position(10_000, auf)], datum, id, angaben);
      await verrechne(id, await umstellen(700, "2025-09-10"), 1_200, "2025-09-12");
      const zweite = await umstellen(satz, "2025-09-15");
      await alteAusbuchung(id, [{ rate: 1900, base: 2_380, tax: 452 }], { date: "2025-10-05" });
      // 28,32 € nach dem Stand der ersten Korrektur: 1.100,00 € zu 19 % und 100,00 € zu 7 %
      const falsch = [
        ["2025-10", "Ausbuchung 19", 2_380, 2_200],
        ["2025-10", "Ausbuchung 7", 0, 200],
      ];
      expect(await benannt()).toEqual(falsch);
      await verrechne(id, zweite, brutto, "2025-10-10");
      expect(await benannt()).toEqual(falsch);
    },
    60_000,
  );

  it.each([
    { kontenrahmen: "SKR03", versteuerung: "soll" },
    { kontenrahmen: "SKR04", versteuerung: "ist" },
  ] as const)(
    "$versteuerung, $kontenrahmen: Trägt das Skonto den Unterschied der Teilzahlung mit, bleibt es genannt, auch wenn eine zweite Korrektur mit neuem Satz offen war (bis v0.16)",
    async (art) => {
      await firma(u, art);
      const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000 });
      await verrechne(id, korrekturId, 5_350, "2025-09-15");
      await aufNull(id, "2025-09-20");
      await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
      expect(await benannt()).toEqual(AUSBUCHUNG);
    },
    60_000,
  );
});
