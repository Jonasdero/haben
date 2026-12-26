import {
  formatEuro,
  KOSTENSTELLEN_DATUM,
  KOSTENSTELLEN_DATUM_ERKLAERUNG,
  kostenstellenSpalten,
  kostenstellenSumme,
  kostenstelleText,
  OHNE_KOSTENSTELLE,
  type Kostenstelle,
  type KostenstellenDatum,
  type WirtschaftsjahrEinstellung,
} from "@haben/core";
import { Link, useNavigate } from "@tanstack/react-router";
import { Field } from "../../components/Field.tsx";
import { FreierZeitraum } from "../../components/FreierZeitraum.tsx";
import { BuchungLink } from "../../components/Ledger.tsx";
import { FilterLeiste, zaehlerText } from "../../components/ListenFilter.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { Select } from "../../components/Select.tsx";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { bwaJahr } from "../../lib/bwa-auswahl.ts";
import { formatDate } from "../../lib/format.ts";
import { artZuCode, codeZuArt, laufendesJahr, monateImJahr, naheJahre, tageZuArt, zeitraumSchritt } from "../../lib/jahre.ts";
import { kostenstellenExportAdresse, type KostenstellenSuche } from "../../lib/kostenstellen-auswahl.ts";
import type { getKostenstellenBericht } from "../../server/functions/reports.ts";

type Bericht = Awaited<ReturnType<typeof getKostenstellenBericht>>;
type Dimension = "kost1" | "kost2";
/** Ziel eines Links oder einer Wahl: die ganze Auswahl, ohne Seitenzahl */
type Ziel = KostenstellenSuche & { kostenstellen: "ja" };

export function KostenstellenAnsicht({ data, suche, wj, seite }: { data: Bericht; suche: KostenstellenSuche; wj: WirtschaftsjahrEinstellung; seite: number }) {
  const navigate = useNavigate();
  const { jahr, monat, zeitraum, von, bis, kost1, kost2 } = suche;
  const ziel: Ziel = { kostenstellen: "ja", jahr, monat, zeitraum, von, bis, kost1, kost2, modus: data.modus === "buchung" ? undefined : data.modus };
  const waehle = (neu: Partial<Ziel>) => void navigate({ to: "/auswertungen", search: { ...ziel, ...neu } });
  const gefiltert = kost1 !== undefined || kost2 !== undefined;
  return (
    <>
      <header className="page-head">
        <div>
          <Link to="/auswertungen" search={{ jahr }}>
            Auswertungen
          </Link>
          <h1>Kostenstellen {data.zeitraumText}</h1>
        </div>
        <Kopfaktionen data={data} ziel={ziel} wj={wj} waehle={waehle} />
      </header>
      {zeitraum === "frei" && data.zeitraum.von && data.zeitraum.bis && (
        <FreierZeitraum
          key={`${data.zeitraum.von} ${data.zeitraum.bis}`}
          zeitraum={{ von: data.zeitraum.von, bis: data.zeitraum.bis }}
          // Zurück zu „Gesamtes Jahr“ zeigt das Wirtschaftsjahr, in dem der Zeitraum endet
          onChange={(z) => waehle({ von: z.von, bis: z.bis, jahr: bwaJahr(z.bis, wj.beginnMonat) })}
        />
      )}
      {data.kombinationen > 0 && (
        <FilterLeiste label="Kostenstellen filtern" zaehler={zaehlerText(data.gruppen.length, data.kombinationen, ["Kombination", "Kombinationen"])}>
          {(["kost1", "kost2"] as const).map((dimension) => (
            <KostenstellenFilter
              key={dimension}
              dimension={dimension}
              liste={data.auswahl[dimension]}
              wert={ziel[dimension]}
              onWahl={(wert) => waehle({ [dimension]: wert })}
            />
          ))}
        </FilterLeiste>
      )}
      <KostenstellenSummen data={data} ziel={ziel} />
      {gefiltert && <KostenstellenBuchungen data={data} ziel={ziel} seite={seite} />}
    </>
  );
}

