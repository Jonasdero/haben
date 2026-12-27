import { type Cents, formatEuro } from "@haben/core";
import type { RefObject } from "react";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

/** Rückfrage beim Festschreiben, wenn „Regulär“ einen Anteil zu 0 % enthält (#3550) */
export function NullsatzDialog({
  netto,
  fokusDanach,
  onClose,
  onConfirm,
}: {
  netto: Cents;
  /** Der Knopf „Festschreiben“, siehe ConfirmDialog */
  fokusDanach: RefObject<HTMLElement | null>;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <ConfirmDialog
      open
      title="Rechnung mit 0 % festschreiben?"
      confirmLabel="Trotzdem festschreiben"
      facts={[{ label: "Netto zu 0 %", value: formatEuro(netto), strong: true }]}
      fokusDanach={fokusDanach}
      onClose={onClose}
      onConfirm={onConfirm}
    >
      <p>
        0 % gilt nur für Photovoltaik nach § 12 Abs. 3 UStG. Haben meldet die Positionen in Kz 87 und führt sie in der E-Rechnung mit der Steuerkategorie Z
        (Nullsatz). Durchlaufende Posten und steuerfreie Umsätze gehören nicht hierher.
      </p>
      <p>Bei Abbruch bleibt die Rechnung als Entwurf gespeichert.</p>
    </ConfirmDialog>
  );
}
