import { MAX_QUOTE_REMINDER_DAYS } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { nachPruefung } from "../lib/felder-pruefen.ts";
import { useAction } from "../lib/use-action.ts";
import { saveQuoteReminderDays } from "../server/functions/company.ts";
import { Field } from "./Field.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";

/** Wie viele Tage vor dem Ablauf „Zu erledigen“ an ein offenes Angebot erinnert (#4052) */
export function QuoteReminderCard({ days }: { days: number }) {
  const router = useRouter();
  const save = useServerFn(saveQuoteReminderDays);
  const { busy, notice, run } = useAction();
  const [value, setValue] = useState(String(days));

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = Number(value);
    void run(
      async () => {
        await save({ data: next });
        await router.invalidate();
      },
      next === 0 ? "Haben erinnert nicht mehr an ablaufende Angebote." : "Erinnerung an Angebote gespeichert.",
    );
  }

  return (
    <form noValidate className="card" onSubmit={nachPruefung(onSubmit)} aria-labelledby="quote-reminder-heading">
      <h2 id="quote-reminder-heading">Ablaufende Angebote</h2>
      <p className="small muted" style={{ margin: 0 }}>
        So viele Tage vor „Gültig bis“ steht ein offenes Angebot unter „Zu erledigen“, bis du nachfasst, der Kunde antwortet oder es abläuft. Haben sendet dabei
        nichts von selbst.
      </p>
      <div className="form-grid">
        <Field label="Tage vor dem Ablauf" hint="0 schaltet den Hinweis ab">
          {(control) => (
            <input
              {...control}
              name="quote-reminder-days"
              type="number"
              min={0}
              max={MAX_QUOTE_REMINDER_DAYS}
              step={1}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              required
            />
          )}
        </Field>
      </div>
      <div className="actions">
        <button type="submit" className="btn" disabled={busy}>
          Speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}
