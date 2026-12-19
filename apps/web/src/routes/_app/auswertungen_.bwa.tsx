import { tabTitel } from "../../lib/tab-titel.ts";
import {
  BWA_ERKLAERUNG,
  FORM01_ZEILEN,
  FORM43_ZEILEN,
  bwaZeitraumText,
  formatEuro,
  type Form01Zeile,
  type Form43Zeile,
  type Vergleich,
  type Zeitraum,
} from "@haben/core";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { BwaKonten, Form01Hinweis } from "../../components/BwaForm01.tsx";
import { BwaKennzahlen } from "../../components/BwaKennzahlen.tsx";
import { BwaTabelle } from "../../components/BwaTabelle.tsx";
import { BwaUnvollstaendig } from "../../components/BwaUnvollstaendig.tsx";
import { BwaWarum } from "../../components/BwaWarum.tsx";
import { Field } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";
import { zeitraeume } from "../../components/Ledger.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { formatDate } from "../../lib/format.ts";
import { siehtSeite } from "../../lib/rollen.ts";
import { artZuCode, codeZuArt, laufendesJahr, naheJahre, zeitraumSchritt } from "../../lib/jahre.ts";
import { auswahl, bwaExportAdresse, bwaJahr, bwaSuche, type BwaSuche as Suche, type BwaWahl } from "../../lib/bwa-auswahl.ts";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { getBwa, getBwaKonten, getBwaWarum, getBwaZeile } from "../../server/functions/bwa.ts";
import type { BwaGruppe } from "../../server/modules/auswertungen/index.ts";
import styles from "../../styles/auswertungen.css?url";
import { BwaVorgangLink } from "./-bwa-vorgang.tsx";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";

/*
 * BWA (#1380): Einnahmen-Ausgaben-BWA (Form 43) nach Zufluss und Abfluss für Einzelunternehmen, Kurzfristige
 * Erfolgsrechnung (Form 01) periodengerecht für GmbH und UG. Zeitraum, Vergleich, „Leere Zeilen anzeigen“ (#1635) und die
 * aufgeklappte Zeile stehen in der Adresse, damit eine Auswertung als Link weitergegeben werden kann. Zeiträume wie im
 * Kontenblatt (jahr, q1–q4, m1–m12), dazu „frei“ mit von und bis (lib/bwa-auswahl.ts, auch für den Export). Im Kopf lädt
 * „CSV“ bzw. „PDF“ genau diese Ansicht herunter (#1635).
 */

