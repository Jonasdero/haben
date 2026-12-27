import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { fokusWoanders, meldungMitFokus } from "../lib/fokus-woanders.ts";
import { useAction } from "../lib/use-action.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { emailFehler, useSubmitCheck } from "../lib/use-submit-check.ts";
import { createMarkenprofil, deleteMarkenprofil, setStandardMarkenprofil, updateMarkenprofil } from "../server/functions/markenprofile.ts";
import { AddButton } from "./AddButton.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Field } from "./Field.tsx";
import type { KostenstellenWahlwert } from "./KostenstelleWahl.tsx";
import { type MarkenprofilEingabe, MarkenprofilFelder } from "./MarkenprofilFelder.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { ScrollTable } from "./ScrollTable.tsx";
import { Select } from "./Select.tsx";
import { Trait } from "./Status.tsx";

export interface MarkenprofilZeile {
  id: string;
  name: string;
  isDefault: boolean;
  brand: string;
  email: string;
  phone: string;
  website: string;
  bankverbindungId: string | null;
  defaultKost1Id: string | null;
  defaultKost2Id: string | null;
}

const LEER: MarkenprofilEingabe = {
  name: "",
  brand: "",
  email: "",
  phone: "",
  website: "",
  bankverbindungId: null,
  defaultKost1Id: null,
  defaultKost2Id: null,
};

/** Höchstens so viele Profile; die Grenze prüft der Server (MAX_MARKENPROFILE) */
const MAXIMUM = 10;

/**
 * Markenprofile (#245): Ein Unternehmen mit mehreren Marken hat je Marke Gestaltung, Logo, Briefpapier, Kontaktangaben und
 * Zahlungskonto, dazu Absender und Texte (MarkenAbsenderCard, MailTemplatesCard, SignaturCard, BelegtexteCard, Textbausteine) und
 * Kostenstellen für den Umsatz je Marke. Mit nur dem Standardprofil bleibt alles wie bisher; die Wahl an Beleg, Kontakt und
 * Serienrechnung kommt erst mit dem zweiten Profil.
 */
