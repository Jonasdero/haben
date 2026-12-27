import { describe, expect, it } from "vitest";
import type { InvoiceRevenuePosition } from "./invoice-revenue.ts";
import { korrekturNachStand } from "./schluss-korrektur.ts";

const position = (kost1: string | undefined, net: number, taxRate: 1900 | 700 = 1900): InvoiceRevenuePosition => ({
  taxRate,
  net,
  ...(kost1 ? { kost1 } : {}),
});

/** 1.000,00 € „PV“, 100,00 € „LEHRE“, 300,00 € angezahlt: Der Erlös der Anzahlung steht ohne Kostenstelle */
const stand = {
  berechnet: [position("PV", 100_000), position("LEHRE", 10_000)],
  gebucht: [position("PV", 72_727), position("LEHRE", 7_273), position(undefined, 30_000)],
};

describe("Korrektur einer Schlussrechnung nach dem gebuchten Stand (#4140)", () => {
  it("nimmt je Kostenstelle nur den gebuchten Teil zurück, den Rest ohne Kostenstelle", () => {
    expect(korrekturNachStand([position("LEHRE", -10_000)], stand)).toEqual([position("LEHRE", -7_273), position(undefined, -2_727)]);
    expect(korrekturNachStand([position("PV", -50_000)], stand)).toEqual([position("PV", -36_364), position(undefined, -13_636)]);
  });

  it("bleibt wie eingegeben, wenn überall steht, was berechnet ist", () => {
    const korrektur = [position("PV", -20_000), position("LEHRE", -10_000)];
    expect(korrekturNachStand(korrektur, { berechnet: stand.berechnet, gebucht: stand.berechnet })).toEqual(korrektur);
  });

  it("lässt Mehrungen, unbekannte Sätze und Kostenstellen und alles über das Berechnete hinaus, wie sie eingegeben sind", () => {
    const korrektur = [position("LEHRE", 5_000), position("STUDIO", -1_000), position("PV", -3_000, 700)];
    expect(korrekturNachStand(korrektur, stand)).toEqual(korrektur);
    expect(korrekturNachStand([position("LEHRE", -12_000)], stand)).toEqual([position("LEHRE", -9_273), position(undefined, -2_727)]);
  });

  it("sucht den Rest dort, wo mehr gebucht als berechnet ist", () => {
    const anteilig = { berechnet: stand.berechnet, gebucht: [position("PV", 102_727), position("LEHRE", 7_273)] };
    expect(korrekturNachStand([position("LEHRE", -10_000)], anteilig)).toEqual([position("PV", -2_727), position("LEHRE", -7_273)]);
  });

  it("KOST1 und KOST2 zählen zusammen als eine Gruppe", () => {
    const nord = { ...position("PV", 60_000), kost2: "NORD" };
    const sued = { ...position("PV", 40_000), kost2: "SUED" };
    const gebucht = [{ ...nord, net: 42_000 }, { ...sued, net: 28_000 }, position(undefined, 30_000)];
    expect(korrekturNachStand([{ ...sued, net: -40_000 }], { berechnet: [nord, sued], gebucht })).toEqual([
      { ...sued, net: -28_000 },
      position(undefined, -12_000),
    ]);
  });

  it("in beliebigen Schritten zurückgenommen, bleibt nirgends etwas stehen und die Summe stimmt jedes Mal", () => {
    // let: ein fester Zufallsgenerator (LCG), damit ein Fehlschlag wiederholbar ist
    let zustand = 4140;
    const bis = (n: number) => {
      zustand = (zustand * 1_103_515_245 + 12_345) % 2_147_483_648;
      return zustand % (n + 1);
    };
    for (const _ of Array.from({ length: 500 })) {
      const berechnet = ["PV", "LEHRE", undefined].map((kost1) => position(kost1, 1 + bis(100_000)));
      const angezahlt = berechnet.map(({ net }) => bis(net));
      const ohne = position(
        undefined,
        angezahlt.reduce((summe, betrag) => summe + betrag, 0),
      );
      const lauf = { berechnet: [...berechnet], gebucht: [...berechnet.map((p, i) => ({ ...p, net: p.net - angezahlt[i]! })), ohne] };
      const offen = berechnet.map(({ net }) => net);
      while (offen.some((betrag) => betrag > 0)) {
        const korrektur = berechnet
          .map(({ kost1 }, i) => position(kost1 ?? undefined, -(bis(3) === 0 ? offen[i]! : bis(offen[i]!))))
          .filter(({ net }) => net < 0);
        const gebucht = korrekturNachStand(korrektur, lauf);
        const summe = (positionen: InvoiceRevenuePosition[]) => positionen.reduce((n, { net }) => n + net, 0);
        expect(summe(gebucht)).toBe(summe(korrektur));
        for (const { kost1, net } of korrektur) offen[berechnet.findIndex((p) => p.kost1 === kost1)]! += net;
        lauf.berechnet.push(...korrektur);
        lauf.gebucht.push(...gebucht);
      }
      const steht = new Map<string | null | undefined, number>();
      for (const { kost1, net } of lauf.gebucht) steht.set(kost1, (steht.get(kost1) ?? 0) + net);
      expect([...steht.values()]).toEqual([0, 0, 0]);
    }
  });
});
