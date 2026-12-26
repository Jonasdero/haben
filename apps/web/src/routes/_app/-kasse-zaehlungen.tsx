import { cashDifferenceText, formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import type { getCashBook } from "../../server/functions/cash.ts";

type Data = Awaited<ReturnType<typeof getCashBook>>;

/** Unter „Bestand heute“: wann zuletzt gezählt wurde, mit welchem Ergebnis, und der Weg zur nächsten Zählung (#3364) */
export function LetzteZaehlung({ zaehlung }: { zaehlung: Data["latestCount"] }) {
  const differenz = zaehlung ? zaehlung.counted - zaehlung.expected : 0;
  return (
    <>
      {zaehlung && (
        <div className="small muted">
          Zuletzt gezählt am {formatDate(zaehlung.countedAt)}, {cashDifferenceText(differenz)}
          {differenz !== 0 && ` ${formatEuro(Math.abs(differenz))}`}
        </div>
      )}
      <div>
        <Link to="/kasse/zaehlen" className="btn btn-sm">
          Kasse zählen
        </Link>
      </div>
    </>
  );
}

/** Gespeicherte Zählungen des gewählten Zeitraums, je Zeile das Protokoll als PDF; ohne Zählung nichts */
export function Zaehlungen({ zaehlungen }: { zaehlungen: Data["counts"] }) {
  if (zaehlungen.length === 0) return null;
  return (
    <section className="card zaehlungen-karte" aria-labelledby="zaehlungen">
      <h2 id="zaehlungen" style={{ margin: 0, fontSize: 16 }}>
        Zählungen
      </h2>
      <div className="table">
        <div className="table-row head count-cols">
          <div>Gezählt am</div>
          <div>Gezählt von</div>
          <div className="num">Gezählt</div>
          <div className="num">Laut Kassenbuch</div>
          <div className="num">Differenz</div>
          <div />
        </div>
        {zaehlungen.map((z) => {
          const differenz = z.counted - z.expected;
          const zeitpunkt = formatDateTime(z.countedAt);
          return (
            <div key={z.id} className="table-row count-cols">
              <div className="small muted">{zeitpunkt}</div>
              <div>
                {z.countedBy}
                {z.note && (
                  <span className="small muted" style={{ display: "block" }}>
                    {z.note}
                  </span>
                )}
                <span className="small muted nur-handy">
                  {formatEuro(z.counted)} gezählt, {formatEuro(z.expected)} laut Kassenbuch
                </span>
              </div>
              <div className="num" style={{ fontWeight: 600 }}>
                {formatEuro(z.counted)}
              </div>
              <div className="num muted">{formatEuro(z.expected)}</div>
              <div className="num">
                <span className={differenz < 0 ? "betrag-negativ" : undefined} style={{ fontWeight: 600 }}>
                  {formatEuro(differenz)}
                </span>
                <span className="small muted" style={{ display: "block" }}>
                  {cashDifferenceText(differenz)}
                </span>
              </div>
              <div style={{ justifySelf: "end" }}>
                <a
                  className="btn btn-sm"
                  href={`/api/zaehlprotokoll/${z.id}`}
                  download
                  aria-label={`PDF der Zählung vom ${zeitpunkt}, ${formatEuro(z.counted)}`}
                >
                  PDF
                </a>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