export function MarkenprofileCard({
  profile,
  bankverbindungen,
  kostenstellen,
  gewaehlt,
  onWaehlen,
}: {
  profile: MarkenprofilZeile[];
  bankverbindungen: { id: string; bezeichnung: string }[];
  kostenstellen: readonly KostenstellenWahlwert[];
  /** Profil, dessen Gestaltung die Karten darunter zeigen */
  gewaehlt: string | null;
  onWaehlen: (profil: string | null) => void;
}) {
  const router = useRouter();
  const create = useServerFn(createMarkenprofil);
  const update = useServerFn(updateMarkenprofil);
  const alsStandard = useServerFn(setStandardMarkenprofil);
  const remove = useServerFn(deleteMarkenprofil);
  const [loeschen, setLoeschen] = useState<MarkenprofilZeile | null>(null);
  const { busy, notice, setNotice, run } = useAction();
  useFokusNachSperre(busy);
  // null: Formular zu; "neu" oder die Id des Profils, das gerade bearbeitet wird
  const [offen, setOffen] = useState<string | null>(null);
  const [eingabe, setEingabe] = useState<MarkenprofilEingabe>(LEER);
  const { form, error, check } = useSubmitCheck({
    name: eingabe.name.trim() === "" ? "Gib einen Namen ein, etwa den der Marke." : null,
    email: emailFehler(eingabe.email),
  });
  const { namensfeld, hinzufuegen, hinein, schliessen } = useFormularFokus(offen, setOffen, busy, setNotice);

  /** `ausloeser` ist „Bearbeiten“ der Zeile, null für ein neues Profil */
  function oeffnen(row: MarkenprofilZeile | null, ausloeser: HTMLButtonElement | null) {
    if (row) {
      const { name, brand, email, phone, website, bankverbindungId, defaultKost1Id, defaultKost2Id } = row;
      setEingabe({ name, brand, email, phone, website, bankverbindungId, defaultKost1Id, defaultKost2Id });
    } else setEingabe(LEER);
    hinein(row?.id ?? "neu", ausloeser);
  }

  /** Für „Als Standard“ und „Löschen“: Der Knopf verschwindet mit der Aktion aus seiner Zeile, der Fokus geht auf die Meldung */
  async function ausZeile(work: () => Promise<unknown>, text: string) {
    const ok = await run(async () => {
      await work();
      // sync: Danach ist der Knopf weg, und nur wer schon woanders ist, hat noch einen Fokus
      await router.invalidate({ sync: true });
    });
    if (ok) setNotice(meldungMitFokus(text, null));
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    const id = offen;
    const name = eingabe.name.trim();
    void run(async () => {
      const neu = id === "neu" ? await create({ data: eingabe }) : null;
      if (!neu) await update({ data: { id: id!, profil: eingabe } });
      // sync und erst danach zuklappen: Der Router stellt nach dem Laden die Rollposition von davor her, die zur Seite ohne
      // Formular nicht mehr passt
      await router.invalidate({ sync: true });
      // Das Formular ist weg: Wer inzwischen einen anderen Bereich der Einstellungen gewählt hat, bleibt dort
      if (!namensfeld.current) return;
      schliessen();
      if (neu) {
        // Gleich die Gestaltung des neuen Profils zeigen: Logo und Briefpapier lädt man für die Marke selbst hoch
        onWaehlen(neu.id);
        setNotice({ tone: "ok", text: `Markenprofil „${name}“ angelegt. Darunter stellst du jetzt seine Gestaltung ein.` });
      } else {
        // Ruhig: Die Zeile zeigt das Gespeicherte, und „Bearbeiten“ mit dem Fokus bleibt im Bild
        setNotice({ tone: "ok", text: `Markenprofil „${name}“ gespeichert.`, ruhig: true });
      }
    });
  }

  function abbrechen() {
    schliessen();
    // Die Ablehnung galt der Eingabe, die damit weg ist
    setNotice((notice) => (notice?.tone === "danger" ? null : notice));
  }

  return (
    <section className="card stack" aria-labelledby="markenprofile-heading">
      <h2 id="markenprofile-heading">Markenprofile</h2>
      <Einleitung mehrere={profile.length > 1} />
      {profile.length > 1 && <GestaltungWahl profile={profile} gewaehlt={gewaehlt} onWaehlen={onWaehlen} />}
      <LoeschDialog
        profil={loeschen}
        onConfirm={(profil) =>
          void ausZeile(async () => {
            await remove({ data: profil.id });
            if (gewaehlt === profil.id) onWaehlen(null);
          }, `Markenprofil „${profil.name}“ gelöscht.`)
        }
        onClose={() => setLoeschen(null)}
      />
      <ProfilTabelle
        profile={profile}
        busy={busy}
        onBearbeiten={oeffnen}
        onLoeschen={setLoeschen}
        onStandard={(row) =>
          void ausZeile(async () => {
            await alsStandard({ data: row.id });
            onWaehlen(null);
          }, `„${row.name}“ ist jetzt das Standardprofil.`)
        }
      />
      {offen === null ? (
        profile.length < MAXIMUM && (
          <AddButton flush knopfRef={hinzufuegen} onClick={() => oeffnen(null, null)}>
            Markenprofil hinzufügen
          </AddButton>
        )
      ) : (
        <form ref={form} onSubmit={onSubmit} className="stack" aria-label={offen === "neu" ? "Neues Markenprofil" : "Markenprofil bearbeiten"} noValidate>
          <fieldset className="fieldset-plain stack" disabled={busy}>
            <MarkenprofilFelder
              namensfeld={namensfeld}
              eingabe={eingabe}
              setEingabe={setEingabe}
              error={error}
              bankverbindungen={bankverbindungen}
              kostenstellen={kostenstellen}
            />
          </fieldset>
          <div className="actions">
            <button type="button" className="btn" onClick={abbrechen} disabled={busy}>
              Abbrechen
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {offen === "neu" ? "Markenprofil anlegen" : "Speichern"}
            </button>
          </div>
        </form>
      )}
      <NoticeBanner notice={notice} />
    </section>
  );
}

/**
 * Fokus des Formulars (WCAG 2.4.3): beim Öffnen ins Feld „Name“, nach dem Schließen zurück auf „Bearbeiten“ der Zeile, sonst
 * auf „Markenprofil hinzufügen“; mit dem letzten möglichen Profil verschwindet auch der, dann auf die Meldung. Erst nach
 * `busy`, denn so lange ist „Bearbeiten“ gesperrt
 */
function useFormularFokus(offen: string | null, setOffen: (offen: string | null) => void, busy: boolean, setNotice: ReturnType<typeof useAction>["setNotice"]) {
  const namensfeld = useRef<HTMLInputElement>(null);
  const hinzufuegen = useRef<HTMLButtonElement>(null);
  const ausloeser = useRef<HTMLButtonElement>(null);
  const zurueck = useRef(false);
  useEffect(() => {
    if (!zurueck.current || offen !== null || busy) return;
    zurueck.current = false;
    if (fokusWoanders(null)) return;
    const knopf = ausloeser.current?.isConnected ? ausloeser.current : hinzufuegen.current;
    // Rollt mit: Das zugeklappte Formular ist oft höher als das Fenster
    if (knopf) knopf.focus();
    else setNotice((notice) => notice && { ...notice, fokus: true });
  });
  return {
    namensfeld,
    hinzufuegen,
    hinein: (id: string, knopf: HTMLButtonElement | null) => {
      ausloeser.current = knopf;
      flushSync(() => setOffen(id));
      namensfeld.current?.focus();
    },
    schliessen: () => {
      zurueck.current = true;
      setOffen(null);
    },
  };
}

