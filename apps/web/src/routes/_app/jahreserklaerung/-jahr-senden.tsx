import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import type { ReactNode } from "react";
import { ElsterSubmit } from "../../../components/ElsterSubmit.tsx";
import { VermerkAbschnitt } from "../../../components/jahreserklaerung/AbgabeVermerken.tsx";
import { MeinElsterWerte } from "../../../components/MeinElsterWerte.tsx";
import { elsterNotice, jahresergebnisFakt } from "../../../lib/elster.ts";
import { useAction } from "../../../lib/use-action.ts";
import { getMeinElsterWerte, submitAnnualReturn } from "../../../server/functions/annual.ts";
import type { Data } from "../../../components/jahreserklaerung/typen.ts";
import { useElsterAuftrag } from "../../../lib/use-elster-auftrag.ts";

export type Form = "ust" | "euer";

export const FORM_LABEL = {
  ust: "Umsatzsteuererklärung",
  euer: "Anlage EÜR",
  // Nur noch für den Verlauf: Übermittlungen der Einkommensteuer aus früheren Versionen bleiben lesbar (#2739)
  est: "Einkommensteuererklärung",
  kst: "Körperschaftsteuererklärung",
  gewst: "Gewerbesteuererklärung",
} as const;

export function SubmitPanel({
  form,
  data,
  sperrgrund,
  sent,
  submitted,
}: {
  form: Form;
  data: Data;
  /** Was die Abgabe sperrt, mit Link zu den Warnungen; null, wenn nichts sperrt */
  sperrgrund: ReactNode;
  sent: boolean;
  submitted: Data["ust"]["submitted"];
}) {
  const router = useRouter();
  const submit = useServerFn(submitAnnualReturn);
  const abwarten = useElsterAuftrag();
  const loadWerte = useServerFn(getMeinElsterWerte);
  const { busy, notice, setNotice, run } = useAction();
  const blocked = Boolean(sperrgrund);
  const berechnet = form === "ust" ? data.ust.abschluss : data.euer.gewinn;
  // Die Zahl der Tabelle: mit Vermerk der erklärte Betrag (der Dialog fehlt dann ohnehin)
  const ergebnis = jahresergebnisFakt(form, form === "ust" ? data.ust.anzeige.abschluss : data.euer.gewinn);
  // Die Anlage EÜR einer GbR gehört zu ihrer Feststellungserklärung; Haben sendet sie nicht und füllt sie nicht vor (#639)
  const uebertragbar = form !== "euer" || data.rechtsform !== "gbr";

  // Ohne eigene Hersteller-ID ist Mein ELSTER der Weg, der geht: er steht zuerst, Vermerk und Senden über ERiC darunter (#2114)
  const ohneSenden = !data.herstellerIdConfigured;
  const berichtigung = form === "euer" && sent && data.euer.iabBerichtigung;
  const senden = uebertragbar && !submitted && (
    <ElsterSubmit
      setup={data}
      title={berichtigung ? "Anlage EÜR berichtigen" : `${FORM_LABEL[form]} übermitteln`}
      className="card"
      ready={!blocked}
      busy={busy}
      notice={notice}
      lockedHint={sent && !berichtigung ? "Schon übermittelt. Eine Berichtigung geht über das ELSTER-Portal." : undefined}
      confirmTitle={berichtigung ? `Berichtigte Anlage EÜR ${data.year} verbindlich senden?` : `${FORM_LABEL[form]} ${data.year} verbindlich senden?`}
      confirmFacts={[{ label: form === "euer" ? "Meldung" : "Steuerart", value: FORM_LABEL[form] }, { label: "Zeitraum", value: String(data.year) }, ergebnis]}
      confirmText={`Die ${FORM_LABEL[form]} ${data.year} geht verbindlich an das Finanzamt.`}
      footer="Erst mit „Nur prüfen“ oder einer Testübermittlung prüft ERiC die Daten gegen die Vorgaben des Jahres. Die PIN wird nicht gespeichert."
      onSubmit={(kind, pin) =>
        run(async () => {
          const result = await abwarten(submit({ data: { form, year: data.year, kind, pin, berichtigung } }));
          setNotice(elsterNotice(kind, result, "Übermittelt."));
          await router.invalidate();
        })
      }
    />
  );
  const meinElster = uebertragbar && ohneSenden && !sent && !submitted && (
    <MeinElsterWerte load={() => loadWerte({ data: { form, year: data.year } })} label={`${FORM_LABEL[form]} ${data.year}`} sperrgrund={sperrgrund} />
  );

  return (
    <div className="stack sticky-panel">
      {!ohneSenden && senden}
      {meinElster}
      <VermerkAbschnitt art={form} year={data.year} today={data.today} berechnet={berechnet} vermerkt={submitted} />
      {ohneSenden && senden}
    </div>
  );
}
