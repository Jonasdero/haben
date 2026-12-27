import { describe, expect, it, vi } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, firma, umgebung, type Zeile } from "./test-korrektur-ausbuchung.ts";
import { neuerSatz, NICHTS } from "./test-neuer-satz.ts";

// Der Rechenweg vor #4136: Die Rückzahlung verteilte sich wie das Storno, wenn nichts verrechnet war. Nur für alte Buchungen an.
const alt = vi.hoisted(() => ({ an: false }));
vi.mock("../rechnungen/verrechnung-steuermix.ts", async (original) => {
  const modul = await original<typeof import("../rechnungen/verrechnung-steuermix.ts")>();
  const stornosWieGezahlt: typeof modul.stornosWieGezahlt = (...args) => (alt.an ? Promise.resolve(new Map()) : modul.stornosWieGezahlt(...args));
  return { ...modul, stornosWieGezahlt };
});

/*
 * Storno einer Rechnung, die eine Korrektur und ein wieder aufgehobenes Skonto hatte (#4136): Die Zahlung nach dem Skonto trägt
 * andere Anteile je Satz als die Rechnung, weil das Skonto nur die Entgelte nach der Korrektur mindert. Die Rückzahlung nimmt
 * zurück, was die Zahlungen gemeldet haben (§ 17 Abs. 2 Nr. 3 UStG), am Ende bleibt nichts.
 */

const ZWEI_SAETZE: Zeile[] = [
  { netto: 100_000, satz: 1900 },
  { netto: 10_000, satz: 700 },
];
/** Rechnung, vorher Bezahltes, Korrektur zu 7 % und Skonto */
const FAELLE = [
  { name: "ganz zurückgenommener Satz", zeilen: ZWEI_SAETZE, bezahlt: 0, korrektur: 10_000, skonto: 2_380 },
  {
    name: "Teilzahlung und großer Abzug",
    zeilen: [
      { netto: 100_000, satz: 1900 },
      { netto: 100_000, satz: 700 },
    ] satisfies Zeile[],
    bezahlt: 100_000,
    korrektur: 90_000,
    skonto: 20_000,
  },
];
const STAENDE = ["offen", "verrechnet", "erstattet"] as const;
/** Mit Leistungsdatum bucht der Anzahlungsplan die Umsatzsteuer */
const LEISTUNG = { serviceFrom: "2026-08-01", serviceTo: "2026-08-31" };

