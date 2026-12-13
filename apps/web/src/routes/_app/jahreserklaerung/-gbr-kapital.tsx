import { formatDecimal, formatEuro, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Accordion } from "../../../components/Accordion.tsx";
import { Field } from "../../../components/Field.tsx";
import { EinklappAbschnitt } from "../../../components/firma/EinklappAbschnitt.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { ScrollTable } from "../../../components/ScrollTable.tsx";
import type { Data } from "../../../components/jahreserklaerung/typen.ts";
import { useAction } from "../../../lib/use-action.ts";
import { saveGbrCapitalOpeningsFn } from "../../../server/functions/gbr.ts";

type Kapital = NonNullable<Data["gbrKapital"]>;

/** Hinweis, wenn in einem gerechneten Jahr der Gewinnanteil fehlt, weil es keinen Verteilungsschlüssel gab */
export function ohneSchluesselHinweis(jahre: readonly number[]): string | null {
  if (jahre.length === 0) return null;
  const liste = jahre.join(", ");
  return `Ohne Verteilungsschlüssel fehlt der Gewinnanteil im Kapitalkonto (${liste}). Trag den Schlüssel unter Feststellung im jeweiligen Jahr ein.`;
}

/** Hinweis auf Einlagen und Entnahmen ohne Gesellschafter: Sie fehlen im Kapitalkonto und in jedem Vortrag */
export function ohneZuordnungHinweis(jahre: Kapital["ohneZuordnung"]): string | null {
  if (jahre.length === 0) return null;
  const liste = jahre
    .map((j) => {
      const storno = j.stornoAus.length > 0 ? `, Storno einer Buchung aus ${j.stornoAus.join(", ")}, dort zuordnen` : "";
      return `${j.year}: Einlagen ${formatEuro(j.einlagen)}, Entnahmen ${formatEuro(j.entnahmen)}${storno}`;
    })
    .join("; ");
  return `Einlagen und Entnahmen ohne Gesellschafter fehlen in den Kapitalkonten (${liste}). Ordne sie im jeweiligen Jahr unter „Einlagen und Entnahmen zuordnen“ einem Gesellschafter zu.`;
}

/** Kapital- und Privatkonten je Gesellschafter (#2540): Anfangsstand, Gewinnanteil, Einlagen, Entnahmen, Endstand */
export function GbrKapitalSection({ kapital }: { kapital: Kapital }) {
  const hinweis = ohneSchluesselHinweis(kapital.ohneSchluessel);
  const ohneZuordnung = ohneZuordnungHinweis(kapital.ohneZuordnung);
  return (
    <section className="card jump-target" id="kapitalkonten" aria-labelledby="kapitalkonten-heading">
      <h2 id="kapitalkonten-heading" style={{ margin: 0 }}>
        Kapital- und Privatkonten {kapital.year}
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        Einlagen und Entnahmen bucht Haben auf die Privatkonten und hält dabei den Gesellschafter fest. Das Kapitalkonto rechnet daraus mit dem Gewinnanteil
        weiter; der Endstand ist der Anfangsstand des nächsten Jahres.
      </p>
      {hinweis && (
        <p className="small muted" style={{ margin: 0 }}>
          {hinweis}
        </p>
      )}
      {ohneZuordnung && (
        <div className="banner banner-warn" role="status">
          {ohneZuordnung}
        </div>
      )}
      {kapital.konten.length > 0 ? (
        <Konten konten={kapital.konten} />
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          Noch keine Gesellschafter. Erfasse sie unter <a href="#feststellung">Feststellung</a>.
        </p>
      )}
      {kapital.konten.length > 0 && (
        <Accordion inKarte>
          <AnfangsstandForm key={kapital.year} kapital={kapital} />
        </Accordion>
      )}
    </section>
  );
}

function Konten({ konten }: { konten: Kapital["konten"] }) {
  return (
    <ScrollTable className="report-table">
      <thead>
        <tr>
          <th scope="col">Nr.</th>
          <th scope="col">Gesellschafter</th>
          <th scope="col" className="num">
            Anfangsstand
          </th>
          <th scope="col" className="num">
            Gewinnanteil
          </th>
          <th scope="col" className="num">
            Einlagen
          </th>
          <th scope="col" className="num">
            Entnahmen
          </th>
          <th scope="col" className="num">
            Endstand
          </th>
        </tr>
      </thead>
      <tbody>
        {konten.map((k) => (
          <tr key={k.number}>
            <td>{k.number}</td>
            <th scope="row">{k.name}</th>
            <td className="num">{formatEuro(k.anfang)}</td>
            <td className="num">{formatEuro(k.gewinnanteil)}</td>
            <td className="num">{formatEuro(k.einlagen)}</td>
            <td className="num">{formatEuro(k.entnahmen)}</td>
            <td className="num">
              <strong>{formatEuro(k.ende)}</strong>
            </td>
          </tr>
        ))}
      </tbody>
    </ScrollTable>
  );
}

/** Anfangsstand am 1. Januar je Gesellschafter; leer = aus dem Vorjahr gerechnet */
function AnfangsstandForm({ kapital }: { kapital: Kapital }) {
  const router = useRouter();
  const save = useServerFn(saveGbrCapitalOpeningsFn);
  const { run, notice, busy, setNotice } = useAction();
  const [fehler, setFehler] = useState<Record<number, string>>({});
  const [offen, setOffen] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const neueFehler: Record<number, string> = {};
    const openings = kapital.konten.map((k) => {
      const text = String(values.get(`anfang-${k.number}`) ?? "").trim();
      const amount = text === "" ? null : parseEuro(text);
      if (text !== "" && amount === null) neueFehler[k.number] = "Betrag in Euro, etwa 1.500,00 oder -200,00.";
      return { partnerNumber: k.number, amount };
    });
    setFehler(neueFehler);
    if (Object.keys(neueFehler).length > 0) return;
    void run(async () => {
      await save({ data: { year: kapital.year, openings } });
      await router.invalidate({ sync: true });
      setNotice({ tone: "ok", text: "Anfangsstand gespeichert." });
    });
  }
  return (
    <EinklappAbschnitt
      id="gbr-anfangsstand"
      titel={`Anfangsstand am 1. Januar ${kapital.year}`}
      kurz={kapital.konten.some((k) => k.anfangGespeichert) ? "eingetragen" : "nicht eingetragen"}
      offen={offen}
      onOffen={setOffen}
    >
      <form className="stack" aria-label="Anfangsstand speichern" onSubmit={submit} noValidate>
        <p className="small muted" style={{ margin: 0 }}>
          Etwa beim Umstieg auf Haben: der Stand laut letzter Feststellung oder Kapitalkontenentwicklung. Leer rechnet Haben vom Vorjahr weiter.
        </p>
        <div className="form-grid">
          {kapital.konten.map((k) => (
            <Field key={k.number} label={`${k.number} · ${k.name}`} error={fehler[k.number]}>
              {(control) => (
                <input {...control} name={`anfang-${k.number}`} inputMode="decimal" defaultValue={k.anfangGespeichert ? formatDecimal(k.anfang) : ""} />
              )}
            </Field>
          ))}
        </div>
        <button type="submit" className="btn" disabled={busy}>
          Anfangsstand speichern
        </button>
        <NoticeBanner notice={notice} />
      </form>
    </EinklappAbschnitt>
  );
}
