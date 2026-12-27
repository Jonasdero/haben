import { addDays } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { formatDate } from "../lib/format.ts";
import { useAction } from "../lib/use-action.ts";
import type { HinterlegungStand } from "../server/modules/jahreserklaerung/index.ts";
import { Icon } from "./Icon.tsx";
import { Field } from "./Field.tsx";
import { EinklappAbschnitt } from "./firma/EinklappAbschnitt.tsx";
import { AbschlussVermerk } from "./abschluss/AbschlussVermerk.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import { nachPruefung } from "../lib/felder-pruefen.ts";

/** Eine Angabe unter der Bilanz: „Keine“ vorgewählt, sonst Freitext, den Haben unverändert unter die Bilanz setzt */
function Angabe({ name, legend, hint }: { name: string; legend: string; hint: string }) {
  const id = useId();
  const [vorhanden, setVorhanden] = useState(false);
  return (
    <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0, gap: 8 }} aria-describedby={`${id}-hint`}>
      <legend style={{ padding: 0, marginBottom: 4, fontWeight: 600 }}>{legend}</legend>
      <span id={`${id}-hint`} className="field-hint">
        {hint}
      </span>
      <label className="checkbox">
        <input type="radio" name={`${name}-art`} checked={!vorhanden} onChange={() => setVorhanden(false)} />
        Keine
      </label>
      <label className="checkbox">
        <input type="radio" name={`${name}-art`} checked={vorhanden} onChange={() => setVorhanden(true)} />
        Ja, folgende
      </label>
      {vorhanden && (
        <Field label="Angaben, wie sie unter der Bilanz stehen sollen">
          {(control) => <textarea {...control} name={name} required maxLength={2000} rows={3} />}
        </Field>
      )}
    </fieldset>
  );
}

/**
 * Bilanz zur Hinterlegung beim Unternehmensregister (§ 326 Abs. 2 HGB) auf der Abschluss-Seite. Das Formular lädt das PDF
 * direkt von /api/hinterlegung/<jahr>; die zusätzlichen Bilanzangaben werden nicht gespeichert. Frist und Formular stehen offen, was hinterlegt wird und was
 * es kostet, steht zugeklappt (#2115). Nach dem Abschluss hält „Hinterlegung vermerken“ den Tag fest (#2174); danach steht
 * er statt der Frist oben. Die Überschrift trägt eine feste ID: Der Ablauf oben verlinkt sie.
 */
export function Hinterlegung({ year, stichtag, stand, closed }: { year: number; stichtag: string; stand: HinterlegungStand; closed: boolean }) {
  const [erklaerung, setErklaerung] = useState(false);
  const blocked = stand.maengel.length > 0;
  return (
    <section className="card" aria-labelledby="hinterlegung-heading">
      <h2 id="hinterlegung-heading" style={{ margin: 0 }}>
        Hinterlegung beim Unternehmensregister {year}
      </h2>
      <p style={{ margin: 0, maxWidth: 760 }}>
        <FristSatz stand={stand} />
      </p>
      {!closed && (
        <div className="banner banner-info" role="note">
          <Icon name="info" />
          <span>
            Das Jahr {year} ist noch nicht abgeschlossen. Hinterlege erst, wenn die Steuerberatung den Abschluss freigegeben, die Gesellschafterversammlung ihn
            festgestellt hat und das Jahr abgeschlossen ist; jede spätere Buchung ins Jahr ändert die Bilanz.
          </span>
        </div>
      )}
      <div className="stack">
        <EinklappAbschnitt id="hinterlegung-erklaerung" titel="Was hinterlegt wird und was es kostet" offen={erklaerung} onOffen={setErklaerung}>
          <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
            Als Kleinstkapitalgesellschaft hinterlegt die Gesellschaft nur die Bilanz, statt den Jahresabschluss offenzulegen (§ 326 Abs. 2 HGB). Haben erstellt
            sie als PDF mit Firma, Sitz und Registernummer, den Vorjahreszahlen, den Vermerken zu Restlaufzeiten und Gesellschaftern und den Angaben unter der
            Bilanz, die den Anhang ersetzen. Das PDF lädst du auf der Publikations-Plattform (publikations-plattform.de) als Hinterlegungsauftrag an das
            Unternehmensregister hoch und teilst dort mit, dass die Gesellschaft eine Kleinstkapitalgesellschaft ist (§ 326 Abs. 2 Satz 2 HGB). Das Register
            berechnet eine Gebühr und für ein PDF ein Entgelt für die Umwandlung.
          </p>
          <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
            Das Entgelt für die Umwandlung beträgt 1,75 Cent je sichtbarem Zeichen zuzüglich Umsatzsteuer. Ohne dieses Entgelt nimmt das Register nur XML oder
            XBRL nach den Vorgaben des Bundesanzeiger Verlags und die Eingabe im Webformular der Plattform an; wer es sparen will, tippt die Bilanz dort ab. XML
            oder XBRL erzeugt Haben nicht, weil der Verlag Schema und Vorgaben nur nach einer Freischaltung und ohne Recht zur Weitergabe herausgibt.
          </p>
        </EinklappAbschnitt>
      </div>
      {!stand.vorjahr && (
        <p className="small" style={{ margin: 0, maxWidth: 760 }}>
          Ohne Vorjahresspalte: Zum 1.1.{year} gibt es in Haben keine Salden. Im ersten Geschäftsjahr ist das richtig; sonst gehören die Vorjahreszahlen dazu (§
          265 Abs. 2 HGB), dann übernimm die Bestände mit einer Eröffnungsbuchung.
        </p>
      )}
      {blocked && <Maengel maengel={stand.maengel} />}
      <form
        noValidate
        onSubmit={nachPruefung()}
        method="get"
        action={`/api/hinterlegung/${year}`}
        className="stack"
        style={{ gap: 16, maxWidth: 760, marginTop: 4 }}
        aria-label="Bilanz zur Hinterlegung"
      >
        <Field
          label="Tag der Feststellung"
          hint={
            stand.festgestelltAm
              ? "Aus dem unterschrieben abgelegten Gesellschafterprotokoll übernommen; der Tag steht unter der Bilanz (§ 328 Abs. 1a HGB)."
              : "An dem die Gesellschafter den Abschluss festgestellt haben (§ 46 Nr. 1 GmbHG); er steht unter der Bilanz (§ 328 Abs. 1a HGB)."
          }
        >
          {(control) => (
            <DatumFeld
              {...control}
              key={stand.festgestelltAm ?? "eingabe"}
              name="festgestelltAm"
              required
              // Festgestellt wird nach dem Bilanzstichtag, dem Ende des Wirtschaftsjahres (#2880)
              min={addDays(stichtag, 1)}
              defaultValue={stand.festgestelltAm ?? ""}
              readOnly={Boolean(stand.festgestelltAm)}
              style={{ maxWidth: 260 }}
            />
          )}
        </Field>
        <Angabe
          name="haftungsverhaeltnisse"
          legend="Haftungsverhältnisse (§ 268 Abs. 7, § 251 HGB)"
          hint="Bürgschaften, Gewährleistungen und Sicherheiten für fremde Verbindlichkeiten, die nicht in der Bilanz stehen."
        />
        <Angabe
          name="organkredite"
          legend="Vorschüsse und Kredite an Geschäftsführer (§ 285 Nr. 9 Buchst. c HGB)"
          hint="Mit Zinssatz, wesentlichen Bedingungen und im Jahr zurückgezahlten Beträgen, ebenso Haftungsverhältnisse zugunsten der Geschäftsführer."
        />
        <div>
          <button type="submit" className="btn btn-primary" disabled={blocked}>
            Bilanz als PDF herunterladen
          </button>
        </div>
      </form>
      {(closed || stand.hinterlegt) && <Hinterlegt year={year} stichtag={stichtag} hinterlegt={stand.hinterlegt} />}
    </section>
  );
}

