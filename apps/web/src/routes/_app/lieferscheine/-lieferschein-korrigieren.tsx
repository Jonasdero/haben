import { useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useAction } from "../../../lib/use-action.ts";
import type { getDeliveryNoteDetail } from "../../../server/functions/delivery-notes.ts";
import { cancelDeliveryNoteFn, correctDeliveryNoteFn } from "../../../server/functions/delivery-notes.ts";

export type FinalDeliveryNote = Extract<Awaited<ReturnType<typeof getDeliveryNoteDetail>>, { status: "final" }>;

/**
 * Storno oder Korrektur eines festgeschriebenen Lieferscheins (#2711); die Korrektur öffnet gleich ihren Entwurf. Zwei
 * Wege mit ähnlicher Folge, deshalb steht unter jedem Knopf, was er tut (DESIGN.md, Knöpfe).
 */
export function LieferscheinKorrigieren({ data }: { data: FinalDeliveryNote }) {
  const router = useRouter();
  const navigate = useNavigate();
  const cancel = useServerFn(cancelDeliveryNoteFn);
  const correct = useServerFn(correctDeliveryNoteFn);
  const { busy, notice, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const onCancel = () =>
    run(async () => {
      setConfirming(false);
      await cancel({ data: data.id });
      await router.invalidate();
    });
  const onCorrect = () =>
    run(async () => {
      const draft = await correct({ data: data.id });
      await navigate({ to: "/lieferscheine/$id", params: { id: draft.id } });
    });
  return (
    <section className="card" aria-labelledby="amend-heading">
      <h2 id="amend-heading">Korrigieren</h2>
      <NoticeBanner notice={notice} />
      <p className="small muted" style={{ margin: 0 }}>
        Festgeschriebene Lieferscheine bleiben unverändert.
      </p>
      <ConfirmDialog
        open={confirming}
        title="Lieferschein stornieren?"
        confirmLabel="Stornieren"
        danger
        facts={[
          { label: "Nummer", value: data.number ?? "–" },
          { label: data.confirmation || data.contactId ? "Kunde" : "Empfänger", value: data.customer },
          { label: "Lieferdatum", value: formatDate(data.deliveryDate) },
        ]}
        onConfirm={onCancel}
        onClose={() => setConfirming(false)}
      >
        Der Lieferschein bleibt mit seinem PDF erhalten und ist danach als storniert erkennbar.
        {data.confirmation && " Seine Mengen zählen nicht mehr als geliefert."}
      </ConfirmDialog>
      <div className="actions">
        <div className="korrektur-aktion">
          <button type="button" className="btn btn-danger" onClick={() => setConfirming(true)} disabled={busy} aria-describedby="lieferschein-storno-hinweis">
            Stornieren
          </button>
          <p id="lieferschein-storno-hinweis" className="field-hint">
            Hebt die Lieferung ganz auf: Der Lieferschein bleibt
            {data.confirmation ? ", seine Mengen zählen wieder als offen." : " und ist als storniert erkennbar."}
          </p>
        </div>
        <div className="korrektur-aktion">
          <button type="button" className="btn" onClick={onCorrect} disabled={busy} aria-describedby="lieferschein-korrektur-hinweis">
            Korrigieren
          </button>
          <p id="lieferschein-korrektur-hinweis" className="field-hint">
            Legt einen Entwurf mit denselben {data.confirmation ? "Mengen" : "Positionen"} an. Festgeschrieben ersetzt er diesen Lieferschein.
          </p>
        </div>
      </div>
    </section>
  );
}
