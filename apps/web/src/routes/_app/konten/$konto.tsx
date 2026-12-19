import { tabTitel } from "../../../lib/tab-titel.ts";
import { MONTHS, formatEuro, kontoart, type Kontenrahmen } from "@haben/core";
import { Link, createFileRoute, notFound, useNavigate } from "@tanstack/react-router";
import { Fragment } from "react";
import { z } from "zod/mini";
import { BalanceChart } from "../../../components/BalanceChart.tsx";
import { SaldoBetrag, zeitraeume, lastDayBefore, shortDate } from "../../../components/Ledger.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useZielzeile, zielzeile } from "../../../lib/use-zielzeile.ts";
import { getKontenblatt } from "../../../server/functions/ledger.ts";
import styles from "../../../styles/auswertungen.css?url";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { artZuCode, codeZuArt, jahrText, laufendesJahr, naheJahre, zeitraumSchritt } from "../../../lib/jahre.ts";
import { SourceLink } from "./-kontenblatt-herkunft.tsx";

const datum = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/));

/*
 * Zeitraum wie in der Saldenliste (jahr, q1–q4, m1–m12) oder von–bis innerhalb eines Jahres, etwa aus der BWA (#1380); den
 * Rest prüft die Server-Funktion.
 */
export const Route = createFileRoute("/_app/konten/$konto")({
  validateSearch: z.object({
    jahr: z.optional(z.int()),
    zeitraum: z.optional(z.string().check(z.regex(/^(jahr|q[1-4]|m([1-9]|1[0-2]))$/))),
    von: z.optional(datum),
    bis: z.optional(datum),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps, context }) => {
    if (!/^\d{4,8}$/.test(params.konto)) throw notFound();
    const vonBis = deps.von && deps.bis ? { von: deps.von, bis: deps.bis } : undefined;
    return getKontenblatt({
      data: { account: params.konto, year: deps.jahr ?? laufendesJahr(context.wirtschaftsjahrBeginn), period: deps.zeitraum ?? "jahr", vonBis },
    });
  },
  head: ({ params }) => ({ meta: [{ title: tabTitel(`Konto ${params.konto}`) }], links: [{ rel: "stylesheet", href: styles }] }),
  component: KontenblattPage,
});

/**
 * Zeitraum und Jahr im Seitenkopf wie in der Saldenliste; die Pfeile blättern um den gewählten Zeitraum. Ein freier
 * Zeitraum aus der BWA (von–bis) steht als eigene Option da, ohne Pfeile und Jahr; wer einen anderen wählt, verlässt ihn
 */
function ZeitraumImKopf({
  konto,
  jahr,
  zeitraum,
  vonBis,
  beginnMonat,
}: {
  konto: string;
  jahr: number;
  zeitraum: string;
  vonBis: { von: string; bis: string } | null;
  beginnMonat: number;
}) {
  const navigate = useNavigate();
  const jetzt = { jahr, code: artZuCode(zeitraum) };
  const zurueck = vonBis ? null : zeitraumSchritt(jetzt, -1, beginnMonat);
  const vor = vonBis ? null : zeitraumSchritt(jetzt, 1, beginnMonat);
  const ziel = (z: { jahr: number; code: number }) => ({ jahr: z.jahr, zeitraum: codeZuArt(z.code) });
  const optionen = zeitraeume(jahr, beginnMonat);
  if (vonBis) optionen.push({ value: "frei", label: `${formatDate(vonBis.von)}–${formatDate(vonBis.bis)}` });
  return (
    <Zeitraumwahl
      label="Zeitraum wählen"
      zurueck={zurueck ? { label: zurueck.label, link: { to: "/konten/$konto", params: { konto }, search: ziel(zurueck.ziel) } } : null}
      vor={vor ? { label: vor.label, link: { to: "/konten/$konto", params: { konto }, search: ziel(vor.ziel) } } : null}
    >
      <ZeitraumAuswahl
        label="Zeitraum"
        wert={zeitraum}
        optionen={optionen}
        onWahl={(z) => void navigate({ to: "/konten/$konto", params: { konto }, search: { jahr, zeitraum: z } })}
      />
      <JahrAuswahl
        jahr={jahr}
        jahre={naheJahre(jahr, laufendesJahr(beginnMonat))}
        beginnMonat={beginnMonat}
        disabled={vonBis !== null}
        onWahl={(j) => void navigate({ to: "/konten/$konto", params: { konto }, search: { jahr: j, zeitraum } })}
      />
    </Zeitraumwahl>
  );
}

