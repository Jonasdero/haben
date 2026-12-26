import {
  PLANPOSTEN_BETRAG_MAX,
  PLANPOSTEN_DATUM_MAX,
  PLANPOSTEN_DATUM_MIN,
  PLANPOSTEN_RHYTHMEN,
  PLANPOSTEN_TEXT_MAX,
  SICHERHEITEN,
  amountError,
  formatDecimal,
  formatEuro,
  parseEuro,
  planpostenRhythmusText,
  wirkung,
  type PlanpostenRhythmus,
  type Sicherheit,
} from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { formatDate } from "../lib/format.ts";
import { useAction } from "../lib/use-action.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { datumFehler, useSubmitCheck } from "../lib/use-submit-check.ts";
import { deletePlanpostenFn, savePlanpostenFn } from "../server/functions/liquiditaet.ts";
import type { PlanpostenStand } from "../server/modules/liquiditaet/index.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { DatumFeld } from "./DatumFeld.tsx";
import { Field } from "./Field.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Optionsfelder } from "./Optionsfelder.tsx";
import { Select } from "./Select.tsx";

/* Dialog zum Anlegen, Ändern und Löschen eines Planpostens (#2760) */

const EINMALIG = "einmalig";
const RHYTHMEN = [null, ...PLANPOSTEN_RHYTHMEN].map((r) => ({ value: r ?? EINMALIG, label: planpostenRhythmusText(r) }));
const SICHERHEIT_ERKLAERUNG: Record<Sicherheit, string> = {
  fest: "Betrag und Termin stehen",
  erwartet: "Der Betrag steht, ob und wann er fließt, ist offen",
  geschaetzt: "Der Betrag ist deine Schätzung",
};
const SICHERHEIT_WAHL = (Object.keys(SICHERHEITEN) as Sicherheit[]).map((s) => ({
  value: s,
  label: SICHERHEITEN[s],
  description: SICHERHEIT_ERKLAERUNG[s],
}));

/** Was im Formular steht; Beträge und Daten als Text der Felder */
export interface PlanpostenEingabe {
  text: string;
  betrag: string;
  ersterTermin: string;
  rhythmus: PlanpostenRhythmus | null;
  ende: string;
}

/** Fehler je Feld, dieselben Regeln wie `planpostenSchema` am Server */
export function planpostenFehler({ text, betrag, ersterTermin, rhythmus, ende }: PlanpostenEingabe) {
  const cent = parseEuro(betrag);
  return {
    text: text.trim() === "" ? "Gib einen Text ein, etwa „Privatentnahme“." : null,
    betrag:
      cent === null || cent <= 0
        ? amountError("einen Betrag über 0", 300_000)
        : cent > PLANPOSTEN_BETRAG_MAX
          ? amountError(`einen Betrag bis ${formatEuro(PLANPOSTEN_BETRAG_MAX)}`, 300_000)
          : null,
    ersterTermin: datumFehler(ersterTermin, PLANPOSTEN_DATUM_MIN, PLANPOSTEN_DATUM_MAX),
    // Mit einem falschen ersten Termin wäre dessen Meldung doppelt
    ende: rhythmus === null || ende === "" ? null : datumFehler(ende, ersterTermin || PLANPOSTEN_DATUM_MIN, PLANPOSTEN_DATUM_MAX),
  };
}

/** Meldung nach dem Speichern; ein Termin nach dem Horizont stünde sonst scheinbar nirgends */
export function planpostenGespeichert(ersterTermin: string, bis: string): string {
  if (ersterTermin <= bis) return "Planposten gespeichert.";
  return `Planposten gespeichert. Der erste Termin liegt nach dem ${formatDate(bis)}; wähl oben einen längeren Horizont, um ihn zu sehen.`;
}

/** Der Dialog verschwindet ohne close() aus dem Dokument: Den Fokus gibt sonst niemand an den Auslöser zurück (WCAG 2.4.3) */
function useFokusZurueck() {
  const [ausloeser] = useState(() => (typeof document === "undefined" ? null : document.activeElement));
  useEffect(
    () => () => {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && ausloeser instanceof HTMLElement && ausloeser.isConnected) ausloeser.focus();
      });
    },
    [ausloeser],
  );
}

