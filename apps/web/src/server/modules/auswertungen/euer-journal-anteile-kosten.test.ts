import { afterAll, beforeAll, expect, it } from "vitest";
import { setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import type { Rechnungskosten } from "./euer-journal-anteile.ts";
import type { Buchung } from "./euer-journal-buchungen.ts";

let sql: Awaited<ReturnType<typeof setupTestDb>> | undefined;
beforeAll(async () => {
  if (testDatabaseUrl) sql = await setupTestDb();
});
afterAll(async () => {
  await sql?.end();
});

it.skipIf(!testDatabaseUrl)("ordnet einen Cent je Teilzahlung kumuliert zu und dreht genau den ersten Teil zurück (#2521)", async () => {
  const { rechnungsAnteile } = await import("./euer-journal-anteile.ts");
  const zahlung = (id: string, betrag: number, position: number, reversesId: string | null = null): Buchung => ({
    id,
    date: "2026-01-03",
    reversesId,
    position,
    kontenrahmen: "SKR03",
    sourceType: "allocation",
    sourceId: id,
    zeilen: [{ account: "1400", debit: Math.max(-betrag, 0), credit: Math.max(betrag, 0), taxCode: null }],
  });
  const kosten: Rechnungskosten = new Map();
  const a = { kost1: "A", kost2: null, betrag: -1 };
  const b = { kost1: "B", kost2: null, betrag: -1 };
  const anteile = rechnungsAnteile(
    "SKR03",
    [{ account: "8195", debit: 0, credit: 2, taxCode: null, kostenanteile: [a, b] }],
    2,
    [zahlung("erste", 1, 1), zahlung("zweite", 1, 2), zahlung("gegenbuchung", -1, 3, "erste")],
    { kosten },
  );
  expect([...anteile.values()]).toEqual([[-1], [-1], [1]]);
  const wirksam = (id: string) => kosten.get(id)?.[0]?.filter((k) => k.betrag !== 0);
  expect(wirksam("erste")).toEqual([a]);
  expect(wirksam("zweite")).toEqual([b]);
  expect(wirksam("gegenbuchung")).toEqual([{ ...a, betrag: 1 }]);
});

it.skipIf(!testDatabaseUrl)("verrechnet eine Korrektur mit eindeutig belegter Kostenstelle vor dem Restzahlungseingang (#2521)", async () => {
  const { rechnungsAnteile } = await import("./euer-journal-anteile.ts");
  const kosten: Rechnungskosten = new Map();
  const a = { kost1: "A", kost2: null, betrag: -10_000 };
  const b = { kost1: "B", kost2: null, betrag: -10_000 };
  const erloes = { account: "8195", debit: 0, credit: 20_000, taxCode: null, kostenanteile: [a, b] };
  const anteile = rechnungsAnteile(
    "SKR03",
    [erloes],
    20_000,
    [
      {
        id: "zahlung",
        date: "2026-01-03",
        reversesId: null,
        position: 2,
        kontenrahmen: "SKR03",
        sourceType: "allocation",
        sourceId: "zahlung",
        zeilen: [{ account: "1400", debit: 0, credit: 10_000, taxCode: null }],
      },
    ],
    {
      verrechnungen: [
        {
          id: "verrechnung",
          kontenrahmen: "SKR03",
          date: "2026-01-02",
          position: 1,
          gesamt: -10_000,
          betrag: 10_000,
          zeilen: [{ ...erloes, debit: 10_000, credit: 0, kostenanteile: [{ ...b, betrag: 10_000 }] }],
        },
      ],
      kosten,
    },
  );
  expect(anteile.get("zahlung")).toEqual([-10_000]);
  expect(kosten.get("zahlung")?.[0]?.filter((k) => k.betrag !== 0)).toEqual([a]);
});

it.skipIf(!testDatabaseUrl)("zieht eine Korrektur ohne Kostenstelle nicht von den Kostenstellen der Rechnung ab (#4289)", async () => {
  const { rechnungsAnteile } = await import("./euer-journal-anteile.ts");
  const teil = (kost1: string | null, betrag: number) => ({ kost1, kost2: null, betrag });
  const erloes = { account: "8195", debit: 0, credit: 20_000, taxCode: null, kostenanteile: [teil("A", -10_000), teil("B", -10_000)] };
  const zahlung: Buchung = {
    id: "zahlung",
    date: "2026-01-03",
    reversesId: null,
    position: 2,
    kontenrahmen: "SKR03",
    sourceType: "allocation",
    sourceId: "zahlung",
    zeilen: [{ account: "1400", debit: 0, credit: 15_000, taxCode: null }],
  };
  const korrektur = { account: "8195", debit: 5_000, credit: 0, taxCode: null };
  const kosten: Rechnungskosten = new Map();
  rechnungsAnteile("SKR03", [erloes], 20_000, [zahlung], {
    verrechnungen: [{ id: "verrechnung", kontenrahmen: "SKR03", date: "2026-01-02", position: 1, gesamt: -5_000, betrag: 5_000, zeilen: [korrektur] }],
    kosten,
  });
  // In fester Reihenfolge der Schlüssel, „ohne“ zuletzt
  expect(kosten.get("zahlung")?.[0]).toEqual([teil("A", -10_000), teil("B", -10_000), teil(null, 5_000)]);
});

it.skipIf(!testDatabaseUrl)("berücksichtigt saldierte Erlöse verschiedener Kostenstellen auch bei der Zahlung (#2521)", async () => {
  const { rechnungsAnteile } = await import("./euer-journal-anteile.ts");
  const { euerAusZeilen, leereEuerAusJournal } = await import("@haben/core");
  const a = { kost1: "A", kost2: null, betrag: -1_000 };
  const b = { kost1: "B", kost2: null, betrag: 1_000 };
  const c = { kost1: "C", kost2: null, betrag: -10_000 };
  const kosten: Rechnungskosten = new Map();
  const zeilen = [
    { account: "8400", debit: 1_000, credit: 1_000, taxCode: "USt19" as const, kostenanteile: [a, b] },
    { account: "8300", debit: 0, credit: 10_000, taxCode: "USt7" as const, kostenanteile: [c] },
    { account: "1771", debit: 0, credit: 700, taxCode: "USt7" as const },
  ];
  const anteile = rechnungsAnteile(
    "SKR03",
    zeilen,
    10_700,
    [
      {
        id: "zahlung",
        date: "2026-01-03",
        reversesId: null,
        position: 1,
        kontenrahmen: "SKR03",
        sourceType: "allocation",
        sourceId: "zahlung",
        zeilen: [{ account: "1400", debit: 0, credit: 10_700, taxCode: null }],
      },
    ],
    { kosten },
  );
  const werte = anteile.get("zahlung")!;
  const kostenDerZahlung = kosten.get("zahlung")!;
  const wirksam = zeilen.map((z, i) => ({
    ...z,
    debit: Math.max(werte[i]!, 0),
    credit: Math.max(-werte[i]!, 0),
    kostenanteile: kostenDerZahlung[i],
  }));
  const euer = euerAusZeilen("SKR03", wirksam, "sonst", leereEuerAusJournal(true), false, false, true);
  expect(euer.zeilen).toMatchObject({ einnahmenSteuerpflichtig: 10_000, vereinnahmteUst: 700 });
  expect(euer.konten).toContainEqual(
    expect.objectContaining({
      konto: "8400",
      betrag: 0,
      kostenanteile: [
        { ...a, betrag: 1_000 },
        { ...b, betrag: -1_000 },
      ],
    }),
  );
});

it.skipIf(!testDatabaseUrl)("hängt zwei Zeilen einer Korrektur zum selben Konto zusammen um", async () => {
  const { rechnungsAnteile } = await import("./euer-journal-anteile.ts");
  const teil = (kost1: string, betrag: number) => ({ kost1, kost2: null, betrag });
  const zeile = (debit: number, credit: number, ...kostenanteile: ReturnType<typeof teil>[]) => ({
    account: "8195",
    debit,
    credit,
    taxCode: null,
    kostenanteile,
  });
  const kosten: Rechnungskosten = new Map();
  const zahlung: Buchung = {
    id: "zahlung",
    date: "2026-01-03",
    reversesId: null,
    position: 2,
    kontenrahmen: "SKR03",
    sourceType: "allocation",
    sourceId: "zahlung",
    zeilen: [{ account: "1400", debit: 0, credit: 19_000, taxCode: null }],
  };
  // 10.000 „B“ sinken um 1.000; davon gehen 4.000 und von „A“ 2.000 an „C“
  const korrektur = [
    zeile(1_000, 0, teil("B", 1_000)),
    zeile(4_000, 4_000, teil("B", 4_000), teil("C", -4_000)),
    zeile(2_000, 2_000, teil("A", 2_000), teil("C", -2_000)),
  ];
  rechnungsAnteile("SKR03", [zeile(0, 20_000, teil("A", -10_000), teil("B", -10_000))], 20_000, [zahlung], {
    verrechnungen: [{ id: "verrechnung", kontenrahmen: "SKR03", date: "2026-01-02", position: 1, gesamt: -1_000, betrag: 1_000, zeilen: korrektur }],
    kosten,
  });
  const jeKost1 = Object.fromEntries((kosten.get("zahlung")?.[0] ?? []).map((k) => [k.kost1, k.betrag]));
  expect(jeKost1).toEqual({ A: -8_000, B: -5_000, C: -6_000 });
});
