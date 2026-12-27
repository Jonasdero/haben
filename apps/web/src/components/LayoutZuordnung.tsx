import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { BUILTIN_LAYOUTS, LAYOUT_DOCUMENT_LABELS, LAYOUT_DOCUMENT_TYPES, type LayoutDocumentType, type LayoutRef, type LetterheadDesign } from "@haben/core";
import { useAction } from "../lib/use-action.ts";
import { useFokusNachSperre } from "../lib/use-fokus-nach-sperre.ts";
import { assignLayoutFn } from "../server/functions/layouts.ts";
import { useMarkenprofil } from "./markenprofil-kontext.ts";
import { Field } from "./Field.tsx";
import type { LayoutRow } from "./LayoutsCard.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";

const artFor = (type: LayoutDocumentType) => (type === "mahnung" ? "mahnung" : "beleg");
const refValue = (ref: LayoutRef) => `${ref.kind}:${ref.id}`;
const parseRef = (value: string): LayoutRef => {
  const [kind, id] = value.split(":") as [LayoutRef["kind"], string];
  return { kind, id };
};
/** Meldung nach dem Zuordnen; die Musteransicht nutzt sie nach dem Übernehmen */
export const GESPEICHERT = "Gespeichert. Gilt für alles, was ab jetzt erzeugt wird.";

/**
 * Die Wahl je Belegart; die Musteransicht darüber wählt für alle Belegarten auf einmal. Abweichend für eine Belegart,
 * aufgesperrt über die Musteransicht oder das Ausklappen.
 */
export function LayoutZuordnung({ design, layouts }: { design: LetterheadDesign; layouts: LayoutRow[] }) {
  const router = useRouter();
  const assign = useServerFn(assignLayoutFn);
  const profil = useMarkenprofil();
  const { busy, notice, run } = useAction();
  useFokusNachSperre(busy);

  const onAssign = (type: LayoutDocumentType, value: string) =>
    run(async () => {
      await assign({ data: { type, ref: parseRef(value), profil } });
      // sync: Die Auswahl zeigt die gespeicherte Zuordnung, bei der Meldung also schon die neue
      await router.invalidate({ sync: true });
    }, GESPEICHERT);

  return (
    <details className="layouts-je-beleg">
      <summary>Je Belegart abweichend wählen</summary>
      <table className="layouts-table">
        <thead>
          <tr>
            <th scope="col">Belegart</th>
            <th scope="col">Layout</th>
          </tr>
        </thead>
        <tbody>
          {LAYOUT_DOCUMENT_TYPES.map((type) => (
            <tr key={type}>
              <td>{LAYOUT_DOCUMENT_LABELS[type]}</td>
              <td>
                <Field label={`Layout für ${LAYOUT_DOCUMENT_LABELS[type]}`} hideLabel>
                  {(control) => (
                    <select {...control} value={refValue(design.layouts[type])} disabled={busy} onChange={(event) => void onAssign(type, event.target.value)}>
                      {BUILTIN_LAYOUTS.map((entry) => (
                        <option key={entry.id} value={refValue(entry)}>
                          {entry.name} (eingebaut)
                        </option>
                      ))}
                      {layouts
                        .filter((layout) => layout.art === artFor(type))
                        .map((layout) => (
                          <option key={layout.id} value={`eigen:${layout.id}`}>
                            {layout.name}
                          </option>
                        ))}
                    </select>
                  )}
                </Field>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <NoticeBanner notice={notice} />
    </details>
  );
}
