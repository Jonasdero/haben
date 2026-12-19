import { formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { zaehlerText } from "../ListenFilter.tsx";
import { ArchivFilter, ArchivFilterZuruecksetzen } from "./ArchivFilter.tsx";
import { formatDate } from "../../lib/format.ts";
import type { ArchiveSearch } from "../../routes/_app/archiv/index.tsx";
import type { getLegacyVouchers } from "../../server/functions/archive.ts";
import { FileStatusCell } from "./Dateistand.tsx";
import { YearSwitch } from "./YearSwitch.tsx";
import { Status } from "../Status.tsx";

type Row = Awaited<ReturnType<typeof getLegacyVouchers>>[number];

export const LEGACY_TYPES: Record<string, string> = {
  invoice: "Rechnung",
  creditnote: "Gutschrift",
  downpaymentinvoice: "Abschlagsrechnung",
  salesinvoice: "Einnahmebeleg",
  salescreditnote: "Einnahme-Gutschrift",
  purchaseinvoice: "Ausgabebeleg",
  purchasecreditnote: "Ausgabe-Gutschrift",
};

/**
 * Ein Filter-Link ist nur aktiv, wenn auch die auf undefined gesetzten Suchparameter fehlen. Sonst gilt „Alle“
 * für TanStack Router immer als aktiv und bekommt von ihm aria-current="page", auch wenn „Ausgaben“ gewählt ist.
 */
export const EXACT_SEARCH = { explicitUndefined: true } as const;

export function LegacyVouchers({ year, years, gesamt, rows, search }: { year: number; years: number[]; gesamt: number; rows: Row[]; search: ArchiveSearch }) {
  const treffer = rows[0]?.treffer ?? 0;
  const direction = search.richtung ?? "alle";

  // Stornierte Belege (voided) bleiben sichtbar, zählen aber nicht in der Summenzeile (#2705)
  const sumOf = (dir: "einnahme" | "ausgabe", key: "net" | "gross") =>
    rows.filter((r) => r.direction === dir && r.status !== "voided").reduce((s, r) => s + r[key], 0);
  return (
    <>
      {/* Kalenderjahr: Belege stehen im Archiv nach dem Jahr ihres Datums (§ 147 AO) */}
      <YearSwitch year={year} years={years} search={search} beginnMonat={1} />
      {gesamt > 0 && (
        <ArchivFilter
          search={search}
          label="Belege filtern"
          suchfeld="Nummer, Kontakt, Notiz"
          zaehler={zaehlerText(treffer, gesamt, ["Beleg", "Belege", "Belegen"])}
        >
          <div className="chip-row" role="group" aria-label="Richtung">
            {(["alle", "einnahme", "ausgabe"] as const).map((value) => (
              <Link
                key={value}
                to="/archiv"
                activeProps={{}}
                activeOptions={EXACT_SEARCH}
                search={{ ...search, richtung: value === "alle" ? undefined : value }}
                className={direction === value ? "chip active" : "chip"}
                aria-current={direction === value ? "page" : undefined}
              >
                {value === "alle" ? "Alle" : value === "einnahme" ? "Einnahmen" : "Ausgaben"}
              </Link>
            ))}
            <Link
              to="/archiv"
              activeProps={{}}
              activeOptions={EXACT_SEARCH}
              search={{ ...search, ohneDatei: search.ohneDatei ? undefined : true }}
              className={search.ohneDatei ? "chip active" : "chip"}
              aria-current={search.ohneDatei ? "page" : undefined}
            >
              Ohne Datei
            </Link>
          </div>
        </ArchivFilter>
      )}
      <section className="card stack" aria-label={`Belege ${year}`}>
        {rows.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Keine Belege für diese Auswahl. {(direction !== "alle" || search.suche || search.ohneDatei) && <ArchivFilterZuruecksetzen search={search} />}
          </p>
        ) : (
          <div className="table archive-grid">
            <div className="table-row head legacy-cols">
              <div>Datum</div>
              <div>Nummer</div>
              <div>Kontakt · Art</div>
              <div style={{ textAlign: "right" }}>Netto</div>
              <div style={{ textAlign: "right" }}>Brutto</div>
              <div style={{ textAlign: "right" }}>Dateien</div>
            </div>
            {rows.map((row) => (
              <Link key={row.id} to="/archiv/beleg/$id" params={{ id: row.id }} className="table-row legacy-cols">
                <div className="small">{formatDate(row.date)}</div>
                <div className="mono small ellipsis">{row.number || "–"}</div>
                <div className="ellipsis">
                  {row.contactName || "–"}
                  <div className="small muted">{LEGACY_TYPES[row.type] ?? row.type}</div>
                </div>
                <div className="num">{formatEuro(row.net)}</div>
                <div className="num">{formatEuro(row.gross)}</div>
                <div className="num">
                  <FileStatusCell status={row.fileStatus} files={row.files} />
                </div>
                {/* Eigene Zeile im Raster: in der gekürzten Spalte Kontakt · Art wäre sie am Handy abgeschnitten */}
                {(row.status === "voided" || row.accountingTypeUnclear) && (
                  <div className="legacy-flag">
                    {row.status === "voided" && (
                      <Status tone="danger" inline>
                        Storniert
                      </Status>
                    )}
                    {row.accountingTypeUnclear && (
                      <Status tone="warn" emphasis="notice" inline>
                        Buchungskonto nicht erkannt
                      </Status>
                    )}
                  </div>
                )}
              </Link>
            ))}
            {direction === "alle" ? (
              <div className="table-row" style={{ fontWeight: 600 }}>
                <div>
                  {rows.length} Belege{rows.length < treffer ? " (erste 1000)" : ""} · Einnahmen netto {formatEuro(sumOf("einnahme", "net"))} · Ausgaben netto{" "}
                  {formatEuro(sumOf("ausgabe", "net"))}
                </div>
              </div>
            ) : (
              <div className="table-row legacy-cols" style={{ fontWeight: 600 }}>
                <div />
                <div />
                <div>
                  {rows.length} Belege{rows.length < treffer ? " (erste 1000)" : ""}
                </div>
                <div className="num">{formatEuro(sumOf(direction, "net"))}</div>
                <div className="num">{formatEuro(sumOf(direction, "gross"))}</div>
                <div />
              </div>
            )}
          </div>
        )}
      </section>
    </>
  );
}
