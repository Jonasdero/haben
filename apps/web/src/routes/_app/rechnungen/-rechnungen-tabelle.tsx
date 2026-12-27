import { belegartWorte, formatEuro } from "@haben/core";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useVorschauFenster, VorschauKnopf } from "../../../components/DokumentVorschau.tsx";
import { Icon, IconVorrat } from "../../../components/Icon.tsx";
import { InvoiceStatus } from "../../../components/InvoiceStatus.tsx";
import type { ActionMenuItem } from "../../../components/MoreActionsMenu.tsx";
import { entwurfLoeschenPunkt, ZeilenAktionen } from "../../../components/ZeilenAktionen.tsx";
import { rechnungBild } from "../../../lib/dokument-vorschau.ts";
import { formatDate } from "../../../lib/format.ts";
import { VARIANT_TITLE } from "../../../lib/invoice.ts";
import { rechnungsdateien } from "../../../lib/teilen.ts";
import { RechnungFenster } from "./-rechnung-fenster.tsx";
import type { Rechnungszeile } from "./-rechnungsliste-daten.ts";

const route = getRouteApi("/_app/rechnungen/");

/** Was die Rolle an einer Zeile darf; ohne Aktion (null) fehlt der Punkt im Menü */
interface Zeilenaktionen {
  busy: boolean;
  onKopieren: ((id: string) => void) | null;
  onLoeschen: ((invoice: Rechnungszeile) => void) | null;
}

/**
 * Menü ⋯ einer Zeile: Öffnen, Kopieren nur wo die Rechnung selbst „Kopieren“ anbietet (useInvoiceCopy), Entwurf löschen
 */
function rechnungMenue(invoice: Rechnungszeile, duplizieren: Zeilenaktionen["onKopieren"], loeschen: Zeilenaktionen["onLoeschen"]): ActionMenuItem[] {
  return [
    { key: "open", label: invoice.number ? "Öffnen" : "Entwurf öffnen", icon: "invoice", href: `/rechnungen/${invoice.id}` },
    ...(duplizieren && invoice.kind === "rechnung" && invoice.variant === null
      ? [{ key: "duplicate", label: "Kopieren", icon: "plus" as const, onSelect: () => duplizieren(invoice.id) }]
      : []),
    ...(loeschen && !invoice.number ? [entwurfLoeschenPunkt(() => loeschen(invoice))] : []),
  ];
}

/** Eine Rechnung der Liste: Vorschaubild, Angaben als Link zur Rechnung, Schnellaktionen */
function Zeile({
  invoice,
  onVorschau,
  busy,
  onKopieren,
  onLoeschen,
}: Zeilenaktionen & { invoice: Rechnungszeile; onVorschau: ReturnType<typeof useVorschauFenster>["oeffnen"] }) {
  return (
    <div className="doc-wrap">
      <VorschauKnopf
        bild={rechnungBild(invoice.id, invoice.number)}
        name={`${invoice.customer}, ${invoice.number ?? "Entwurf"}`}
        onOeffnen={(knopf) => onVorschau(invoice.id, knopf)}
      />
      <Link to="/rechnungen/$id" params={{ id: invoice.id }} className="table-row invoice-cols">
        <div className="mono small">{invoice.number ?? "–"}</div>
        <div>
          {invoice.customer}
          {(invoice.variant ?? invoice.documentType) && (
            <span className="small muted" style={{ display: "block" }}>
              {invoice.variant ? VARIANT_TITLE[invoice.variant] : belegartWorte(invoice.documentType).wort}
            </span>
          )}
        </div>
        <div className="muted small">{formatDate(invoice.issueDate)}</div>
        <div className="num">{formatEuro(invoice.gross)}</div>
        <div>
          <InvoiceStatus invoice={invoice} />
          {invoice.mailed && (
            <span className="small muted mail-mark" title="per E-Mail versendet">
              <Icon name="mail" size={14} />
              <span className="visually-hidden"> per E-Mail versendet</span>
            </span>
          )}
        </div>
      </Link>
      <ZeilenAktionen
        name={`${invoice.number ?? "Entwurf"}, ${invoice.customer}`}
        pdfUrl={invoice.number ? `/api/rechnung/${invoice.id}/pdf` : `/api/entwurf/rechnung/${invoice.id}`}
        teilen={invoice.number ? rechnungsdateien(invoice) : undefined}
        busy={busy}
        items={rechnungMenue(invoice, onKopieren, onLoeschen)}
      />
    </div>
  );
}

/** Die Zeilen der Rechnungsliste mit dem Fenster dazu; `veraltet`, solange die Seite eine neue Auswahl lädt */
export function RechnungenTabelle({ rechnungen, veraltet, ...aktionen }: Zeilenaktionen & { rechnungen: Rechnungszeile[]; veraltet: boolean }) {
  const { user } = route.useRouteContext();
  const fenster = useVorschauFenster(rechnungen.map((invoice) => invoice.id));
  return (
    <IconVorrat namen={["download", "printer", "more"]}>
      <div className={veraltet ? "table veraltet" : "table"} aria-busy={veraltet || undefined}>
        <div className="table-row head invoice-cols">
          <div>Nummer</div>
          <div>Kunde</div>
          <div>Datum</div>
          <div className="num">Brutto</div>
          <div>Status</div>
        </div>
        {rechnungen.map((invoice) => (
          <Zeile key={invoice.id} invoice={invoice} onVorschau={fenster.oeffnen} {...aktionen} />
        ))}
        <RechnungFenster rechnungen={rechnungen} fenster={fenster} rolle={user.role} />
      </div>
    </IconVorrat>
  );
}
