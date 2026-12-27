import { formatEuro, planAusgenommen, planZeileSchluessel, type BwaForm, type PlanZeile } from "@haben/core";
import { postenName } from "../lib/plan-posten.ts";
import { PlanPostenKnopf } from "./PlanPostenKnopf.tsx";
import { ScrollBox } from "./ScrollTable.tsx";

/*
 * Was die Vorbelegung gefunden, aber nicht eingeplant hat (#1611), mit dem Grund. `onUebernehmen` fehlt, wo man nur liest.
 */
export function PlanAusgenommen({
  form,
  zeilen,
  busy,
  onUebernehmen,
}: {
  form: BwaForm;
  zeilen: readonly PlanZeile[];
  busy: boolean;
  onUebernehmen: ((zeile: PlanZeile, knopf: HTMLElement) => void) | undefined;
}) {
  const posten = planAusgenommen(form, zeilen);
  if (posten.length === 0) return null;
  return (
    <section className="card" aria-labelledby="plan-ausgenommen-titel">
      <h2 id="plan-ausgenommen-titel">Nicht eingeplant</h2>
      <p className="small muted">
        Einmaliges und Beendetes aus deinen Buchungen{" "}
        {onUebernehmen
          ? "und was du ausgenommen hast. Kommt etwas davon wieder, etwa eine jährliche Versicherung, übernimm es."
          : "und von Hand Ausgenommenes."}
      </p>
      <ScrollBox label="Nicht eingeplant">
        <table className="report-table">
          <caption className="visually-hidden">Nicht eingeplant</caption>
          <thead>
            <tr>
              <th scope="col">Posten</th>
              <th scope="col" className="num">
                Jahr
              </th>
              {onUebernehmen && (
                <th scope="col">
                  <span className="visually-hidden">Aktion</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {posten.map(({ zeile, jahr, label }) => (
              <tr key={planZeileSchluessel(zeile)}>
                <th scope="row">
                  {postenName(zeile)}
                  <div className="small muted">
                    {postenName(zeile) !== label && `${label} · `}
                    {zeile.ausgenommen}
                  </div>
                </th>
                <td className="num">{formatEuro(jahr)}</td>
                {onUebernehmen && (
                  <td className="num">
                    <PlanPostenKnopf name={`${postenName(zeile)} übernehmen`} text="Übernehmen" busy={busy} onClick={(knopf) => onUebernehmen(zeile, knopf)} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollBox>
    </section>
  );
}
