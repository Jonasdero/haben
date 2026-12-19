import { formatEuro } from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { zaehlerText } from "../ListenFilter.tsx";
import { ArchivFilter, ArchivFilterZuruecksetzen } from "./ArchivFilter.tsx";
import { formatDate } from "../../lib/format.ts";
import type { ArchiveSearch } from "../../routes/_app/archiv/index.tsx";
import type { getOrderDocuments } from "../../server/functions/archive.ts";
import { YearSwitch } from "./YearSwitch.tsx";
import { ScrollBox } from "../ScrollTable.tsx";
import { Field } from "../Field.tsx";

export { ORDER_KINDS, ORDER_STATUSES } from "../../lib/auftraege.ts";
import { ORDER_KINDS, ORDER_STATUSES } from "../../lib/auftraege.ts";
type Row = Awaited<ReturnType<typeof getOrderDocuments>>["rows"][number];

export function OrderDocuments({
  rows,
  year,
  years,
  arten,
  search,
}: {
  rows: Row[];
  arten: Awaited<ReturnType<typeof getOrderDocuments>>["arten"];
  year: number;
  years: number[];
  search: ArchiveSearch;
}) {
  const navigate = useNavigate();
  const gesamt = arten.reduce((summe, art) => summe + art.count, 0);
  return (
    <>
      <p className="muted">Übernommene Angebote, Auftragsbestätigungen und Lieferscheine. Originale ohne zusätzliche Buchungswirkung.</p>
      {/* Kalenderjahr: Belege stehen im Archiv nach dem Jahr ihres Datums (§ 147 AO) */}
      <YearSwitch year={year} years={years} search={search} beginnMonat={1} />
      {gesamt > 0 && (
        <ArchivFilter
          search={search}
          label="Auftragsdokumente filtern"
          suchfeld="Nummer oder Kontakt"
          zaehler={zaehlerText(rows.length, gesamt, ["Auftragsdokument", "Auftragsdokumente", "Auftragsdokumenten"])}
        >
          <Field label="Dokumentart" hideLabel>
            {(control) => (
              <select
                {...control}
                value={search.dokumentart ?? ""}
                onChange={(event) =>
                  void navigate({ to: "/archiv", search: { ...search, dokumentart: (event.target.value as "AN" | "AB" | "LI") || undefined } })
                }
              >
                <option value="">Alle Dokumentarten</option>
                {Object.entries(ORDER_KINDS)
                  .filter(([wert]) => wert === search.dokumentart || arten.some((art) => art.kind === wert))
                  .map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
              </select>
            )}
          </Field>
        </ArchivFilter>
      )}
      <section className="card stack" aria-label="Auftragsdokumente">
        {rows.length === 0 ? (
          <p className="muted">
            Keine Auftragsdokumente für diese Auswahl. {(search.dokumentart || search.suche) && <ArchivFilterZuruecksetzen search={search} />}
          </p>
        ) : (
          <ScrollBox label="Archivierte Auftragsdokumente">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Datum</th>
                  <th>Art</th>
                  <th>Nummer</th>
                  <th>Kontakt</th>
                  <th>Status bei Archivierung</th>
                  <th className="num">Betrag</th>
                  <th>PDF</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>{formatDate(row.date)}</td>
                    <td>{ORDER_KINDS[row.kind]}</td>
                    <td>
                      <Link to="/archiv/auftrag/$id" params={{ id: row.id }}>
                        {row.number || "Ohne Nummer"}
                      </Link>
                    </td>
                    <td>{row.contactName || "–"}</td>
                    <td>{ORDER_STATUSES[row.status] ?? row.status}</td>
                    <td className="num">
                      {row.gross === null ? "–" : row.currency === "EUR" ? formatEuro(row.gross) : formatEuro(row.gross).replace("€", row.currency)}
                    </td>
                    <td>{row.files > 0 ? `${row.files} vorhanden` : "Fehlt"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        )}
      </section>
    </>
  );
}
