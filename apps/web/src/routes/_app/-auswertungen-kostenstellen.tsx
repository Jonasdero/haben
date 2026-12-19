import { formatEuro } from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { Field } from "../../components/Field.tsx";
import { BuchungLink } from "../../components/Ledger.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { Select } from "../../components/Select.tsx";
import { JahrAuswahl } from "../../components/Zeitraumwahl.tsx";
import { formatDate } from "../../lib/format.ts";
import { laufendesJahr, monateImJahr, naheJahre } from "../../lib/jahre.ts";
import type { getKostenstellenBericht } from "../../server/functions/reports.ts";

type Bericht = Awaited<ReturnType<typeof getKostenstellenBericht>>;
type Suche = { kostenstellen: "ja"; jahr: number; monat?: number; dimension?: Bericht["dimension"]; modus?: Bericht["modus"] };

export function KostenstellenAnsicht({
  data,
  jahr,
  beginnMonat,
  monat,
  kost,
  seite,
}: {
  data: Bericht;
  jahr: number;
  beginnMonat: number;
  monat?: number;
  kost?: string;
  seite: number;
}) {
  const navigate = useNavigate();
  const suche: Suche = {
    kostenstellen: "ja",
    jahr,
    monat,
    dimension: data.dimension === "kost2" ? "kost2" : undefined,
    modus: data.modus === "euer" ? "euer" : undefined,
  };
  const auswahl = data.gruppen.find((g) => (g.code ?? "") === kost);
  return (
    <>
      <header className="page-head">
        <div>
          <Link to="/auswertungen" search={{ jahr }}>
            Auswertungen
          </Link>
          <h1>Kostenstellen</h1>
        </div>
        <div className="actions">
          <JahrAuswahl
            jahr={jahr}
            jahre={naheJahre(jahr, laufendesJahr(beginnMonat))}
            beginnMonat={beginnMonat}
            onWahl={(neu) => void navigate({ to: "/auswertungen", search: { ...suche, jahr: neu, kost } })}
          />
          <MonatAuswahl
            jahr={jahr}
            beginnMonat={beginnMonat}
            monat={monat}
            onWahl={(neu) => void navigate({ to: "/auswertungen", search: { ...suche, monat: neu, kost } })}
          />
          <Field label="Kostenrechnungsfeld" hideLabel>
            {(control) => (
              <Select
                {...control}
                value={data.dimension}
                onChange={(dimension) => void navigate({ to: "/auswertungen", search: { ...suche, dimension: dimension === "kost2" ? "kost2" : undefined } })}
                options={[
                  { value: "kost1", label: "KOST1" },
                  { value: "kost2", label: "KOST2" },
                ]}
              />
            )}
          </Field>
          {data.euerMoeglich && (
            <Field label="Auswertung nach" hideLabel>
              {(control) => (
                <Select
                  {...control}
                  value={data.modus}
                  onChange={(modus) => void navigate({ to: "/auswertungen", search: { ...suche, modus: modus === "euer" ? "euer" : undefined, kost } })}
                  options={[
                    { value: "buchung", label: "Buchungsdatum" },
                    { value: "euer", label: "EÜR-Datum" },
                  ]}
                />
              )}
            </Field>
          )}
        </div>
      </header>
      <KostenstellenSummen gruppen={data.gruppen} suche={suche} kost={kost} />
      {auswahl && kost !== undefined && <KostenstellenBuchungen data={data} name={auswahl.name} suche={suche} kost={kost} seite={seite} />}
    </>
  );
}

