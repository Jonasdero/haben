import { DUNNING_LEVELS, type DunningLevel, formatCurrency, formatEuro } from "@haben/core";
import type { IconName } from "../components/Icon.tsx";
import { type Aktion, BEFEHLE, type Befehl, seiteDerAktion } from "./aktionen.ts";
import { buildStufe2Sections } from "./befehlspalette-stufe2.ts";
import { searchOptions } from "./combobox.ts";
import { formatDate } from "./format.ts";
import type { SichtbareSeite } from "./navigation.ts";
import type { CommandPaletteResult } from "../server/functions/search.ts";

/** Ab so vielen Zeichen sucht die Palette Daten und Aktionen; der Server prüft dieselbe Grenze (`paletteGroups`) */
export const DATEN_AB_ZEICHEN = 2;

export type MoreTarget = "/kontakte" | "/rechnungen" | "/angebote" | "/belege" | "/bank";

type Hits<K extends keyof CommandPaletteResult> = CommandPaletteResult[K]["hits"][number];

/** Zustand eines Treffers aus Stufe 2; PaletteListbox zeigt ihn mit der Status-Komponente, die auch seine Seite nutzt */
export type PaletteStatus =
  | { kind: "bank"; tx: Pick<Hits<"bankTransactions">, "hint" | "open"> }
  | { kind: "vat"; vat: Hits<"vatReturns"> }
  | { kind: "zm"; ok: boolean; code: number }
  | { kind: "recurringInvoice"; active: boolean; lastError: string | null }
  | { kind: "recurringDocument"; status: Hits<"recurringDocuments">["status"]; lastError: string | null }
  | { kind: "pauschale"; storniert: boolean };

export type PaletteItem =
  | {
      id: string;
      kind: "page";
      title: string;
      meta: string;
      icon: IconName;
      page: SichtbareSeite;
    }
  | {
      id: string;
      kind: "contact" | "invoice" | "quote" | "document";
      title: string;
      meta: string;
      icon: IconName;
      to: "/kontakte/$id" | "/rechnungen/$id" | "/angebote/$id" | "/belege/$id";
      entityId: string;
      amount?: string;
      invoice?: CommandPaletteResult["invoices"]["hits"][number];
      quote?: CommandPaletteResult["quotes"]["hits"][number];
      document?: CommandPaletteResult["documents"]["hits"][number];
    }
  | {
      id: string;
      kind: "link";
      title: string;
      meta: string;
      icon: IconName;
      to: string;
      params?: Record<string, string>;
      search?: Record<string, unknown>;
      amount?: string;
      status?: PaletteStatus;
    }
  | {
      id: string;
      kind: "command";
      command: Befehl["key"];
      title: string;
      meta: string;
      icon: IconName;
    };

export interface PaletteSection {
  id: string;
  label: string;
  items: PaletteItem[];
  to?: MoreTarget;
  /** Weitere Suchparameter für „Alle anzeigen“ neben `suche` */
  moreSearch?: Record<string, string>;
}

export function buildPageSection(pages: readonly SichtbareSeite[], query: string): PaletteSection | null {
  const { hits } = searchOptions(pages, query, (p) => [p.label, p.group, p.settingsArea ? (p.keywords ?? "") : p.to], 5);
  if (hits.length === 0) return null;
  return {
    id: "seiten",
    label: "Seiten",
    items: hits.map((page) => ({
      id: `page-${page.key}`,
      kind: "page",
      title: page.label,
      meta: page.key === "uebersicht" ? "" : page.hinweis ? `${page.group}: ${page.hinweis}` : page.group,
      icon: page.icon,
      page,
    })),
  };
}

/**
 * Gruppe „Aktionen“ unter den Seiten (#1052), ab zwei Zeichen wie die Datensuche: Bei leerem Feld bleibt „Zuletzt angesehen“
 * vorn, und ein einzelner Buchstabe träfe fast jede Aktion („n“ in „neu“).
 */
