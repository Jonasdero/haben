import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { alteAusbuchungen, AUSBUCHUNG, LEISTUNG, MIT_UNTERSCHIED, NUR_19, OHNE_NEUEN_SATZ, SKONTO, TEILZAHLUNG, ZAHLUNGEN } from "./test-alte-ausbuchung.ts";
import { actor, alteAusbuchung, firma, umgebung } from "./test-korrektur-ausbuchung.ts";
import { neuerSatz } from "./test-neuer-satz.ts";

describe.skipIf(!testDatabaseUrl)("Abgleich: Ausbuchungen von früher nach einer Korrektur, über den Jahreswechsel und nach Storno (Postgres, #3906)", () => {
  const u = umgebung();
  const { beleg, verrechne, zahle, kennzahlen, genannt } = neuerSatz(u);
  const { mitOffenerKorrektur, aufNull, ausbuchen, alteZahlung, aufheben, benannt, hinweise } = alteAusbuchungen(u);

  it.each([
    { jahr: 2025, genannteZeilen: 0, mitHinweis: 0 },
    { jahr: 2026, genannteZeilen: 2, mitHinweis: 1 },
  ])(
    "Soll: Der Forderungsausfall des Rests $jahr gleicht das Skonto von 2025 aus",
    async ({ jahr, genannteZeilen, mitHinweis }) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
      const { id } = await mitOffenerKorrektur({ netto: 5_000 });
      await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
      expect(await hinweise()).toEqual([]);
      await ausbuchen("forderungsausfall", id, `${jahr}-11-05`);
      expect(await benannt(2025)).toHaveLength(genannteZeilen);
      expect(await hinweise(2025)).toHaveLength(mitHinweis);
      expect(await benannt(2026)).toEqual([]);
    },
    60_000,
  );

  it("Soll: 2026 aufgehoben und neu gebucht bleibt 2025 falsch und mit Hinweis genannt", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll" });
    const { id } = await mitOffenerKorrektur({ netto: 5_000 });
    await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
    await aufheben(id, "2026-02-01");
    await ausbuchen("skonto", id, "2026-02-01", 2_487);
    expect(await benannt(2025)).toEqual(AUSBUCHUNG);
    expect(await hinweise(2025)).toHaveLength(1);
    expect(await benannt(2026)).toEqual([]);
  }, 60_000);

  it.each(["aufgehoben", "ausgebucht"] as const)(
    "Ist: 2026 %s ist nichts mehr zu nennen, denn die Ausbuchung hat nichts gemeldet",
    async (wie) => {
      await firma(u, { kontenrahmen: "SKR04", versteuerung: "ist" });
      const { id } = await mitOffenerKorrektur({ netto: 5_000 });
      await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
      expect(await benannt(2025)).toHaveLength(2);
      if (wie === "aufgehoben") await aufheben(id, "2026-02-01");
      else await ausbuchen("forderungsausfall", id, "2026-02-01");
      expect(await benannt(2025)).toEqual([]);
      expect(await benannt(2026)).toEqual([]);
      expect(await hinweise(2025)).toEqual([]);
    },
    60_000,
  );

  it("Ist: Hat 2025 schon eine Zahlung falsch gemeldet, bleibt 2025 genannt, auch wenn das Skonto 2026 neu gebucht ist", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "ist" });
    const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000 });
    await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
    await verrechne(id, korrekturId, 5_350, "2025-10-06");
    await zahle(id, 60_000, "2025-10-08");
    await u.sql`insert into year_closings (year) values (2025)`;
    await aufheben(id, "2026-02-01");
    const genannt2025 = await benannt(2025);
    expect(genannt2025.map(([monat, was]) => [monat, was])).toEqual([
      ["2025-10", "Zahlung 19"],
      ["2025-10", "Zahlung 7"],
    ]);
    expect(await hinweise(2025)).toEqual([]);
    await ausbuchen("skonto", id, "2026-02-01", SKONTO);
    await zahle(id, 124_350 - TEILZAHLUNG - 60_000 - SKONTO, "2026-02-02");
    // Die Zahlung 2026 gleicht aus, was die von 2025 falsch gemeldet hat; falsch bleibt nur 2025
    expect(await benannt(2025)).toEqual(genannt2025);
    expect(await hinweise(2025)).toHaveLength(1);
    expect(await benannt(2026)).toEqual([]);
  }, 60_000);

  it("Ist: Zahlt der Kunde erst 2026, steht dort die Zahlung und 2025 nichts mehr", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000 });
    await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
    await verrechne(id, korrekturId, 5_350, "2025-10-06");
    expect(await benannt(2025)).toEqual(AUSBUCHUNG);
    await zahle(id, 124_350 - TEILZAHLUNG - SKONTO, "2026-01-08");
    expect(await benannt(2025)).toEqual([]);
    // Von den 980,00 € und 49,00 € stehen 458,75 € und 45,88 € schon in 2025
    expect(await benannt(2026)).toEqual([
      ["2026-01", "Zahlung 19", 96_026 - 45_875, 98_000 - 45_875],
      ["2026-01", "Zahlung 7", 7_096 - 4_588, 4_900 - 4_588],
    ]);
  }, 60_000);

  it.each(["2025-11-20", "2026-01-20"])(
    "Ist: Nach dem Storno nimmt die Rückzahlung am %s auch den Fehler zurück",
    async (zurueck) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
      const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000 });
      await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
      const verrechnung = await verrechne(id, korrekturId, 5_350, "2025-10-06");
      await zahle(id, 124_350 - TEILZAHLUNG - SKONTO, "2025-10-08");
      const storniert = `${zurueck.slice(0, 7)}-10`;
      await aufheben(id, storniert);
      await u.invoices.reverseInvoiceSettlement(actor, verrechnung, storniert, "Auftrag geplatzt");
      const storno = await u.invoices.cancelInvoice(actor, id, storniert);
      expect(await benannt(2025)).toEqual(ZAHLUNGEN);
      expect(await hinweise(2025)).toEqual([]);
      await zahle(storno.id, -(124_350 - SKONTO), zurueck);
      const imJahr = zurueck < "2026";
      expect(await benannt(2025)).toEqual(imJahr ? [] : ZAHLUNGEN);
      expect(await hinweise(2025)).toHaveLength(imJahr ? 0 : 1);
      expect(await benannt(2026)).toEqual([]);
    },
    60_000,
  );

  it("Soll: Nach dem Storno bleibt ein richtiges Skonto ohne die Zeile zum zurückgenommenen Satz ungenannt", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const { id } = await mitOffenerKorrektur({ netto: 10_000 });
    await alteAusbuchung(id, NUR_19, { date: "2025-10-05" });
    await aufheben(id, "2026-02-05");
    // Erst das Storno bucht für die Teilzahlung „Umsatzsteuer bis zur Rückzahlung“ um; das Skonto las diesen Plan nie
    await u.invoices.cancelInvoice(actor, id, "2026-02-06");
    expect(await kennzahlen(10, 2025)).toEqual({ kz81: -2_000, tax81: -380, kz86: 0, tax86: 0 });
    expect([await benannt(2025), await benannt(2026)]).toEqual([[], []]);
  }, 60_000);

  it.each([
    { leistungsdatum: "ohne Leistungsdatum", angaben: undefined },
    { leistungsdatum: "mit Leistungsdatum", angaben: LEISTUNG },
  ])(
    "Soll, $leistungsdatum: Fehlt der neue Satz, steht die Ausbuchung auch dann nur einmal da, wenn sie 2026 aufgehoben ist",
    async ({ angaben }) => {
      await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll" });
      const id = await beleg(
        [
          { netto: 100_000, satz: 1900 },
          { netto: 10_000, satz: 1900 },
        ],
        "2025-09-01",
        undefined,
        angaben,
      );
      const aufSieben = await beleg(
        [
          { netto: -10_000, satz: 1900 },
          { netto: 10_000, satz: 700 },
        ],
        "2025-09-10",
        id,
        angaben,
      );
      await verrechne(id, aufSieben, 1_200, "2025-09-15");
      await alteAusbuchung(id, [{ rate: 1900, base: 2_180, tax: 414 }], { date: "2025-10-05" });
      const falsch = [
        ["2025-10", "Ausbuchung 19", 2_180, 2_000],
        ["2025-10", "Ausbuchung 7", 0, 200],
      ];
      expect(await benannt(2025)).toEqual(falsch);
      await aufheben(id, "2026-01-10");
      expect(await benannt(2025)).toEqual(falsch);
      expect(await benannt(2026)).toEqual([]);
    },
    60_000,
  );

  it.each([
    { kontenrahmen: "SKR03", abschluss: "vor der Verrechnung", bleibtFalsch: true },
    { kontenrahmen: "SKR04", abschluss: "vor der Verrechnung", bleibtFalsch: true },
    { kontenrahmen: "SKR03", abschluss: "nach der Verrechnung", bleibtFalsch: false },
    { kontenrahmen: "SKR04", abschluss: "steht noch aus", bleibtFalsch: false },
  ] as const)(
    "Soll mit Leistungsdatum, $kontenrahmen: Erst 2026 verrechnet, Abschluss 2025 $abschluss",
    async ({ kontenrahmen, abschluss, bleibtFalsch }) => {
      await firma(u, { kontenrahmen, versteuerung: "soll" });
      const abschliessen = () => u.sql`insert into year_closings (year) values (2025)`;
      const { id, korrekturId } = await mitOffenerKorrektur({ netto: 10_000, bezahlt: 0, angaben: LEISTUNG });
      await alteAusbuchung(id, NUR_19, { date: "2025-10-05" });
      // Bis zur Verrechnung verteilt der Anzahlungsplan die 23,80 € über die volle Rechnung
      const falsch = [
        ["2025-10", "Ausbuchung 19", 1_835, 2_000],
        ["2025-10", "Ausbuchung 7", 184, 0],
      ];
      expect(await benannt(2025)).toEqual(falsch);
      if (abschluss === "vor der Verrechnung") await abschliessen();
      await verrechne(id, korrekturId, 10_700, "2026-01-15");
      if (abschluss === "nach der Verrechnung") await abschliessen();
      // Ins offene Jahr bucht der Plan die Berichtigung zurück, nach dem Abschluss erst am Tag der Verrechnung
      expect((await kennzahlen(10, 2025)).kz86).toBe(bleibtFalsch ? -184 : 0);
      const ausbuchungen = async (jahr: number) => (await benannt(jahr)).filter(([, was]) => String(was).startsWith("Ausbuchung"));
      expect(await ausbuchungen(2025)).toEqual(bleibtFalsch ? falsch : []);
      expect(await hinweise(2025)).toHaveLength(bleibtFalsch ? 1 : 0);
      expect(await ausbuchungen(2026)).toEqual([]);
    },
    60_000,
  );

  it.each(["soll", "ist"] as const)(
    "%s: Fehlt 2026 einer Buchung der neue Satz einer zweiten Korrektur, bleibt 2025 genannt",
    async (versteuerung) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000 });
      await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
      await verrechne(id, korrekturId, 5_350, "2025-10-06");
      if (versteuerung === "ist") await zahle(id, 30_000, "2025-10-08");
      const genannt2025 = await benannt(2025);
      expect(genannt2025).toHaveLength(2);
      await verrechne(id, await aufNull(id, "2026-01-10"), 1_900, "2026-01-11");
      if (versteuerung === "soll") await alteAusbuchung(id, OHNE_NEUEN_SATZ, { date: "2026-02-01" });
      else await alteZahlung(await zahle(id, 1_190, "2026-02-01"), OHNE_NEUEN_SATZ);
      expect(await benannt(2025)).toEqual(genannt2025);
      const genannt2026 = (await genannt(2026)).map((z) => z.posten.replace(/^Rechnung \S+ /, ""));
      const name = versteuerung === "soll" ? "Ausbuchung nach der Korrektur" : "Zahlung nach der Verrechnung";
      expect(genannt2026).toEqual([19, 7, 0].map((satz) => `(${name}): Entgelt zu ${satz} %`));
    },
    60_000,
  );

  it("Ist: Sind zwei entgegengesetzt falsche Skonti aufgehoben, bleibt 2026 das neue genannt, das gegen sie gerechnet ist", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000 });
    await verrechne(id, korrekturId, 5_350, "2025-09-15");
    await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
    await zahle(id, 30_000, "2025-10-08");
    const andersherum = [
      { rate: 1900, base: -2_200, tax: -418 },
      { rate: 700, base: 3_381, tax: 237 },
    ];
    await alteAusbuchung(id, andersherum, { date: "2026-02-05" });
    await ausbuchen("skonto", id, "2026-02-10", 1_000);
    await aufheben(id, "2026-02-15");
    await aufheben(id, "2026-02-16");
    // Neu gebucht trüge das Skonto 8,04 € und 0,40 €; der Cent zu 19 % stammt aus der Rundung der Zahlungen
    expect(await benannt(2026)).toEqual([
      ["2026-02", "Ausbuchung 19", 1_835, 805],
      ["2026-02", "Ausbuchung 7", -1_105, 40],
    ]);
  }, 60_000);

  it("Soll: Wird 2026 nur das alte Skonto aufgehoben, das ein neues ausgeglichen hat, sind beide Jahre falsch", async () => {
    await firma(u, { kontenrahmen: "SKR04", versteuerung: "soll" });
    const { id, korrekturId } = await mitOffenerKorrektur({ netto: 5_000 });
    await verrechne(id, korrekturId, 5_350, "2025-09-15");
    await alteAusbuchung(id, MIT_UNTERSCHIED, { date: "2025-10-05" });
    await ausbuchen("skonto", id, "2026-01-05", 1_000);
    expect(await benannt(2026)).toEqual([]);
    await aufheben(id, "2026-01-15");
    expect(await benannt(2025)).toEqual(AUSBUCHUNG);
    // Richtig: 8,04 € und 0,41 € für das neue Skonto, abzüglich der aufgehobenen 20,00 € und 1,00 €
    expect(await benannt(2026)).toEqual([
      ["2026-01", "Ausbuchung 19", 804 - 1_974 - 3_974, 804 - 2_000],
      ["2026-01", "Ausbuchung 7", 41 + 2_196 + 2_096, 41 - 100],
    ]);
  }, 60_000);
});