export const Route = createFileRoute("/_app/auswertungen_/bwa")({
  validateSearch: bwaSuche,
  // „leer“ filtert nur die Anzeige: kein neuer Aufruf beim Umschalten
  loaderDeps: ({ search: { leer: _leer, ...deps } }) => deps,
  loader: async ({ deps, context }) => {
    const { zeitraum, vergleich } = auswahl(deps, context.wirtschaftsjahrBeginn);
    // GmbH und UG: Form 01, eine Zeile öffnet ihre Konten; sonst Form 43 mit Vorgängen und „Warum?“
    const bericht = await getBwa({ data: { zeitraum, vergleich } });
    const form01 = bericht.kapitalgesellschaft;
    const zeile43 = !form01 && (FORM43_ZEILEN as readonly string[]).includes(deps.zeile ?? "") ? (deps.zeile as Form43Zeile) : undefined;
    const zeile01 = form01 && (FORM01_ZEILEN as readonly string[]).includes(deps.zeile ?? "") ? (deps.zeile as Form01Zeile) : undefined;
    const [details, warum, konten] = await Promise.all([
      zeile43 ? getBwaZeile({ data: { zeitraum, zeile: zeile43 } }) : null,
      zeile43 && vergleich !== "keiner" && bericht.vergleich ? getBwaWarum({ data: { zeitraum, vergleich, zeile: zeile43 } }) : null,
      zeile01 ? getBwaKonten({ data: { zeitraum, zeile: zeile01 } }) : null,
    ]);
    return { bericht, details, warum, konten };
  },
  head: () => ({ meta: [{ title: tabTitel("BWA") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: BwaPage,
});

const VERGLEICHE: [Vergleich, string][] = [
  ["vorjahr", "Vorjahreszeitraum"],
  ["vorperiode", "Vorperiode"],
  ["keiner", "Kein Vergleich"],
];

function BwaPage() {
  const { bericht, details, warum, konten } = Route.useLoaderData();
  const { user, wirtschaftsjahrBeginn } = Route.useRouteContext();
  const suche = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { jahr, art, zeitraum, vergleich } = auswahl(suche, wirtschaftsjahrBeginn);
  const neu = (s: Partial<Suche>) =>
    navigate({ search: { jahr, zeitraum: art, vergleich, leer: suche.leer, ...(art === "frei" ? { von: zeitraum.von, bis: zeitraum.bis } : {}), ...s } });
  const offeneZeile = suche.zeile ? bericht.zeilen.find((z) => z.key === suche.zeile) : undefined;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/auswertungen" search={{ jahr }}>
              Auswertungen
            </Link>{" "}
            › {bericht.kapitalgesellschaft ? "Periodengerecht" : "Zufluss und Abfluss"}
          </div>
          <h1>BWA {bwaZeitraumText(zeitraum)}</h1>
        </div>
        <ZeitraumImKopf
          jahr={jahr}
          art={art}
          zeitraum={zeitraum}
          vergleich={vergleich}
          vergleichEntfaellt={Boolean(bericht.vergleichHinweis)}
          neu={neu}
          leer={suche.leer}
          beginnMonat={wirtschaftsjahrBeginn}
        />
      </div>

      {art === "frei" && (
        <FreierZeitraum zeitraum={zeitraum} onChange={(z) => neu({ von: z.von, bis: z.bis, jahr: bwaJahr(z.bis, wirtschaftsjahrBeginn), zeile: undefined })} />
      )}

      {bericht.vergleichHinweis && (
        <div className="banner banner-info" role="note">
          {bericht.vergleichHinweis}
        </div>
      )}
      <BwaUnvollstaendig hinweise={bericht.unvollstaendig.hinweise} zeitraum={bericht.zeitraum} rolle={user.role} />
      {bericht.afaAnteilig && <AfaHinweis rolle={user.role} />}
      <BwaKennzahlen bericht={bericht} />
      {bericht.kapitalgesellschaft ? (
        <>
          <BwaTabelle
            bericht={bericht}
            zeitraum={zeitraum}
            offen={suche.zeile}
            leer={suche.leer === 1}
            titel="Kurzfristige Erfolgsrechnung"
            aufklappbar={FORM01_ZEILEN}
          >
            <Form01Hinweis />
          </BwaTabelle>
          {offeneZeile && konten && (
            <BwaKonten
              titel={`${offeneZeile.label} · ${bwaZeitraumText(zeitraum)}`}
              zeitraum={zeitraum}
              konten={konten.konten}
              anlagen={konten.anlagen}
              rolle={user.role}
              wirtschaftsjahrBeginn={wirtschaftsjahrBeginn}
            />
          )}
        </>
      ) : (
        <>
          <BwaTabelle
            bericht={bericht}
            zeitraum={zeitraum}
            offen={suche.zeile}
            leer={suche.leer === 1}
            titel="Einnahmen-Ausgaben-BWA"
            aufklappbar={FORM43_ZEILEN}
          >
            <p className="small muted">{BWA_ERKLAERUNG.form43} Eine Zeile öffnet, was darin steht.</p>
          </BwaTabelle>
          {offeneZeile && details && (
            <ZeileDetails
              titel={`${offeneZeile.label} · ${bwaZeitraumText(zeitraum)}`}
              jahr={bwaJahr(zeitraum.von, wirtschaftsjahrBeginn)}
              gruppen={details}
              rolle={user.role}
            >
              {warum && bericht.vergleich && (
                <BwaWarum warum={warum} zeitraum={bwaZeitraumText(zeitraum, true)} vergleich={bwaZeitraumText(bericht.vergleich, true)} rolle={user.role} />
              )}
            </ZeileDetails>
          )}
        </>
      )}
    </>
  );
}

/** Hinweis zur AfA (#1635): Die BWA verteilt sie auf die Monate, gebucht wird sie erst zum Jahresende bzw. beim Abgang */
function AfaHinweis({ rolle }: { rolle: string }) {
  return (
    <div className="banner banner-info" role="note">
      <Icon name="info" />
      <span>
        Abschreibungen anteilig aus dem {siehtSeite(rolle, "/anlagen") ? <Link to="/anlagen">Anlagenverzeichnis</Link> : "Anlagenverzeichnis"}; gebucht wird zum
        Jahresende.
      </span>
    </div>
  );
}

/**
 * Zeitraum und Jahr im Seitenkopf (`Zeitraumwahl`), die Pfeile blättern um den gewählten Zeitraum, auch über den
 * Jahreswechsel; „Von–bis“ hat keine Pfeile, das Jahr ist dann gesperrt. Der Vergleich daneben steht wie sie ohne
 * sichtbaren Feldnamen; seine Werte („Vorjahreszeitraum“, „Kein Vergleich“) sagen, worum es geht; danach die Knöpfe zum Herunterladen
 */
function ZeitraumImKopf({
  jahr,
  art,
  zeitraum,
  vergleich,
  vergleichEntfaellt,
  neu,
  leer,
  beginnMonat,
}: {
  jahr: number;
  art: string;
  zeitraum: Zeitraum;
  vergleich: Vergleich;
  vergleichEntfaellt: boolean;
  neu: (s: Partial<Suche>) => void;
  leer: Suche["leer"];
  beginnMonat: number;
}) {
  const frei = art === "frei";
  const jetzt = { jahr, code: artZuCode(art) };
  const zurueck = frei ? null : zeitraumSchritt(jetzt, -1, beginnMonat);
  const vor = frei ? null : zeitraumSchritt(jetzt, 1, beginnMonat);
  // Wie `neu`: Vergleich und „Leere Zeilen“ bleiben, die aufgeklappte Zeile gehört zum alten Zeitraum
  const ziel = (z: { jahr: number; code: number }) => ({ jahr: z.jahr, zeitraum: codeZuArt(z.code), vergleich, leer });
  return (
    <div className="actions">
      <Zeitraumwahl
        label="Zeitraum wählen"
        zurueck={zurueck ? { label: zurueck.label, link: { to: "/auswertungen/bwa", search: ziel(zurueck.ziel) } } : null}
        vor={vor ? { label: vor.label, link: { to: "/auswertungen/bwa", search: ziel(vor.ziel) } } : null}
      >
        <ZeitraumAuswahl
          label="Zeitraum"
          wert={art}
          optionen={[...zeitraeume(jahr, beginnMonat), { value: "frei", label: "Von–bis" }]}
          onWahl={(wert) =>
            neu(
              wert === "frei"
                ? { zeitraum: "frei", von: zeitraum.von, bis: zeitraum.bis, zeile: undefined }
                : { zeitraum: wert, von: undefined, bis: undefined, zeile: undefined },
            )
          }
        />
        <JahrAuswahl
          jahr={jahr}
          jahre={naheJahre(jahr, laufendesJahr(beginnMonat))}
          beginnMonat={beginnMonat}
          disabled={frei}
          onWahl={(j) => neu({ jahr: j, zeile: undefined })}
        />
      </Zeitraumwahl>
      <Field label="Vergleich" hideLabel className="bwa-vergleich">
        {(control) => (
          <select {...control} value={vergleich} onChange={(e) => neu({ vergleich: e.target.value as Vergleich })}>
            {VERGLEICHE.map(([value, label]) => (
              <option key={value} value={value}>
                {vergleichEntfaellt && value === vergleich ? `${label} entfällt` : label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Export wahl={{ jahr, art, zeitraum, vergleich }} leer={leer === 1} />
    </div>
  );
}

/** Export (#1635): genau die gezeigte Ansicht als CSV oder PDF (A4 quer), ohne Dialog; beide sind Links zum Download */
function Export({ wahl, leer }: { wahl: BwaWahl; leer: boolean }) {
  return (
    <>
      <a className="btn" href={bwaExportAdresse("csv", wahl, leer)} download>
        CSV
      </a>
      <a className="btn" href={bwaExportAdresse("pdf", wahl, leer)} download>
        PDF
      </a>
    </>
  );
}

function FreierZeitraum({ zeitraum, onChange }: { zeitraum: Zeitraum; onChange: (z: Zeitraum) => void }) {
  return (
    <form
      noValidate
      className="card form-row cols-3 align-end"
      aria-label="Freier Zeitraum"
      onSubmit={nachPruefung((e) => {
        e.preventDefault();
        const daten = new FormData(e.currentTarget);
        const von = String(daten.get("von"));
        const bis = String(daten.get("bis"));
        if (von && bis && von <= bis) onChange({ von, bis });
      })}
    >
      <Field label="Von">{(control) => <DatumFeld {...control} name="von" defaultValue={zeitraum.von} required />}</Field>
      <Field label="Bis">{(control) => <DatumFeld {...control} name="bis" defaultValue={zeitraum.bis} required />}</Field>
      <div>
        <button type="submit" className="btn">
          Anzeigen
        </button>
      </div>
    </form>
  );
}

/** Die Monate einer Anlage im Drilldown (#1635), „Feb–Dez 2025“: am Handy umbrechen nur vor dem Jahr, nicht am Strich */
const monateText = (monate: Zeitraum) => bwaZeitraumText(monate, true).replace("–", "–\u2060");

function ZeileDetails({ titel, jahr, gruppen, rolle, children }: { titel: string; jahr: number; gruppen: BwaGruppe[]; rolle: string; children?: ReactNode }) {
  return (
    <section className="card bwa-details" id="details" aria-labelledby="details-titel">
      <h2 id="details-titel">{titel}</h2>
      {children}
      {gruppen.length === 0 && <p className="muted">Keine Beträge im Zeitraum.</p>}
      {gruppen.map((g) => (
        <ScrollTable key={g.euerZeile} className="report-table">
          <caption>
            {g.konto && (
              <>
                <Link to="/konten/$konto" params={{ konto: g.konto }} search={{ jahr }} title="Kontenblatt, nach Buchungsdatum">
                  {g.konto}
                </Link>{" "}
                ·{" "}
              </>
            )}
            {g.label}: <span className="amount">{formatEuro(g.betrag)}</span>
          </caption>
          <thead>
            <tr>
              <th scope="col">Datum</th>
              <th scope="col">Vorgang</th>
              <th scope="col" className="num">
                Betrag
              </th>
            </tr>
          </thead>
          <tbody>
            {g.vorgaenge.map((v, i) => (
              <tr key={`${v.sourceId}-${i}`}>
                <td>{v.monate ? monateText(v.monate) : formatDate(v.datum)}</td>
                <td>
                  <BwaVorgangLink v={v} rolle={rolle} />
                </td>
                <td className="num">{formatEuro(v.betrag)}</td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      ))}
    </section>
  );
}