function KontenblattPage() {
  const { user, wirtschaftsjahrBeginn } = Route.useRouteContext();
  const data = Route.useLoaderData();
  const { konto } = Route.useParams();
  const deps = Route.useSearch();
  const year = data.year;
  const vonBis = deps.von && deps.bis ? { von: deps.von, bis: deps.bis } : null;
  const zeitraum = vonBis ? "frei" : (deps.zeitraum ?? "jahr");
  // Links auf andere Konten zeigen denselben Zeitraum
  const suche = vonBis ? { jahr: year, ...vonBis } : { jahr: year, zeitraum };
  const kr: Kontenrahmen = data.kontenrahmen ?? "SKR03";
  // Ertragskonten aus Sicht des Kontos positiv zeigen, wie in der Saldenliste
  const sign = kontoart(kr, konto, data.saldo) === "ertrag" ? -1 : 1;
  const multiMonth = vonBis ? vonBis.von.slice(0, 7) !== vonBis.bis.slice(0, 7) : !zeitraum.startsWith("m");
  const ziel = useZielzeile();
  // Anker nur an der ersten Zeile einer Buchung, falls sie das Konto mehrmals bebucht
  const verankert = new Set<string>();
  const anker = (entryId: string) => {
    if (verankert.has(entryId)) return undefined;
    verankert.add(entryId);
    return `buchung-${entryId}`;
  };

  // Zeilen nach Monat gruppieren, mit Zwischensumme je Monat
  const months = new Map<string, typeof data.zeilen>();
  for (const z of data.zeilen) months.set(z.date.slice(0, 7), [...(months.get(z.date.slice(0, 7)) ?? []), z]);

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/konten" search={{ jahr: year, zeitraum: deps.zeitraum ?? "jahr" }}>
              Konten {jahrText(year, wirtschaftsjahrBeginn)}
            </Link>{" "}
            · Kontenblatt
          </div>
          <h1>
            <span className="mono">{konto}</span> {data.name}
          </h1>
        </div>
        <div className="actions">
          <ZeitraumImKopf konto={konto} jahr={year} zeitraum={zeitraum} vonBis={vonBis} beginnMonat={wirtschaftsjahrBeginn} />
          <a
            className="btn"
            href={vonBis ? `/api/konten/${year}?von=${vonBis.von}&bis=${vonBis.bis}&konto=${konto}` : `/api/konten/${year}?zeitraum=${zeitraum}&konto=${konto}`}
          >
            CSV
          </a>
        </div>
      </div>

      <div className="kpi-grid">
        <div className="card">
          <div className="kpi-label">Eröffnung</div>
          <div className="kpi-value">
            <SaldoBetrag kontenrahmen={kr} account={konto} saldo={data.eroeffnung} />
          </div>
          <div className="small muted">am {formatDate(data.from)}</div>
        </div>
        <div className="card kpi-wide">
          <div className="kpi-label">Bewegungen im Zeitraum</div>
          <dl className="facts" style={{ gap: "2px 12px", fontSize: 16 }}>
            <dt>Soll</dt>
            <dd className="amount">{formatEuro(data.soll)}</dd>
            <dt>Haben</dt>
            <dd className="amount">{formatEuro(data.haben)}</dd>
          </dl>
          <div className="small muted">{data.zeilen.length} Buchungen</div>
        </div>
        <div className="card">
          <div className="kpi-label">Saldo am Ende</div>
          <div className="kpi-value">
            <SaldoBetrag kontenrahmen={kr} account={konto} saldo={data.saldo} />
          </div>
          <div className="small muted">am {formatDate(lastDayBefore(data.to))}</div>
        </div>
      </div>

      {data.zeilen.length >= 2 && (
        <section className="card" aria-label="Saldoverlauf" style={{ marginBottom: 16 }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>Saldoverlauf</h2>
          <BalanceChart
            title={`Saldoverlauf Konto ${konto}`}
            from={data.from}
            to={data.to}
            start={sign * data.eroeffnung}
            points={data.zeilen.map((z) => ({ date: z.date, value: sign * z.saldo, label: z.description }))}
          />
        </section>
      )}

      <section className="card" aria-label="Kontenblatt">
        <table className="report-table sticky-head stack-table">
          <thead>
            <tr>
              <th scope="col">Datum</th>
              <th scope="col">Buchungstext</th>
              <th scope="col">Gegenkonto</th>
              <th scope="col">Herkunft</th>
              <th scope="col" className="num">
                Soll
              </th>
              <th scope="col" className="num">
                Haben
              </th>
              <th scope="col" className="num saldo-head">
                Saldo
              </th>
            </tr>
          </thead>
          <tbody>
            <tr className="group-row">
              <td data-label="Datum">{shortDate(data.from)}</td>
              <td colSpan={5}>Eröffnung (Saldo ab Jahresbeginn)</td>
              <td className="num" data-label="Saldo">
                <SaldoBetrag kontenrahmen={kr} account={konto} saldo={data.eroeffnung} />
              </td>
            </tr>
            {[...months.entries()].map(([month, rows]) => (
              <Fragment key={month}>
                {rows.map((z, i) => {
                  const id = anker(z.entryId);
                  return (
                    <tr key={`${z.entryId}-${i}`} {...zielzeile(id, ziel)}>
                      <td data-label="Datum">{shortDate(z.date)}</td>
                      <td data-label="Text">{z.description}</td>
                      <td className="mono small" data-label="Gegenkonto">
                        {z.gegenkonten.map((g, j) => (
                          <span key={g}>
                            {j > 0 && ", "}
                            <Link to="/konten/$konto" params={{ konto: g }} search={suche}>
                              {g}
                            </Link>
                          </span>
                        ))}
                      </td>
                      <td className="small" data-label="Herkunft">
                        <SourceLink zeile={z} rolle={user.role} />
                      </td>
                      <td className="num" data-label="Soll">
                        {z.soll ? formatEuro(z.soll) : ""}
                      </td>
                      <td className="num" data-label="Haben">
                        {z.haben ? formatEuro(z.haben) : ""}
                      </td>
                      <td className="num" data-label="Saldo">
                        <SaldoBetrag kontenrahmen={kr} account={konto} saldo={z.saldo} />
                      </td>
                    </tr>
                  );
                })}
                {multiMonth && (
                  <tr className="subtotal-row">
                    <th scope="row" colSpan={4}>
                      Summe {MONTHS[Number(month.slice(5, 7)) - 1]}
                    </th>
                    <td className="num" data-label="Soll">
                      {formatEuro(rows.reduce((s, z) => s + z.soll, 0))}
                    </td>
                    <td className="num" data-label="Haben">
                      {formatEuro(rows.reduce((s, z) => s + z.haben, 0))}
                    </td>
                    <td className="num" data-label="Saldo">
                      <SaldoBetrag kontenrahmen={kr} account={konto} saldo={rows.at(-1)!.saldo} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
            {data.zeilen.length === 0 && (
              <tr>
                <td colSpan={7} className="muted">
                  Keine Buchungen auf diesem Konto im Zeitraum.
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={4}>
                Summe Zeitraum
              </th>
              <td className="num" data-label="Soll">
                {formatEuro(data.soll)}
              </td>
              <td className="num" data-label="Haben">
                {formatEuro(data.haben)}
              </td>
              <td className="num" data-label="Saldo">
                <SaldoBetrag kontenrahmen={kr} account={konto} saldo={data.saldo} />
              </td>
            </tr>
          </tfoot>
        </table>
      </section>
    </>
  );
}
