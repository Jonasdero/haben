import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Cents } from "@haben/core";
import { emptyLine, parseLine, positionenFehler } from "../lib/editor-lines.ts";

vi.mock("../server/functions/company.ts", () => ({ savePlanTemplateSettings: vi.fn() }));
// Der Rest bleibt echt: Die Felder des Rechnungseditors laden Server-Funktionen, die createMiddleware brauchen
vi.mock("@tanstack/react-start", async (importOriginal) => ({ ...(await importOriginal<object>()), useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
  useRouter: () => ({ invalidate: vi.fn() }),
}));
// Die Felder des Rechnungseditors laden Server-Funktionen, die beim Import die Umgebung prüfen (wie in csrf.test.ts)
Object.assign(process.env, {
  DATABASE_URL: "postgres://localhost/haben",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "https://haben.example.de",
  HABEN_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
});
const { PlanTemplatesCard } = await import("./PlanTemplatesCard.tsx");
const { PaymentPlanFields, toPlanRows } = await import("./PaymentPlanFields.tsx");
const { OHNE_RECHNUNGSDATUM, PaymentTermField } = await import("./PaymentMethodFields.tsx");
const { SkontoFields } = await import("./SkontoFields.tsx");
const { CashInvoiceFields } = await import("./CashInvoiceFields.tsx");
const { InvoiceCurrencyFields } = await import("./InvoiceEditorDetails.tsx");
const { InvoiceDateFields } = await import("./InvoiceEditorFields.tsx");
const { EditorLineRow } = await import("./InvoiceEditorLineRow.tsx");

/*
 * Ein Feld mit aria-invalid trägt den Rahmen in --danger-ink (styles.css, #2917); rot ohne Text am Feld hieße, den Fehler
 * nur über die Farbe zu zeigen (WCAG 1.4.1, F81). Bauteile, die während des Tippens selbst prüfen, setzen aria-invalid
 * deshalb nur, wenn eine Meldung oder die Regel als Text am Feld steht (DESIGN.md, Felder).
 */
const ungueltig = 'aria-invalid="true"';