/** Zeitraum und Jahr (`Zeitraumwahl`; „Alle“ und „Von–bis“ ohne Pfeile), Datumsbezug und der Export dieser Ansicht */
function Kopfaktionen({ data, ziel, wj, waehle }: { data: Bericht; ziel: Ziel; wj: WirtschaftsjahrEinstellung; waehle: (neu: Partial<Ziel>) => void }) {
  const { kostenstellen: _, ...suche } = ziel;
  const { jahr, monat, zeitraum } = ziel;
  const art = monat ? `m${monat}` : "jahr";
  const pfeil = (richtung: 1 | -1) => {
    const schritt = zeitraum ? null : zeitraumSchritt({ jahr, code: artZuCode(art) }, richtung, wj);
    if (!schritt) return null;
    const neu = codeZuArt(schritt.ziel.code);
    const search = { ...ziel, jahr: schritt.ziel.jahr, monat: neu === "jahr" ? undefined : schritt.ziel.code };
    return { label: schritt.label, link: { to: "/auswertungen" as const, search } };
  };
  const waehleZeitraum = (wert: string) => {
    if (wert === "alle") return waehle({ zeitraum: "alle", monat: undefined, von: undefined, bis: undefined });
    if (wert === "frei") {
      // Vorbelegt mit dem gezeigten Zeitraum, aus „Alle“ mit dem gewählten Jahr
      const { von, bis } = data.zeitraum.von && data.zeitraum.bis ? data.zeitraum : tageZuArt(jahr, "jahr", wj);
      return waehle({ zeitraum: "frei", monat: undefined, von, bis });
    }
    waehle({ zeitraum: undefined, monat: wert === "jahr" ? undefined : Number(wert.slice(1)), von: undefined, bis: undefined });
  };
  return (
    <div className="actions">
      <Zeitraumwahl label="Zeitraum wählen" zurueck={pfeil(-1)} vor={pfeil(1)}>
        <ZeitraumAuswahl
          label="Zeitraum"
          wert={zeitraum ?? art}
          optionen={[
            { value: "jahr", label: "Gesamtes Jahr" },
            ...monateImJahr(jahr, wj.beginnMonat).map((m) => ({ value: `m${m.index + 1}`, label: m.name })),
            { value: "alle", label: "Alle Zeiträume" },
            { value: "frei", label: "Von–bis" },
          ]}
          onWahl={waehleZeitraum}
        />
        <JahrAuswahl
          jahr={jahr}
          jahre={naheJahre(jahr, laufendesJahr(wj.beginnMonat))}
          wj={wj}
          disabled={Boolean(zeitraum)}
          onWahl={(neu) => waehle({ jahr: neu })}
        />
      </Zeitraumwahl>
      <Field label="Auswertung nach" hideLabel className="kopf-auswahl">
        {(control) => (
          <Select
            {...control}
            value={data.modus}
            onChange={(modus) => waehle({ modus: modus === "buchung" ? undefined : (modus as KostenstellenDatum) })}
            options={(Object.keys(KOSTENSTELLEN_DATUM) as KostenstellenDatum[])
              .filter((modus) => modus !== "euer" || data.euerMoeglich)
              .map((modus) => ({ value: modus, label: KOSTENSTELLEN_DATUM[modus] }))}
          />
        )}
      </Field>
      {(["csv", "pdf"] as const).map((format) => (
        <a key={format} className="btn" href={kostenstellenExportAdresse(format, suche)} download>
          {format.toUpperCase()}
        </a>
      ))}
    </div>
  );
}

/** Werte der Auswahl: "" alle, „ohne“, sonst „=“ und die Kennung, damit keine Kennung mit den beiden zusammenfällt */
function KostenstellenFilter({
  dimension,
  liste,
  wert,
  onWahl,
}: {
  dimension: Dimension;
  liste: Bericht["auswahl"]["kost1"];
  wert: string | undefined;
  onWahl: (wert: string | undefined) => void;
}) {
  const name = dimension.toUpperCase();
  return (
    <Field label={name} hideLabel className="filter-kost">
      {(control) => (
        <Select
          {...control}
          value={wert === undefined ? "" : wert === "" ? "ohne" : `=${wert}`}
          onChange={(neu) => onWahl(neu === "" ? undefined : neu === "ohne" ? "" : neu.slice(1))}
          options={[
            { value: "", label: `Alle ${name}` },
            { value: "ohne", label: OHNE_KOSTENSTELLE, closedLabel: `${name}: ${OHNE_KOSTENSTELLE}` },
            ...liste.map((k) => {
              const text = `${kostenstelleText(k.code, liste)}${k.archiviert ? " (archiviert)" : ""}`;
              return { value: `=${k.code}`, label: text, closedLabel: `${name}: ${text}` };
            }),
          ]}
        />
      )}
    </Field>
  );
}

/** Kennung als Link, der nach ihr filtert; in einer schon gefilterten Spalte nur Text */
function Stelle({ dimension, code, liste, ziel }: { dimension: Dimension; code: string | null; liste: readonly Kostenstelle[]; ziel: Ziel }) {
  if (ziel[dimension] !== undefined) return <>{kostenstelleText(code, liste)}</>;
  return (
    <Link to="/auswertungen" search={{ ...ziel, [dimension]: code ?? "" }}>
      {kostenstelleText(code, liste)}
    </Link>
  );
}

