import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { BEGRUENDUNG_MAX_ZEICHEN, erklaerbar, kettenbefundText } from "../lib/pruefbericht.ts";
import { useAction } from "../lib/use-action.ts";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { explainIntegrityFinding } from "../server/functions/integrity.ts";
import type { IntegrityProblem, IntegrityReport } from "../server/modules/auswertungen/index.ts";
import { Field } from "./Field.tsx";
import { FormDialog } from "./FormDialog.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";

/** Einen Befund der Kettenprüfung mit Begründung als erklärt vermerken (#2267) */
export function BefundErklaerenDialog({
  problem,
  onClose,
  onDone,
}: {
  problem: IntegrityProblem;
  onClose: () => void;
  /** Bericht der Prüfung nach dem Vermerk */
  onDone: (report: IntegrityReport) => void;
}) {
  const explain = useServerFn(explainIntegrityFinding);
  const [begruendung, setBegruendung] = useState("");
  const { busy, notice, run } = useAction();
  const { form, error, check } = useSubmitCheck({ begruendung: begruendung.trim() === "" ? "Gib eine Begründung ein." : null });
  const befund = erklaerbar(problem);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!befund || !check()) return;
    void run(async () => {
      const report = await explain({ data: { ...befund, begruendung } });
      onClose();
      onDone(report);
    });
  }

  return (
    <FormDialog open title="Befund erklären" onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} aria-label="Befund erklären" noValidate>
        <p style={{ marginBottom: 0, overflowWrap: "anywhere" }}>{kettenbefundText(problem)}</p>
        <p className="small muted" style={{ marginBottom: 0 }}>
          Der Befund bleibt sichtbar, zählt aber nicht mehr als neu. Ändert jemand den Datensatz noch einmal, meldet Haben ihn wieder.
        </p>
        <Field
          label="Begründung"
          hint="Was ist passiert, und wer hat es geklärt? Der Vermerk steht dauerhaft im Änderungsprotokoll und lässt sich weder ändern noch löschen."
          error={error("begruendung")}
        >
          {(control) => (
            <textarea
              {...control}
              required
              rows={4}
              maxLength={BEGRUENDUNG_MAX_ZEICHEN}
              value={begruendung}
              onChange={(event) => setBegruendung(event.target.value)}
            />
          )}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Vermerkt und prüft …" : "Als erklärt vermerken"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
