import { formatEuro } from "@haben/core";
import { Link, useRouteContext } from "@tanstack/react-router";
import { zaehlerText } from "../ListenFilter.tsx";
import { ArchivFilter, ArchivFilterZuruecksetzen } from "./ArchivFilter.tsx";
import { formatDate } from "../../lib/format.ts";
import { Icon } from "../Icon.tsx";
import { ScrollBox } from "../ScrollTable.tsx";
import type { ArchiveSearch } from "../../routes/_app/archiv/index.tsx";
import type { getDatevBookings } from "../../server/functions/archive.ts";
import { DatevAbschluss } from "./DatevAbschluss.tsx";
import { YearSwitch } from "./YearSwitch.tsx";

type Data = Awaited<ReturnType<typeof getDatevBookings>>;

export function DatevBookings({ year, years, gesamt, data, search }: { year: number; years: number[]; gesamt: number; data: Data; search: ArchiveSearch }) {
  const page = search.seite ?? 0;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  // DATEV-Stapel stehen unter dem Jahr, in dem ihr Wirtschaftsjahr endet (#3237)
  const { wirtschaftsjahrBeginn } = useRouteContext({ from: "/_app" });

  return (
    <div className="stack">
      <YearSwitch year={year} years={years} search={search} beginnMonat={wirtschaftsjahrBeginn} />
      {gesamt > 0 && (
        <ArchivFilter
          search={search}
          label="DATEV-Buchungen filtern"
          suchfeld="Text, Belegnummer, Konto"
          zaehler={zaehlerText(data.total, gesamt, ["Buchung", "Buchungen", "Buchungen"])}
        >
          <div className="chip-row" role="group" aria-label="Belegbezug">
            <Link
              to="/archiv"
              activeProps={{}}
              activeOptions={{ explicitUndefined: true }}
              search={{ ...search, ohneBeleg: search.ohneBeleg ? undefined : true, aufladung: undefined, seite: undefined }}
              className={search.ohneBeleg ? "chip active" : "chip"}
              aria-current={search.ohneBeleg ? "page" : undefined}
            >
              Nur ohne passenden Beleg
            </Link>
            {(data.hatAufladung || search.aufladung) && (
              <Link
                to="/archiv"
                activeProps={{}}
                activeOptions={{ explicitUndefined: true }}
                search={{ ...search, aufladung: search.aufladung ? undefined : true, ohneBeleg: undefined, seite: undefined }}
                className={search.aufladung ? "chip active" : "chip"}
                aria-current={search.aufladung ? "page" : undefined}
              >
                Aufladung ohne Bezug
              </Link>
            )}
          </div>
        </ArchivFilter>
      )}
      <section className="card stack" aria-label={`DATEV-Buchungen ${year}`}>
        {data.rows.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {!search.suche && !search.ohneBeleg && !search.aufladung && !page
              ? "Hier stehen die Buchungen eines DATEV-Stapels; übernimm ihn im Tab „Umzug“."
              : "Keine Buchungen für diese Auswahl."}{" "}
            {(search.suche || search.ohneBeleg || search.aufladung || Boolean(page)) && <ArchivFilterZuruecksetzen search={search} />}
          </p>
        ) : (
          <ScrollBox label={`Buchungen des DATEV-Stapels ${year}`}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Datum</th>
                  <th>Beleg</th>
                  <th>Buchungstext</th>
                  <th>Konto</th>
                  <th>Gegenkonto</th>
                  <th>BU</th>
                  <th className="num">Soll</th>
                  <th className="num">Haben</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.id} className={row.matched ? undefined : row.aufladung ? "aufladung" : "unmatched"}>
                    <td>{formatDate(row.date)}</td>
                    <td className="mono">
                      {row.voucherField1 || "–"}
                      {!row.matched && !row.aufladung && <span className="visually-hidden"> (kein passender Beleg)</span>}
                    </td>
                    <td>
                      {row.text}
                      <div className="small muted">
                        {row.aufladung ? "Aufladung ohne Bezug · " : ""}
                        {row.filename}, Zeile {row.row}
                      </div>
                    </td>
                    <td className="mono">{row.account}</td>
                    <td className="mono">{row.contraAccount}</td>
                    <td className="mono">{row.buKey}</td>
                    <td className="num">{row.side === "S" ? formatEuro(row.amount) : ""}</td>
                    <td className="num">{row.side === "H" ? formatEuro(row.amount) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        )}
        {pages > 1 && (
          <nav className="archive-filter" aria-label="Seiten">
            {page > 0 && (
              <Link to="/archiv" activeProps={{}} search={{ ...search, seite: page - 1 || undefined }} className="btn">
                <Icon name="chevron-left" size={16} />
                zurück
              </Link>
            )}
            <span className="small muted">
              Seite {page + 1} von {pages} · {data.total} Buchungen
            </span>
            {page + 1 < pages && (
              <Link to="/archiv" activeProps={{}} search={{ ...search, seite: page + 1 }} className="btn">
                weiter
                <Icon name="chevron-right" size={16} />
              </Link>
            )}
          </nav>
        )}
      </section>
      {data.abschluss && <DatevAbschluss data={data.abschluss} />}
      {data.totals.length > 0 && (
        <section className="card stack" aria-labelledby="totals-heading">
          <h2 id="totals-heading" style={{ margin: 0 }}>
            Umsätze je Konto {year}
          </h2>
          <p className="small muted" style={{ margin: 0 }}>
            Summe aller Buchungen auf jedem Konto, wie im DATEV-Stapel. Wo eine Steuerautomatik greift, sind die Beträge brutto.
          </p>
          <ScrollBox label={`Summen je Konto ${year}`}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Konto</th>
                  <th className="num">Soll</th>
                  <th className="num">Haben</th>
                  <th className="num">Saldo</th>
                </tr>
              </thead>
              <tbody>
                {data.totals.map((row) => (
                  <tr key={row.account}>
                    <td className="mono">{row.account}</td>
                    <td className="num">{formatEuro(row.debit)}</td>
                    <td className="num">{formatEuro(row.credit)}</td>
                    <td className="num">
                      {formatEuro(Math.abs(row.debit - row.credit))} {row.debit >= row.credit ? "S" : "H"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        </section>
      )}
    </div>
  );
}
