import { formatDecimal, formatEuro } from "@haben/core";
import { useState } from "react";
import { ArticleDialog } from "./ArticleDialog.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { EuSchwelleDialog } from "./EuSchwelleDialog.tsx";
import { FestschreibenHinweise } from "./FestschreibenHinweise.tsx";
import { FINALIZE_DIALOG_TEXT } from "./InvoiceEditorHinweise.tsx";
import { NewContactDialog } from "./NewContactDialog.tsx";
import { NullsatzDialog } from "./NullsatzDialog.tsx";
import { UmsatzgrenzeDialog } from "./UmsatzgrenzeDialog.tsx";
import type { InvoiceEditorModel } from "./use-invoice-editor.ts";

// Dialoge des Editors: Festschreiben, 0 %, Umsatzgrenze, EU-Schwelle, Entwurf löschen, neuer Kunde und neuer Artikel

export function InvoiceEditorDialogs({ editor }: { editor: InvoiceEditorModel }) {
  const {
    chooseContact,
    confirming,
    confirmingDelete,
    contact,
    currencyCode,
    deleteNow,
    earlierThanLast,
    euKunde,
    finalizeNow,
    newArticle,
    newContactName,
    nextNumber,
    numberDate,
    pickArticle,
    previewGross,
    quote,
    setConfirming,
    setConfirmingDelete,
    setNewArticle,
    setNewContactName,
    units,
    ustIdPruefen,
  } = editor;
  // Sperrt die USt-IdNr. des Kunden das Festschreiben, geht der Knopf erst, wenn sie am Kontakt stimmt (#2004)
  const [ustIdSperrt, setUstIdSperrt] = useState(false);
  return (
    <>
      <ConfirmDialog
        open={confirming}
        title={`${quote ? "Angebot" : "Rechnung"} festschreiben?`}
        confirmLabel="Festschreiben"
        gesperrt={!quote && ustIdSperrt}
        facts={[
          { label: "Nummer", value: nextNumber },
          ...(contact ? [{ label: "Kunde", value: contact.name }] : []),
          { label: "Betrag", value: currencyCode === "EUR" ? formatEuro(previewGross) : `${formatDecimal(previewGross)} ${currencyCode}`, strong: true },
        ]}
        onConfirm={finalizeNow}
        onClose={() => setConfirming(false)}
      >
        {quote ? (
          <>
            <p>Das Angebot bekommt sein PDF. Gebucht wird nichts.</p>
            <p>Danach ist das Angebot nicht mehr änderbar; für ein geändertes legst du eine neue Revision an.</p>
          </>
        ) : (
          <>
            <FestschreibenHinweise
              open={confirming}
              earlierThanLast={earlierThanLast}
              numberDate={numberDate}
              ustId={ustIdPruefen}
              euKunde={euKunde}
              onSperre={setUstIdSperrt}
            />
            <p>{FINALIZE_DIALOG_TEXT}</p>
            <p>Danach ist die Rechnung nicht mehr änderbar; Korrekturen laufen über Storno oder Rechnungskorrektur.</p>
          </>
        )}
      </ConfirmDialog>
      {!quote && <Rueckfragen editor={editor} />}
      <ConfirmDialog
        open={confirmingDelete}
        title="Entwurf löschen?"
        confirmLabel="Entwurf löschen"
        danger
        onConfirm={deleteNow}
        onClose={() => setConfirmingDelete(false)}
      >
        <p>Der Entwurf{contact ? ` für ${contact.name}` : ""} wird endgültig entfernt. Das lässt sich nicht rückgängig machen.</p>
      </ConfirmDialog>
      <NewContactDialog
        rolle="kunde"
        name={newContactName}
        onSaved={(saved) => chooseContact(saved.id, saved)}
        onPickExisting={(id) => chooseContact(id)}
        onClose={() => setNewContactName(null)}
      />
      <ArticleDialog
        units={units}
        open={newArticle !== null}
        prefill={newArticle?.prefill ?? {}}
        onSaved={(article) => {
          if (newArticle) pickArticle(newArticle.lineKey, article);
        }}
        onClose={() => setNewArticle(null)}
      />
    </>
  );
}

/**
 * Rückfragen des Servers beim Festschreiben einer Rechnung; jede gibt weiter, was davor schon bestätigt wurde, und beim
 * Schließen den Fokus an „Festschreiben“ zurück (#4135)
 */
function Rueckfragen({ editor }: { editor: InvoiceEditorModel }) {
  const { euSchwellenfrage, festschreibenRef, finalizeSaved, nullsatzfrage, run, setEuSchwellenfrage, setNullsatzfrage, setUmsatzwarnung, umsatzwarnung } =
    editor;
  return (
    <>
      {nullsatzfrage && (
        <NullsatzDialog
          netto={nullsatzfrage.netto}
          fokusDanach={festschreibenRef}
          onClose={() => setNullsatzfrage(null)}
          onConfirm={() => void run(() => finalizeSaved(nullsatzfrage.id, nullsatzfrage.version, { ...nullsatzfrage.bestaetigt, nullsatz: true }))}
        />
      )}
      {umsatzwarnung && (
        <UmsatzgrenzeDialog
          warnung={umsatzwarnung}
          action="festschreiben"
          fokusDanach={festschreibenRef}
          onClose={() => setUmsatzwarnung(null)}
          onConfirm={() => void run(() => finalizeSaved(umsatzwarnung.id, umsatzwarnung.version, { ...umsatzwarnung.bestaetigt, umsatzgrenze: umsatzwarnung }))}
        >
          <p>Bei Abbruch bleibt die Rechnung als Entwurf gespeichert.</p>
        </UmsatzgrenzeDialog>
      )}
      {euSchwellenfrage && (
        <EuSchwelleDialog
          jahr={euSchwellenfrage.jahr}
          stand={euSchwellenfrage.stand}
          fokusDanach={festschreibenRef}
          onClose={() => setEuSchwellenfrage(null)}
          onConfirm={() =>
            void run(() => finalizeSaved(euSchwellenfrage.id, euSchwellenfrage.version, { ...euSchwellenfrage.bestaetigt, euSchwelle: euSchwellenfrage.stand }))
          }
        />
      )}
    </>
  );
}
