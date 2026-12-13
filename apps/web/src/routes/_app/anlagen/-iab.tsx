import { currentYear, formatDecimal, formatEuro, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { Field } from "../../../components/Field.tsx";
import { CheckboxField } from "../../../components/CheckboxField.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { useAction } from "../../../lib/use-action.ts";
import { assignIabFn, correctIabFn, type getIabFn, saveIabFn, undoIabFn } from "../../../server/functions/assets.ts";
import { nachPruefung } from "../../../lib/felder-pruefen.ts";

type IabDaten = Awaited<ReturnType<typeof getIabFn>>;
type Position = IabDaten["bestand"][number];
type Anlage = { id: string; name: string; acquisitionDate: string; openingDate: string | null; bookedYears: number[] };

function pflichtbetrag(form: FormData, feld: string) {
  const wert = parseEuro(String(form.get(feld) ?? ""));
  if (wert === null) throw new Error("Gib die Beträge in Euro ein, zum Beispiel 1.500,00.");
  return wert;
}

function passtZurZuordnung(anlage: Anlage, jahr: number, kapitalgesellschaft: boolean): boolean {
  const anschaffung = Number(anlage.acquisitionDate.slice(0, 4));
  return anschaffung > jahr && anschaffung <= jahr + 3 && !anlage.openingDate && (kapitalgesellschaft || !anlage.bookedYears.length);
}

export function IabAnlagen({ daten, anlagen, jahr, kapitalgesellschaft }: { daten: IabDaten; anlagen: Anlage[]; jahr: number; kapitalgesellschaft: boolean }) {
  const router = useRouter();
  const speichern = useServerFn(saveIabFn);
  const zuordnen = useServerFn(assignIabFn);
  const zuruecknehmen = useServerFn(undoIabFn);
  const korrigieren = useServerFn(correctIabFn);
  const { busy, notice, run } = useAction();
  const [art, setArt] = useState<"neu" | "altbestand">("neu");
  const [entwurf, setEntwurf] = useState<Position | null>(null);
  const [quelle, setQuelle] = useState("");
  const position = daten.bestand.find((row) => row.id === quelle);
  const verfuegbar = daten.bestand.filter((row) => row.geprueft && row.offen > 0);
  const kandidaten = position ? anlagen.filter((anlage) => passtZurZuordnung(anlage, position.jahr, kapitalgesellschaft)) : [];

  function erfassen(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    void run(async () => {
      const basis = { jahr: Number(form.get("jahr")), betrag: pflichtbetrag(form, "betrag") };
      const eingabe =
        art === "altbestand"
          ? { ...basis, art }
          : {
              ...basis,
              art,
              kosten: pflichtbetrag(form, "kosten"),
              gewinn: form.get("gewinn") ? pflichtbetrag(form, "gewinn") : null,
              bestandVollstaendig: form.has("bestand"),
            };
      await speichern({ data: { eingabe, entwurfId: entwurf?.id } });
      setEntwurf(null);
      element.reset();
      await router.invalidate();
    }, "IAB gespeichert.");
  }

  function zuordnungSpeichern(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    void run(async () => {
      if (!form.has("nutzung")) throw new Error("Bestätige die Voraussetzungen für das Wirtschaftsgut.");
      await zuordnen({
        data: {
          assetId: String(form.get("anlage")),
          zuordnung: {
            iabId: quelle,
            hinzurechnung: pflichtbetrag(form, "hinzurechnung"),
            herabsetzung: form.get("herabsetzung") ? pflichtbetrag(form, "herabsetzung") : 0,
            nutzungBestaetigt: true,
          },
        },
      });
      element.reset();
      setQuelle("");
      await router.invalidate();
    }, "IAB zugeordnet.");
  }

  function aendern(aktion: () => Promise<unknown>, meldung: string) {
    void run(async () => {
      await aktion();
      await router.invalidate();
    }, meldung);
  }

  return (
    <section className="card stack" aria-labelledby="iab-titel">
      <h2 id="iab-titel">Investitionsabzugsbeträge</h2>
      <NoticeBanner notice={notice} />
      <IabBestandsliste
        bestand={daten.bestand}
        busy={busy}
        bearbeiten={(row) => {
          setArt("neu");
          setEntwurf(row);
        }}
        restZuruecknehmen={(row) => aendern(() => korrigieren({ data: row.id }), `IAB-Rest für ${row.jahr} korrigiert.`)}
      />
      {daten.zuordnungen.map((row) => (
        <div className="filter-row" key={`${row.assetId}-${row.iabId}`}>
          <span>
            {row.name} · Hinzurechnung {formatEuro(row.hinzurechnung)} · Herabsetzung {formatEuro(row.herabsetzung)}
          </span>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => aendern(() => zuruecknehmen({ data: { assetId: row.assetId, iabId: row.iabId } }), "Zuordnung zurückgenommen.")}
          >
            Zuordnung zurücknehmen
          </button>
        </div>
      ))}
      <IabErfassungsformular art={art} setArt={setArt} entwurf={entwurf} jahr={jahr} speichern={erfassen} abbrechen={() => setEntwurf(null)} busy={busy} />
      {verfuegbar.length > 0 && (
        <IabZuordnungsformular
          verfuegbar={verfuegbar}
          kandidaten={kandidaten}
          quelle={quelle}
          setQuelle={setQuelle}
          speichern={zuordnungSpeichern}
          busy={busy}
        />
      )}
    </section>
  );
}

