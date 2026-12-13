import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { RECURRING_FORM_ID, RecurringForm } from "../../../../components/RecurringForm.tsx";
import { getRecurringForm, saveRecurring } from "../../../../server/functions/recurring.ts";
import { NoticeBanner } from "../../../../components/NoticeBanner.tsx";
import { useAction } from "../../../../lib/use-action.ts";

export const Route = createFileRoute("/_app/rechnungen/wiederkehrend/neu")({
  loader: () => getRecurringForm(),
  head: () => ({ meta: [{ title: "Neue wiederkehrende Rechnung · Haben" }] }),
  component: NewRecurringPage,
});

/** Erster Tag des nächsten Monats als Vorschlag */
function nextMonthStart(today: string): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

function NewRecurringPage() {
  const { contacts, textBlocks, units, defaults, today } = Route.useLoaderData();
  const navigate = useNavigate();
  const save = useServerFn(saveRecurring);
  const { busy, notice, run } = useAction();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/rechnungen/wiederkehrend">Wiederkehrende Rechnungen</Link> › Neu
          </div>
          <h1>Neue Vorlage</h1>
        </div>
        <div className="actions editor-actions">
          <button type="submit" form={RECURRING_FORM_ID} className="btn btn-primary" disabled={busy}>
            Vorlage anlegen
          </button>
        </div>
      </div>
      <NoticeBanner notice={notice} />
      <RecurringForm
        initial={{
          name: "",
          active: true,
          contactId: "",
          format: defaults.format,
          paymentTermDays: defaults.paymentTermDays,
          intro: "",
          note: "",
          propertyRetention: false,
          groupedNumbering: false,
          taxTreatment: defaults.kleinunternehmer ? "kleinunternehmer" : "regulaer",
          taxDetails: null,
          exemptionReason: "",
          priceMode: "netto",
          lines: [{ description: "", detail: "", quantity: 1000, unit: "Psch.", unitPrice: 0, taxRate: defaults.kleinunternehmer ? 0 : 1900 }],
          recurrence: "P1M",
          nextDate: nextMonthStart(today),
          endDate: null,
          servicePeriod: "laufend",
          mode: "entwurf",
          sendByMail: false,
          paymentMethod: "ueberweisung",
        }}
        contacts={contacts}
        textBlocks={textBlocks}
        units={units}
        kleinunternehmer={defaults.kleinunternehmer}
        busy={busy}
        run={run}
        onSubmit={async (values) => {
          const result = await save({ data: { id: null, recurring: values } });
          await navigate({ to: "/rechnungen/wiederkehrend/$id", params: { id: result.id } });
        }}
      />
    </>
  );
}
