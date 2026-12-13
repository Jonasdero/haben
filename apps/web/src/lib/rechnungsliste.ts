import type { InvoiceListStatus } from "@haben/core";
import { imZeitraum, type ListenZeitraum } from "./listen-zeitraum.ts";

export const RECHNUNGSFILTER = ["entwurf", "offen", "ueberfaellig", "erledigt"] as const;
type Filter = (typeof RECHNUNGSFILTER)[number];

export const FILTER_NAME: Record<Filter, string> = { entwurf: "Entwürfe", offen: "Offen", ueberfaellig: "Überfällig", erledigt: "Erledigt" };

const GRUPPEN: Record<Filter, readonly InvoiceListStatus[]> = {
  entwurf: ["entwurf"],
  offen: ["offen", "teilbezahlt", "ueberfaellig"],
  ueberfaellig: ["ueberfaellig"],
  erledigt: ["bezahlt", "ausgebucht", "storniert"],
};

/** Die Suche ist schon angewendet. Der Chip zählt im Zeitraum unabhängig von der gewählten Gruppe. */
export function filterRechnungen<T extends { issueDate: string; listStatus: InvoiceListStatus }>(
  liste: T[],
  { status, von, bis }: ListenZeitraum & { status?: Filter | undefined },
) {
  const zeitraum = liste.filter((r) => imZeitraum(r.issueDate, { von, bis }));
  return {
    treffer: status ? zeitraum.filter((r) => GRUPPEN[status].includes(r.listStatus)) : zeitraum,
    ueberfaellig: zeitraum.filter((r) => r.listStatus === "ueberfaellig").length,
  };
}
