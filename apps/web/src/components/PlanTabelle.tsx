import {
  einzelnUebernommen,
  formatEuro,
  MONTHS,
  planAnsicht,
  planBestandteile,
  planKostenartText,
  planZeileSchluessel,
  type BwaForm,
  type Cents,
  type PlanAnsichtZeile,
  type PlanHerkunft,
  type PlanZeile,
} from "@haben/core";
import { Link } from "@tanstack/react-router";
import { euroAxis } from "../lib/chart.ts";
import { postenName } from "../lib/plan-posten.ts";
import { PlanPostenKnopf } from "./PlanPostenKnopf.tsx";
import { ScrollBox } from "./ScrollTable.tsx";

/*
 * Plan in den Zeilen der BWA (#1611): Jahr, Herkunft und je Monat ein Betrag. Eine Zeile öffnet darunter, woraus sie besteht.
 * Die geöffnete Zeile nennt auch die Monate auf den Cent; am Handy fehlen dafür die Monatsspalten (plan.css).
 * Jede Tabelle steht in einer ScrollBox: Allein wäre sie am Handy und Tablet ein Block, dessen Zeilen nur so breit wie ihr Inhalt sind.
 */

export const HERKUNFT_TEXT: Record<PlanHerkunft, string> = {
  vorjahr: "Bisherige Buchungen",
  dauerbeleg: "Dauerbelege",
  wiederkehrend: "Wiederkehrende Rechnungen",
  afa: "Anlagenverzeichnis",
  darlehen: "Darlehen",
  hand: "Von Hand",
};

/** Ganze Euro für die Monatsspalten: Zwölf Beträge mit Cent passen nicht nebeneinander, und geplant ist ohnehin geschätzt */
const ganzeEuro = (cents: Cents) => euroAxis.format(Math.round(cents / 100) + 0);

const monatName = (monat: string) => MONTHS[Number(monat.slice(5, 7)) - 1]!;

interface PlanTabelleProps {
  form: BwaForm;
  zeilen: readonly PlanZeile[];
  monate: readonly string[];
  /** „Vorschlag 2027“ oder „Plan 2027“ */
  titel: string;
  /** Woraus ein gespeicherter Plan entstanden ist */
  herkunft?: string;
  /** Bezeichnung des Jahres, etwa „2027“ oder „2026/27“ */
  jahr: string;
  offen: string | undefined;
  /** Nimmt einzeln Übernommenes wieder heraus; fehlt, wo man nur liest */
  onAusnehmen: ((zeile: PlanZeile, knopf: HTMLElement) => void) | undefined;
  busy: boolean;
}

