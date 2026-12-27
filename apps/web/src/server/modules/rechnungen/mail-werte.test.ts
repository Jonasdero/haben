import { describe, expect, it } from "vitest";
import { dunningValues, invoiceValues } from "./mail-werte.ts";

/* {zahlungslink} in den Mails (#1912), unabhängig von der Datenbank. Daten erfunden. */
type Rechnung = Parameters<typeof invoiceValues>[0];
type Mahnung = Parameters<typeof dunningValues>[0];
const LINK = "https://paypal.me/muster/{betrag}{waehrung}?n={nummer}";
const rechnung = (mehr: Partial<Rechnung> = {}) =>
  ({
    kind: "rechnung",
    number: "2026-034",
    issueDate: "2026-09-01",
    dueDate: "2026-09-15",
    currency: "EUR",
    language: "de",
    gross: 119_000,
    paymentMethod: "ueberweisung",
    factoring: null,
    skonto: [],
    buyer: { name: "Beispiel GmbH" },
    ...mehr,
  }) as Rechnung;
const mahnung = { level: 2, total: 119_500, dueDate: "2026-10-25", date: "2026-10-15" } as Mahnung;

describe("{zahlungslink} in der Rechnungsmail", () => {
  it("nennt in Fremdwährung den Betrag und die Währung des Belegs, nicht den in Euro", () => {
    expect(invoiceValues(rechnung({ currency: "USD" }), 148_750, LINK).zahlungslink).toBe("https://paypal.me/muster/1487.50USD?n=2026-034");
  });

  it.each<[string, Partial<Rechnung>]>([
    ["Abtretung", { factoring: { name: "Factor GmbH", iban: "DE02120300000000202051", notice: "Abgetreten." } }],
    ["Storno", { kind: "storno", gross: -119_000 }],
    ["Lastschrift", { paymentMethod: "lastschrift" }],
    ["Bereits bezahlt", { paymentMethod: "bereits_bezahlt" }],
  ])("ist leer bei %s", (_fall, mehr) => {
    expect(invoiceValues(rechnung(mehr), 119_000, LINK).zahlungslink).toBe("");
  });
});

describe("{zahlungslink} in der Mahnungsmail", () => {
  it("fordert den offenen Betrag samt Gebühr, auch nach einer geplatzten Lastschrift", () => {
    const link = "https://paypal.me/muster/1195.00EUR?n=2026-034";
    expect(dunningValues(mahnung, rechnung(), LINK).zahlungslink).toBe(link);
    expect(dunningValues(mahnung, rechnung({ paymentMethod: "lastschrift" }), LINK).zahlungslink).toBe(link);
  });

  it("ist ohne Eintrag in den Firmendaten leer", () => {
    expect(dunningValues(mahnung, rechnung(), "").zahlungslink).toBe("");
  });
});
