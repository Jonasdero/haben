import { PLAN_TEMPLATES_MAX, type PlanTemplate } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { useAction } from "../lib/use-action.ts";
import { savePlanTemplateSettings } from "../server/functions/company.ts";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { parsePlanRows, PaymentPlanFields, toPlanRows, type PlanRowState } from "./PaymentPlanFields.tsx";
import { Field } from "./Field.tsx";
import { nachPruefung } from "../lib/felder-pruefen.ts";
import { AddButton } from "./AddButton.tsx";

interface TemplateState {
  key: number;
  name: string;
  rows: PlanRowState[];
}

let nextKey = 1;

const toState = (templates: PlanTemplate[]): TemplateState[] => templates.map((t) => ({ key: nextKey++, name: t.name, rows: toPlanRows(t.rows) }));

/** Vorlagen für den Zahlungsplan im Angebot, z. B. „30/40/30“ und „50/50“; im Angebot unter „Vorlage übernehmen“ */
export function PlanTemplatesCard({ templates }: { templates: PlanTemplate[] }) {
  const router = useRouter();
  const save = useServerFn(savePlanTemplateSettings);
  const { busy, notice, setNotice, run } = useAction();
  const [items, setItems] = useState(() => toState(templates));
  const parsed = items.map((item) => ({ name: item.name.trim(), ...parsePlanRows(item.rows) }));
  const valid = parsed.every((p) => p.valid && p.name !== "" && p.rows.length > 0);
  const update = (key: number, patch: Partial<TemplateState>) => setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Den Namen meldet sein Feld (required), die Zahlungen PaymentPlanFields; hier nur, was keine Zeile zeigt
    if (!valid) {
      setNotice({ tone: "danger", text: "Jede Vorlage braucht einen Namen und mindestens eine Zahlung mit Anteil." });
      return;
    }
    void run(async () => {
      await save({ data: parsed.map(({ name, rows }) => ({ name, rows })) });
      await router.invalidate();
    }, "Vorlagen gespeichert. Angebote übernehmen eine Kopie; schon geschriebene bleiben, wie sie sind.");
  }

  return (
    <form noValidate className="card" onSubmit={nachPruefung(onSubmit)} aria-labelledby="plan-templates-heading">
      <h2 id="plan-templates-heading">Vorlagen für den Zahlungsplan</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Häufige Zahlungspläne für Angebote, je Zahlung ein Prozentsatz oder fester Betrag; die letzte ist immer der Rest. Im Angebot übernimmst du sie unter
        „Vorlage übernehmen“.
      </p>
      <NoticeBanner notice={notice} />
      {items.map((item, index) => (
        <fieldset key={item.key} className="choice-group">
          <legend className="visually-hidden">Vorlage {index + 1}</legend>
          <div className="actions" style={{ alignItems: "end" }}>
            <Field label="Name der Vorlage" style={{ flex: "1 1 12em" }}>
              {(control) => <input {...control} value={item.name} maxLength={60} required onChange={(e) => update(item.key, { name: e.target.value })} />}
            </Field>
            <button type="button" className="btn btn-danger" onClick={() => setItems((prev) => prev.filter((i) => i.key !== item.key))}>
              Vorlage entfernen
            </button>
          </div>
          <PaymentPlanFields id={`vorlage-${item.key}`} rows={item.rows} onChange={(rows) => update(item.key, { rows })} />
        </fieldset>
      ))}
      {/* Bei der Höchstzahl steht die Grenze an der Stelle des Knopfs, über der Knopfzeile (DESIGN.md, Gesperrte Knöpfe) */}
      {items.length >= PLAN_TEMPLATES_MAX && (
        <p className="small muted" style={{ margin: 0 }}>
          Höchstens {PLAN_TEMPLATES_MAX} Vorlagen.
        </p>
      )}
      {items.length < PLAN_TEMPLATES_MAX && (
        <AddButton flush onClick={() => setItems((prev) => [...prev, { key: nextKey++, name: "", rows: [] }])}>
          Vorlage hinzufügen
        </AddButton>
      )}
      <div className="actions" style={{ flexWrap: "wrap" }}>
        <button type="submit" className="btn" disabled={busy}>
          Vorlagen speichern
        </button>
      </div>
    </form>
  );
}
