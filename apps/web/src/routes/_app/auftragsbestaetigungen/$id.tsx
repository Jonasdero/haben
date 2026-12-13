import { formatCurrency } from "@haben/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { DeliveryNotesCard } from "../../../components/DeliveryNotesCard.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useBereichAktiv } from "../../../lib/use-bereich.ts";
import { getOrderConfirmationDetail } from "../../../server/functions/order-confirmations.ts";

/** Festgeschriebene Auftragsbestätigung mit ihren Lieferscheinen (#2479) */
export const Route = createFileRoute("/_app/auftragsbestaetigungen/$id")({
  loader: ({ params }) => getOrderConfirmationDetail({ data: params.id }),
  head: ({ loaderData }) => ({ meta: [{ title: `Auftragsbestätigung ${loaderData?.confirmation.number ?? ""} · Haben` }] }),
  component: OrderConfirmationPage,
});

function OrderConfirmationPage() {
  const { confirmation, deliveryNotes } = Route.useLoaderData();
  const schreiben = useBereichAktiv("rechnungserstellung");
  // Ausgeblendete Lieferscheine (Einstellungen › Bereiche) nehmen den Knopf mit; vorhandene bleiben sichtbar
  const lieferscheine = useBereichAktiv("/lieferscheine");
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/auftragsbestaetigungen">Auftragsbestätigungen</Link> › Auftragsbestätigung
          </div>
          <h1>Auftragsbestätigung {confirmation.number}</h1>
        </div>
        <div className="actions">
          <a className="btn" href={`/api/auftragsbestaetigung/${confirmation.id}`}>
            PDF herunterladen
          </a>
        </div>
      </div>
      <div className="grid-main">
        <section className="card" aria-labelledby="facts-heading">
          <h2 id="facts-heading">Angaben</h2>
          <dl className="facts">
            <dt>Kunde</dt>
            <dd>{confirmation.customer}</dd>
            <dt>Datum</dt>
            <dd>{formatDate(confirmation.issueDate)}</dd>
            {confirmation.quoteId && (
              <>
                <dt>Angebot</dt>
                <dd>
                  <Link to="/angebote/$id" params={{ id: confirmation.quoteId }}>
                    Zum Angebot
                  </Link>
                </dd>
              </>
            )}
            <dt>Brutto</dt>
            <dd className="amount">{formatCurrency(confirmation.gross, confirmation.currency)}</dd>
          </dl>
        </section>
        {(lieferscheine || deliveryNotes.length > 0) && (
          <DeliveryNotesCard notes={deliveryNotes} confirmationId={confirmation.id} canCreate={schreiben && lieferscheine} />
        )}
      </div>
    </>
  );
}