/** Gesamtes Jahr oder ein Monat, in der Reihenfolge des Wirtschaftsjahres (#2881) */
function MonatAuswahl({
  jahr,
  beginnMonat,
  monat,
  onWahl,
}: {
  jahr: number;
  beginnMonat: number;
  monat?: number | undefined;
  onWahl: (monat: number | undefined) => void;
}) {
  return (
    <Field label="Zeitraum" hideLabel>
      {(control) => (
        <select {...control} value={monat ?? ""} onChange={(e) => onWahl(Number(e.target.value) || undefined)}>
          <option value="">Gesamtes Jahr</option>
          {monateImJahr(jahr, beginnMonat).map((m) => (
            <option key={m.index} value={m.index + 1}>
              {m.name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function KostenstellenSummen({ gruppen, suche, kost }: { gruppen: Bericht["gruppen"]; suche: Suche; kost?: string }) {
  const euer = suche.modus === "euer";
  const summe = gruppen.reduce((stand, { ertrag, betrag }) => ({ ertrag: stand.ertrag + ertrag, betrag: stand.betrag + betrag }), { ertrag: 0, betrag: 0 });
  return (
    <section className="card" aria-labelledby="kostenstellen-summen">
      <h2 id="kostenstellen-summen">{euer ? "Einnahmen und Ausgaben" : "Erträge und Aufwendungen"}</h2>
      <p className="muted small">
        {euer
          ? "Nach dem in der EÜR wirksamen Datum. Jahreswerte ohne Zahlungsdatum erscheinen nur im Gesamtjahr."
          : "Nach Buchungsdatum, einschließlich Abschreibungen und Gegenbuchungen."}
      </p>
      <ScrollTable className="report-table kostenstellen-summen">
        <thead>
          <tr>
            <th scope="col">Kostenstelle</th>
            <th scope="col" className="amount">
              {euer ? "Einnahmen" : "Ertrag"}
            </th>
            <th scope="col" className="amount">
              {euer ? "Ausgaben" : "Aufwand"}
            </th>
            <th scope="col" className="amount">
              Ergebnis
            </th>
          </tr>
        </thead>
        <tbody>
          {gruppen.map((g) => (
            <tr key={g.code ?? ""}>
              <td>
                <Link to="/auswertungen" search={{ ...suche, kost: g.code ?? "" }} aria-current={(g.code ?? "") === kost ? "true" : undefined}>
                  {g.code ? `${g.code} · ${g.name}` : g.name}
                </Link>
              </td>
              <td className="amount">{formatEuro(g.ertrag)}</td>
              <td className="amount">{formatEuro(g.betrag)}</td>
              <td className="amount">{formatEuro(g.ertrag - g.betrag)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Gesamt</th>
            <td className="amount">{formatEuro(summe.ertrag)}</td>
            <td className="amount">{formatEuro(summe.betrag)}</td>
            <td className="amount">{formatEuro(summe.ertrag - summe.betrag)}</td>
          </tr>
        </tfoot>
      </ScrollTable>
    </section>
  );
}

function KostenstellenBuchungen({ data, name, suche, kost, seite }: { data: Bericht; name: string; suche: Suche; kost: string; seite: number }) {
  return (
    <section className="card" aria-labelledby="kostenstellen-einzelbuchungen">
      <h2 id="kostenstellen-einzelbuchungen">Buchungen · {name}</h2>
      {data.buchungen.length === 0 ? (
        <p className="muted">Keine Buchungen in diesem Zeitraum.</p>
      ) : (
        <ScrollTable className="report-table">
          <thead>
            <tr>
              <th scope="col">Datum</th>
              <th scope="col">Buchung</th>
              <th scope="col">Konto</th>
              <th scope="col" className="amount">
                Betrag
              </th>
            </tr>
          </thead>
          <tbody>
            {data.buchungen.map((b) => (
              <tr key={b.id}>
                <td>{b.datum ? formatDate(b.datum) : "—"}</td>
                <td>
                  {b.buchungId && b.buchungsdatum ? (
                    <BuchungLink id={b.buchungId} date={b.buchungsdatum}>
                      {b.text || "Buchung öffnen"}
                    </BuchungLink>
                  ) : b.belegId ? (
                    <Link to="/belege/$id" params={{ id: b.belegId }}>
                      {b.text}
                    </Link>
                  ) : (
                    b.text
                  )}
                </td>
                <td>{b.konto ?? "—"}</td>
                <td className="amount">{formatEuro(b.soll - b.haben)}</td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
      {(seite > 1 || data.weitere) && (
        <nav className="actions" aria-label="Seiten der Kostenstellenbuchungen">
          {seite > 1 && (
            <Link className="btn" to="/auswertungen" search={{ ...suche, kost, seite: seite - 1 }}>
              Zurück
            </Link>
          )}
          {data.weitere && (
            <Link className="btn" to="/auswertungen" search={{ ...suche, kost, seite: seite + 1 }}>
              Weitere Buchungen
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}
