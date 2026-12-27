import { isValidElement, type ReactElement } from "react";
import { expect, it, vi } from "vitest";
import type { InvoiceEditorModel } from "./use-invoice-editor.ts";

/* Rückfragen beim Festschreiben (#3656): Jede gibt weiter, was davor schon bestätigt wurde, sonst fragt der Server im Kreis */

vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), useState: (init: unknown) => [init, () => {}] }));
vi.mock("./ArticleDialog.tsx", () => ({ ArticleDialog: () => null }));
vi.mock("./NewContactDialog.tsx", () => ({ NewContactDialog: () => null }));
vi.mock("./FestschreibenHinweise.tsx", () => ({ FestschreibenHinweise: () => null }));

const { InvoiceEditorDialogs } = await import("./InvoiceEditorDialogs.tsx");
type El = ReactElement<Record<string, unknown>>;
const kinder = (e: El) => [e.props.children].flat() as unknown[];

function bestaetige(fragen: Partial<InvoiceEditorModel>) {
  const finalizeSaved = vi.fn();
  const editor = { quote: false, previewGross: 0, currencyCode: "EUR", units: [], finalizeSaved, run: (work: () => unknown) => work(), ...fragen };
  const dialoge = InvoiceEditorDialogs({ editor: editor as unknown as InvoiceEditorModel }) as El;
  const rueckfragen = kinder(dialoge).find((k): k is El => isValidElement(k) && Object.keys((k as El).props).join() === "editor")!;
  const offen = kinder((rueckfragen.type as (p: object) => El)(rueckfragen.props)).filter((k): k is El => isValidElement(k));
  expect(offen).toHaveLength(1);
  (offen[0]!.props.onConfirm as () => void)();
  return finalizeSaved.mock.calls;
}

const version = new Date(0);
const stand = { vorjahr: 0, laufend: 900_000, rechnung: 200_000 };

it("die Rückfrage zur EU-Schwelle behält die Bestätigung zu 0 %", () => {
  const frage = { id: "a", version, bestaetigt: { nullsatz: true }, jahr: 2026, stand };
  expect(bestaetige({ euSchwellenfrage: frage } as never)).toEqual([["a", version, { nullsatz: true, euSchwelle: stand }]]);
});

it("die Rückfrage zu 0 % behält die Bestätigung zur EU-Schwelle", () => {
  const frage = { id: "a", version, bestaetigt: { euSchwelle: stand }, netto: 200_000 };
  expect(bestaetige({ nullsatzfrage: frage } as never)).toEqual([["a", version, { euSchwelle: stand, nullsatz: true }]]);
});
