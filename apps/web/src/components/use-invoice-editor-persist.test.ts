import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ParsedLine } from "../lib/editor-lines.ts";
import { deliveryValues } from "./DeliveryAddressFields.tsx";

// Nur die Entwürfe, wie der Editor sie speichert: Server-Funktionen und Datenbank bleiben draußen
const { finalizeInvoiceDraft, saveInvoiceDraft } = vi.hoisted(() => ({ finalizeInvoiceDraft: vi.fn(), saveInvoiceDraft: vi.fn() }));
vi.mock("../server/functions/invoice-finalize.ts", () => ({ finalizeInvoiceDraft }));
vi.mock("../server/functions/invoices.ts", () => ({
  removeInvoiceDraft: () => undefined,
  saveInvoiceDraft,
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../server/functions/quotes.ts", () => ({
  finalizeQuoteDraft: () => undefined,
  removeQuoteDraft: () => undefined,
  saveQuoteDraft: () => undefined,
}));

import { draftInput, quoteDraftInput, useInvoiceEditorPersist } from "./use-invoice-editor-persist.ts";

const zeile = (description: string, layout: Partial<ParsedLine> = {}): ParsedLine => ({
  description,
  detail: "",
  itemNumber: "",
  quantity: 1000,
  unit: "Psch.",
  unitPrice: 80_000,
  taxRate: 1900,
  discount: null,
  kind: null,
  arbeitskosten: false,
  arbeitsanteil: null,
  heading: "",
  textAfter: "",
  subtotalAfter: false,
  hidePrice: false,
  valid: true,
  discountError: false,
  ...layout,
});

/** Was draftInput vom Editor liest; der Rest bleibt leer */
const editor = (parsed: ParsedLine[], kind: "rechnung" | "angebot") =>
  ({
    parsed,
    kind,
    quote: kind === "angebot",
    skonto: { stufen: [] },
    initial: { paymentTermDays: 14 },
    exchangeRate: "",
    deducted: [],
    plan: { rows: [] },
    delivery: deliveryValues(null),
  }) as never;

describe("Gliederung beim Speichern im Editor (#2084)", () => {
  // Pos. 1 hat noch keinen Preis und fällt beim Speichern weg; ihre Überschrift gehört dann über Pos. 2
  const parsed = [
    zeile("Konzept", { heading: "Paket Website", valid: false }),
    zeile("Gestaltung", { subtotalAfter: true }),
    zeile("Schulung", { heading: "Zusätzlich" }),
  ];
  const gliederung = (lines: { description: string; heading?: string; subtotalAfter?: boolean }[]) =>
    lines.map(({ description, heading, subtotalAfter }) => ({ description, heading, subtotalAfter }));
  const erwartet = [
    { description: "Gestaltung", heading: "Paket Website", subtotalAfter: true },
    { description: "Schulung", heading: "Zusätzlich", subtotalAfter: false },
  ];

  it("speichert die Textzeile an ihrer Position (#1210)", () => {
    const mitText = editor([zeile("Wartung", { textAfter: "Termin nach Absprache" }), zeile("Anfahrt")], "rechnung");
    expect(draftInput(mitText).lines.map((line) => line.textAfter)).toEqual(["Termin nach Absprache", ""]);
  });

  it("gibt in der Rechnung die Überschrift einer unvollständigen Position an die nächste ihres Abschnitts", () => {
    expect(gliederung(draftInput(editor(parsed, "rechnung")).lines)).toEqual(erwartet);
  });

  it("gibt im Angebot die Überschrift einer unvollständigen Position an die nächste ihres Abschnitts", () => {
    expect(gliederung(quoteDraftInput(editor(parsed, "angebot")).lines)).toEqual(erwartet);
  });
});

/** Laufender Anhang, den der Test beendet */
function spaeter() {
  const beenden: ((gelungen: boolean) => void)[] = [];
  const promise = new Promise<boolean>((resolve) => beenden.push(resolve));
  return {
    promise,
    resolve: (gelungen: boolean) =>
      beenden.forEach((fertig) => {
        fertig(gelungen);
      }),
  };
}

