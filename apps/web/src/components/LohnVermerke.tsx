import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../lib/use-action.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { saveLohnVermerkeFn } from "../server/functions/lohn.ts";
import { Field } from "./Field.tsx";
import { HOECHSTZAHL_VERMERKE, lohnVermerkeFehler, type Vermerk, type VermerkZeile, vermerkAusZeile, zeileAusVermerk } from "./lohn-vermerke-pruefung.ts";
import { MonthPicker } from "./MonthPicker.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { AddButton } from "./AddButton.tsx";

/*
 * Vermerk „kein Lohn in Haben“ je Mitarbeiter (#2100): Monate, die extern abgerechnet werden (Wechsel zur Kanzlei) oder
 * ruhen (Elternzeit, unbezahlter Urlaub). Im Jahresabschluss stehen sie als Hinweis statt als fehlender Lohn.
 */

const GRUENDE: Record<Vermerk["grund"], string> = {
  extern: "Extern abgerechnet",
  ruhend: "Ruhend, ohne Lohn",
};

function VermerkFelder({
  z,
  i,
  set,
  remove,
  fehler,
}: {
  z: VermerkZeile;
  i: number;
  set: (patch: Partial<VermerkZeile>) => void;
  remove: () => void;
  fehler: (feld: "von" | "bis") => string | undefined;
}) {
  const nr = <span className="visually-hidden"> Zeitraum {i + 1}</span>;
  return (
    <div className="stack sub-group" style={{ gap: 12 }} role="group" aria-label={`Zeitraum ${i + 1}`}>
      <div className="form-row cols-3">
        <Field label={<>Grund{nr}</>}>
          {(control) => (
            <select {...control} value={z.grund} onChange={(e) => set({ grund: e.target.value as Vermerk["grund"] })}>
              {Object.entries(GRUENDE).map(([wert, text]) => (
                <option key={wert} value={wert}>
                  {text}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={<>Von{nr}</>} error={fehler("von")}>
          {(control) => <MonthPicker {...control} value={z.von} onChange={(von) => set({ von })} />}
        </Field>
        {!z.offen && (
          <Field label={<>Bis{nr}</>} error={fehler("bis")}>
            {(control) => <MonthPicker {...control} value={z.bis} min={z.von || undefined} onChange={(bis) => set({ bis })} />}
          </Field>
        )}
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={z.offen} onChange={(e) => set({ offen: e.target.checked })} />
        Ohne Ende
      </label>
      <div>
        <button type="button" className="btn btn-sm btn-danger" onClick={remove}>
          Zeitraum {i + 1} entfernen
        </button>
      </div>
    </div>
  );
}

export function LohnVermerke({ id, vermerke }: { id: string; vermerke: readonly Vermerk[] }) {
  const router = useRouter();
  const save = useServerFn(saveLohnVermerkeFn);
  const { busy, notice, run } = useAction();
  const [zeilen, setZeilen] = useState<VermerkZeile[]>(() => vermerke.map(zeileAusVermerk));
  const pruefung = useSubmitCheck(lohnVermerkeFehler(zeilen));
  const setZeile = (i: number, patch: Partial<VermerkZeile>) => setZeilen(zeilen.map((z, j) => (j === i ? { ...z, ...patch } : z)));

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await save({ data: { id, vermerke: zeilen.map(vermerkAusZeile) } });
      await router.invalidate();
    }, "Vermerke gespeichert.");
  }

  return (
    <form ref={pruefung.form} noValidate onSubmit={submit} aria-labelledby="lohn-vermerke-heading" className="card form-card">
      <div className="form-card-head">
        <h2 id="lohn-vermerke-heading" style={{ margin: 0 }}>
          Kein Lohn in Haben
        </h2>
        <p className="muted small">
          Monate, die Haben nicht abrechnet: extern, etwa nach dem Wechsel zur Kanzlei, oder ruhend wie Elternzeit und unbezahlter Urlaub. Im Jahresabschluss
          sperren sie nicht; dort steht stattdessen ein Hinweis mit dem Vermerk.
        </p>
      </div>
      <div className="form-section">
        {zeilen.length === 0 && <p className="muted small">Kein Vermerk; jeder Beschäftigungsmonat wird in Haben abgerechnet.</p>}
        {zeilen.map((z, i) => (
          <VermerkFelder
            key={i}
            z={z}
            i={i}
            set={(patch) => setZeile(i, patch)}
            remove={() => setZeilen(zeilen.filter((_, j) => j !== i))}
            fehler={(feld) => pruefung.error(`${i}.${feld}`)}
          />
        ))}
        {/* Mehr nimmt der Server nicht an (lohnVermerkeSchema); bei der Höchstzahl steht die Grenze an der Stelle des Knopfs */}
        {zeilen.length < HOECHSTZAHL_VERMERKE ? (
          <AddButton flush onClick={() => setZeilen([...zeilen, { von: "", bis: "", offen: true, grund: "extern" }])}>
            Zeitraum hinzufügen
          </AddButton>
        ) : (
          <p className="small muted" style={{ margin: 0 }}>
            Höchstens {HOECHSTZAHL_VERMERKE} Zeiträume.
          </p>
        )}
      </div>
      <NoticeBanner notice={notice} />
      <div className="actions form-footer">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Vermerke speichern
        </button>
      </div>
    </form>
  );
}
