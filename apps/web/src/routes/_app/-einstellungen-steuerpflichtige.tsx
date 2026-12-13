import { isEinzelunternehmen } from "@haben/core";
import { useRouter, getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import type { FormEvent } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import type { TaxpayerPerson } from "../../server/db/schema.ts";
import { saveTaxpayerData } from "../../server/functions/company.ts";
import { Field } from "../../components/Field.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";

const route = getRouteApi("/_app/einstellungen");

function PersonFields({ person }: { person: TaxpayerPerson | undefined }) {
  const id = (name: string) => `a-${name}`;
  return (
    <>
      <div className="form-row cols-2">
        <Field label="Anrede">
          {(control) => (
            <select {...control} name={id("anrede")} defaultValue={person?.anrede ?? "Herrn"}>
              <option value="Herrn">Herr</option>
              <option value="Frau">Frau</option>
            </select>
          )}
        </Field>
        <Field label="Steuer-ID">
          {(control) => (
            <input
              {...control}
              name={id("idnr")}
              inputMode="numeric"
              defaultValue={person?.idnr ?? ""}
              placeholder="11 Ziffern"
              autoComplete="off"
              className="mono"
            />
          )}
        </Field>
      </div>
      <div className="form-row cols-2">
        <Field label="Vorname">{(control) => <input {...control} name={id("vorname")} defaultValue={person?.vorname ?? ""} />}</Field>
        <Field label="Nachname">{(control) => <input {...control} name={id("name")} defaultValue={person?.name ?? ""} />}</Field>
      </div>
      <div className="form-row cols-2">
        <Field label="Geburtsdatum">{(control) => <DatumFeld {...control} name={id("geburtsdatum")} defaultValue={person?.geburtsdatum ?? ""} />}</Field>
      </div>
    </>
  );
}

/**
 * Persönliche Angaben für ELSTER: Nachrichten, Postfach, Bankverbindung ändern. Im Einzelunternehmen nennt der Name die
 * Anlage S bzw. G in Mein ELSTER, und der Haken zu den Vorauszahlungen steuert den Fristenkalender.
 */
export function TaxpayerForm() {
  const { company } = route.useLoaderData();
  const taxpayer = company.taxpayer;
  const istPerson = isEinzelunternehmen(company.rechtsform);
  const router = useRouter();
  const save = useServerFn(saveTaxpayerData);
  const { busy, notice, run } = useAction();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const a =
      !text("a-idnr") && !text("a-vorname") && !text("a-name")
        ? undefined
        : {
            anrede: text("a-anrede") === "Frau" ? ("Frau" as const) : ("Herrn" as const),
            idnr: text("a-idnr"),
            vorname: text("a-vorname"),
            name: text("a-name"),
            geburtsdatum: text("a-geburtsdatum"),
          };
    void run(async () => {
      await save({
        data: istPerson
          ? // Nur true ablegen: false wirkt in fristen.ts wie ein fehlendes Feld, ein false hätte dort keine Bedeutung
            { a, keineVorauszahlungen: form.get("keineVorauszahlungen") === "on" ? true : undefined }
          : { ...taxpayer, a },
      });
      await router.invalidate();
    }, "Persönliche Angaben gespeichert.");
  }

  return (
    <form noValidate className="card form-card" onSubmit={nachPruefung(onSubmit)} aria-labelledby="taxpayer-heading">
      <div className="form-card-head">
        <h2 id="taxpayer-heading">Persönliche Angaben</h2>
        <p className="small muted">
          {istPerson
            ? "Für Nachrichten an das Finanzamt, das Postfach und die Änderung der Bankverbindung über ELSTER. Am Namen erkennt die Erweiterung deine Anlage in Mein ELSTER."
            : "Für Nachrichten an das Finanzamt, das Postfach und die Änderung der Bankverbindung über ELSTER."}
        </p>
      </div>
      <section className="form-section" aria-labelledby="taxpayer-a">
        <h3 id="taxpayer-a">{company.rechtsform === "gbr" ? "Ansprechperson" : "Steuerpflichtige Person"}</h3>
        <PersonFields person={taxpayer.a} />
      </section>
      {istPerson && taxpayer.a && (
        <div className="form-section checkbox-hinted">
          <label className="checkbox">
            <input
              type="checkbox"
              name="keineVorauszahlungen"
              defaultChecked={taxpayer.keineVorauszahlungen ?? false}
              aria-describedby="keine-vorauszahlungen-hint"
            />
            <span>Keine Einkommensteuer-Vorauszahlungen festgesetzt</span>
          </label>
          <span id="keine-vorauszahlungen-hint" className="field-hint">
            Ohne Haken steht je Quartal ein Hinweis im Fristenkalender. Das ist nur eine Erinnerung: Ob und wie viel zu zahlen ist, steht im
            Vorauszahlungsbescheid.
          </span>
        </div>
      )}
      <NoticeBanner notice={notice} />
      <div className="actions form-footer">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}