describe("Feld mit Fehler nur mit Text am Feld (#2917)", () => {
  it("neue Zahlungsplan-Vorlage ohne Namen: nicht ungültig, eine Meldung gibt es dort nicht", () => {
    const html = renderToStaticMarkup(createElement(PlanTemplatesCard, { templates: [{ name: "", rows: [] }] }));
    expect(html).toContain("Name der Vorlage");
    expect(html).not.toContain(ungueltig);
  });

  it("Zahlungsplan mit leerer Bezeichnung: nicht ungültig, die Meldung steht unter dem Plan", () => {
    const rows = toPlanRows([
      { label: "", share: { kind: "prozent", value: 3000 }, due: "Auftrag" },
      { label: "Schlussrechnung", share: { kind: "rest" }, due: "Abnahme" },
    ]);
    const html = renderToStaticMarkup(createElement(PaymentPlanFields, { id: "plan", rows, onChange: () => {} }));
    expect(html).not.toContain(ungueltig);
  });

  it("Zahlungsziel außerhalb von 0 bis 120 vor dem Speichern: ungültig mit der Regel als Hinweis, auch ohne Rechnungsdatum", () => {
    for (const dueDate of ["", null]) {
      const html = renderToStaticMarkup(createElement(PaymentTermField, { value: "200", dueDate, valid: false, error: undefined, onChange: () => {} }));
      expect(html, `Fälligkeit ${JSON.stringify(dueDate)}`).toContain(ungueltig);
      expect(html, `Fälligkeit ${JSON.stringify(dueDate)}`).toContain(">Ganze Tage von 0 bis 120.</span>");
    }
    // Ohne Rechnungsdatum und mit gültigem Ziel sagt der Hinweis, woraus die Fälligkeit folgt
    const ohneDatum = renderToStaticMarkup(createElement(PaymentTermField, { value: "14", dueDate: null, valid: true, error: undefined, onChange: () => {} }));
    expect(ohneDatum).toContain(`>${OHNE_RECHNUNGSDATUM.faellig}</span>`);
    expect(ohneDatum).not.toContain(ungueltig);
  });

  it("Skonto: eine unvollständige Stufe ist erst mit der Meldung darunter ungültig", () => {
    const rows = [{ key: "1", percent: "zwei", days: "10" }];
    const ohne = renderToStaticMarkup(createElement(SkontoFields, { id: "skonto", rows, onChange: () => {} }));
    expect(ohne).not.toContain(ungueltig);
    const meldung = "Je Stufe einen Satz (z. B. 2) und eine Frist in Tagen angeben.";
    const mit = renderToStaticMarkup(createElement(SkontoFields, { id: "skonto", rows, onChange: () => {}, problem: meldung }));
    expect(mit).toMatch(/<input[^>]*aria-invalid="true"[^>]*value="zwei"/);
    expect(mit).not.toMatch(/<input[^>]*aria-invalid="true"[^>]*value="10"/);
    expect(mit).toContain(meldung);
  });

  it("Skonto 0 % oder 0 Tage: mit der Meldung ist das Feld markiert, damit der Fokus nach dem Speichern es findet", () => {
    const meldung = "Je Stufe einen Satz (z. B. 2) und eine Frist in Tagen angeben.";
    const satzNull = renderToStaticMarkup(
      createElement(SkontoFields, { id: "skonto", rows: [{ key: "1", percent: "0", days: "10" }], onChange: () => {}, problem: meldung }),
    );
    expect(satzNull).toMatch(/<input[^>]*aria-invalid="true"[^>]*value="0"/);
    expect(satzNull).not.toMatch(/<input[^>]*aria-invalid="true"[^>]*value="10"/);
    const fristNull = renderToStaticMarkup(
      createElement(SkontoFields, { id: "skonto", rows: [{ key: "1", percent: "2", days: "0" }], onChange: () => {}, problem: meldung }),
    );
    expect(fristNull).toMatch(/<input[^>]*aria-invalid="true"[^>]*value="0"/);
    expect(fristNull).not.toMatch(/<input[^>]*aria-invalid="true"[^>]*value="2"/);
  });

  it("bar kassieren mit 0,00: nicht ungültig, das Formular meldet den Betrag beim Absenden", () => {
    const offen: Cents = 0;
    const rechnung = { id: "r1", number: "RE-2026-001", date: "2026-11-02", customer: "Muster GmbH", open: offen, skonto: [], offeneKorrektur: false };
    const html = renderToStaticMarkup(
      createElement(CashInvoiceFields, { invoices: [rechnung], date: "2026-11-14", kleinunternehmer: false, mitSphaeren: false }),
    );
    expect(html).toContain('value="0,00"');
    expect(html).not.toContain(ungueltig);
  });

  it("Währung und Kurs, die sich nicht lesen lassen: nicht ungültig, eine Meldung gibt es dort nicht", () => {
    const editor = {
      currency: "US",
      currencyCode: "US",
      exchangeRate: "abc",
      exchangeRateDate: "",
      foreign: true,
      rateInfo: null,
      setCurrency: () => {},
      setExchangeRate: () => {},
      setExchangeRateDate: () => {},
      tageskurs: false,
      touch: (set: unknown) => set,
    };
    const html = renderToStaticMarkup(createElement(InvoiceCurrencyFields, { editor: editor as never }));
    expect(html).toContain('name="exchangeRate"');
    expect(html).not.toContain(ungueltig);
  });

  it("Angebot mit „Gültig bis“ vor dem Angebotsdatum: ungültig erst mit der Meldung nach dem Speichern", () => {
    const meldung = "Wähle, bis wann das Angebot gilt, frühestens ab seinem Datum.";
    const editor = (error: (feld: string) => string | undefined) =>
      ({
        error,
        issueDate: "2026-11-10",
        quote: true,
        setDateInvalid: () => {},
        setIssueDate: () => {},
        setValidUntil: () => {},
        touch: (set: unknown) => set,
        validUntil: "2026-11-01",
        validUntilOk: false,
      }) as never;
    const vorher = renderToStaticMarkup(createElement(InvoiceDateFields, { editor: editor(() => undefined) }));
    expect(vorher).toContain('value="01.11.2026"');
    expect(vorher).not.toContain(ungueltig);
    const nachher = renderToStaticMarkup(createElement(InvoiceDateFields, { editor: editor((feld) => (feld === "validUntil" ? meldung : undefined)) }));
    expect(nachher).toMatch(/<input[^>]*aria-invalid="true"[^>]*value="01.11.2026"/);
    expect(nachher).toContain(meldung);
  });

  it("Position ohne Bezeichnung, Menge und Preis, Rabatt unlesbar: ungültig erst mit den Meldungen nach dem Speichern", () => {
    const line = { ...emptyLine("Std.", 1900), description: "", quantity: "", unitPrice: "", discount: "x" };
    const position = (error: (key: string) => string | null) =>
      renderToStaticMarkup(
        createElement(EditorLineRow, {
          editor: {
            editable: true,
            quote: false,
            grossPrices: false,
            amountLabel: "Betrag",
            currencyCode: "EUR",
            fixedRate: null,
            parsed: [parseLine(line)],
            lines: [line],
            units: [],
            articles: [],
            error,
            updateLine: () => {},
            confirmationFrame: [],
          } as never,
          line,
          index: 0,
          nummer: "1",
          griff: null,
        }),
      );
    expect(position(() => null)).not.toContain(ungueltig);
    // Die Meldungen, die useSubmitCheck nach dem Speichern setzt
    const fehler = positionenFehler([line]);
    const nachher = position((key) => fehler[key] ?? null);
    expect(nachher.match(/aria-invalid="true"/g)).toHaveLength(4);
    for (const text of Object.values(fehler).filter(Boolean)) expect(nachher).toContain(text);
  });
});
