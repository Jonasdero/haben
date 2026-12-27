import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung } from "./test-korrektur-ausbuchung.ts";
import { neuerSatz } from "./test-neuer-satz.ts";
import { LEISTUNG, speichereAnteile, zweiSaetze } from "./test-zwei-saetze.ts";

/*
 * Eine Korrektur, nach der Zahlung verrechnet, ohne Skonto oder Forderungsausfall (#3907): Bei Soll meldet die Voranmeldung
 * Rechnung und Korrektur, also 1.000,00 € / 190,00 €. Die Zahlung davor trägt noch beide Sätze der Rechnung (1.009,25 € / 180,75 €);
 * die EÜR berichtigt sie, sobald die Rechnung erledigt ist. Bei Ist melden die Zahlungen, es bleibt bei ihrer Aufteilung.
 */

const RAHMEN = (["SKR03", "SKR04"] as const).flatMap((kontenrahmen) => [
  { kontenrahmen, name: "ohne Leistungsdatum", angaben: undefined },
  { kontenrahmen, name: "mit Leistungsdatum", angaben: LEISTUNG },
]);
const VERSTEUERUNG = ["soll", "ist"] as const;
const NACH_DER_KORREKTUR = { einnahmenSteuerpflichtig: 100_000, vereinnahmteUst: 19_000 };
const WIE_GEZAHLT = { einnahmenSteuerpflichtig: 100_925, vereinnahmteUst: 18_075 };

