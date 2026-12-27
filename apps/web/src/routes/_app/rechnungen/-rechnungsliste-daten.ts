import { getRouteApi, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { filterRechnungen, rechnungenZipAdresse } from "../../../lib/rechnungsliste.ts";
import { sucheRechnungen } from "../../../lib/rechnungssuche.ts";
import { useTextTreffer } from "../../../lib/use-text-treffer.ts";
import { getInvoiceTextHits, type getInvoices } from "../../../server/functions/invoices.ts";

const route = getRouteApi("/_app/rechnungen/");

export type Rechnungszeile = Awaited<ReturnType<typeof getInvoices>>["invoices"][number];

const ladeTextTreffer = (suche: string) => getInvoiceTextHits({ data: { suche } });

/**
 * Was die Rechnungsliste zeigt. Hat der Server alle Rechnungen geschickt (`auswahl` ist null), filtert, sucht und zählt der
 * Browser darin sofort. Über der Grenze hat der Server ausgewählt (#4128): Weicht die Adresse davon ab (Chip, Zeitraum, Suche
 * nach der Pause, Zurück), lädt die Seite neu, und bis dahin sind Zeilen und Zahlen `veraltet`.
 */
export function useRechnungsliste(query: string) {
  const { liste, markenprofile } = route.useLoaderData();
  const { suche, status, von, bis, marke } = route.useSearch();
  const router = useRouter();
  const { invoices, auswahl, anzahl } = liste;
  // Die Adresse der ZIP nennt genau die Auswahl, leere Angaben fehlen darin: So taugt sie auch zum Vergleichen
  const gewuenscht = rechnungenZipAdresse({ suche, status, von, bis, marke });
  const veraltet = auswahl !== null && rechnungenZipAdresse(auswahl) !== gewuenscht;
  // biome-ignore lint/correctness/useExhaustiveDependencies: Ändert sich die Adresse, während die Seite lädt, lädt sie noch einmal
  useEffect(() => {
    if (veraltet) void router.invalidate({ filter: (match) => match.routeId === route.id });
  }, [veraltet, gewuenscht, router]);
  // Positionen, Einleitung, Hinweis und Lieferscheinnummer durchsucht der Server (#2075); wählt er aus, sind sie in seinen Treffern
  const nachText = useTextTreffer(auswahl ? "" : query, ladeTextTreffer, invoices);
  if (auswahl) return { ...anzahl, gezeigt: invoices, gesucht: auswahl.suche ?? "", zip: rechnungenZipAdresse(auswahl), veraltet };
  const profil = markenprofile.find((p) => p.id === marke);
  const { treffer, ueberfaellig } = filterRechnungen(sucheRechnungen(invoices, query, nachText), { status, von, bis, profil });
  return {
    alle: invoices.length,
    treffer: treffer.length,
    ueberfaellig,
    festgeschrieben: treffer.filter((r) => r.status === "final").length,
    gezeigt: treffer,
    gesucht: query,
    zip: rechnungenZipAdresse({ suche: query, status, von, bis, marke }),
    veraltet,
  };
}
export type Listenstand = ReturnType<typeof useRechnungsliste>;