/** Wofür Markenprofile da sind; ab dem zweiten auch, wo Absender und Texte stehen */
function Einleitung({ mehrere }: { mehrere: boolean }) {
  return (
    <p className="small muted" style={{ margin: 0 }}>
      Für mehrere Marken unter einem Unternehmen: Jedes Profil hat eigene Gestaltung, eigenes Logo und Briefpapier, eigene Kontaktangaben und ein eigenes
      Zahlungskonto. Name, Anschrift, Steuernummer und Nummernkreise bleiben die aus den Firmendaten. Ab dem zweiten Profil wählst du es an Rechnung, Angebot,
      Kontakt und Serienrechnung.
      {mehrere && (
        <>
          {" "}
          Absender, Vorlagen und Signatur der E-Mails stellst du unter{" "}
          <Link to="/einstellungen" search={{ bereich: "email" }}>
            E-Mail
          </Link>{" "}
          ein, eigene Texte unter{" "}
          <Link to="/einstellungen" search={{ bereich: "belegtexte" }}>
            Belegtexte
          </Link>{" "}
          und <Link to="/textbausteine">Textbausteine</Link>.
        </>
      )}
    </p>
  );
}

/** Profil, dessen Gestaltung die Karten darunter zeigen; das Standardprofil steht für null */
function GestaltungWahl({
  profile,
  gewaehlt,
  onWaehlen,
}: {
  profile: MarkenprofilZeile[];
  gewaehlt: string | null;
  onWaehlen: (profil: string | null) => void;
}) {
  const standard = profile.find((p) => p.isDefault);
  const aktuell = profile.find((p) => p.id === gewaehlt) ?? standard;
  return (
    <Field label="Gestaltung bearbeiten für" hint="Logo, Briefpapier, Farbe, Fußzeile und Layouts darunter gehören zu diesem Profil">
      {(control) => (
        <Select
          {...control}
          value={aktuell?.id ?? ""}
          options={profile.map((p) => ({ value: p.id, label: p.isDefault ? `${p.name} (Standard)` : p.name }))}
          onChange={(value) => onWaehlen(value === standard?.id ? null : value)}
        />
      )}
    </Field>
  );
}

/** Rückfrage vor dem Löschen; `profil` null heißt zu */
function LoeschDialog({
  profil,
  onConfirm,
  onClose,
}: {
  profil: MarkenprofilZeile | null;
  onConfirm: (profil: MarkenprofilZeile) => void;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      open={profil !== null}
      title={profil ? `Markenprofil „${profil.name}“ löschen?` : "Markenprofil löschen?"}
      confirmLabel="Löschen"
      danger
      onConfirm={() => profil && onConfirm(profil)}
      onClose={onClose}
    >
      <p>
        Gestaltung, Logo, Briefpapier, Belegtexte sowie Absender, Vorlagen und Signatur der E-Mails des Profils sind danach weg. Seine Textbausteine bleiben zum
        Einfügen, sind aber kein Standard mehr.
      </p>
      <p>
        Entwürfe, Kontakte und Serienrechnungen mit diesem Profil nehmen danach das Standardprofil, ebenso Mahnungen und E-Mails zu seinen Belegen. Kopf- und
        Fußtext bleiben in den Entwürfen stehen; prüfe sie vor dem Festschreiben.
      </p>
      <p>Festgeschriebene Belege behalten ihr PDF.</p>
    </ConfirmDialog>
  );
}

/** Die Profile mit Kontaktangaben und den Knöpfen je Zeile */
function ProfilTabelle({
  profile,
  busy,
  onBearbeiten,
  onStandard,
  onLoeschen,
}: {
  profile: MarkenprofilZeile[];
  busy: boolean;
  onBearbeiten: (row: MarkenprofilZeile, knopf: HTMLButtonElement) => void;
  onStandard: (row: MarkenprofilZeile) => void;
  onLoeschen: (row: MarkenprofilZeile) => void;
}) {
  if (profile.length === 0) return null;
  return (
    <ScrollTable className="report-table">
      <thead>
        <tr>
          <th scope="col">Profil</th>
          <th scope="col">
            <span className="visually-hidden">Aktionen</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {profile.map((row) => (
          <tr key={row.id}>
            <td>
              {row.name} {row.isDefault && <Trait>Standard</Trait>}
              <div className="small muted">
                {[row.brand, row.email, row.phone, row.website].filter(Boolean).join(" · ") || "Kontaktangaben aus den Firmendaten"}
              </div>
            </td>
            <td>
              <div className="actions" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={(event) => onBearbeiten(row, event.currentTarget)}
                  aria-label={`${row.name} bearbeiten`}
                >
                  Bearbeiten
                </button>
                {!row.isDefault && (
                  <>
                    <button type="button" className="btn btn-sm" disabled={busy} aria-label={`${row.name} als Standard`} onClick={() => onStandard(row)}>
                      Als Standard
                    </button>
                    <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={() => onLoeschen(row)} aria-label={`${row.name} löschen`}>
                      Löschen
                    </button>
                  </>
                )}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </ScrollTable>
  );
}
