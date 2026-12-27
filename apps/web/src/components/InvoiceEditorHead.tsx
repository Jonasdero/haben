import { Link } from "@tanstack/react-router";
import { Icon } from "./Icon.tsx";
import { FINALIZE_HINT, FINALIZE_HINT_ID, quoteTaxNumberHint, vorFestschreibenText } from "./InvoiceEditorHinweise.tsx";
import { entwurfMenue } from "./InvoiceEditorActions.tsx";
import { InvoiceReplacementNotice } from "./InvoiceReplacementNotice.tsx";
import { MoreActionsMenu } from "./MoreActionsMenu.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import type { DocumentPreview } from "./DocumentPreview.tsx";
import { PreviewButton } from "./PreviewButton.tsx";
import { Status } from "./Status.tsx";
import type { InvoiceEditorModel } from "./use-invoice-editor.ts";
import { NurFuerAndere, useVertrieb } from "../lib/use-rolle.tsx";

// Kopf des Editors mit Titel und Knöpfen, darunter die Hinweise vor dem Festschreiben

export function InvoiceEditorHead({ editor, preview, onCopy }: { editor: InvoiceEditorModel; preview: DocumentPreview; onCopy: (() => void) | null }) {
  const {
    replaces,
    alreadyPaid,
    assistant,
    busy,
    customerNumberIssue,
    dirty,
    geaendert,
    issues,
    kind,
    letterIssues,
    nextNumber,
    notice,
    numberLengthIssue,
    onFinalize,
    quote,
    seller,
    sellerIssues,
    taxTreatment,
    title,
  } = editor;
  // „vertrieb“ schreibt Angebote fest, Rechnungen nicht (#607)
  const darfFestschreiben = !useVertrieb() || quote;
  const currentSellerIssues = alreadyPaid || (!quote && kind !== "rechnung") ? sellerIssues.filter((i) => i !== "IBAN fehlt") : sellerIssues;
  const weitere = [
    ...new Set([
      ...(customerNumberIssue ? [customerNumberIssue.replace(/\.$/, "")] : []),
      ...(numberLengthIssue ? [numberLengthIssue.replace(/\.$/, "")] : []),
      ...(geaendert ? [] : issues.filter((i) => !i.startsWith("Firmendaten"))),
    ]),
  ];
  const blocking = currentSellerIssues.length + weitere.length > 0;
  return (
    <>
      <div className="page-head">
        <div>
          {/* „Entwurf“ sagt der Status neben dem Titel; der Pfad führt wie bei der festgeschriebenen Rechnung zur Liste */}
          <div className="eyebrow">
            {quote ? <Link to="/angebote">Angebote</Link> : <Link to="/rechnungen">Rechnungen</Link>} › {title}
          </div>
          {/* Wie bei der festgeschriebenen Rechnung steht der Status neben dem Titel: Der Ring zeigt, dass noch nichts festgeschrieben ist */}
          <div className="title-with-status">
            <h1>
              {title} {nextNumber}
            </h1>
            <Status draft>Entwurf</Status>
          </div>
        </div>
        <div className="actions editor-actions">
          <PreviewButton preview={preview} />
          <button type="submit" form="invoice-form" className="btn" disabled={busy || !dirty}>
            Speichern
          </button>
          {darfFestschreiben && (
            <button type="button" className="btn btn-primary" title={FINALIZE_HINT} aria-describedby={FINALIZE_HINT_ID} disabled={busy} onClick={onFinalize}>
              Festschreiben
            </button>
          )}
          <MoreActionsMenu items={entwurfMenue(editor, onCopy)} />
        </div>
      </div>

      {blocking && (
        <div className="banner" role="status">
          <Icon name="alert" />
          <span>
            {vorFestschreibenText(currentSellerIssues, weitere)}{" "}
            {currentSellerIssues.length > 0 && (
              <NurFuerAndere>
                <Link to="/einstellungen" search={{ bereich: "firma" }}>
                  Firmendaten ergänzen
                </Link>
              </NurFuerAndere>
            )}
          </span>
        </div>
      )}
      {quote && <QuoteTaxNumberBanner hint={quoteTaxNumberHint(seller, taxTreatment)} />}
      <LetterIssuesBanner issues={letterIssues} />
      <NoticeBanner notice={notice} />
      {replaces && <InvoiceReplacementNotice reference={replaces} />}
      {assistant && <AssistantDraftBanner assistant={assistant} />}
    </>
  );
}

/** Woher der Entwurf kommt (#3885): Festgeschrieben wird er erst, wenn der Inhaber ihn geprüft hat */
function AssistantDraftBanner({ assistant }: { assistant: string }) {
  return (
    <div className="banner banner-info" role="status" id="assistant-draft">
      <Icon name="info" />
      {/* Den Namen wählt der Client: bis 80 Zeichen, auch ohne Leerzeichen */}
      <span style={{ overflowWrap: "anywhere" }}>
        Diesen Entwurf hat der KI-Assistent „{assistant}“ angelegt. Prüfe vor dem Festschreiben Kunde, Positionen, Preise und Texte.
      </span>
    </div>
  );
}

/** Hinweis im Angebot, keine Sperre (#3831): Die eigene Nummer verlangt erst die Rechnung */
function QuoteTaxNumberBanner({ hint }: { hint: string | null }) {
  if (!hint) return null;
  return (
    <div className="banner" role="status" id="quote-tax-number-hint">
      <Icon name="alert" />
      <span>
        {hint} Ist sie beantragt, schreib in den Fußtext etwa „USt-IdNr. ist beantragt und wird nachgereicht“.{" "}
        <NurFuerAndere>
          <Link to="/einstellungen" search={{ bereich: "firma" }}>
            Firmendaten ergänzen
          </Link>
        </NurFuerAndere>
      </span>
    </div>
  );
}

/** Hinweis bei GmbH und UG, keine Sperre: fehlende Pflichtangaben für Geschäftsbriefe */
export function LetterIssuesBanner({ issues }: { issues: string[] }) {
  if (issues.length === 0) return null;
  return (
    <div className="banner" role="status" id="letter-issues">
      <Icon name="alert" />
      <span>
        Pflichtangaben für Geschäftsbriefe unvollständig (§ 35a GmbHG): {issues.join(", ")}. Festschreiben geht trotzdem, der Fuß nennt dann nur, was
        eingetragen ist.{" "}
        <NurFuerAndere>
          <Link to="/einstellungen" search={{ bereich: "firma" }} hash="company-register">
            Firmendaten ergänzen
          </Link>
        </NurFuerAndere>
      </span>
    </div>
  );
}
