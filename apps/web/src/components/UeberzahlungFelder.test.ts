import { describe, expect, it } from "vitest";
import { ueberzahlungFuer } from "./UeberzahlungFelder.tsx";

const u = (id: string, gegenpartei: string, offen: number) => ({ id, datum: "2026-10-05", gegenpartei, betrag: offen, offen });

describe("Vorbelegung der Rückzahlung einer Überzahlung (#2333)", () => {
  const liste = [u("a", "Erika Beispiel", 1_000), u("b", "Nordwerk Software GmbH", 5_000), u("c", "Nordwerk Software GmbH", 2_000)];

  it("nimmt die Überzahlung derselben Gegenpartei mit genau dem Betrag des Ausgangs", () => {
    expect(ueberzahlungFuer(liste, { amount: -2_000, counterpartyName: "Nordwerk Software GmbH" })).toBe("c");
  });

  it("sonst die älteste derselben Gegenpartei, sonst die älteste überhaupt, ohne offene keine", () => {
    expect(ueberzahlungFuer(liste, { amount: -300, counterpartyName: "Nordwerk Software GmbH" })).toBe("b");
    expect(ueberzahlungFuer(liste, { amount: -300, counterpartyName: "Unbekannt" })).toBe("a");
    expect(ueberzahlungFuer([], { amount: -300, counterpartyName: "Unbekannt" })).toBe("");
  });
});
