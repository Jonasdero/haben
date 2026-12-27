import { ACCOUNTS } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, gebuchteAnteile, ohneAbweichung, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";
import { neuerSatz, NICHTS, type Angaben } from "./test-neuer-satz.ts";

/*
 * Skonto und Forderungsausfall nach einer Korrektur, die dem Kunden erstattet ist (#4136): Sie mindern die Entgelte, die nach
 * der Korrektur übrig sind (§ 17 Abs. 1 und Abs. 2 Nr. 1 UStG), genau wie bei einer offenen oder verrechneten Korrektur.
 *
 * Rechnung über 1.000,00 € zu 19 % und 100,00 € zu 7 % netto (1.297,00 €), Korrektur zu 7 %.
 */

const LEISTUNG = { serviceFrom: "2026-08-01", serviceTo: "2026-08-31" };
const TEILZAHLUNG = 59_500;
const LEER = { 1900: 0, 700: 0 };
const NUR_19 = { ...NICHTS, kz81: 98_000, tax81: 18_620 };

const ARTEN = (["SKR03", "SKR04"] as const).flatMap((kontenrahmen) =>
  (["ist", "soll"] as const).flatMap((versteuerung) =>
    [
      { leistungsdatum: "ohne Leistungsdatum", angaben: undefined },
      { leistungsdatum: "mit Leistungsdatum", angaben: LEISTUNG },
    ].map((fall) => ({ kontenrahmen, versteuerung, ...fall })),
  ),
);
const SOLL = ARTEN.filter((art) => art.versteuerung === "soll");
const IST = ARTEN.filter((art) => art.versteuerung === "ist");

/** Was von der Korrektur vor der Ausbuchung erstattet und verrechnet ist, als Anteil; der Rest ist noch offen */
const STAENDE = [
  { stand: "offen", erstattet: 0, verrechnet: 0 },
  { stand: "verrechnet", erstattet: 0, verrechnet: 1 },
  { stand: "erstattet", erstattet: 1, verrechnet: 0 },
  { stand: "halb erstattet, halb offen", erstattet: 0.5, verrechnet: 0 },
  { stand: "halb erstattet, halb verrechnet", erstattet: 0.5, verrechnet: 0.5 },
];