export function PlanpostenDialog({
  planposten,
  bis,
  onClose,
  onDone,
}: {
  /** null: neu anlegen */
  planposten: PlanpostenStand | null;
  bis: string;
  onClose: () => void;
  onDone: (meldung: string) => void;
}) {
  const router = useRouter();
  const save = useServerFn(savePlanpostenFn);
  const remove = useServerFn(deletePlanpostenFn);
  const { busy, notice, run } = useAction();
  // Die Felder zeigen den Stand vom Öffnen; lädt die Seite dahinter neu, darf die Version nicht neuer sein als sie
  const [geoeffnet] = useState(planposten);
  const [loeschen, setLoeschen] = useState(false);
  const [richtung, setRichtung] = useState(planposten?.richtung ?? "aus");
  const [sicherheit, setSicherheit] = useState<Sicherheit>(planposten?.sicherheit ?? "erwartet");
  const [eingabe, setEingabe] = useState<PlanpostenEingabe>({
    text: planposten?.text ?? "",
    betrag: planposten ? formatDecimal(planposten.betrag) : "",
    ersterTermin: planposten?.ersterTermin ?? "",
    rhythmus: planposten?.rhythmus ?? null,
    ende: planposten?.ende ?? "",
  });
  const { form, error, check } = useSubmitCheck(planpostenFehler(eingabe));
  useFokusZurueck();
  // Scheitert das Speichern, kommt der Fokus auf den gesperrten Knopf zurück
  useFokusNachSperre(busy);

  function ausfuehren(aktion: () => Promise<unknown>, meldung: string) {
    void run(async () => {
      await aktion();
      // sync: erst die neue Vorschau, dann schließt der Dialog
      await router.invalidate({ sync: true });
      onDone(meldung);
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    const { text, ersterTermin, rhythmus, ende } = eingabe;
    const bestehend = geoeffnet && { id: geoeffnet.id, version: geoeffnet.version };
    const data = {
      bestehend,
      text,
      richtung,
      betrag: parseEuro(eingabe.betrag)!,
      ersterTermin,
      rhythmus,
      ende: rhythmus && ende ? ende : null,
    };
    ausfuehren(() => save({ data: { ...data, sicherheit } }), planpostenGespeichert(ersterTermin, bis));
  }

  const titel = planposten ? "Planposten ändern" : "Planposten hinzufügen";
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <Field label="Text" error={error("text")}>
          {(control) => (
            <input
              {...control}
              required
              maxLength={PLANPOSTEN_TEXT_MAX}
              autoComplete="off"
              value={eingabe.text}
              onChange={(e) => setEingabe({ ...eingabe, text: e.target.value })}
            />
          )}
        </Field>
        <Optionsfelder
          label="Richtung"
          options={[
            { value: "aus", label: "Ausgang (Geld geht ab)" },
            { value: "ein", label: "Eingang (Geld kommt an)" },
          ]}
          value={richtung}
          onChange={setRichtung}
        />
        <div className="form-row cols-2">
          <Field label="Betrag in €" hint="Brutto, wie er auf dem Konto steht" error={error("betrag")}>
            {(control) => (
              <input
                {...control}
                required
                inputMode="decimal"
                className="num"
                autoComplete="off"
                value={eingabe.betrag}
                onChange={(e) => setEingabe({ ...eingabe, betrag: e.target.value })}
              />
            )}
          </Field>
          <Field label="Sicherheit">
            {(control) => <Select {...control} value={sicherheit} options={SICHERHEIT_WAHL} onChange={(s) => setSicherheit(s as Sicherheit)} />}
          </Field>
        </div>
        <TerminFelder eingabe={eingabe} setEingabe={setEingabe} error={error} />
        <NoticeBanner notice={notice} />
        <div className="actions">
          {planposten && (
            <button type="button" className="btn btn-danger liq-planposten-loeschen" onClick={() => setLoeschen(true)} disabled={busy}>
              Löschen
            </button>
          )}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {planposten ? "Speichern" : "Hinzufügen"}
          </button>
        </div>
      </form>
      {planposten && (
        <ConfirmDialog
          open={loeschen}
          title="Planposten löschen?"
          confirmLabel="Löschen"
          danger
          facts={[
            { label: "Text", value: planposten.text },
            { label: "Betrag", value: formatEuro(wirkung(planposten)), strong: true },
          ]}
          onConfirm={() => ausfuehren(() => remove({ data: { id: planposten.id, version: planposten.version } }), "Planposten gelöscht.")}
          onClose={() => setLoeschen(false)}
        >
          <p>Alle seine Termine fehlen dann in der Vorschau. Gebucht ist dazu nichts.</p>
        </ConfirmDialog>
      )}
    </FormDialog>
  );
}

/** Rhythmus, erster Termin und, wenn er sich wiederholt, das Ende */
function TerminFelder({
  eingabe,
  setEingabe,
  error,
}: {
  eingabe: PlanpostenEingabe;
  setEingabe: (eingabe: PlanpostenEingabe) => void;
  error: (feld: "ersterTermin" | "ende") => string | undefined;
}) {
  const { rhythmus, ersterTermin, ende } = eingabe;
  return (
    <div className="form-row cols-3">
      <Field label="Rhythmus">
        {(control) => (
          <Select
            {...control}
            value={rhythmus ?? EINMALIG}
            options={RHYTHMEN}
            onChange={(wert) => setEingabe({ ...eingabe, rhythmus: PLANPOSTEN_RHYTHMEN.find((r) => r === wert) ?? null })}
          />
        )}
      </Field>
      <Field label={rhythmus ? "Erster Termin" : "Termin"} error={error("ersterTermin")}>
        {(control) => (
          <DatumFeld
            {...control}
            required
            min={PLANPOSTEN_DATUM_MIN}
            max={PLANPOSTEN_DATUM_MAX}
            value={ersterTermin}
            onChange={(wert) => setEingabe({ ...eingabe, ersterTermin: wert })}
          />
        )}
      </Field>
      {rhythmus && (
        <Field label="Ende" hint="Letzter möglicher Tag; leer heißt ohne Ende" error={error("ende")}>
          {(control) => (
            <DatumFeld
              {...control}
              min={ersterTermin || PLANPOSTEN_DATUM_MIN}
              max={PLANPOSTEN_DATUM_MAX}
              value={ende}
              onChange={(wert) => setEingabe({ ...eingabe, ende: wert })}
            />
          )}
        </Field>
      )}
    </div>
  );
}
