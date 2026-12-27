import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung, umsatz } from "./test-korrektur-ausbuchung.ts";
import { FAELLE, SKR03_IST, SKR04_SOLL, umgehaengtJeBetrieb } from "./test-umgehaengt-betrieb.ts";

describe.skipIf(!testDatabaseUrl)("EÜR je Betrieb, wenn eine Korrektur Umsatz umhängt (Postgres)", { timeout: 60_000 }, () => {
  const u = umgebung();
  const { beleg, verrechne, zahle, einnahmen, position, umgehaengt, jeBetrieb, entgelt, hebeAuf, bucheAus, gebuchteSteuer } = umgehaengtJeBetrieb(u);

  type Belege = Awaited<ReturnType<typeof umgehaengt>>;
  const ABLAEUFE: { ablauf: string; buche: (belege: Belege) => Promise<unknown> }[] = [
    {
      ablauf: "voll bezahlt, die Korrektur erstattet",
      buche: async ({ id, korrektur }) => {
        await zahle(id, 141_600, "2026-09-12");
        await zahle(korrektur, -5_350, "2026-10-05");
      },
    },
    {
      ablauf: "verrechnet, Rest bezahlt",
      buche: async ({ id, korrektur }) => {
        await verrechne(id, korrektur, 5_350);
        await zahle(id, 136_250, "2026-10-05");
      },
    },
    {
      ablauf: "Teilzahlung, verrechnet, Rest bezahlt",
      buche: async ({ id, korrektur }) => {
        await zahle(id, 50_000, "2026-09-12");
        await verrechne(id, korrektur, 5_350);
        await zahle(id, 86_250, "2026-10-05");
      },
    },
    {
      ablauf: "in zwei Teilen verrechnet, dazwischen und danach bezahlt",
      buche: async ({ id, korrektur }) => {
        await verrechne(id, korrektur, 2_000);
        await zahle(id, 60_000, "2026-09-20");
        await verrechne(id, korrektur, 3_350, "2026-09-25");
        await zahle(id, 76_250, "2026-10-05");
      },
    },
    {
      ablauf: "zum Teil verrechnet, zum Teil erstattet",
      buche: async ({ id, korrektur }) => {
        await verrechne(id, korrektur, 2_000);
        await zahle(id, 139_600, "2026-10-05");
        await zahle(korrektur, -3_350, "2026-10-06");
      },
    },
  ];

  it.each(FAELLE.flatMap((fall) => ABLAEUFE.map((ablauf) => ({ ...fall, ...ablauf }))))(
    "$kontenrahmen/$versteuerung $leistung: $ablauf",
    async ({ kontenrahmen, versteuerung, mitLeistung, buche }) => {
      await firma(u, { kontenrahmen, versteuerung });
      await buche(await umgehaengt(mitLeistung));
      expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 115_000, vereinnahmteUst: 21_250 });
      const steuer = await gebuchteSteuer();
      expect(await jeBetrieb()).toEqual({ PV: { entgelt: 105_000, steuer: 21_250 - steuer }, LEHRE: { entgelt: 10_000, steuer } });
    },
  );

  // Von 1.362,50 € kommen 1.352,50 € an: zu 19 % 1.091,93 € und 207,47 €, zu 7 % 49,63 € und 3,47 €. Bei „LEHRE“ bleiben von 100,00 €
  // rund 99,27 €: Das Skonto folgt dort seiner auf Cent gebuchten Umsatzsteuer (#4180), wie in der Voranmeldung
  it.each(FAELLE.flatMap((fall) => ["vor der Zahlung", "im selben Schritt"].map((skonto) => ({ ...fall, skonto }))))(
    "$kontenrahmen/$versteuerung $leistung: verrechnet, 10,00 € Skonto $skonto, Rest bezahlt",
    async ({ kontenrahmen, versteuerung, mitLeistung, skonto }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung);
      await verrechne(id, korrektur, 5_350);
      if (skonto === "vor der Zahlung") {
        await bucheAus(id, "skonto", 1_000, "2026-10-05");
        await zahle(id, 135_250, "2026-10-06");
      } else {
        const transactionId = await umsatz(u, 135_250, "2026-10-06");
        await u.bank.allocateWithRest(actor, { transactionId, target: { kind: "invoice", invoiceId: id }, rest: "skonto" });
      }
      const lehre = versteuerung === "ist" && skonto === "im selben Schritt" ? 9_927 : 9_926;
      expect(await entgelt()).toEqual({ PV: 114_156 - lehre, LEHRE: lehre });
      expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 114_156, vereinnahmteUst: 21_094 });
      const { PV, LEHRE } = await jeBetrieb();
      expect(PV.steuer + LEHRE.steuer).toBe(21_094);
    },
  );

  it.each(FAELLE)("$kontenrahmen/$versteuerung $leistung: zwei Korrekturen hängen je einen Teil um", async ({ kontenrahmen, versteuerung, mitLeistung }) => {
    await firma(u, { kontenrahmen, versteuerung });
    const angaben = mitLeistung ? { serviceFrom: "2026-09-01" } : {};
    const id = await beleg([position(100_000, 1900, "PV"), position(10_000, 1900), position(10_000, 700, "PV")], "2026-09-01", undefined, angaben);
    const korrektur = (netto: number, gemindert: number) =>
      beleg([position(-netto, 1900), position(netto, 1900, "LEHRE"), position(-gemindert, 700, "PV")], "2026-09-10", id, angaben);
    await verrechne(id, await korrektur(6_000, 5_000), 5_350);
    await verrechne(id, await korrektur(4_000, 1_000), 1_070);
    await zahle(id, 135_180, "2026-10-05");
    expect(await entgelt()).toEqual({ PV: 104_000, LEHRE: 10_000 });
  });

  // Rechnung 1.404,00 €, nach der Korrektur 1.344,50 €; davon kommen 1.334,50 € an. Von den 7,00 € Umsatzsteuer bei „LEHRE“ nimmt das
  // Skonto 0,05 €, also 0,75 € vom Entgelt
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung $leistung: Umhängung zu 7 %, verrechnet, 10,00 € Skonto, Rest bezahlt",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const angaben = mitLeistung ? { serviceFrom: "2026-09-01" } : {};
      const id = await beleg([position(100_000, 1900, "PV"), position(10_000, 700), position(10_000, 700, "PV")], "2026-09-01", undefined, angaben);
      const korrektur = await beleg([position(-10_000, 700), position(10_000, 700, "LEHRE"), position(-5_000, 1900, "PV")], "2026-09-10", id, angaben);
      await verrechne(id, korrektur, 5_950);
      await bucheAus(id, "skonto", 1_000, "2026-10-05");
      await zahle(id, 133_450, "2026-10-06");
      expect((await entgelt()).LEHRE).toBe(9_925);
    },
  );

  // Bei Soll berichtigt die Verrechnung auch Entgelt und Umsatzsteuer (#3907), bei Ist nicht
  it.each([
    { ...SKR03_IST, gesamt: 114_622 },
    { ...SKR04_SOLL, gesamt: 114_156 },
  ])("$kontenrahmen/$versteuerung: 10,00 € Skonto, bezahlt, dann verrechnet", async ({ kontenrahmen, versteuerung, mitLeistung, gesamt }) => {
    await firma(u, { kontenrahmen, versteuerung });
    const { id, korrektur } = await umgehaengt(mitLeistung);
    await bucheAus(id, "skonto", 1_000, "2026-09-12");
    await zahle(id, 135_250, "2026-09-12");
    await verrechne(id, korrektur, 5_350);
    expect(await entgelt()).toEqual({ PV: gesamt - 9_926, LEHRE: 9_926 });
  });

  // 0,01 € weniger bei „LEHRE“: Die 19 % ergeben nur fast null, gerundet auf die Hälfte wäre es alles oder nichts
  it.each([SKR03_IST, SKR04_SOLL])(
    "$kontenrahmen/$versteuerung: fast gleicher Betrag, in zwei Hälften verrechnet",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { neu: 9_999, gemindert: 5_001 });
      await verrechne(id, korrektur, 2_676);
      await verrechne(id, korrektur, 2_676);
      await zahle(id, 136_248, "2026-10-05");
      expect(await entgelt()).toEqual({ PV: 104_999, LEHRE: 9_999 });
    },
  );

  // Erstattung und Verrechnung hängen zusammen genau die 99,99 € um, in jeder Reihenfolge. Die 0,01 € Minderung rundet jede für
  // sich, deshalb hat die ganze Firma 1.149,99 € Entgelt statt 1.149,98 €
  it.each(FAELLE.flatMap((fall) => [true, false].map((erstErstattet) => ({ ...fall, erstErstattet }))))(
    "$kontenrahmen/$versteuerung $leistung: fast gleicher Betrag, ein Viertel erstattet und der Rest verrechnet, erst erstattet: $erstErstattet",
    async ({ kontenrahmen, versteuerung, mitLeistung, erstErstattet }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { neu: 9_999, gemindert: 5_001 });
      if (erstErstattet) await zahle(korrektur, -1_338, "2026-09-08");
      await verrechne(id, korrektur, 4_014);
      if (!erstErstattet) await zahle(korrektur, -1_338, "2026-09-18");
      await zahle(id, 137_586, "2026-10-05");
      expect(await entgelt()).toEqual({ PV: 105_000, LEHRE: 9_999 });
    },
  );

  it.each(FAELLE)("$kontenrahmen/$versteuerung $leistung: Verrechnung aufgehoben und nachgezahlt", async ({ kontenrahmen, versteuerung, mitLeistung }) => {
    await firma(u, { kontenrahmen, versteuerung });
    const { id, korrektur } = await umgehaengt(mitLeistung);
    const verrechnung = await verrechne(id, korrektur, 5_350);
    await zahle(id, 136_250, "2026-10-05");
    await hebeAuf(verrechnung, "2026-10-10");
    await zahle(id, 5_350, "2026-10-11");
    expect(await entgelt()).toEqual({ PV: 120_000, LEHRE: 0 });
  });

  // Bei Soll zählt die EÜR wie die Voranmeldung: Der Ausfall mindert, was nach der Korrektur übrig ist (#4136), mit 45,16 € Entgelt,
  // davon 3,95 € bei „LEHRE“ (#4180)
  it.each([
    { ...SKR03_IST, erwartet: { PV: 100_000, LEHRE: 10_000 } },
    { ...SKR04_SOLL, erwartet: { PV: 100_879, LEHRE: 9_605 } },
  ])("$kontenrahmen/$versteuerung: aufgehoben und erstattet, der Rest fällt aus", async ({ kontenrahmen, versteuerung, mitLeistung, erwartet }) => {
    await firma(u, { kontenrahmen, versteuerung });
    const { id, korrektur } = await umgehaengt(mitLeistung);
    const verrechnung = await verrechne(id, korrektur, 5_350);
    await zahle(id, 136_250, "2026-10-05");
    await hebeAuf(verrechnung, "2026-10-10");
    await zahle(korrektur, -5_350, "2026-10-12");
    await bucheAus(id, "forderungsausfall", 5_350, "2026-10-20");
    expect(await entgelt()).toEqual(erwartet);
  });

  it.each(FAELLE)("$kontenrahmen/$versteuerung $leistung: nie bezahlt, keine Einnahme je Betrieb", async ({ kontenrahmen, versteuerung, mitLeistung }) => {
    await firma(u, { kontenrahmen, versteuerung });
    const { id, korrektur } = await umgehaengt(mitLeistung);
    await bucheAus(id, "forderungsausfall", 60_000, "2026-09-12");
    await verrechne(id, korrektur, 5_350);
    await bucheAus(id, "forderungsausfall", 76_250, "2026-10-08");
    expect(await einnahmen()).toEqual({});
    expect(await jeBetrieb()).toEqual({ PV: { entgelt: 0, steuer: 0 }, LEHRE: { entgelt: 0, steuer: 0 } });
  });

  // Das Storno der Korrektur fordert zurück, was von ihr schon erstattet oder verrechnet war
  it.each(FAELLE)(
    "$kontenrahmen/$versteuerung $leistung: Korrektur zum Teil erstattet, dann alles storniert",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung);
      const verrechnung = await verrechne(id, korrektur, 3_350);
      await zahle(id, 138_250, "2026-10-05");
      await zahle(korrektur, -2_000, "2026-10-06");
      await hebeAuf(verrechnung, "2026-10-10");
      const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-12");
      const [zurueck] = await u.sql<{ id: string }[]>`select id from invoices where corrects_id = ${korrektur} and kind = 'storno'`;
      await zahle(storno.id, -138_250, "2026-10-20");
      await zahle(zurueck!.id, 2_000, "2026-10-21");
      expect(await einnahmen()).toEqual({});
      expect(await jeBetrieb()).toEqual({ PV: { entgelt: 0, steuer: 0 }, LEHRE: { entgelt: 0, steuer: 0 } });
    },
  );

  // Zahlung und Rückzahlung verteilen sich gleich, auch wenn sich die Beträge eines Satzes nur fast aufheben
  it.each([SKR03_IST, SKR04_SOLL])(
    "$kontenrahmen/$versteuerung: Korrektur mit fast gleichen Beträgen zu einem Viertel erstattet, dann alles storniert",
    async ({ kontenrahmen, versteuerung, mitLeistung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const { id, korrektur } = await umgehaengt(mitLeistung, { neu: 9_999, gemindert: 5_001 });
      await zahle(id, 141_600, "2026-09-12");
      await zahle(korrektur, -1_338, "2026-09-14");
      const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-12");
      const [zurueck] = await u.sql<{ id: string }[]>`select id from invoices where corrects_id = ${korrektur} and kind = 'storno'`;
      await zahle(storno.id, -141_600, "2026-10-20");
      await zahle(zurueck!.id, 1_338, "2026-10-21");
      expect(await entgelt()).toEqual({ PV: 0, LEHRE: 0 });
    },
  );

  // Genau gerechnet wären es je 0,01 € mehr bei „LEHRE“; Zahlen vergangener Jahre sollen sich dafür nicht verschieben
  it("Rechnung mit Abzug angezahlt: verteilt sich wie bisher", async () => {
    await firma(u, SKR03_IST);
    const id = await beleg([position(100_000, 1900, "LEHRE"), position(-90_000, 1900), position(50_000, 700, "PV")], "2026-09-01");
    await zahle(id, 20_000, "2026-09-12");
    expect(await entgelt()).toEqual({ PV: -12_231, LEHRE: 30_580 });
  });

  // Nach dem gerundeten Anteil (0,17 € von 0,50 €) wären es 33,83 €
  it("Korrektur mit 0,50 € Unterschied zu einem Drittel erstattet: ein Drittel zieht um", async () => {
    await firma(u, SKR03_IST);
    const { korrektur } = await umgehaengt(false, { neu: 9_950 });
    await zahle(korrektur, -1_803, "2026-09-14");
    expect((await entgelt()).LEHRE).toBe(3_317);
  });

  it("Korrektur, die mehr mindert als umhängt, zum Teil erstattet: verteilt sich wie bisher", async () => {
    await firma(u, SKR03_IST);
    const { id } = await umgehaengt(false);
    const korrektur = await beleg([position(-10_000, 1900), position(4_000, 1900, "LEHRE")], "2026-09-11", id);
    await zahle(korrektur, -574, "2026-09-12");
    expect(await entgelt()).toEqual({ PV: -803, LEHRE: 321 });
  });

  it.each([SKR03_IST, SKR04_SOLL])(
    "$kontenrahmen/$versteuerung: Rechnung mit Abzug ohne Korrektur, angezahlt, storniert, erstattet",
    async ({ kontenrahmen, versteuerung }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const id = await beleg([position(100_000, 1900, "LEHRE"), position(-99_999, 1900), position(50_000, 700, "PV")], "2026-09-01");
      await zahle(id, 20_000, "2026-09-12");
      const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-12");
      await zahle(storno.id, -20_000, "2026-10-20");
      expect(await jeBetrieb()).toEqual({ PV: { entgelt: 0, steuer: 0 }, LEHRE: { entgelt: 0, steuer: 0 } });
    },
  );

  it.each(FAELLE)("$kontenrahmen/$versteuerung $leistung: aufgehoben, storniert und erstattet", async ({ kontenrahmen, versteuerung, mitLeistung }) => {
    await firma(u, { kontenrahmen, versteuerung });
    const { id, korrektur } = await umgehaengt(mitLeistung);
    const verrechnung = await verrechne(id, korrektur, 5_350);
    await zahle(id, 136_250, "2026-10-05");
    await hebeAuf(verrechnung, "2026-10-10");
    const storno = await u.invoices.cancelInvoice(actor, id, "2026-10-12");
    await zahle(storno.id, -136_250, "2026-10-20");
    expect(await einnahmen()).toEqual({});
    expect(await jeBetrieb()).toEqual({ PV: { entgelt: 0, steuer: 0 }, LEHRE: { entgelt: 0, steuer: 0 } });
  });
});
