import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { leeren, testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung, type Zeile } from "./test-korrektur-ausbuchung.ts";
import { neuerSatz } from "./test-neuer-satz.ts";
import { kleinunternehmerStand } from "./test-umsatz-stand.ts";
import { speichereAnteile, UEBER_ALLES } from "./test-zwei-saetze.ts";

/*
 * Skonto oder Forderungsausfall neben einer Korrektur (#3907), je KOST1: Die Kostenstellen teilen genau die Einnahmen der EÜR auf,
 * auch die Berichtigung am Tag der Verrechnung.
 */
describe.skipIf(!testDatabaseUrl)("EÜR nach Korrektur und Ausbuchung, je KOST1 (Postgres, #3907)", () => {
  const u = umgebung();
  const { verrechne, zahle, einnahmen } = neuerSatz(u);
  type Position = Zeile & { kost1?: "A" | "B" | "C" };
  const kost1Id = new Map<string, string>();

  // Einmal für alle Tests: Die Umgebung leert die Kostenstellen nicht, und ihr Leeren nähme das Bankkonto mit
  beforeAll(async () => {
    await leeren(u.sql)`truncate cost_centers cascade`;
    const { createCostCenter } = await import("../kostenstellen/index.ts");
    for (const code of ["A", "B", "C"]) kost1Id.set(code, await createCostCenter(actor, { dimension: "kost1", code, name: code }));
  });

  /** Beginn der Leistung auf jedem Beleg; mit ihm steht die Umsatzsteuer zuerst auf „nicht fällig“, jede Umbuchung ist eine weitere Zeile */
  // let: gilt für alle Belege eines Tests, beforeEach setzt es zurück
  let leistungAb: string | null = null;
  beforeEach(() => {
    leistungAb = null;
  });

  async function beleg(positionen: Position[], issueDate: string, correctsId?: string) {
    const lines = positionen.map((p) => ({
      description: "Leistung",
      quantity: 1000,
      unit: "Psch." as const,
      unitPrice: p.netto,
      taxRate: p.satz,
      kost1Id: p.kost1 ? kost1Id.get(p.kost1)! : null,
    }));
    const kopf = { contactId: u.contactId, issueDate, serviceFrom: leistungAb, serviceTo: null, paymentTermDays: 14, format: "zugferd" as const, note: "" };
    const draft = await u.invoices.createDraft(actor, { ...kopf, lines }, correctsId ? { kind: "korrektur", correctsId } : {});
    return (await u.invoices.finalizeInvoice(actor, draft.id, kleinunternehmerStand)).id;
  }

  /** Einnahmen der EÜR je KOST1 brutto, ohne Beträge von null */
  async function jeKost1(jahr = 2026) {
    const { gruppen } = await u.reports.kostenstellenBericht({ von: `${jahr}-01-01`, bis: `${jahr}-12-31`, seite: 1, modus: "euer" });
    return Object.fromEntries(gruppen.filter((g) => g.ertrag !== 0).map((g) => [g.kost1 ?? "ohne", g.ertrag]));
  }

  const POSITIONEN: Record<string, Position[]> = {
    "je Satz eine Kostenstelle": [
      { netto: 100_000, satz: 1900, kost1: "A" },
      { netto: 10_000, satz: 700, kost1: "B" },
    ],
    "19 % auf zwei Kostenstellen": [
      { netto: 60_000, satz: 1900, kost1: "A" },
      { netto: 40_000, satz: 1900, kost1: "C" },
      { netto: 10_000, satz: 700, kost1: "B" },
    ],
  };
  const ZU_7: Position[] = [{ netto: -10_000, satz: 700, kost1: "B" }];

  async function skontoVorVerrechnung(positionen: Position[]) {
    const id = await beleg(positionen, "2026-09-01");
    const korrektur = await beleg(ZU_7, "2026-09-10", id);
    await u.bank.writeOff(actor, { kind: "skonto", invoiceId: id, amount: 3_570, date: "2026-09-12" });
    await verrechne(id, korrektur, 10_700);
    await zahle(id, 115_430, "2026-10-06");
  }

  async function verrechnetNachAusfall(positionen: Position[]) {
    const id = await beleg(positionen, "2026-09-01");
    await zahle(id, 59_500, "2026-09-05");
    const korrektur = await beleg(ZU_7, "2026-09-10", id);
    await u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: id, amount: 59_500, date: "2026-10-05" });
    await verrechne(id, korrektur, 10_700, "2026-11-02");
  }

  /** 595,00 € bezahlt und verrechnet: Die Zahlung trägt noch 7 %, für die nach der Korrektur nichts mehr offen ist */
  async function teilzahlungVerrechnet(positionen: Position[]) {
    const id = await beleg(positionen, "2026-09-01");
    await zahle(id, 59_500, "2026-09-05");
    await verrechne(id, await beleg(ZU_7, "2026-09-10", id), 10_700);
    return id;
  }

  async function skontoNachVerrechnung(positionen: Position[]) {
    const id = await teilzahlungVerrechnet(positionen);
    await u.bank.writeOff(actor, { kind: "skonto", invoiceId: id, amount: 3_570, date: "2026-10-05" });
    await zahle(id, 55_930, "2026-10-06");
  }

  async function ausfallNachVerrechnung(positionen: Position[]) {
    const id = await teilzahlungVerrechnet(positionen);
    await u.bank.writeOff(actor, { kind: "forderungsausfall", invoiceId: id, amount: 59_500, date: "2026-10-05" });
  }

  const LEISTUNGEN = [
    { kontenrahmen: "SKR03", leistung: "ohne Leistungsdatum", ab: null },
    { kontenrahmen: "SKR04", leistung: "ohne Leistungsdatum", ab: null },
    { kontenrahmen: "SKR04", leistung: "mit Leistungsdatum", ab: "2026-09-01" },
  ] as const;

  /** `zu7Ist`: Bei Ist zählt die Teilzahlung wie gemeldet, 45,88 € und 3,21 € zu 7 %, bis eine Zahlung sie berichtigt */
  const FAELLE = [
    { fall: "Skonto, verrechnet, Rest bezahlt", ablauf: skontoVorVerrechnung, brutto: 115_430, zu7Ist: 0 },
    { fall: "Rest fällt aus, dann verrechnet", ablauf: verrechnetNachAusfall, brutto: 59_500, zu7Ist: 4_909 },
    { fall: "verrechnet, Skonto, Rest bezahlt", ablauf: skontoNachVerrechnung, brutto: 115_430, zu7Ist: 0 },
    { fall: "verrechnet, dann fällt der Rest aus", ablauf: ausfallNachVerrechnung, brutto: 59_500, zu7Ist: 4_909 },
  ];

  it.each(
    LEISTUNGEN.flatMap((leistung) =>
      Object.keys(POSITIONEN).flatMap((name) => [
        ...FAELLE.flatMap(({ zu7Ist, ...fall }) => [
          { ...leistung, name, ...fall, versteuerung: "soll" as const, zu7: 0 },
          { ...leistung, name, ...fall, versteuerung: "ist" as const, zu7: zu7Ist },
        ]),
      ]),
    ),
  )("$kontenrahmen/$versteuerung $leistung, $name: $fall", async ({ kontenrahmen, ab, name, ablauf, versteuerung, brutto, zu7 }) => {
    await firma(u, { kontenrahmen, versteuerung });
    leistungAb = ab;
    await ablauf(POSITIONEN[name]!);
    const zu19 = brutto - zu7;
    const a = name === "je Satz eine Kostenstelle" ? zu19 : Math.round(zu19 * 0.6);
    const erwartet = { A: a, ...(zu19 - a ? { C: zu19 - a } : {}), ...(zu7 ? { B: zu7 } : {}) };
    expect(Object.values(await einnahmen()).reduce((summe, betrag) => summe + betrag, 0)).toBe(brutto);
    expect(await jeKost1()).toEqual(erwartet);
  });

  it.each(LEISTUNGEN)(
    "$kontenrahmen/Ist $leistung: Ein früher auch zu 7 % gespeicherter Anteil bleibt bei seiner Kostenstelle",
    async ({ kontenrahmen, ab }) => {
      await firma(u, { kontenrahmen, versteuerung: "ist" });
      leistungAb = ab;
      await skontoVorVerrechnung(POSITIONEN["je Satz eine Kostenstelle"]!);
      await speichereAnteile(u, UEBER_ALLES);
      expect(await jeKost1()).toEqual({ A: 105_907, B: 9_523 });
    },
  );

  it.each((["SKR03", "SKR04"] as const).flatMap((kontenrahmen) => (["soll", "ist"] as const).map((versteuerung) => ({ kontenrahmen, versteuerung }))))(
    "$kontenrahmen/$versteuerung: Steht die Korrektur auf einer anderen Kostenstelle, behalten beide den bezahlten Anteil",
    async ({ kontenrahmen, versteuerung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const id = await beleg(POSITIONEN["je Satz eine Kostenstelle"]!, "2026-09-01");
      await zahle(id, 59_500, "2026-09-05");
      await verrechne(id, await beleg([{ netto: -10_000, satz: 700, kost1: "C" }], "2026-09-10", id), 10_700);
      await u.bank.writeOff(actor, { kind: "skonto", invoiceId: id, amount: 3_570, date: "2026-10-05" });
      await zahle(id, 55_930, "2026-10-06");
      // 107,00 € minus 3 % Skonto
      expect(await jeKost1()).toEqual({ A: 115_430, B: 10_379, C: -10_379 });
    },
  );

  describe("Die Korrektur nimmt eine von zwei Positionen mit demselben Satz zurück", () => {
    const A: Position = { netto: 60_000, satz: 1900, kost1: "A" };
    const B: Position = { netto: 40_000, satz: 1900, kost1: "B" };
    const C: Position = { netto: 10_000, satz: 700, kost1: "C" };

    /** 595,00 € bezahlt, B zurückgenommen und verrechnet, dann `ausbuchung`; gibt den offenen Rest zurück */
    async function bisZurAusbuchung(positionen: Position[], kind: "skonto" | "forderungsausfall", ausbuchung: number) {
      const id = await beleg(positionen, "2026-09-01");
      await zahle(id, 59_500, "2026-09-05");
      await verrechne(id, await beleg([{ ...B, netto: -B.netto }], "2026-09-10", id), 47_600);
      await u.bank.writeOff(actor, { kind, invoiceId: id, amount: ausbuchung, date: "2026-10-05" });
      return id;
    }

    const ALLE = LEISTUNGEN.flatMap((leistung) => (["soll", "ist"] as const).map((versteuerung) => ({ ...leistung, versteuerung })));
    it.each(ALLE)(
      "$kontenrahmen/$versteuerung $leistung: Nach Skonto und Restzahlung bleibt dort nichts stehen",
      async ({ kontenrahmen, versteuerung, ab }) => {
        await firma(u, { kontenrahmen, versteuerung });
        leistungAb = ab;
        await zahle(await bisZurAusbuchung([A, B, C], "skonto", 3_570), 19_030, "2026-10-06");
        // 714,00 € und 107,00 € minus Skonto 31,04 € und 4,66 €
        expect(await jeKost1()).toEqual({ A: 68_296, C: 10_234 });
      },
    );

    it.each(ALLE)("$kontenrahmen/$versteuerung $leistung: ebenso, wenn die Rechnung nur diesen Satz hat", async ({ kontenrahmen, versteuerung, ab }) => {
      await firma(u, { kontenrahmen, versteuerung });
      leistungAb = ab;
      await zahle(await bisZurAusbuchung([A, B], "skonto", 3_570), 8_330, "2026-10-06");
      expect(await jeKost1()).toEqual({ A: 67_830 });
    });

    it.each(LEISTUNGEN)("$kontenrahmen/Soll $leistung: ebenso, wenn der ganze Rest ausfällt", async ({ kontenrahmen, ab }) => {
      await firma(u, { kontenrahmen, versteuerung: "soll" });
      leistungAb = ab;
      await bisZurAusbuchung([A, B, C], "forderungsausfall", 22_600);
      // 714,00 € minus Ausfall 165,16 € / 31,38 € und 107,00 € minus 27,53 € / 1,93 €
      expect(await jeKost1()).toEqual({ A: 51_746, C: 7_754 });
    });

    /** Ohne Ausbuchung: `gezahlt`, B zurückgenommen und verrechnet, dann der Rest von 714,00 € */
    async function ohneAusbuchung(gezahlt: number) {
      const id = await beleg([A, B], "2026-09-01");
      await zahle(id, gezahlt, "2026-09-05");
      await verrechne(id, await beleg([{ ...B, netto: -B.netto }], "2026-09-10", id), 47_600, "2026-10-05");
      if (gezahlt < 71_400) await zahle(id, 71_400 - gezahlt, "2026-10-06");
      expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 60_000, vereinnahmteUst: 11_400 });
    }

    it.each(ALLE)(
      "$kontenrahmen/$versteuerung $leistung: Ohne Ausbuchung berichtigt bei Soll schon die Verrechnung",
      async ({ kontenrahmen, versteuerung, ab }) => {
        await firma(u, { kontenrahmen, versteuerung });
        leistungAb = ab;
        await ohneAusbuchung(71_400);
        expect(await jeKost1()).toEqual(versteuerung === "soll" ? { A: 71_400 } : { A: 42_840, B: 28_560 });
      },
    );

    it.each(ALLE)("$kontenrahmen/$versteuerung $leistung: ebenso die Restzahlung danach", async ({ kontenrahmen, versteuerung, ab }) => {
      await firma(u, { kontenrahmen, versteuerung });
      leistungAb = ab;
      await ohneAusbuchung(59_500);
      expect(await jeKost1()).toEqual({ A: 71_400 });
    });
  });

  describe("Eine Buchung im neuen Jahr ändert das alte nicht, auch wenn sie Umsatzsteuer umbucht", () => {
    const A: Position = { netto: 60_000, satz: 1900, kost1: "A" };
    const B: Position = { netto: 40_000, satz: 1900, kost1: "B" };
    const FAELLE_JAHR = [null, "2025-09-01"].flatMap((ab) =>
      (["soll", "ist"] as const).map((versteuerung) => ({ versteuerung, ab, leistung: ab ? "mit Leistungsdatum" : "ohne Leistungsdatum" })),
    );

    /** 595,00 € bezahlt, B zurückgenommen und verrechnet, Skonto 21,42 €, dann `rest` bezahlt, alles 2025 */
    async function im2025(rest: number) {
      const id = await beleg([A, B], "2025-09-01");
      await zahle(id, 59_500, "2025-09-05");
      const korrektur = await beleg([{ ...B, netto: -B.netto }], "2025-09-10", id);
      const verrechnung = await verrechne(id, korrektur, 47_600, "2025-09-15");
      await u.bank.writeOff(actor, { kind: "skonto", invoiceId: id, amount: 2_142, date: "2025-10-05" });
      await zahle(id, rest, "2025-10-06");
      return { id, korrektur, verrechnung };
    }

    it.each(FAELLE_JAHR)("$versteuerung $leistung: Restzahlung", async ({ versteuerung, ab }) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      leistungAb = ab;
      const { id } = await im2025(5_000);
      const vorher = await jeKost1(2025);
      await zahle(id, 4_758, "2026-01-06");
      expect(await jeKost1(2025)).toEqual(vorher);
      expect(await jeKost1()).toEqual({ A: 4_758 });
    });

    it.each(FAELLE_JAHR)("$versteuerung $leistung: Verrechnung aufgehoben und nachgezahlt", async ({ versteuerung, ab }) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      leistungAb = ab;
      const { id, verrechnung } = await im2025(9_758);
      expect(await jeKost1(2025)).toEqual({ A: 69_258 });
      await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-01-05", "doch erstattet");
      await zahle(id, 47_600, "2026-01-06");
      expect(await jeKost1(2025)).toEqual({ A: 69_258 });
      expect(await jeKost1()).toEqual({ B: 47_600 });
    });

    it.each(FAELLE_JAHR)("$versteuerung $leistung: Korrektur erstattet, nachdem ihre Verrechnung aufgehoben ist", async ({ versteuerung, ab }) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      leistungAb = ab;
      const { id, korrektur, verrechnung } = await im2025(9_758);
      await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2025-12-05", "doch erstattet");
      await zahle(id, 47_600, "2025-12-06");
      await zahle(korrektur, -47_600, "2026-01-05");
      expect(await jeKost1(2025)).toEqual({ A: 69_258, B: 47_600 });
      expect(await jeKost1()).toEqual({ B: -47_600 });
    });
  });
});
