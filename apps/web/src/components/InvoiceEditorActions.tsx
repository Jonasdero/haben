import { useRef } from "react";
import { ActionBar } from "./ActionBar.tsx";
import { PreviewButton, type DocumentPreview } from "./DocumentPreview.tsx";
import { FINALIZE_HINT, FINALIZE_HINT_ID } from "./InvoiceEditorHinweise.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "./MoreActionsMenu.tsx";
import type { InvoiceEditorModel } from "./use-invoice-editor.ts";

// Leiste unten im Editor: Weitere Aktionen, Vorschau, Speichern und Festschreiben

/**
 * Das Menü ⋯ von Kopf und Leiste: Entwurf als PDF, Kopieren und, nur für einen gespeicherten Entwurf, Entwurf löschen
 * (rot und abgesetzt)
 */
export function entwurfMenue(editor: InvoiceEditorModel, onCopy: (() => void) | null): ActionMenuItem[] {
  const { busy, dirty, id, onDraftPdf, setConfirmingDelete } = editor;
  return [
    // Sagt, was passiert: herunterladen, bei Änderungen vorher speichern (#355)
    {
      key: "pdf",
      label: dirty ? "Speichern und PDF herunterladen" : "Entwurf als PDF herunterladen",
      icon: "invoice" as const,
      disabled: busy,
      onSelect: onDraftPdf,
    },
    ...(onCopy ? [{ key: "kopieren", label: "Kopieren", icon: "plus" as const, disabled: busy, onSelect: onCopy }] : []),
    ...(id
      ? [
          {
            key: "loeschen",
            label: "Entwurf löschen",
            icon: "trash" as const,
            danger: true,
            trenner: true,
            disabled: busy,
            onSelect: () => setConfirmingDelete(true),
          },
        ]
      : []),
  ];
}

export function InvoiceEditorActions({ editor, preview, onCopy }: { editor: InvoiceEditorModel; preview: DocumentPreview; onCopy: (() => void) | null }) {
  const { busy, dirty, onFinalize } = editor;
  const barPreviewBtn = useRef<HTMLButtonElement>(null);
  return (
    <ActionBar>
      <MoreActionsMenu items={entwurfMenue(editor, onCopy)} />
      {/* triggerRef bleibt der Knopf im Kopf: Anheften, Ausblenden und Schließen geben den Fokus dorthin zurück, und
          anheften lässt sich nur am Laptop. Die Überblendung am Handy merkt sich den Knopf in der Leiste als Auslöser;
          Safari fokussiert Knöpfe beim Tippen nicht, deshalb hier ausdrücklich */}
      <PreviewButton
        preview={{
          ...preview,
          triggerRef: barPreviewBtn,
          openOverlay: () => {
            barPreviewBtn.current?.focus({ preventScroll: true });
            preview.openOverlay();
          },
        }}
      />
      <button type="submit" form="invoice-form" className="btn" disabled={busy || !dirty}>
        Speichern
      </button>
      <button type="button" className="btn btn-primary" title={FINALIZE_HINT} aria-describedby={FINALIZE_HINT_ID} disabled={busy} onClick={onFinalize}>
        Festschreiben
      </button>
    </ActionBar>
  );
}