/** Ertrag, Aufwand und Ergebnis einer Zeile; `namen` beschriften sie am Handy */
function Betraege({ namen: [einnahmen, ausgaben], ertrag, betrag }: { namen: [string, string]; ertrag: number; betrag: number }) {
  return (
    <>
      <td className="num" data-label={einnahmen}>
        {formatEuro(ertrag)}
      </td>
      <td className="num" data-label={ausgaben}>
        {formatEuro(betrag)}
      </td>
      <td className="num" data-label="Ergebnis">
        {formatEuro(ertrag - betrag)}
      </td>
    </>
  );
}

function KostenstellenSummen({ data, ziel }: { data: Bericht; ziel: Ziel }) {
  const euer = data.modus === "euer";
  const gefiltert = ziel.kost1 !== undefined || ziel.kost2 !== undefined;
  const summe = kostenstellenSumme(data.gruppen);
  const namen = kostenstellenSpalten(data.modus);
  const [einnahmen, ausgaben] = namen;
  return (
    <section className="card" aria-labelledby="kostenstellen-summen">
      <h2 id="kostenstellen-summen">{euer ? "Einnahmen und Ausgaben" : "Erträge und Aufwendungen"}</h2>
      <p className="muted small">{KOSTENSTELLEN_DATUM_ERKLAERUNG[data.modus]}</p>
      {data.gruppen.length === 0 ? (
        <p className="muted">
          {gefiltert ? "Keine Beträge für diese Auswahl." : "Keine Beträge in diesem Zeitraum."}{" "}
          {gefiltert && (
            <Link to="/auswertungen" search={{ ...ziel, kost1: undefined, kost2: undefined }}>
              Filter zurücksetzen
            </Link>
          )}
        </p>
      ) : (
        <ScrollTable className="report-table stack-table">
          <thead>
            <tr>
              <th scope="col">KOST1</th>
              <th scope="col">KOST2</th>
              <th scope="col" className="num">
                {einnahmen}
              </th>
              <th scope="col" className="num">
                {ausgaben}
              </th>
              <th scope="col" className="num">
                Ergebnis
              </th>
            </tr>
          </thead>
          <tbody>
            {data.gruppen.map((g) => (
              <tr key={JSON.stringify([g.kost1, g.kost2])}>
                <td data-label="KOST1">
                  <Stelle dimension="kost1" code={g.kost1} liste={data.auswahl.kost1} ziel={ziel} />
                </td>
                <td data-label="KOST2">
                  <Stelle dimension="kost2" code={g.kost2} liste={data.auswahl.kost2} ziel={ziel} />
                </td>
                <Betraege namen={namen} ertrag={g.ertrag} betrag={g.betrag} />
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={2}>
                Gesamt
              </th>
              <Betraege namen={namen} ertrag={summe.ertrag} betrag={summe.aufwand} />
            </tr>
          </tfoot>
        </ScrollTable>
      )}
    </section>
  );
}

function KostenstellenBuchungen({ data, ziel, seite }: { data: Bericht; ziel: Ziel; seite: number }) {
  return (
    <section className="card" aria-labelledby="kostenstellen-einzelbuchungen">
      <h2 id="kostenstellen-einzelbuchungen">Buchungen</h2>
      {data.buchungen.length === 0 ? (
        <p className="muted">Keine Buchungen für diese Auswahl.</p>
      ) : (
        <ScrollTable className="report-table stack-table">
          <thead>
            <tr>
              <th scope="col">Datum</th>
              <th scope="col">Buchung</th>
              <th scope="col">Konto</th>
              <th scope="col">KOST1</th>
              <th scope="col">KOST2</th>
              <th scope="col" className="num">
                Betrag
              </th>
            </tr>
          </thead>
          <tbody>
            {data.buchungen.map((b) => (
              <tr key={b.id}>
                <td data-label="Datum">{b.datum ? formatDate(b.datum) : "—"}</td>
                <td data-label="Buchung">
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
                <td data-label="Konto">{b.konto ?? "—"}</td>
                <td data-label="KOST1">{kostenstelleText(b.kost1, data.auswahl.kost1)}</td>
                <td data-label="KOST2">{kostenstelleText(b.kost2, data.auswahl.kost2)}</td>
                <td className="num" data-label="Betrag">
                  {formatEuro(b.betrag - b.ertrag)}
                </td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
      {(seite > 1 || data.weitere) && (
        <nav className="actions" aria-label="Seiten der Kostenstellenbuchungen">
          {seite > 1 && (
            <Link className="btn" to="/auswertungen" search={{ ...ziel, seite: seite - 1 }}>
              Zurück
            </Link>
          )}
          {data.weitere && (
            <Link className="btn" to="/auswertungen" search={{ ...ziel, seite: seite + 1 }}>
              Weitere Buchungen
            </Link>
          )}
        </nav>
      )}
    </section>
  );
}