/** Hinterlegt am …, sonst die Frist; abgelaufen fett mit dem Ordnungsgeld */
function FristSatz({ stand }: { stand: HinterlegungStand }) {
  // Nach der Frist hinterlegt ist sie versäumt, nicht erledigt (§ 335 HGB)
  if (stand.hinterlegt && stand.hinterlegt.datum > stand.frist)
    return (
      <>
        Hinterlegt am {formatDate(stand.hinterlegt.datum)}, nach der Frist bis {formatDate(stand.frist)}.
      </>
    );
  if (stand.hinterlegt)
    return (
      <>
        Hinterlegt am {formatDate(stand.hinterlegt.datum)}; die Frist bis {formatDate(stand.frist)} ist damit erledigt.
      </>
    );
  if (stand.fristAbgelaufen)
    return <strong>Die Frist ist am {formatDate(stand.frist)} abgelaufen; hinterlege so bald wie möglich, sonst droht ein Ordnungsgeld (§ 335 HGB).</strong>;
  return <>Frist: bis {formatDate(stand.frist)}, ein Jahr nach dem Bilanzstichtag (§ 325 Abs. 1a HGB).</>;
}

/** Was dem PDF entgegensteht, mit dem Weg dorthin, wo es sich beheben lässt */
function Maengel({ maengel }: { maengel: string[] }) {
  return (
    <div className="banner" role="note">
      <span>
        Noch nicht möglich: {maengel.join(" ")}
        {maengel.some((m) => m.includes("Firmendaten")) && (
          <>
            {" "}
            Sitz, Registergericht und Registernummer trägst du unter{" "}
            <Link to="/einstellungen" search={{ bereich: "firma" }} hash="company-register">
              Einstellungen › Firmendaten
            </Link>{" "}
            ein.
          </>
        )}
        {maengel.some((m) => m.includes("Restlaufzeiten")) && " Die Restlaufzeiten bestätigst du oben unter „Restlaufzeiten“."}
      </span>
    </div>
  );
}

/** Vermerk „Hinterlegt“ unter dem Formular (#2174): nach dem Abschluss vermerken, danach Tag und Zurücknehmen */
function Hinterlegt({ year, stichtag, hinterlegt }: { year: number; stichtag: string; hinterlegt: HinterlegungStand["hinterlegt"] }) {
  const aktion = useAction();
  return (
    <section className="stack" style={{ gap: 8, maxWidth: 760 }} aria-labelledby="hinterlegt-heading">
      <h3 id="hinterlegt-heading" style={{ margin: 0 }}>
        Hinterlegt
      </h3>
      {!hinterlegt && (
        <p className="small muted" style={{ margin: 0 }}>
          Hast du die Bilanz hochgeladen oder hat die Steuerberatung sie hinterlegt, hältst du hier den Tag fest. Der Schritt „Hinterlegen“ ist damit erledigt.
        </p>
      )}
      <AbschlussVermerk art="hinterlegung" year={year} stichtag={stichtag} vermerk={hinterlegt} aktion={aktion} />
    </section>
  );
}
