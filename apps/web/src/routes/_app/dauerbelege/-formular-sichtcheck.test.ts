import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  data: {} as Record<string, unknown>,
  sichtcheck: null as ((file: File | null) => Promise<{ id: string; name: string }[]>) | null,
}));

vi.mock("../../../server/functions/dauerbelege.ts", () => ({
  getDauerbelegDetail: vi.fn(),
  pruefeVorlagegrundlagen: vi.fn(),
  saveDauerbeleg: vi.fn(),
}));
// Das Formular selbst prüft DauerbelegForm.test.ts; hier zählt, was $id.tsx ihm als Sichtcheck reicht
vi.mock("../../../components/DauerbelegForm.tsx", () => {
  const DauerbelegForm: ComponentType<{
    sichtcheck?: (file: File | null) => Promise<{ id: string; name: string }[]>;
  }> = (props) => {
    state.sichtcheck = props.sichtcheck ?? null;
    return createElement("div", null, "Formular");
  };
  return { DauerbelegForm };
});
vi.mock("../../../lib/use-action.ts", () => ({
  useAction: () => ({ busy: false, notice: null, run: async () => true, setNotice: () => {} }),
}));
vi.mock("./-beendet-formular.tsx", () => ({ BeendetFormular: () => null }));
vi.mock("./-dauerbeleg-kopf.tsx", () => ({ useDauerbelegKopf: () => ({ kopf: null, leiste: null }) }));
vi.mock("./-historie.tsx", () => ({ HistorieAngaben: () => null }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useLoaderData: () => state.data,
    useRouteContext: () => ({ rechtsform: "gmbh" }),
    useSearch: () => ({}),
  }),
  useRouter: () => ({ invalidate: async () => {} }),
  Link: ({ children }: { children?: unknown }) => createElement("span", null, children as never),
}));

import { Route } from "./$id.tsx";
import { pruefeVorlagegrundlagen } from "../../../server/functions/dauerbelege.ts";

/*
 * Sichtcheck vor dem Sperren an einem bestehenden Dauerbeleg (#3386): Eine neue Datei kann offene Originale neu „In
 * Vorlage übernommen“ machen; die Rückfrage vor dem Speichern hängt an `$id.tsx`. Ohne neue Datei gibt es nichts zu
 * fragen, denn die Originale der bisherigen Datei sind längst in Vorlage.
 */
describe("Bestehender Dauerbeleg: Sichtcheck vor dem Sperren (#3386)", () => {
  const pruefe = pruefeVorlagegrundlagen as unknown as ReturnType<typeof vi.fn>;
  const vorlage = {
    id: "0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e",
    name: "Büromiete Hafenstraße",
    supplierName: "Hafen Immobilien",
    supplierUstId: "",
    supplierContactId: null,
    reference: "",
    payment: "bank",
    amounts: [],
    taxShown: true,
    kleinbetrag: false,
    note: "",
    recurrence: "P1M",
    nextDate: "2027-01-01",
    startDate: "2027-01-01",
    endDate: null,
    dueDays: 0,
    status: "aktiv",
    sha256: null,
    filename: null,
    size: null,
    anchorDay: 1,
    lastRunAt: null,
    lastError: null,
    updatedAt: new Date("2026-12-16T10:00:00Z"),
  };
  const Seite = (Route as unknown as { options: { component: ComponentType } }).options.component;
  const rendern = () => renderToStaticMarkup(createElement(Seite));

  beforeEach(() => {
    pruefe.mockReset();
    state.sichtcheck = null;
    state.data = { vorlage, belege: [], sevdesk: null, suppliers: [], categories: [], ownAccounts: [], kostenstellen: [], kleinunternehmer: false };
  });

  it("fragt bei einer neuen Datei über die Datei, nicht über eine Beleg-Kennung", async () => {
    const treffer = [{ id: "beleg-1", name: "Nordlicht Energie" }];
    pruefe.mockResolvedValue({ treffer });
    rendern();
    const datei = new File(["%PDF-1.4\n%%EOF\n"], "abschlagsplan.pdf", { type: "application/pdf" });
    const ergebnis = await state.sichtcheck?.(datei);
    expect(pruefe).toHaveBeenCalledTimes(1);
    const form = (pruefe.mock.calls[0]![0] as { data: FormData }).data;
    const gesendet = form.get("datei") as File | null;
    expect(gesendet?.name).toBe("abschlagsplan.pdf");
    expect(gesendet?.size).toBe(datei.size);
    expect(form.get("beleg")).toBeNull();
    expect(ergebnis).toEqual(treffer);
  });

  it("fragt ohne neue Datei nicht", async () => {
    rendern();
    expect(await state.sichtcheck?.(null)).toEqual([]);
    expect(pruefe).not.toHaveBeenCalled();
  });
});