/** Gespeicherter Entwurf „r1“, geladen mit Stand „geladen“; `fertig` wartet auf die Arbeit, die der Klick anstieß */
function useOffen(over: { dirty?: boolean; anhang?: Promise<boolean>; deducted?: { id: string; rates: object[] }[]; pflichtfeldFehlt?: boolean } = {}) {
  const arbeiten: Promise<unknown>[] = [];
  const stand = { current: "geladen" as string | null };
  const setNotice = vi.fn();
  const setConfirming = vi.fn();
  const festschreibenRef = { current: null as unknown };
  const reload = vi.fn();
  const fragen = { setUmsatzwarnung: vi.fn(), setNullsatzfrage: vi.fn(), setEuSchwellenfrage: vi.fn() };
  const persist = useInvoiceEditorPersist({
    ...(editor([zeile("Beratung")], "rechnung") as object),
    id: "r1",
    initialId: "r1",
    dirty: over.dirty ?? false,
    deducted: over.deducted ?? [],
    festschreibenRef,
    pruefe: () => !over.pflichtfeldFehlt,
    pruefeEntwurf: () => true,
    reload,
    setConfirming,
    setDirty: vi.fn(),
    setNotice,
    ...fragen,
    shownVersion: stand,
    anhangLaeuft: { current: over.anhang ?? null },
    run: (work: () => Promise<unknown>) => arbeiten.push(work()),
  } as never);
  return { persist, reload, stand, setConfirming, setNotice, fragen, festschreibenRef, fertig: () => Promise.all(arbeiten) };
}

/** Klick auf einen der Knöpfe „Festschreiben“ */
const klick = (knopf: object = {}) => ({ currentTarget: knopf }) as never;