export function buildActionSection(aktionen: readonly Aktion[], query: string): PaletteSection | null {
  if (query.trim().length < DATEN_AB_ZEICHEN) return null;
  const { hits } = searchOptions<Aktion | Befehl>([...aktionen, ...BEFEHLE], query, (a) => [a.label, a.woerter], 3);
  if (hits.length === 0) return null;
  return {
    id: "aktionen",
    label: "Aktionen",
    items: hits.map(
      (eintrag): PaletteItem =>
        "to" in eintrag
          ? {
              id: `aktion-${eintrag.key}`,
              kind: "link",
              title: eintrag.label,
              meta: seiteDerAktion(eintrag),
              icon: "plus",
              to: eintrag.to,
              search: eintrag.search,
            }
          : { id: `befehl-${eintrag.key}`, kind: "command", command: eintrag.key, title: eintrag.label, meta: eintrag.meta, icon: "info" },
    ),
  };
}

const INVOICE_KIND = { rechnung: "Rechnung", storno: "Storno", korrektur: "Korrektur" } as const;

export function buildRemoteSections(remote: CommandPaletteResult, inhaber: boolean): PaletteSection[] {
  const sections: PaletteSection[] = [];

  if (inhaber && remote.contacts.hits.length > 0) {
    const items: PaletteItem[] = remote.contacts.hits.map((c) => ({
      id: `contact-${c.id}`,
      kind: "contact",
      title: c.name,
      meta: [c.isCustomer ? "Kunde" : "", c.isSupplier ? "Lieferant" : "", c.kundennummer, c.lieferantennummer, c.ort].filter(Boolean).join(" · "),
      icon: "contacts",
      to: "/kontakte/$id",
      entityId: c.id,
    }));
    sections.push({ id: "kontakte", label: "Kontakte", items, to: "/kontakte" });
  }

  if (remote.invoices.hits.length > 0) {
    const items: PaletteItem[] = remote.invoices.hits.map((inv) => ({
      id: `invoice-${inv.id}`,
      kind: "invoice",
      title: inv.number ? `${INVOICE_KIND[inv.kind]} ${inv.number}` : "Rechnungsentwurf",
      meta: [
        inv.customer,
        formatDate(inv.issueDate),
        inv.dunning && `${DUNNING_LEVELS[inv.dunning.level as DunningLevel].label} bis ${formatDate(inv.dunning.dueDate)}`,
        inv.fundstelle,
      ]
        .filter(Boolean)
        .join(" · "),
      amount: formatEuro(inv.gross),
      invoice: inv,
      icon: "invoice",
      to: "/rechnungen/$id",
      entityId: inv.id,
    }));
    sections.push({ id: "rechnungen", label: "Rechnungen", items, to: "/rechnungen" });
  }

  if (inhaber && remote.quotes.hits.length > 0) {
    const items: PaletteItem[] = remote.quotes.hits.map((q) => ({
      id: `quote-${q.id}`,
      kind: "quote",
      title: q.number ?? "Angebotsentwurf",
      meta: [q.customer, formatDate(q.issueDate), q.fundstelle].filter(Boolean).join(" · "),
      amount: formatCurrency(q.gross, q.currency),
      quote: q,
      icon: "quote",
      to: "/angebote/$id",
      entityId: q.id,
    }));
    sections.push({ id: "angebote", label: "Angebote", items, to: "/angebote" });
  }

  if (remote.documents.hits.length > 0) {
    const items: PaletteItem[] = remote.documents.hits.map((doc) => ({
      id: `document-${doc.id}`,
      kind: "document",
      title: doc.supplierName || doc.filename,
      meta: [doc.invoiceNumber || (doc.supplierName ? doc.filename : ""), doc.documentDate ? formatDate(doc.documentDate) : "", doc.fundstelle]
        .filter(Boolean)
        .join(" · "),
      amount: doc.gross === null ? undefined : formatEuro(doc.gross),
      document: doc,
      icon: "receipt",
      to: "/belege/$id",
      entityId: doc.id,
    }));
    sections.push({ id: "belege", label: "Belege", items, to: "/belege" });
  }

  return [...sections, ...buildStufe2Sections(remote, inhaber)];
}

export function statusMessage(loading: boolean, queryLength: number, itemCount: number): string {
  if (loading) return "Suche läuft …";
  if (itemCount === 0) return queryLength >= DATEN_AB_ZEICHEN ? "Keine Treffer gefunden." : "Keine passende Seite gefunden.";
  return itemCount === 1 ? "1 Treffer." : `${itemCount} Treffer.`;
}