export function PlanTabelle({ form, zeilen, monate, titel, herkunft, jahr, offen, onAusnehmen, busy }: PlanTabelleProps) {
  const ansicht = planAnsicht(form, zeilen, monate);
  const offeneZeile = ansicht.find((z) => z.key === offen);
  return (
    <>
      <section className="card" aria-labelledby="plan-titel">
        <h2 id="plan-titel" tabIndex={-1}>
          {titel}
        </h2>
        <p className="small muted">
          {herkunft && (
            <>
              {herkunft}
              <br />
            </>
          )}
          Beträge ohne Umsatzsteuer<span className="plan-monat">, Monate in ganzen Euro</span>. Ein Klick auf eine Position zeigt, woraus sie besteht, und die
          Monate auf den Cent.
        </p>
        <ScrollBox label={`${titel} je Monat`}>
          <table className="report-table euer-table plan-tabelle">
            <caption className="visually-hidden">{titel}</caption>
            <thead>
              <tr>
                <th scope="col">Position</th>
                <th scope="col" className="num">
                  Jahr
                </th>
                {monate.map((monat) => (
                  <th scope="col" className="num plan-monat" key={monat}>
                    <span aria-hidden="true">{monatName(monat).slice(0, 3)}</span>
                    <span className="visually-hidden">{monatName(monat)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ansicht.map((z) => (
                <tr
                  key={z.key}
                  className={z.art === "summe" ? "euer-total" : z.art === "ergebnis" ? "euer-result" : undefined}
                  aria-current={z.key === offen || undefined}
                >
                  <th scope="row" className={z.art === "zeile" ? "euer-label" : undefined}>
                    <Link
                      from="/auswertungen/planung"
                      search={(s) => ({ ...s, zeile: z.key === offen ? undefined : z.key })}
                      hash={z.key === offen ? undefined : "details"}
                      // Schließen hat kein Ziel: Die Seite bleibt, wo sie ist
                      resetScroll={z.key !== offen}
                      aria-expanded={z.key === offen}
                    >
                      {z.label}
                    </Link>
                    {z.herkuenfte.length > 0 && <div className="small muted">{z.herkuenfte.map((h) => HERKUNFT_TEXT[h]).join(", ")}</div>}
                  </th>
                  <td className="num">{formatEuro(z.jahr)}</td>
                  {z.monate.map((betrag, i) => (
                    <td className="num plan-monat" key={monate[i]}>
                      {ganzeEuro(betrag)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollBox>
      </section>
      {offeneZeile && (
        <section className="card" id="details" aria-labelledby="details-titel">
          <h2 id="details-titel" tabIndex={-1}>
            {offeneZeile.label} · {jahr}
          </h2>
          {offeneZeile.art === "zeile" && <Bestandteile form={form} zeilen={zeilen} zeile={offeneZeile} onAusnehmen={onAusnehmen} busy={busy} />}
          <ScrollBox label="Je Monat">
            <table className="report-table plan-je-monat">
              <caption>Je Monat</caption>
              <tbody>
                {offeneZeile.monate.map((betrag, i) => (
                  <tr key={monate[i]}>
                    <th scope="row">{monatName(monate[i]!)}</th>
                    <td className="num">{formatEuro(betrag)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollBox>
        </section>
      )}
    </>
  );
}

type BestandteileProps = Pick<PlanTabelleProps, "form" | "zeilen" | "onAusnehmen" | "busy"> & { zeile: PlanAnsichtZeile };

function Bestandteile({ form, zeilen, zeile: { key, label }, onAusnehmen, busy }: BestandteileProps) {
  const bestandteile = planBestandteile(form, zeilen, key);
  const mehrereKostenarten = new Set(bestandteile.map((b) => b.zeile.kostenart)).size > 1;
  const mitAktion = onAusnehmen !== undefined && bestandteile.some((b) => einzelnUebernommen(b.zeile));
  return (
    <ScrollBox label={`Woraus ${label} besteht`}>
      <table className="report-table">
        <caption className="visually-hidden">Woraus {label} besteht</caption>
        <thead>
          <tr>
            <th scope="col">Bezeichnung</th>
            <th scope="col" className="num">
              Jahr
            </th>
            {mitAktion && (
              <th scope="col">
                <span className="visually-hidden">Aktion</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {bestandteile.map(({ zeile, jahr: betrag }) => {
            const { bezeichnung } = zeile;
            const kostenart = planKostenartText(zeile.kostenart);
            return (
              <tr key={planZeileSchluessel(zeile)}>
                <th scope="row">
                  {postenName(zeile)}
                  <div className="small muted">
                    {HERKUNFT_TEXT[zeile.herkunft]}
                    {bezeichnung && mehrereKostenarten && ` · ${kostenart}`}
                  </div>
                </th>
                <td className="num">{formatEuro(betrag)}</td>
                {mitAktion && (
                  <td className="num">
                    {einzelnUebernommen(zeile) && (
                      <PlanPostenKnopf
                        name={`${postenName(zeile)}${bezeichnung && mehrereKostenarten ? `, ${kostenart},` : ""} nicht einplanen`}
                        text="Nicht einplanen"
                        busy={busy}
                        onClick={(knopf) => onAusnehmen(zeile, knopf)}
                      />
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </ScrollBox>
  );
}
