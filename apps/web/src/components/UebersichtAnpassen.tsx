import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type RefCallback, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { KARTEN, KARTEN_AB_WERK, type Karte, type KarteId, karteVerschieben } from "../lib/uebersicht-karten.ts";
import { useAction } from "../lib/use-action.ts";
import { saveOverviewCardsFn } from "../server/functions/uebersicht.ts";
import { ButtonTip } from "./ButtonTip.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { Icon } from "./Icon.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import type { KartenInhalt } from "./UebersichtKarten.tsx";

type Richtung = -1 | 1;
const RICHTUNGEN = [
  { richtung: -1, wohin: "nach oben", tip: "Nach oben", icon: "arrow-up" },
  { richtung: 1, wohin: "nach unten", tip: "Nach unten", icon: "arrow-down" },
] as const;

const karteMitId = (id: KarteId) => KARTEN.find((karte) => karte.id === id)!;

/** Knopf im Kopf der Übersicht: Karten ordnen und ausblenden, nur für den angemeldeten Benutzer (#4067) */
export function UebersichtAnpassen({ karten, inhalt }: { karten: readonly Karte[]; inhalt: KartenInhalt }) {
  const [offen, setOffen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-ghost" aria-haspopup="dialog" onClick={() => setOffen(true)}>
        Anpassen
      </button>
      {offen && <AnpassenFenster gespeichert={karten} inhalt={inhalt} onClose={() => setOffen(false)} />}
    </>
  );
}

interface FormularProps {
  onClose: () => void;
  gespeichert: readonly Karte[];
  inhalt: KartenInhalt;
  /** Das Speichern: Solange es läuft, sperrt es auch das Fenster drumherum */
  aktion: Pick<ReturnType<typeof useAction>, "busy" | "notice" | "run">;
}

function AnpassenFenster(formular: Omit<FormularProps, "aktion">) {
  const aktion = useAction();
  return (
    <FormDialog open title="Übersicht anpassen" onClose={formular.onClose} gesperrt={aktion.busy}>
      <KartenFormular {...formular} aktion={aktion} />
    </FormDialog>
  );
}

export function KartenFormular({ onClose, gespeichert, inhalt, aktion: { busy, notice, run } }: FormularProps) {
  const router = useRouter();
  const save = useServerFn(saveOverviewCardsFn);
  const [karten, setKarten] = useState(gespeichert);
  const [ansage, setAnsage] = useState("");
  const pfeile = useRef(new Map<string, HTMLButtonElement>());

  function verschieben(id: KarteId, richtung: Richtung) {
    const neu = karteVerschieben(karten, id, richtung);
    flushSync(() => {
      setKarten(neu);
      setAnsage(`${karteMitId(id).name}: jetzt an Stelle ${neu.findIndex((karte) => karte.id === id) + 1} von ${neu.length}`);
    });
    // Der Fokus bleibt an der Karte; am Rand fehlt der gedrückte Pfeil, dann geht er an den anderen
    (pfeile.current.get(`${id}${richtung}`) ?? pfeile.current.get(`${id}${-richtung}`))?.focus();
  }

  function zuruecksetzen() {
    setKarten(KARTEN_AB_WERK);
    setAnsage("Alle Karten sichtbar, Reihenfolge wie ab Werk");
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await save({ data: [...karten] });
      await router.invalidate();
      onClose();
    });
  }

  return (
    <form className="karten-anpassen" onSubmit={onSubmit} noValidate>
      <p className="muted">Gilt nur für dich, auf allen deinen Geräten. „Zu erledigen“ bleibt immer oben.</p>
      <fieldset className="fieldset-plain" disabled={busy}>
        <legend className="visually-hidden">Karten der Übersicht</legend>
        <ol>
          {karten.map((karte, index) => (
            <KartenZeile
              key={karte.id}
              karte={karte}
              hinweis={karte.sichtbar && !inhalt[karte.id] ? karteMitId(karte.id).ohneInhalt : ""}
              rand={{ [-1]: index === 0, 1: index === karten.length - 1 }}
              pfeilRef={(richtung) => (knopf) => {
                if (knopf) pfeile.current.set(`${karte.id}${richtung}`, knopf);
                else pfeile.current.delete(`${karte.id}${richtung}`);
              }}
              onSichtbar={(sichtbar) => setKarten(karten.map((k) => (k.id === karte.id ? { ...k, sichtbar } : k)))}
              onVerschieben={(richtung) => verschieben(karte.id, richtung)}
            />
          ))}
        </ol>
      </fieldset>
      <p className="visually-hidden" aria-live="polite">
        {ansage}
      </p>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={zuruecksetzen}>
          Zurücksetzen
        </button>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}

interface KartenZeileProps {
  karte: Karte;
  /** Warum die Karte gerade fehlt, obwohl sie eingeschaltet ist */
  hinweis: string;
  /** In welcher Richtung es nicht weitergeht */
  rand: Record<Richtung, boolean>;
  pfeilRef: (richtung: Richtung) => RefCallback<HTMLButtonElement>;
  onSichtbar: (sichtbar: boolean) => void;
  onVerschieben: (richtung: Richtung) => void;
}

/** Eine Karte im Fenster: Haken zum Einblenden, rechts die Pfeile */
function KartenZeile({ karte, hinweis, rand, pfeilRef, onSichtbar, onVerschieben }: KartenZeileProps) {
  const hinweisId = useId();
  const { name } = karteMitId(karte.id);
  return (
    <li>
      <div className={hinweis ? "checkbox-hinted" : undefined}>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={karte.sichtbar}
            onChange={(event) => onSichtbar(event.target.checked)}
            aria-describedby={hinweis ? hinweisId : undefined}
          />
          {name}
        </label>
        {hinweis && (
          <span className="field-hint" id={hinweisId}>
            {hinweis}
          </span>
        )}
      </div>
      {RICHTUNGEN.map(({ richtung, wohin, tip, icon }) =>
        rand[richtung] ? (
          <span key={richtung} className="btn-icon" aria-hidden="true" />
        ) : (
          <button
            key={richtung}
            ref={pfeilRef(richtung)}
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label={`${name} ${wohin}`}
            onClick={() => onVerschieben(richtung)}
          >
            <Icon name={icon} />
            <ButtonTip>{tip}</ButtonTip>
          </button>
        ),
      )}
    </li>
  );
}
