import type { IncomingInvoice } from "@haben/dokumente";
import { describe, expect, it } from "vitest";
import { fieldsFromEInvoice } from "./e-rechnung-felder.ts";

/*
 * Eine E-Rechnung mit eigenem Steuersatz (#696), etwa 7,8 % eines Land- oder Forstwirts (§ 24 UStG): Haben übernimmt die
 * Zeile mit ihrem Satz, statt sie zu verwerfen, und bittet um die Bestätigung; bestätigt wird nie von selbst.
 */

function rechnung(taxes: { rate: number; base: number; tax: number }[]): IncomingInvoice {
  const net = taxes.reduce((s, t) => s + t.base, 0);
  const tax = taxes.reduce((s, t) => s + t.tax, 0);
  return {
    syntax: "cii",
    typeCode: "380",
    isCreditNote: false,
    number: "2026/118",
    issueDate: "2026-09-15",
    currency: "EUR",
    seller: { name: "Hofladen Kramer" },
    taxes: taxes.map((t) => ({ ...t, category: "S" })),
    net,
    tax,
    gross: net + tax,
    duePayable: net + tax,
    lines: [],
  } as IncomingInvoice;
}

describe("E-Rechnung mit eigenem Satz (#696)", () => {
  it("übernimmt 7,8 % mit Betrag und bittet um die Bestätigung § 24", () => {
    const fields = fieldsFromEInvoice(
      rechnung([
        { rate: 1900, base: 10_000, tax: 1_900 },
        { rate: 780, base: 25_000, tax: 1_950 },
      ]),
    );
    expect(fields.amounts).toEqual([
      { taxRate: 1900, net: 10_000, tax: 1_900 },
      { taxRate: 780, net: 25_000, tax: 1_950 },
    ]);
    expect(fields.warnings).toEqual([
      "7,8 %: Vorsteuer nur als Durchschnittssatz eines Land- oder Forstwirts (§ 24 UStG). Prüf und bestätige ihn. Ausländische Umsatzsteuer, etwa 20 % aus Österreich, ist keine Vorsteuer. Wähle dort 0 %",
    ]);
  });

  it("16 % aus dem 2. Halbjahr 2020 ist eine Vorgabe, ohne Hinweis auf § 24", () => {
    const fields = fieldsFromEInvoice({ ...rechnung([{ rate: 1600, base: 10_000, tax: 1_600 }]), issueDate: "2020-11-10" });
    expect(fields.amounts).toEqual([{ taxRate: 1600, net: 10_000, tax: 1_600 }]);
    expect(fields.warnings).toEqual([]);
  });

  it("verwirft nur, was über 25 % liegt", () => {
    const fields = fieldsFromEInvoice(rechnung([{ rate: 2700, base: 10_000, tax: 2_700 }]));
    expect(fields.amounts).toEqual([]);
    expect(fields.warnings).toEqual(["Steuersatz 27 % wird nicht unterstützt"]);
  });
});
