import type { RefObject } from "react";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

/** Rückfrage, bevor Haben Pakete aus dem Netz lädt; erst „Pakete laden“ schickt die Freigabe mit */
export function PackageDialog({
  packages,
  fokusDanach,
  onConfirm,
  onClose,
}: {
  packages: string[] | null;
  /** Womit die Datei hochgeladen wurde, siehe ConfirmDialog */
  fokusDanach: RefObject<HTMLElement | null>;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      open={packages !== null}
      title="Pakete aus dem Netz laden?"
      confirmLabel="Pakete laden und prüfen"
      danger
      fokusDanach={fokusDanach}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <p>Das Layout braucht diese Typst-Pakete aus Typst Universe, die Abhängigkeiten eingeschlossen:</p>
      <ul className="mono">
        {packages?.map((spec) => (
          <li key={spec}>{spec}</li>
        ))}
      </ul>
      <p>
        Pakete sind fremder Code. Haben speichert genau diese Versionen und setzt danach ohne Netz. Bestätige nur, wenn du der Vorlage und ihren Paketen
        vertraust. Ändert sich die Vorlage, fragt Haben erneut.
      </p>
    </ConfirmDialog>
  );
}
