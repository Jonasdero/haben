import type { InvoiceListStatus } from "@haben/core";
import { z } from "zod/mini";
import { listenZipAdresse } from "./listen-zip.ts";
import { imZeitraum, isoDatum, type ListenZeitraum } from "./listen-zeitraum.ts";
import { textInAdresse } from "./text-in-adresse.ts";

export const RECHNUNGSFILTER = ["entwurf", "offen", "ueberfaellig", "erledigt"] as const;
type Filter = (typeof RECHNUNGSFILTER)[number];

export const FILTER_NAME: Record<Filter, string> = { entwurf: "Entwürfe", offen: "Offen", ueberfaellig: "Überfällig", erledigt: "Erledigt" };

/** So lang darf die Suche sein, wie bei den Belegen: Über der Grenze der Liste geht sie in einer Adresse an den Server */
export const RECHNUNG_SUCHE_HOECHSTENS = 200;

/** Filter der Rechnungsliste in der Adresse, für die Seite und die ZIP (#4059) */
export const rechnungenAuswahl = z.object({
  suche: z.optional(
    z.pipe(
      textInAdresse(z.string()),
      // NUL nimmt Postgres in Text nicht an, die Liste scheiterte sonst
      z.transform((suche) => suche.replaceAll("\u0000", "").slice(0, RECHNUNG_SUCHE_HOECHSTENS)),
    ),
  ),
  status: z.optional(z.enum(RECHNUNGSFILTER)),
  von: z.optional(isoDatum),
  bis: z.optional(isoDatum),
  /** Id eines Markenprofils (#245); eine unbekannte filtert nicht */
  marke: z.optional(z.uuid()),
});
export type RechnungenAuswahl = z.infer<typeof rechnungenAuswahl>;

export const rechnungenZipAdresse = ({ suche, status, von, bis, marke }: RechnungenAuswahl) =>
  listenZipAdresse("/api/rechnungen-zip", { suche, status, von, bis, marke });

const GRUPPEN: Record<Filter, readonly InvoiceListStatus[]> = {
  entwurf: ["entwurf"],
  offen: ["offen", "teilbezahlt", "ueberfaellig"],
  ueberfaellig: ["ueberfaellig"],
  erledigt: ["bezahlt", "ausgebucht", "storniert"],
};

type Profil = { id: string; isDefault: boolean };

/** Eine Rechnung ohne Markenprofil (#245), etwa von vor den Profilen, gehört zum Standardprofil */
const vomProfil = (rechnung: { markenprofil: string | null }, profil: Profil) =>
  rechnung.markenprofil === profil.id || (profil.isDefault && rechnung.markenprofil === null);

/** Profile für den Filter: nur die mit Rechnungen (`marken` nennt ihre Profile), das gewählte bleibt (DESIGN.md, Filter über Listen) */
export const profileMitRechnungen = <P extends Profil>(profile: readonly P[], marken: readonly (string | null)[], gewaehlt?: string): P[] =>
  profile.filter((p) => p.id === gewaehlt || marken.some((markenprofil) => vomProfil({ markenprofil }, p)));

/**
 * Die Suche ist schon angewendet. Der Chip zählt im Zeitraum und Markenprofil unabhängig von der gewählten Gruppe.
 */
export function filterRechnungen<T extends { issueDate: string; listStatus: InvoiceListStatus; markenprofil: string | null }>(
  liste: T[],
  { status, von, bis, profil }: ListenZeitraum & { status?: Filter | undefined; profil?: Profil | undefined },
) {
  const zeitraum = liste.filter((r) => imZeitraum(r.issueDate, { von, bis }) && (!profil || vomProfil(r, profil)));
  return {
    treffer: status ? zeitraum.filter((r) => GRUPPEN[status].includes(r.listStatus)) : zeitraum,
    ueberfaellig: zeitraum.filter((r) => r.listStatus === "ueberfaellig").length,
  };
}