describe.skipIf(!testDatabaseUrl)("Storno nach Korrektur und Skonto (Postgres, #4136)", () => {
  const u = umgebung();
  const { beleg, zahle, verrechne, kennzahlen, einnahmen, nichtFaellig, genannt } = neuerSatz(u);

  async function gemeldet() {
    const summe = { ...NICHTS };
    for (const monat of [8, 9, 10, 11]) {
      const zahlen = await kennzahlen(monat);
      for (const kz of ["kz81", "tax81", "kz86", "tax86"] as const) summe[kz] += zahlen[kz];
    }
    return summe;
  }

  /** Storniert Rechnung und Korrektur und zahlt zurück, was auf sie bezahlt ist, in zwei Raten */
  async function stornieren(id: string) {
    await u.invoices.cancelInvoice(actor, id, "2026-11-02");
    const stornos = await u.sql<{ id: string; bezahlt: number }[]>`
      select s.id, sum(a.amount)::int as bezahlt from invoices s join allocations a on a.invoice_id = s.corrects_id where s.kind = 'storno' group by s.id`;
    for (const s of stornos) {
      const erste = Math.trunc(s.bezahlt / 3);
      await zahle(s.id, -erste, "2026-11-10");
      await zahle(s.id, erste - s.bezahlt, "2026-11-11");
    }
  }

  it.each(
    FAELLE.flatMap((fall) =>
      STAENDE.flatMap((stand) =>
        [
          { kontenrahmen: "SKR03", versteuerung: "ist", leistungsdatum: "ohne Leistungsdatum", angaben: undefined } as const,
          { kontenrahmen: "SKR04", versteuerung: "ist", leistungsdatum: "mit Leistungsdatum", angaben: LEISTUNG } as const,
          { kontenrahmen: "SKR03", versteuerung: "soll", leistungsdatum: "ohne Leistungsdatum", angaben: undefined } as const,
          { kontenrahmen: "SKR04", versteuerung: "soll", leistungsdatum: "mit Leistungsdatum", angaben: LEISTUNG } as const,
        ].map((art) => ({ ...fall, stand, ...art })),
      ),
    ),
  )(
    "$kontenrahmen/$versteuerung, $leistungsdatum, Korrektur $stand, $name: Nach Aufheben, Storno und Rückzahlung bleibt nichts",
    async ({ kontenrahmen, versteuerung, angaben, stand, zeilen, bezahlt, korrektur, skonto }) => {
      await firma(u, { kontenrahmen, versteuerung });
      const id = await beleg(zeilen, "2026-09-01", undefined, angaben);
      if (bezahlt) await zahle(id, bezahlt, "2026-09-05");
      const korrekturId = await beleg([{ netto: -korrektur, satz: 700 }], "2026-09-10", id, angaben);
      const gemindert = korrektur * 1.07;
      if (stand === "erstattet") await zahle(korrekturId, -gemindert, "2026-09-20");
      const verrechnung = stand === "verrechnet" ? await verrechne(id, korrekturId, gemindert, "2026-09-20") : undefined;
      await u.bank.writeOff(actor, { kind: "skonto", invoiceId: id, date: "2026-10-05", amount: skonto });
      const brutto = zeilen.reduce((summe, z) => summe + z.netto * (1 + z.satz / 10_000), 0);
      await zahle(id, Math.round(brutto) - bezahlt - skonto - (verrechnung ? gemindert : 0), "2026-10-08");

      const [ausbuchung] = await u.bank.listWriteOffs({ invoiceId: id });
      await u.bank.reverseWriteOff(actor, ausbuchung!.id, "2026-10-20");
      if (verrechnung) await u.invoices.reverseInvoiceSettlement(actor, verrechnung, "2026-10-21");
      await stornieren(id);
      expect(await gemeldet()).toEqual(NICHTS);
      expect(await nichtFaellig()).toEqual({ 1900: 0, 700: 0 });
      expect(await einnahmen()).toEqual({});
      expect(await genannt()).toEqual([]);
    },
    60_000,
  );

  /** Alles auf das Storno zurückgezahlt, die ersten `frueher` nach der alten Regel */
  async function zurueckgezahlt(frueher: number) {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const id = await beleg(ZWEI_SAETZE, "2026-09-01");
    await zahle(await beleg([{ netto: -10_000, satz: 700 }], "2026-09-10", id), -10_700, "2026-09-20");
    await u.bank.writeOff(actor, { kind: "skonto", invoiceId: id, date: "2026-10-05", amount: 2_380 });
    await zahle(id, 127_320, "2026-10-08");
    const [ausbuchung] = await u.bank.listWriteOffs({ invoiceId: id });
    await u.bank.reverseWriteOff(actor, ausbuchung!.id, "2026-10-20");
    await u.invoices.cancelInvoice(actor, id, "2026-11-02");
    const [storno, zurKorrektur] = await u.sql<{ id: string }[]>`select id from invoices where kind = 'storno' order by corrects_id = ${id} desc`;
    await zahle(zurKorrektur!.id, 10_700, "2026-11-09");
    alt.an = true;
    await zahle(storno!.id, -frueher, "2026-11-10");
    alt.an = false;
    if (frueher < 127_320) await zahle(storno!.id, frueher - 127_320, "2026-11-11");
    return storno!.id;
  }

  it("Ist: Eine Rückzahlung von früher bleibt, wie sie gebucht ist; aufgehoben und neu zugeordnet stimmt sie", async () => {
    const storno = await zurueckgezahlt(127_320);
    expect(await gemeldet()).toEqual({ kz81: -165, tax81: -32, kz86: 184, tax86: 13 });
    expect(await einnahmen()).toEqual({ einnahmenSteuerpflichtig: 19, vereinnahmteUst: -19 });

    const [zuordnung] = await u.sql<{ id: string; transaction_id: string }[]>`select id, transaction_id from allocations where invoice_id = ${storno}`;
    await u.bank.reverseAllocation(actor, zuordnung!.id, "2026-11-10");
    await u.bank.allocate(actor, { kind: "invoice", transactionId: zuordnung!.transaction_id, invoiceId: storno, amount: -127_320 });
    expect(await gemeldet()).toEqual(NICHTS);
    expect(await nichtFaellig()).toEqual({ 1900: 0, 700: 0 });
    expect(await einnahmen()).toEqual({});
    expect(await genannt()).toEqual([]);
  }, 60_000);

  it("Ist: Ist nur die erste Rate von früher, gleicht die letzte sie aus", async () => {
    await zurueckgezahlt(60_000);
    expect(await gemeldet()).toEqual(NICHTS);
    expect(await nichtFaellig()).toEqual({ 1900: 0, 700: 0 });
    expect(await einnahmen()).toEqual({});
  }, 60_000);
});