function IabZuordnungsformular({
  verfuegbar,
  kandidaten,
  quelle,
  setQuelle,
  speichern,
  busy,
}: {
  verfuegbar: Position[];
  kandidaten: Anlage[];
  quelle: string;
  setQuelle: (id: string) => void;
  speichern: (event: FormEvent<HTMLFormElement>) => void;
  busy: boolean;
}) {
  return (
    <details>
      <summary>IAB einer Anlage zuordnen</summary>
      <form noValidate className="stack" onSubmit={nachPruefung(speichern)}>
        <Field label="Investitionsabzugsbetrag">
          {(control) => (
            <select {...control} value={quelle} onChange={(event) => setQuelle(event.currentTarget.value)} required>
              <option value="">Bitte wählen</option>
              {verfuegbar.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.jahr} · offen {formatEuro(row.offen)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Anlage">
          {(control) => (
            <select {...control} key={quelle} name="anlage" required>
              <option value="">Bitte wählen</option>
              {kandidaten.map((anlage) => (
                <option key={anlage.id} value={anlage.id}>
                  {anlage.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Hinzurechnung in Euro">{(control) => <input {...control} name="hinzurechnung" inputMode="decimal" required />}</Field>
        <Field label="Optionale Herabsetzung in Euro">{(control) => <input {...control} name="herabsetzung" inputMode="decimal" />}</Field>
        <CheckboxField
          name="nutzung"
          required
          errorName="Bestätigung der Nutzung"
          label="Das bewegliche, abnutzbare Wirtschaftsgut wird mindestens bis zum Ende des Folgejahres vermietet oder zu mindestens 90 % in einer inländischen Betriebsstätte dieses Betriebs genutzt"
        />
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy || !kandidaten.length}>
            IAB zuordnen
          </button>
        </div>
      </form>
    </details>
  );
}

function IabErfassungsformular({
  art,
  setArt,
  entwurf,
  jahr,
  speichern,
  abbrechen,
  busy,
}: {
  art: "neu" | "altbestand";
  setArt: (art: "neu" | "altbestand") => void;
  entwurf: Position | null;
  jahr: number;
  speichern: (event: FormEvent<HTMLFormElement>) => void;
  abbrechen: () => void;
  busy: boolean;
}) {
  return (
    <details open={entwurf ? true : undefined}>
      <summary>IAB erfassen</summary>
      <form noValidate className="stack" onSubmit={nachPruefung(speichern)} key={entwurf?.id ?? String(jahr)}>
        {!entwurf && (
          <Field label="Erfassung">
            {(control) => (
              <select {...control} value={art} onChange={(event) => setArt(event.currentTarget.value === "altbestand" ? "altbestand" : "neu")}>
                <option value="neu">Neuer Abzug</option>
                <option value="altbestand">Bereits erklärter Altbestand</option>
              </select>
            )}
          </Field>
        )}
        <Field label="Abzugsjahr">
          {(control) => (
            <input {...control} name="jahr" type="number" defaultValue={entwurf?.jahr ?? jahr} readOnly={Boolean(entwurf)} min={2020} max={2100} required />
          )}
        </Field>
        <Field label={art === "neu" ? "Abzugsbetrag in Euro" : "Offener Altbestand in Euro"}>
          {(control) => <input {...control} name="betrag" inputMode="decimal" defaultValue={entwurf ? formatDecimal(entwurf.betrag) : ""} required />}
        </Field>
        {art === "neu" && (
          <>
            <Field label="Voraussichtliche Anschaffungs- oder Herstellungskosten in Euro">
              {(control) => (
                <input {...control} name="kosten" inputMode="decimal" defaultValue={entwurf?.kosten == null ? "" : formatDecimal(entwurf.kosten)} required />
              )}
            </Field>
            <Field label="Steuerlicher Gewinn vor IAB in Euro">
              {(control) => (
                <input {...control} name="gewinn" inputMode="decimal" defaultValue={entwurf?.gewinn == null ? "" : formatDecimal(entwurf.gewinn)} />
              )}
            </Field>
            <label className="checkbox">
              <input name="bestand" type="checkbox" defaultChecked={entwurf?.bestandVollstaendig} /> Offene IAB aus diesem Jahr und den drei Vorjahren sind
              vollständig erfasst
            </label>
          </>
        )}
        <div className="actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>
            IAB speichern
          </button>
          {entwurf && (
            <button type="button" className="btn" onClick={abbrechen}>
              Abbrechen
            </button>
          )}
        </div>
      </form>
    </details>
  );
}

function IabBestandsliste({
  bestand,
  busy,
  bearbeiten,
  restZuruecknehmen,
}: {
  bestand: Position[];
  busy: boolean;
  bearbeiten: (row: Position) => void;
  restZuruecknehmen: (row: Position) => void;
}) {
  return (
    <>
      {bestand.map((row) => (
        <div className="filter-row" key={row.id}>
          <span>
            {row.jahr} · {formatEuro(row.betrag)}
            {row.art === "altbestand" ? " · übernommen" : ""}
          </span>
          <span>{row.geprueft ? `Offen: ${formatEuro(row.offen)}` : "Prüfung offen"}</span>
          {row.korrektur > 0 && (
            <span>
              Korrektur für {row.jahr}: {formatEuro(row.korrektur)}
            </span>
          )}
          {row.geprueft && row.offen > 0 && row.jahr + 3 < currentYear() && <span>Investitionsfrist abgelaufen</span>}
          {!row.geprueft && (
            <button type="button" className="btn" onClick={() => bearbeiten(row)}>
              Angaben ergänzen
            </button>
          )}
          {row.geprueft && row.offen > 0 && (
            <button type="button" className="btn" disabled={busy} onClick={() => restZuruecknehmen(row)}>
              Rest zurücknehmen
            </button>
          )}
        </div>
      ))}
    </>
  );
}
