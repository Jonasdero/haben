import { afterEach, describe, expect, it, vi } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { FAELLE, type Fall, kost1Korrektur, LEHRE, minus, NACHGETRAGEN, OHNE, type Position, PV, SIEBEN } from "./test-kost1-korrektur.ts";
import { actor, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";

/*
 * Skonto oder Forderungsausfall nach einer erstatteten Korrektur (#4180), zusammen mit der Zahlung oder davor: Voranmeldung und
 * EÜR je Betrieb nennen dasselbe, und eine zurückgenommene Kostenstelle trägt nichts davon.
 */

/** Bucht einen gemeinsamen Schritt wie vor #4180, ohne die KOST1 der Ausbuchung an der Zahlung */
const altfall = vi.hoisted(() => ({ an: false }));
vi.mock("../bank/ausbuchung-anteile.ts", async (importOriginal) => {
  const echt = await importOriginal<typeof import("../bank/ausbuchung-anteile.ts")>();
  return {
    ...echt,
    ausfallNachErstattung: async (...angaben: Parameters<typeof echt.ausfallNachErstattung>) => {
      const ausfall = await echt.ausfallNachErstattung(...angaben);
      return altfall.an && ausfall ? { ...ausfall, kost1: undefined } : ausfall;
    },
  };
});
afterEach(() => {
  altfall.an = false;
});

type Weg = "Bank" | "Kasse" | "Ausbuchung zuerst";
type Art = "skonto" | "forderungsausfall";
const WEGE: Weg[] = ["Bank", "Kasse", "Ausbuchung zuerst"];

describe.skipIf(!testDatabaseUrl)("Korrektur einer Kostenstelle erstattet, danach Zahlung und Ausbuchung (Postgres, #4180)", () => {
  const u = umgebung();
  const { firma, rechnung, korrektur, verrechne, zahle, steuer, kennzahlen, euer, genannt } = kost1Korrektur(u);

  const brutto = async (id: string) => (await u.sql<{ gross: number }[]>`select gross::int from invoices where id = ${id}`)[0]!.gross;

  /** `rest` ausbuchen und zahlen, was sonst noch offen ist (`offen`), am 6. Oktober */
  async function begleiche(weg: Weg, id: string, offen: number, art: Art, rest: number) {
    const date = "2026-10-06";
    const amount = offen - rest;
    if (weg === "Kasse") return u.bank.createCashInvoiceEntry(actor, { invoiceId: id, date, amount, skonto: true, restBetrag: rest }, "2026-12-31");
    if (weg === "Bank") {
      const transactionId = await umsatz(u, amount, date);
      return u.bank.allocateWithRest(actor, { transactionId, offen: amount, target: { kind: "invoice", invoiceId: id }, rest: art });
    }
    await u.bank.writeOff(actor, { kind: art, invoiceId: id, amount: rest, date });
    return zahle(id, amount, date);
  }

  interface Ablauf {
    positionen?: Position[];
    zurueck?: Position[];
    /** Vor der Korrektur als Skonto ausgebucht */
    frueher?: number;
    /** Vor der Korrektur bezahlt */
    vorher?: number;
    /** Von der Korrektur verrechnet statt erstattet */
    verrechnet?: number;
    art?: Art;
    rest?: number;
  }

  async function ablauf(fall: Fall, weg: Weg, { positionen, zurueck, frueher = 0, vorher = 0, verrechnet = 0, art = "skonto", rest = 2_380 }: Ablauf = {}) {
    await firma(fall);
    const id = await rechnung(positionen);
    if (frueher) await u.bank.writeOff(actor, { kind: "skonto", invoiceId: id, amount: frueher, date: "2026-09-03" });
    if (vorher) await zahle(id, vorher, "2026-09-05");
    const korrekturId = await korrektur(id, zurueck);
    if (verrechnet) await verrechne(id, korrekturId, verrechnet);
    await zahle(korrekturId, (await brutto(korrekturId)) + verrechnet, "2026-09-20");
    await begleiche(weg, id, (await brutto(id)) - frueher - vorher - verrechnet, art, rest);
  }

  /** Die letzte Zahlung auf die Rechnung aufheben, samt der Ausbuchung aus demselben Schritt */
  async function hebeAuf(weg: "Bank" | "Kasse", id: string) {
    const tabelle = u.sql(weg === "Bank" ? "allocations" : "cash_entries");
    const [letzte] = await u.sql<{ id: string }[]>`select id from ${tabelle} where invoice_id = ${id} order by created_at desc limit 1`;
    await (weg === "Bank" ? u.bank.reverseAllocation(actor, letzte!.id, "2026-10-08") : u.bank.reverseCashEntry(actor, letzte!.id, "2026-10-08"));
  }

  /** Umsatzsteuer, Voranmeldung und EÜR nennen je Betrieb dasselbe */
  async function erwarte(PV: [number, number], LEHRE: [number, number]) {
    const faellig = Object.fromEntries([["PV", PV[1]] as const, ["LEHRE", LEHRE[1]] as const].filter(([, tax]) => tax !== 0));
    expect(await steuer()).toEqual({ faellig, nichtFaellig: {} });
    expect(await kennzahlen()).toEqual({ PV, LEHRE, zusammen: [PV[0] + LEHRE[0], PV[1] + LEHRE[1]] });
    expect(await euer()).toEqual({ PV, LEHRE });
    expect(await genannt()).toEqual([]);
  }

  /** Umsatzsteuer der Voranmeldung und der EÜR je Betrieb gleich, das Entgelt bis auf die Rundung der Voranmeldung */
  async function erwarteWieVoranmeldung(rundung = 3) {
    const [{ zusammen, LEHRE }, einnahmen] = [await kennzahlen(), await euer()];
    // „PV“ ist der Betrieb für alles ohne Kostenstelle
    const jeBetrieb = { PV: [zusammen[0]! - LEHRE[0]!, zusammen[1]! - LEHRE[1]!], LEHRE };
    expect(einnahmen.PV![0]! + einnahmen.LEHRE![0]!).toBe(zusammen[0]);
    for (const name of ["PV", "LEHRE"] as const) {
      expect(einnahmen[name]![1]).toBe(jeBetrieb[name][1]);
      expect(Math.abs(einnahmen[name]![0]! - jeBetrieb[name][0]!)).toBeLessThanOrEqual(rundung);
    }
  }

  // 23,80 € sind 20,00 € und 3,80 € Umsatzsteuer
  it.each(FAELLE.flatMap((fall) => WEGE.map((weg) => ({ ...fall, weg }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung, $weg: Skonto mindert nur die Kostenstelle, der etwas bleibt",
    async ({ weg, ...fall }) => {
      await ablauf(fall, weg);
      await erwarte([98_000, 18_620], [0, 0]);
    },
    60_000,
  );

  it.each(FAELLE.flatMap((fall) => (["Bank", "Ausbuchung zuerst"] as const).map((weg) => ({ ...fall, weg }))))(
    "$kontenrahmen/$versteuerung, Leistung $leistung, $weg: ebenso ein Forderungsausfall",
    async ({ weg, ...fall }) => {
      await ablauf(fall, weg, { art: "forderungsausfall", rest: 59_500 });
      await erwarte([50_000, 9_500], [0, 0]);
    },
    60_000,
  );

  const SKR04 = FAELLE.filter((f) => f.kontenrahmen === "SKR04");
  const VARIANTEN: { name: string; angaben: Ablauf; PV: [number, number]; LEHRE: [number, number] }[] = [
    { name: "595,00 € vor der Korrektur bezahlt", angaben: { vorher: 59_500 }, PV: [98_000, 18_620], LEHRE: [0, 0] },
    { name: "die Korrektur teils verrechnet, teils erstattet", angaben: { verrechnet: 5_900 }, PV: [98_000, 18_620], LEHRE: [0, 0] },
    {
      name: "Korrektur mit neuem Steuersatz",
      angaben: { zurueck: [minus(LEHRE), { ...LEHRE, satz: 700 }] },
      PV: [98_000, 18_620],
      LEHRE: [10_000, 700],
    },
  ];
  it.each(SKR04.flatMap((fall) => WEGE.flatMap((weg) => VARIANTEN.map((v) => ({ ...fall, weg, ...v })))))(
    "$versteuerung, Leistung $leistung, $weg: $name",
    async ({ weg, name: _, angaben, PV, LEHRE, ...fall }) => {
      await ablauf(fall, weg, angaben);
      await erwarte(PV, LEHRE);
    },
    60_000,
  );

  // „PV“ ganz erstattet (1.190,00 €), 809,00 € bezahlt, 500,00 € fallen aus: mehr als die 119,00 €, die von „LEHRE“ bleiben. Der
  // Überschuss ist eine Erstattung zu „PV“, kein Ausfall bei „LEHRE“: Die Zahlung deckt 61,8 % der Rechnung, davon geht „PV“ ab
  it.each(SKR04.filter((f) => f.versteuerung === "ist"))(
    "Ist, Leistung $leistung: Fällt mehr aus, als nach der Korrektur bleibt, trägt es nicht die übrige Kostenstelle",
    async (fall) => {
      await ablauf(fall, "Bank", { zurueck: [minus(PV)], art: "forderungsausfall", rest: 50_000 });
      await erwarte([-38_197, -7_257], [6_180, 1_174]);
    },
    60_000,
  );

  // Nach der Korrektur bleiben „PV“ 1.000,00 € und „LEHRE“ 60,00 €, vom Skonto also 3,58 € und 0,22 € Umsatzsteuer. Die EÜR teilt
  // danach auch dessen Entgelt: 18,84 € und 1,16 €. Die Bemessung in der Voranmeldung rundet je nach Buchungsweg bis zu 3 Cent anders
  it.each(SKR04.flatMap((fall) => WEGE.map((weg) => ({ ...fall, weg }))))(
    "$versteuerung, Leistung $leistung, $weg: Nimmt die Korrektur nur einen Teil zurück, trägt die Kostenstelle ihren Anteil am Rest",
    async ({ weg, ...fall }) => {
      await ablauf(fall, weg, { zurueck: [{ ...LEHRE, netto: -4_000 }] });
      expect(await steuer()).toEqual({ faellig: { PV: 18_642, LEHRE: 1_118 }, nichtFaellig: {} });
      expect(await euer()).toEqual({ PV: [98_116, 18_642], LEHRE: [5_884, 1_118] });
      await erwarteWieVoranmeldung();
    },
    60_000,
  );

  // Vom Skonto entfallen 19,22 € und 3,65 € Umsatzsteuer auf 19 %, davon 1,75 € und 0,33 € auf „LEHRE“, 0,87 € und 0,06 € auf 7 %
  it.each(SKR04.flatMap((fall) => WEGE.map((weg) => ({ ...fall, weg }))))(
    "$versteuerung, Leistung $leistung, $weg: Hängt die Korrektur eine Position um, behält die neue Kostenstelle ihren Umsatz",
    async ({ weg, ...fall }) => {
      await ablauf(fall, weg, { positionen: [PV, OHNE, SIEBEN], zurueck: NACHGETRAGEN });
      expect(await steuer()).toEqual({ faellig: { PV: 19_012, LEHRE: 1_867 }, nichtFaellig: {} });
      expect(await euer()).toEqual({ PV: [103_165, 19_012], LEHRE: [9_826, 1_867] });
      await erwarteWieVoranmeldung();
    },
    60_000,
  );

  // „PV“ hier zu 7 %. Zum Betrieb „PV“ zählt auch der Umsatz ohne Kostenstelle; vom Skonto entfallen auf beide je 10,53 €
  it.each(SKR04.flatMap((fall) => WEGE.map((weg) => ({ ...fall, weg }))))(
    "$versteuerung, Leistung $leistung, $weg: Bleibt zu 19 % nur Umsatz ohne Kostenstelle, trägt ihn keine",
    async ({ weg, ...fall }) => {
      await ablauf(fall, weg, { positionen: [SIEBEN, LEHRE, OHNE] });
      const { zusammen } = await kennzahlen();
      expect((await steuer()).faellig.LEHRE).toBeUndefined();
      expect(await euer()).toEqual({ PV: zusammen, LEHRE: [0, 0] });
    },
    60_000,
  );

  const IST = FAELLE.filter((f) => f.versteuerung === "ist");
  it.each(IST.flatMap((fall) => (["Bank", "Kasse"] as const).flatMap((weg) => [0, 59_500].map((vorher) => ({ ...fall, weg, vorher })))))(
    "$kontenrahmen/Ist, Leistung $leistung, $weg, $vorher Cent vorher bezahlt: Aufheben nimmt genau zurück, was der Schritt gebucht hat",
    async ({ weg, vorher, ...fall }) => {
      await firma(fall);
      const id = await rechnung();
      if (vorher) await zahle(id, vorher, "2026-09-05");
      await zahle(await korrektur(id), -11_900, "2026-09-20");
      const [davorSteuer, davorEuer] = [await steuer(), await euer()];
      await begleiche(weg, id, 130_900 - vorher, "skonto", 2_380);
      await hebeAuf(weg, id);
      expect(await steuer()).toEqual(davorSteuer);
      expect(await euer()).toEqual(davorEuer);
      await begleiche(weg, id, 130_900 - vorher, "skonto", 2_380);
      await erwarte([98_000, 18_620], [0, 0]);
    },
    60_000,
  );

  // Gemessen mit dem Code vor #4180; `faellig` ist auch der Stand der Voranmeldung
  const ALT: { name: string; angaben: Ablauf; faellig: Record<string, number>; EUER: Record<"PV" | "LEHRE", [number, number]> }[] = [
    { name: "ganz zurückgenommen", angaben: {}, faellig: { PV: 18_655, LEHRE: -35 }, EUER: { PV: [98_182, 18_655], LEHRE: [-182, -35] } },
    {
      name: "teilweise zurückgenommen",
      angaben: { zurueck: [{ ...LEHRE, netto: -4_000 }] },
      faellig: { PV: 18_655, LEHRE: 1_105 },
      EUER: { PV: [98_182, 18_655], LEHRE: [5_818, 1_105] },
    },
    {
      name: "umgehängt",
      angaben: { positionen: [PV, OHNE, SIEBEN], zurueck: NACHGETRAGEN },
      faellig: { PV: 19_012, ohne: 1_867 },
      EUER: { PV: [102_991, 18_979], LEHRE: [10_000, 1_900] },
    },
    {
      name: "119,00 € Skonto davor, ganz zurückgenommen",
      angaben: { frueher: 11_900 },
      faellig: { PV: 16_928, LEHRE: -208 },
      EUER: { PV: [89_091, 16_928], LEHRE: [-1_091, -208] },
    },
    {
      name: "Nachlass auf „LEHRE“, „PV“ zum Teil zurückgenommen",
      angaben: { positionen: [PV, { ...PV, netto: 20_000 }, minus(LEHRE)], zurueck: [{ ...PV, netto: -20_000 }] },
      faellig: { PV: 18_585, LEHRE: -1_865 },
      EUER: { PV: [97_818, 18_585], LEHRE: [-9_818, -1_865] },
    },
    {
      name: "1.200,00 € Skonto davor, zum Teil umgehängt",
      angaben: {
        positionen: [PV, OHNE, SIEBEN],
        frueher: 120_000,
        zurueck: [{ ...OHNE, netto: -6_000 }, { ...LEHRE, netto: 6_000 }, minus({ ...SIEBEN, netto: 1_000 })],
      },
      faellig: { PV: 2_535, ohne: 246 },
      EUER: { PV: [9_369, 1_641], LEHRE: [6_000, 1_140] },
    },
  ];
  it.each(IST.flatMap((fall) => (["Bank", "Kasse"] as const).flatMap((weg) => ALT.map((alt) => ({ ...fall, weg, ...alt })))))(
    "$kontenrahmen/Ist, Leistung $leistung, $weg, $name: Ein vor #4180 gebuchter Schritt bleibt, auch in der EÜR; Aufheben und neu Buchen berichtigt ihn",
    async ({ weg, name: _, angaben, faellig, EUER, ...fall }) => {
      altfall.an = true;
      await ablauf(fall, weg, angaben);
      expect((await steuer()).faellig).toEqual(faellig);
      expect(await euer()).toEqual(EUER);
      altfall.an = false;
      const { id } = (await u.sql<{ id: string }[]>`select id from invoices where kind = 'rechnung'`)[0]!;
      await hebeAuf(weg, id);
      await begleiche(weg, id, (await brutto(id)) - (angaben.frueher ?? 0), "skonto", 2_380);
      // Zwei Cent Umsatzsteuer sind gut zehn Cent Entgelt
      await erwarteWieVoranmeldung(11);
      expect((await steuer()).faellig.LEHRE ?? 0).not.toBe(faellig.LEHRE ?? 0);
    },
    60_000,
  );
});
