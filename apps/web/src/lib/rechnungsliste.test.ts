import type { InvoiceListStatus } from "@haben/core";
import { expect, it } from "vitest";
import { filterRechnungen } from "./rechnungsliste.ts";

const alle: InvoiceListStatus[] = ["entwurf", "offen", "teilbezahlt", "bezahlt", "ausgebucht", "ueberfaellig", "storniert", "storno", "korrektur"];
const liste = alle.map((listStatus) => ({ listStatus, issueDate: "2026-07-01" }));

it("gruppiert die Zustände und zeigt Storno und Korrektur nur unter Alle", () => {
  expect(filterRechnungen(liste, {}).treffer).toEqual(liste);
  for (const [status, erwartet] of [
    ["entwurf", ["entwurf"]],
    ["offen", ["offen", "teilbezahlt", "ueberfaellig"]],
    ["ueberfaellig", ["ueberfaellig"]],
    ["erledigt", ["bezahlt", "ausgebucht", "storniert"]],
  ] as const) {
    const { treffer, ueberfaellig } = filterRechnungen(liste, { status });
    expect(treffer.map((r) => r.listStatus)).toEqual(erwartet);
    expect(ueberfaellig).toBe(1);
  }
});

it("nimmt das eingetragene Rechnungsdatum auch bei Entwürfen und zählt nur im gewählten Zeitraum", () => {
  const rechnungen = [...liste, { listStatus: "ueberfaellig" as const, issueDate: "2026-06-30" }];
  const zeitraum = { von: "2026-07-01", bis: "2026-09-30" };
  expect(filterRechnungen(rechnungen, { ...zeitraum, status: "entwurf" })).toEqual({ treffer: [liste[0]], ueberfaellig: 1 });
  expect(filterRechnungen(rechnungen, { bis: "2026-06-29" })).toEqual({ treffer: [], ueberfaellig: 0 });
});