describe.skipIf(!testDatabaseUrl)("EÜR nach verrechneter Korrektur ohne Ausbuchung (Postgres, #3907)", () => {
  const u = umgebung();
  const { beleg, rechnung, korrektur, ausbuchen, verrechne, zahle, gemeldet, kennzahlen, einnahmen } = zweiSaetze(u);

  async function hebeZahlungAuf(umsatz: string, date: string) {
    const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations where transaction_id = ${umsatz} and reverses_id is null`;
    await u.bank.reverseAllocation(actor, zuordnung!.id, date);
  }

  /** 1.190,00 € bezahlt, dann gleicht die Korrektur den Rest aus */
  async function bezahltDannVerrechnet(angaben?: typeof LEISTUNG) {
    const id = await rechnung(angaben);
    const korrekturId = await korrektur(id);
    const zahlung = await zahle(id, 119_000, "2026-10-06");
    const verrechnung = await verrechne(id, korrekturId, 10_700, "2026-11-02");
    return { id, korrekturId, zahlung, verrechnung };
  }

  /** Zwei Zahlungen, die Korrektur zur Hälfte verrechnet und zur Hälfte erstattet */
  async function halbVerrechnetHalbErstattet(angaben?: typeof LEISTUNG) {
    const id = await rechnung(angaben);
    await zahle(id, 59_500, "2026-09-05");
    const korrekturId = await korrektur(id);
    await zahle(id, 64_850, "2026-10-06");
    await verrechne(id, korrekturId, 5_350, "2026-11-02");
    await zahle(korrekturId, -5_350, "2026-11-03");
  }

  /** Teilzahlung, verrechnet, Rest bezahlt: Die letzte Zahlung gleicht aus, zu berichtigen ist nichts */
  async function verrechnetVorRestzahlung(angaben?: typeof LEISTUNG) {
    const id = await rechnung(angaben);
    await zahle(id, 59_500, "2026-09-05");
    await verrechne(id, await korrektur(id), 10_700);
    await zahle(id, 59_500, "2026-10-06");
  }

  /** Voll bezahlt, die Korrektur erstattet statt verrechnet */
  async function erstattet(angaben?: typeof LEISTUNG) {
    const id = await rechnung(angaben);
    await zahle(id, 129_700, "2026-09-05");
    await zahle(await korrektur(id), -10_700, "2026-10-08");
  }

  /** Zwei Korrekturen über 53,50 € und 51,36 €, nach der Zahlung verrechnet */
  async function zweiKorrekturen(angaben?: typeof LEISTUNG) {
    const id = await rechnung(angaben);
    const erste = await korrektur(id, "2026-09-10", 5_000);
    await zahle(id, 119_214, "2026-10-06");
    const zweite = await korrektur(id, "2026-10-10", 4_800);
    await verrechne(id, erste, 5_350, "2026-11-02");
    await verrechne(id, zweite, 5_136, "2026-11-03");
  }

  const FAELLE = [
    { fall: "1: bezahlt, dann verrechnet", ablauf: bezahltDannVerrechnet, soll: [100_000, 19_000], ist: [100_925, 18_075] },
    { fall: "2: halb verrechnet, halb erstattet", ablauf: halbVerrechnetHalbErstattet, soll: [100_000, 19_000], ist: [100_463, 18_537] },
    { fall: "3: verrechnet vor der Restzahlung", ablauf: verrechnetVorRestzahlung, soll: [100_000, 19_000], ist: [100_000, 19_000] },
    { fall: "4: erstattet statt verrechnet", ablauf: erstattet, soll: [100_000, 19_000], ist: [100_000, 19_000] },
    // Von den 7 % bleiben 2,00 € / 0,14 €
    { fall: "5: zwei Korrekturen", ablauf: zweiKorrekturen, soll: [100_200, 19_014], ist: [101_107, 18_107] },
  ] as const;

  it.each(FAELLE.flatMap((fall) => VERSTEUERUNG.flatMap((versteuerung) => RAHMEN.map((rahmen) => ({ ...fall, versteuerung, ...rahmen })))))(
    "$kontenrahmen/$versteuerung, $name, Fall $fall",
    async ({ kontenrahmen, versteuerung, ablauf, angaben, ...fall }) => {
      await firma(u, { kontenrahmen, versteuerung });
      await ablauf(angaben);
      const euer = await einnahmen();
      const [einnahmenSteuerpflichtig, vereinnahmteUst] = fall[versteuerung];
      expect(euer).toEqual({ einnahmenSteuerpflichtig, vereinnahmteUst });
      expect(euer).toEqual(await gemeldet());
    },
    60_000,
  );

  it.each(RAHMEN)(
    "$kontenrahmen/soll, $name: Der Monat der Verrechnung zeigt die Berichtigung, Summe und Gewinn bleiben",
    async ({ kontenrahmen, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung: "soll" });
      await bezahltDannVerrechnet(angaben);
      const { euerAusJournal } = await import("./euer-journal.ts");
      const { monate, summe } = await euerAusJournal(2026);
      expect(monate[9]!.zeilen).toMatchObject(WIE_GEZAHLT);
      expect(monate[10]!.zeilen).toMatchObject({ einnahmenSteuerpflichtig: -925, vereinnahmteUst: 925 });
      expect(Object.values(summe.zeilen).reduce((s, betrag) => s + betrag, 0)).toBe(119_000);
      expect((await u.reports.euerForYear(2026)).gewinn).toBe(119_000);
    },
  );

  it.each(
    VERSTEUERUNG.flatMap((versteuerung) =>
      (["SKR03", "SKR04"] as const).flatMap((alt) => (["SKR03", "SKR04"] as const).map((neu) => ({ versteuerung, alt, neu }))),
    ),
  )(
    "$versteuerung, $alt, im neuen Jahr $neu: Die Verrechnung im neuen Jahr lässt das alte, wie es war",
    async ({ versteuerung, alt, neu }) => {
      await firma(u, { kontenrahmen: alt, versteuerung });
      const id = await rechnung(undefined, "2025-11-03");
      const korrekturId = await korrektur(id, "2025-11-20");
      await zahle(id, 119_000, "2025-12-05");
      expect(await einnahmen(2025)).toEqual(WIE_GEZAHLT);
      await firma(u, { kontenrahmen: neu, versteuerung });
      const verrechnung = await verrechne(id, korrekturId, 10_700, "2026-01-15");
      expect(await einnahmen(2025)).toEqual(WIE_GEZAHLT);
      expect(await einnahmen(2026)).toEqual(versteuerung === "soll" ? { einnahmenSteuerpflichtig: -925, vereinnahmteUst: 925 } : {});
      // Aufgehoben im selben Jahr hebt sich beides auf
      await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-02-10", "Irrtum");
      expect(await einnahmen(2025)).toEqual(WIE_GEZAHLT);
      expect(await einnahmen(2026)).toEqual({});
    },
    60_000,
  );

  it("soll: Beginnt die Leistung erst im neuen Jahr, berichtigt die Voranmeldung mit ihr, die EÜR schon mit der Verrechnung", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const id = await rechnung({ serviceFrom: "2026-01-15", serviceTo: "2026-01-31" }, "2025-11-03");
    const korrekturId = await korrektur(id, "2025-11-20");
    await zahle(id, 119_000, "2025-12-05");
    await verrechne(id, korrekturId, 10_700, "2025-12-10");
    // Bis zur Leistung meldet die Voranmeldung die Zahlung: 1.009,25 € / 180,75 €
    expect(await kennzahlen(12, 2025)).toEqual({ kz81: 91_750, tax81: 17_433, kz86: 9_175, tax86: 642 });
    expect(await kennzahlen(1)).toEqual({ kz81: 8_250, tax81: 1_567, kz86: -9_175, tax86: -642 });
    expect(await einnahmen(2025)).toEqual(NACH_DER_KORREKTUR);
    expect(await einnahmen(2026)).toEqual({});
  });

  describe("danach aufgehoben oder storniert", () => {
    it.each(VERSTEUERUNG)("%s: Verrechnung aufgehoben und mit anderem Datum neu gebucht", async (versteuerung) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const { id, korrekturId, verrechnung } = await bezahltDannVerrechnet();
      await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-11-10", "falsches Datum");
      expect(await einnahmen()).toEqual(WIE_GEZAHLT);
      await verrechne(id, korrekturId, 10_700, "2026-11-11");
      expect(await einnahmen()).toEqual(versteuerung === "soll" ? NACH_DER_KORREKTUR : WIE_GEZAHLT);
      expect(await einnahmen()).toEqual(await gemeldet());
    });

    it.each(["SKR03", "SKR04"] as const)("%s/soll: 2025 verrechnet, 2026 aufgehoben und neu gebucht: 2025 bleibt", async (kontenrahmen) => {
      await firma(u, { kontenrahmen, versteuerung: "soll" });
      const id = await rechnung(undefined, "2025-11-03");
      const korrekturId = await korrektur(id, "2025-11-20");
      await zahle(id, 119_000, "2025-12-05");
      const verrechnung = await verrechne(id, korrekturId, 10_700, "2025-12-10");
      expect(await einnahmen(2025)).toEqual(NACH_DER_KORREKTUR);
      await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-01-10", "falsches Datum");
      expect(await einnahmen(2025)).toEqual(NACH_DER_KORREKTUR);
      expect(await einnahmen(2026)).toEqual({ einnahmenSteuerpflichtig: 925, vereinnahmteUst: -925 });
      await verrechne(id, korrekturId, 10_700, "2026-01-11");
      expect(await einnahmen(2025)).toEqual(NACH_DER_KORREKTUR);
      expect(await einnahmen(2026)).toEqual({});
    });

    it.each(VERSTEUERUNG)("%s: Zuordnung aufgehoben und neu gebucht", async (versteuerung) => {
      await firma(u, { kontenrahmen: "SKR04", versteuerung });
      const { id, zahlung } = await bezahltDannVerrechnet();
      await hebeZahlungAuf(zahlung, "2026-11-10");
      expect(await einnahmen()).toEqual({});
      await u.bank.allocate(actor, { kind: "invoice", transactionId: zahlung, invoiceId: id, amount: 119_000 });
      // Neu zugeordnet nach der Verrechnung trägt die Zahlung auch bei Ist nur noch die 19 %
      expect(await einnahmen()).toEqual(NACH_DER_KORREKTUR);
      expect(await gemeldet()).toEqual(NACH_DER_KORREKTUR);
    });

    it.each(VERSTEUERUNG)("%s: Zuordnung aus dem Vorjahr zum Tag der Zahlung aufgehoben: in keinem Jahr Einnahmen", async (versteuerung) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const id = await rechnung(undefined, "2025-11-01");
      const zahlung = await zahle(id, 119_000, "2025-12-12");
      await verrechne(id, await korrektur(id, "2026-01-05"), 10_700, "2026-01-10");
      await hebeZahlungAuf(zahlung, "2025-12-12");
      expect([await einnahmen(2025), await einnahmen(2026)]).toEqual([{}, {}]);
    });

    it.each(VERSTEUERUNG)("%s: Verrechnung aufgehoben, Rechnung storniert, Zahlung erstattet: keine Einnahmen", async (versteuerung) => {
      await firma(u, { kontenrahmen: "SKR03", versteuerung });
      const { id, verrechnung } = await bezahltDannVerrechnet();
      await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-11-10", "Auftrag geplatzt");
      const storno = await u.invoices.cancelInvoice(actor, id, "2026-11-11");
      await zahle(storno.id, -50_000, "2026-11-12");
      await zahle(storno.id, -69_000, "2026-11-13");
      expect(await einnahmen()).toEqual({});
    });

    it.each(RAHMEN)("$kontenrahmen/soll, $name: Storno, vor #3862 mit seinen Sätzen erstattet: keine Einnahmen", async ({ kontenrahmen, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung: "soll" });
      const id = await rechnung(angaben);
      const verrechnung = await verrechne(id, await korrektur(id), 10_700, "2026-09-15");
      await zahle(id, 119_000, "2026-10-06");
      await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-11-10", "Auftrag geplatzt");
      const storno = await u.invoices.cancelInvoice(actor, id, "2026-11-11");
      await zahle(storno.id, -119_000, "2026-11-12");
      // 1.190,00 € nach den 1.190,00 € und 107,00 € des Stornos
      const wieStorno = [
        { rate: 1900, base: -91_750, tax: -17_433 },
        { rate: 700, base: -9_175, tax: -642 },
      ];
      await speichereAnteile(u, wieStorno, storno.id);
      expect(await einnahmen()).toEqual({});
    });

    it.each(VERSTEUERUNG)("%s: Eine Zahlung fällt nach der Verrechnung doch noch aus", async (versteuerung) => {
      await firma(u, { kontenrahmen: "SKR04", versteuerung });
      const id = await rechnung();
      const korrekturId = await korrektur(id);
      await zahle(id, 107_100, "2026-10-01");
      const letzte = await zahle(id, 11_900, "2026-10-02");
      await verrechne(id, korrekturId, 10_700, "2026-10-05");
      await hebeZahlungAuf(letzte, "2026-10-20");
      await ausbuchen("forderungsausfall", id, 11_900, "2026-11-05");
      if (versteuerung === "soll") expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 90_000, vereinnahmteUst: 17_100 });
      expect(await einnahmen()).toEqual(await gemeldet());
    });
  });

  // Nach Buchung zuerst die Verrechnung, nach Datum zuerst die Zahlung
  it.each(VERSTEUERUNG)("%s: Zahlung erst nach der Verrechnung zugeordnet, aber mit früherem Datum", async (versteuerung) => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung });
    const id = await rechnung(undefined, "2025-11-01");
    await verrechne(id, await korrektur(id, "2025-11-10"), 10_700, "2026-01-10");
    await zahle(id, 119_000, "2025-12-12");
    expect([await einnahmen(2025), await einnahmen(2026)]).toEqual([NACH_DER_KORREKTUR, {}]);
  });

  // Gebucht wie von einer älteren Version, auch auf die zurückgenommene Position. Die Voranmeldung rechnet auch bei Ist nach dem Rest
  it.each(VERSTEUERUNG)("%s: Eine früher anders aufgeteilte Zahlung nach der Verrechnung zählt nach dem Rest", async (versteuerung) => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung });
    const id = await rechnung();
    await verrechne(id, await korrektur(id), 10_700);
    await zahle(id, 119_000, "2026-10-06");
    await speichereAnteile(u, [
      { rate: 1900, base: 91_750, tax: 17_433 },
      { rate: 700, base: 9_175, tax: 642 },
    ]);
    expect(await einnahmen()).toEqual(NACH_DER_KORREKTUR);
    expect(await gemeldet()).toEqual(NACH_DER_KORREKTUR);
  });

  it("soll, Anzahlung vor Leistung: Die Zahlung meldet, deshalb keine Berichtigung", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "soll" });
    const positionen = [
      { netto: 100_000, satz: 1900 as const },
      { netto: 10_000, satz: 700 as const },
    ];
    const id = await beleg(positionen, "2026-09-01", undefined, { variant: "abschlag", advanceType: "anzahlung" });
    const korrekturId = await korrektur(id);
    await zahle(id, 119_000, "2026-10-06");
    await verrechne(id, korrekturId, 10_700, "2026-11-02");
    expect(await einnahmen()).toEqual(WIE_GEZAHLT);
    expect(await gemeldet()).toEqual(WIE_GEZAHLT);
  });

  describe("Korrektur mit neuem Steuersatz (1.309,00 € zu 19 %, 100,00 € davon berichtigt auf 7 %)", () => {
    const neu = neuerSatz(u);

    it.each(RAHMEN)("$kontenrahmen/soll, $name: Die Berichtigung stellt die 7 % her", async ({ kontenrahmen, angaben }) => {
      await firma(u, { kontenrahmen, versteuerung: "soll" });
      const id = await neu.rechnung(angaben);
      await zahle(id, 129_700, "2026-09-05");
      await verrechne(id, await neu.korrektur(id), 1_200);
      expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 110_000, vereinnahmteUst: 19_700 });
      expect(await gemeldet()).toEqual({ einnahmenSteuerpflichtig: 110_000, vereinnahmteUst: 19_700 });
    });
  });
});