describe("Festschreiben mit dem Stand, den der Editor zeigt (draft-version.ts)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    saveInvoiceDraft.mockResolvedValue({ id: "r1", version: "gespeichert" });
    finalizeInvoiceDraft.mockResolvedValue({ status: "final", id: "r1" });
  });

  it("unverändert: ohne Speichern, mit dem geladenen Stand", async () => {
    const { persist, fertig } = useOffen();
    persist.finalizeNow();
    await fertig();
    expect(saveInvoiceDraft).not.toHaveBeenCalled();
    expect(finalizeInvoiceDraft).toHaveBeenCalledWith({ data: { id: "r1", version: "geladen", bestaetigt: undefined } });
  });

  it("geändert: speichert auf dem gezeigten Stand und schreibt den gespeicherten fest", async () => {
    const { persist, fertig } = useOffen({ dirty: true });
    persist.finalizeNow();
    await fertig();
    expect(saveInvoiceDraft).toHaveBeenCalledWith({ data: expect.objectContaining({ id: "r1", basis: "geladen" }) });
    expect(finalizeInvoiceDraft).toHaveBeenCalledWith({ data: { id: "r1", version: "gespeichert", bestaetigt: undefined } });
  });

  it("fehlt die Angabe zu einem Pflichtfeld des Artikels, geht Speichern, Festschreiben fragt gar nicht erst (#1142)", async () => {
    const { persist, setConfirming, fertig } = useOffen({ dirty: true, pflichtfeldFehlt: true });
    persist.onFinalize(klick());
    expect(setConfirming).not.toHaveBeenCalled();
    persist.onSave({ preventDefault: () => undefined } as never);
    await fertig();
    expect(saveInvoiceDraft).toHaveBeenCalledOnce();
  });

  it("merkt sich den gedrückten Knopf für den Fokus nach einer Rückfrage des Servers: im Kopf oder in der Leiste am Handy (#4135)", () => {
    const { persist, setConfirming, festschreibenRef } = useOffen();
    const [imKopf, inDerLeiste] = [{ ort: "Kopf" }, { ort: "Leiste" }];
    persist.onFinalize(klick(imKopf));
    expect(festschreibenRef.current).toBe(imKopf);
    persist.onFinalize(klick(inDerLeiste));
    expect(festschreibenRef.current).toBe(inDerLeiste);
    expect(setConfirming).toHaveBeenCalledTimes(2);
  });

  it("schickt vor dem Festschreiben die gezeigten Abzüge mit, beim Speichern allein nicht (#3861)", async () => {
    const rates = [{ rate: 1900, base: 100_000, tax: 19_000 }];
    const { persist, fertig } = useOffen({ dirty: true, deducted: [{ id: "a1", rates }] });
    persist.finalizeNow();
    await fertig();
    expect(saveInvoiceDraft).toHaveBeenLastCalledWith({ data: expect.objectContaining({ gezeigt: rates }) });
    persist.onSave({ preventDefault: () => undefined } as never);
    await fertig();
    expect(saveInvoiceDraft).toHaveBeenLastCalledWith({ data: expect.not.objectContaining({ gezeigt: rates }) });
  });

  it("nennt die gezeigten Abzüge schon beim Speichern vor der Entwurfs-PDF: Scheitert sie, lädt die Seite nicht neu", async () => {
    const rates = [{ rate: 1900, base: 100_000, tax: 19_000 }];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Die PDF ließ sich nicht erzeugen.", { status: 409 })),
    );
    const { persist, reload, stand, fertig } = useOffen({ dirty: true, deducted: [{ id: "a1", rates }] });
    persist.onDraftPdf();
    await expect(fertig()).rejects.toThrow(/PDF/);
    vi.unstubAllGlobals();
    // Ab hier gilt das Formular als gespeichert, „Festschreiben“ schickt nur noch den Stand
    expect(stand.current).toBe("gespeichert");
    expect(reload).not.toHaveBeenCalled();
    expect(saveInvoiceDraft).toHaveBeenCalledWith({ data: expect.objectContaining({ gezeigt: rates }) });
  });

  it("gibt die Rückfrage zur EU-Schwelle mit allen früheren Bestätigungen weiter, sonst käme die frühere wieder (#3656)", async () => {
    const { persist, fragen } = useOffen();
    finalizeInvoiceDraft.mockResolvedValue({ status: "euSchwelle", id: "r1", jahr: 2026, vorjahr: 0, laufend: 824_000, rechnung: 249_000 });
    await persist.finalizeSaved("r1", "geladen", { nullsatz: true });
    expect(finalizeInvoiceDraft).toHaveBeenCalledWith({ data: { id: "r1", version: "geladen", bestaetigt: { nullsatz: true } } });
    expect(fragen.setEuSchwellenfrage).toHaveBeenCalledWith({
      id: "r1",
      version: "geladen",
      jahr: 2026,
      stand: { vorjahr: 0, laufend: 824_000, rechnung: 249_000 },
      bestaetigt: { nullsatz: true },
    });
  });

  it("wartet auf einen laufenden Anhang und nimmt dessen Stand", async () => {
    const upload = spaeter();
    const { persist, stand, fertig } = useOffen({ anhang: upload.promise });
    persist.finalizeNow();
    await Promise.resolve();
    expect(finalizeInvoiceDraft).not.toHaveBeenCalled();
    stand.current = "mit Anhang";
    upload.resolve(true);
    await fertig();
    expect(finalizeInvoiceDraft).toHaveBeenCalledWith({ data: { id: "r1", version: "mit Anhang", bestaetigt: undefined } });
  });

  it("gescheiterter Anhang: nichts wird festgeschrieben, die Person erfährt es", async () => {
    const { persist, setNotice, fertig } = useOffen({ anhang: Promise.resolve(false) });
    persist.finalizeNow();
    await fertig();
    expect(finalizeInvoiceDraft).not.toHaveBeenCalled();
    expect(setNotice).toHaveBeenCalledWith(expect.objectContaining({ tone: "danger", text: expect.stringContaining("Anhängen") }));
  });

  it("Speichern wartet auf einen laufenden Anhang", async () => {
    const upload = spaeter();
    const { persist, fertig } = useOffen({ dirty: true, anhang: upload.promise });
    persist.onSave({ preventDefault: () => undefined } as never);
    await Promise.resolve();
    expect(saveInvoiceDraft).not.toHaveBeenCalled();
    upload.resolve(true);
    await fertig();
    expect(saveInvoiceDraft).toHaveBeenCalledOnce();
  });
});