describe.skipIf(!testDatabaseUrl)("Ausbuchung nach einer erstatteten Korrektur (Postgres, #4136)", () => {
  const u = umgebung();
  const { beleg, verrechne, zahle, kennzahlen, nichtFaellig, einnahmen } = neuerSatz(u);

  const rechnung = (angaben?: Angaben) =>
    beleg(
      [
        { netto: 100_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ],
      "2026-09-01",
      undefined,
      angaben,
    );

  /** Rechnung, Teilzahlung und eine Korrektur über `netto` zu 7 %, dem Kunden ganz erstattet */
  async function mitErstatteter({ netto = 10_000, bezahlt = 0, angaben }: { netto?: number; bezahlt?: number; angaben?: Angaben }) {
    const id = await rechnung(angaben);
    if (bezahlt) await zahle(id, bezahlt, "2026-09-05");
    const korrekturId = await beleg([{ netto: -netto, satz: 700 }], "2026-09-10", id, angaben);
    await zahle(korrekturId, -Math.round(netto * 1.07), "2026-09-20");
    return id;
  }

  const ausbuchen = (kind: "skonto" | "forderungsausfall", invoiceId: string, amount?: number, date = "2026-10-05") =>
    u.bank.writeOff(actor, { kind, invoiceId, date, amount });

  /** Voranmeldungen August bis November zusammen */
  async function gemeldet() {
    const summe = { ...NICHTS };
    for (const monat of [8, 9, 10, 11]) {
      const zahlen = await kennzahlen(monat);
      for (const kz of ["kz81", "tax81", "kz86", "tax86"] as const) summe[kz] += zahlen[kz];
    }
    return summe;
  }

  const anteile = async (id: string) => Object.fromEntries((await gebuchteAnteile(u, id)).shares);

  it.each(STAENDE.flatMap((stand) => (["ist", "soll"] as const).map((versteuerung) => ({ ...stand, versteuerung }))))(
    "$versteuerung, Korrektur $stand: Das Skonto mindert jeden Satz gleich",
    async ({ versteuerung, erstattet, verrechnet }) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      for (const bezahlt of [0, TEILZAHLUNG]) {
        const id = await rechnung();
        if (bezahlt) await zahle(id, bezahlt, "2026-09-05");
        const korrekturId = await beleg([{ netto: -5_000, satz: 700 }], "2026-09-10", id);
        if (erstattet) await zahle(korrekturId, -5_350 * erstattet, "2026-09-20");
        if (verrechnet) await verrechne(id, korrekturId, 5_350 * verrechnet, "2026-09-21");
        // 2 % von 1.243,50 €: 1.000,00 € zu 19 % und 50,00 € zu 7 % sind nach der Korrektur übrig
        await ausbuchen("skonto", id, 2_487);
        expect(await anteile(id)).toEqual({ 1900: { base: 2_000, tax: 380 }, 700: { base: 100, tax: 7 } });
      }
    },
    60_000,
  );

  it.each(ARTEN)(
    "$kontenrahmen/$versteuerung, $leistungsdatum: Nimmt die Korrektur den Satz ganz zurück, mindert das Skonto nur den anderen",
    async ({ kontenrahmen, versteuerung, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const id = await mitErstatteter({ angaben });
      await ausbuchen("skonto", id, 2_380);
      expect(await anteile(id)).toEqual({ 1900: { base: 2_000, tax: 380 }, 700: { base: 0, tax: 0 } });
      if (versteuerung === "soll") expect(await gemeldet()).toEqual(NUR_19);
      await zahle(id, 129_700 - 2_380, "2026-10-08");
      expect(await gemeldet()).toEqual(NUR_19);
      expect(await nichtFaellig()).toEqual(LEER);
    },
    60_000,
  );

  it.each(ARTEN.flatMap((art) => (["Bank", "Kasse"] as const).map((weg) => ({ ...art, weg }))))(
    "$kontenrahmen/$versteuerung, $leistungsdatum, $weg: Zahlung und Rest als Skonto in einem Schritt",
    async ({ kontenrahmen, versteuerung, angaben, weg }) => {
      await firma(u, { kontenrahmen, versteuerung });
      let erwartet = { ...NICHTS };
      for (const bezahlt of [0, TEILZAHLUNG]) {
        const id = await mitErstatteter({ bezahlt, angaben });
        const amount = 129_700 - bezahlt - 2_380;
        if (weg === "Bank") {
          const transactionId = await umsatz(u, amount, "2026-10-06");
          await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: id }, rest: "skonto" });
        } else {
          await u.bank.createCashInvoiceEntry(actor, { invoiceId: id, date: "2026-10-06", amount, skonto: true, restBetrag: 2_380 }, "2026-12-31");
        }
        expect(await anteile(id)).toEqual({ 1900: { base: 2_000, tax: 380 }, 700: { base: 0, tax: 0 } });
        erwartet = { ...erwartet, kz81: erwartet.kz81 + 98_000, tax81: erwartet.tax81 + 18_620 };
        expect(await gemeldet()).toEqual(erwartet);
        expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: erwartet.kz81, vereinnahmteUst: erwartet.tax81 });
        expect(await nichtFaellig()).toEqual(LEER);
      }
    },
    60_000,
  );

  it.each(SOLL)(
    "$kontenrahmen/soll, $leistungsdatum: Der Forderungsausfall nach einer Teilzahlung mindert nur den verbliebenen Satz",
    async ({ kontenrahmen, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung: "soll" });
      const id = await mitErstatteter({ bezahlt: TEILZAHLUNG, angaben });
      await ausbuchen("forderungsausfall", id);
      // Bezahlt sind unter dem Strich 595,00 − 107,00 = 488,00 €, alles für die Leistung zu 19 %
      expect(await gemeldet()).toEqual({ ...NICHTS, kz81: 41_008, tax81: 7_792 });
      expect(await nichtFaellig()).toEqual(LEER);
    },
    60_000,
  );

  it.each(IST)(
    "$kontenrahmen/ist, $leistungsdatum: Der Ausfall des ganzen Rests ändert nichts an den Zahlungen und räumt „Umsatzsteuer nicht fällig“",
    async ({ kontenrahmen, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung: "ist" });
      const id = await mitErstatteter({ bezahlt: TEILZAHLUNG, angaben });
      const bezahlt = await gemeldet();
      await ausbuchen("skonto", id, 2_380);
      await ausbuchen("forderungsausfall", id, undefined, "2026-11-05");
      expect(await gemeldet()).toEqual(bezahlt);
      expect(await nichtFaellig()).toEqual(LEER);
    },
    60_000,
  );

  // Hat der Kunde mehr zurückbekommen als bezahlt, übersteigt der ganze Rest das Entgelt nach der Korrektur. Übrig bleibt genau
  // die Erstattung zu 7 %, nicht ein Teil davon zu 19 %
  it.each(ARTEN)(
    "$kontenrahmen/$versteuerung, $leistungsdatum: Fällt ohne Zahlung alles aus, bleibt die Erstattung mit ihrem Satz",
    async ({ kontenrahmen, versteuerung, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const id = await mitErstatteter({ angaben });
      await ausbuchen("skonto", id, 2_380);
      await ausbuchen("forderungsausfall", id, undefined, "2026-11-05");
      expect(await anteile(id)).toEqual({ 1900: { base: 100_000, tax: 19_000 }, 700: { base: 10_000, tax: 700 } });
      expect(await gemeldet()).toEqual({ ...NICHTS, kz86: -10_000, tax86: -700 });
      expect(await nichtFaellig()).toEqual(LEER);
    },
    60_000,
  );

  it("Soll: Mehr erstattet als bezahlt, auch ein Teil über dem Entgelt nach der Korrektur geht auf", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const id = await rechnung();
    const korrekturId = await beleg([{ netto: -100_000, satz: 1900 }], "2026-09-10", id);
    await zahle(korrekturId, -119_000, "2026-09-20");
    // Übrig sind nach der Korrektur nur 107,00 €, ausgebucht werden 200,00 €
    await ausbuchen("skonto", id, 20_000);
    expect(await anteile(id)).toEqual({ 1900: { base: 15_420, tax: 2_930 }, 700: { base: 1_542, tax: 108 } });
    await ausbuchen("forderungsausfall", id, undefined, "2026-11-05");
    expect(await gemeldet()).toEqual({ ...NICHTS, kz81: -100_000, tax81: -19_000 });
  }, 60_000);

  it.each(["ist", "soll"] as const)(
    "%s: Zieht der Kunde eine offene Korrektur und Skonto ab, zählt auch die schon erstattete",
    async (versteuerung) => {
      await firma(u, { kontenrahmen: "SKR04", versteuerung });
      const id = await mitErstatteter({ netto: 5_000 });
      const zweite = await beleg([{ netto: -5_000, satz: 700 }], "2026-09-22", id);
      const transactionId = await umsatz(u, 129_700 - 5_350 - 2_380, "2026-10-06");
      await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: id }, rest: "skonto", korrekturen: [zweite] });
      expect(await anteile(id)).toEqual({ 1900: { base: 2_000, tax: 380 }, 700: { base: 0, tax: 0 } });
      expect(await gemeldet()).toEqual(NUR_19);
      expect(await nichtFaellig()).toEqual(LEER);
    },
    60_000,
  );

  it("Soll: Verzichtet der Kunde auf die Gutschrift und du buchst sie aus, zählt die Korrektur nicht mehr", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const id = await rechnung();
    const korrekturId = await beleg([{ netto: -10_000, satz: 700 }], "2026-09-10", id);
    await ausbuchen("skonto", korrekturId, -10_700, "2026-09-20");
    await ausbuchen("skonto", id, 2_594);
    expect(await anteile(id)).toEqual({ 1900: { base: 2_000, tax: 380 }, 700: { base: 200, tax: 14 } });
  }, 60_000);

  it("Soll: Führt die erstattete Korrektur einen neuen Satz ein, bleibt das Skonto bei den Sätzen der Rechnung", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const id = await beleg([{ netto: 100_000, satz: 1900 }], "2026-09-01");
    const korrekturId = await beleg(
      [
        { netto: -10_000, satz: 1900 },
        { netto: 10_000, satz: 700 },
      ],
      "2026-09-10",
      id,
    );
    await zahle(korrekturId, -1_200, "2026-09-20");
    await ausbuchen("skonto", id, 2_380);
    expect(await anteile(id)).toEqual({ 1900: { base: 2_000, tax: 380 } });
  }, 60_000);

  it("Soll: Eine Kursdifferenz auf der erstatteten Korrektur ändert das Entgelt nicht", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const angaben = { currency: "USD", exchangeRate: "1.0000" };
    const id = await rechnung(angaben);
    const korrekturId = await beleg([{ netto: -10_000, satz: 700 }], "2026-09-10", id, angaben);
    const transactionId = await umsatz(u, -10_200, "2026-09-20");
    await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: korrekturId }, rest: "kursdifferenz" });
    await ausbuchen("skonto", id, 2_380);
    expect(await anteile(id)).toEqual({ 1900: { base: 2_000, tax: 380 }, 700: { base: 0, tax: 0 } });
  }, 60_000);

  it("Soll ohne Korrektur: Mit einer Steuerzeile über 0,00 € meldet die Voranmeldung das Skonto wie gebucht", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const id = await beleg(
      [
        { netto: 100_000, satz: 1900 },
        { netto: 5_000, satz: 700 },
        { netto: -5_000, satz: 700 },
      ],
      "2026-09-01",
    );
    await zahle(id, 50_000, "2026-09-05");
    await ausbuchen("skonto", id, 1_500);
    expect(await anteile(id)).toEqual({ 1900: { base: 1_260, tax: 240 }, 700: { base: 0, tax: 0 } });
    await ohneAbweichung(u);
  }, 60_000);

  it.each(IST)(
    "$kontenrahmen/ist, $leistungsdatum: Zahlung und Rest als Forderungsausfall in einem Schritt, auch in der EÜR",
    async ({ kontenrahmen, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung: "ist" });
      const id = await mitErstatteter({ angaben });
      const transactionId = await umsatz(u, TEILZAHLUNG, "2026-10-06");
      await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: id }, rest: "forderungsausfall" });
      // Bezahlt sind unter dem Strich 595,00 − 107,00 = 488,00 €, alles für die Leistung zu 19 %
      expect(await gemeldet()).toEqual({ ...NICHTS, kz81: 41_008, tax81: 7_792 });
      expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 41_008, vereinnahmteUst: 7_792 });
    },
    60_000,
  );

  // Eine Ausbuchung nach einer einzeln gebuchten Zahlung berichtigt diese nicht (#3962); rechnungen-korrigieren.md nennt diesen Weg
  it.each(["skonto", "forderungsausfall"] as const)(
    "Ist, erst die Zahlung, dann %s: Aufgehoben und zusammen neu gebucht stimmt die Voranmeldung",
    async (kind) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
      const id = await mitErstatteter({});
      const transactionId = await zahle(id, 129_700 - 2_380, "2026-10-06");
      await ausbuchen(kind, id, 2_380, "2026-10-07");
      const [ausbuchung] = await u.sql<{ id: string }[]>`select id from write_offs where invoice_id = ${id}`;
      await u.bank.reverseWriteOff(actor, ausbuchung!.id, "2026-10-08");
      const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${transactionId}`;
      await u.bank.reverseAllocation(actor, zuordnung!.id, "2026-10-06");
      await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: id }, rest: kind });
      expect(await gemeldet()).toEqual(NUR_19);
      expect(await nichtFaellig()).toEqual(LEER);
    },
    60_000,
  );

  it("Ist, zwei KOST1: „Umsatzsteuer nicht fällig“ steht auch je KOST1 auf null, auf den Cent", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const { createCostCenter } = await import("../kostenstellen/index.ts");
    const a = await createCostCenter(actor, { dimension: "kost1", code: "E1", name: "A" });
    const b = await createCostCenter(actor, { dimension: "kost1", code: "E2", name: "B" });
    const id = await beleg(
      [
        { netto: 60_000, satz: 1900, kost1Id: a },
        { netto: 30_049, satz: 1900, kost1Id: b },
        { netto: 3_798, satz: 700, kost1Id: a },
        { netto: 6_347, satz: 700, kost1Id: b },
      ],
      "2026-09-01",
    );
    await zahle(id, 40_245, "2026-09-05");
    const korrekturId = await beleg(
      [
        { netto: -3_798, satz: 700, kost1Id: a },
        { netto: -2_794, satz: 700, kost1Id: b },
      ],
      "2026-09-10",
      id,
    );
    const brutto = async (rechnungId: string) => (await u.sql<{ gross: number }[]>`select gross::int from invoices where id = ${rechnungId}`)[0]!.gross;
    await zahle(korrekturId, await brutto(korrekturId), "2026-09-20");
    const transactionId = await umsatz(u, (await brutto(id)) - 40_245 - 1_843, "2026-10-08");
    await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: id }, rest: "skonto" });
    const { ustNichtFaellig } = ACCOUNTS.SKR03;
    expect(
      await u.sql`select account, kost1, sum(credit - debit)::int as saldo from journal_lines
        where account in ${u.sql([ustNichtFaellig[1900], ustNichtFaellig[700]])} group by 1, 2 having sum(credit - debit) <> 0`,
    ).toEqual([]);
  }, 60_000);
});
