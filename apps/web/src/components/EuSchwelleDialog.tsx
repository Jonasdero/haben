import { EU_SCHWELLE, formatEuro } from "@haben/core";
import type { RefObject } from "react";
import type { EuSchwelleBestaetigung } from "../lib/festschreib-bestaetigung.ts";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

/** Rückfrage vor der Rechnung, die die Schwelle für Privatkunden im EU-Ausland überschreitet, und danach vor jeder weiteren (#3656) */
export function EuSchwelleDialog({
  jahr,
  stand: { vorjahr, laufend, rechnung },
  fokusDanach,
  onClose,
  onConfirm,
}: {
  /** Jahr der Leistung */
  jahr: number;
  stand: EuSchwelleBestaetigung;
  /** Der Knopf „Festschreiben“, siehe ConfirmDialog */
  fokusDanach: RefObject<HTMLElement | null>;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const imVorjahr = vorjahr > EU_SCHWELLE;
  return (
    <ConfirmDialog
      open
      title="Rechnung über der EU-Schwelle festschreiben?"
      confirmLabel="Trotzdem festschreiben"
      facts={
        imVorjahr
          ? [{ label: `Vorjahr ${jahr - 1}`, value: formatEuro(vorjahr), strong: true }]
          : [
              { label: `Bisher ${jahr}`, value: formatEuro(laufend) },
              { label: "Mit dieser Rechnung", value: formatEuro(laufend + rechnung), strong: true },
            ]
      }
      fokusDanach={fokusDanach}
      onClose={onClose}
      onConfirm={onConfirm}
    >
      <p>
        {imVorjahr
          ? `Im Vorjahr lagst du mit Privatkunden in anderen EU-Ländern über der Schwelle von ${formatEuro(EU_SCHWELLE)}. Deshalb gilt ${jahr} von der ersten Rechnung an die Umsatzsteuer im Land des Kunden.`
          : `Über ${formatEuro(EU_SCHWELLE)} im Jahr mit Privatkunden in anderen EU-Ländern gilt die Umsatzsteuer im Land des Kunden, schon für die Rechnung, die darüber führt.`}{" "}
        Haben rechnet ausländische Steuersätze noch nicht aus. Kläre die Rechnung mit deiner Steuerberatung.
      </p>
      {/* Rückwirkend gilt die Anmeldung nur nach der ersten Überschreitung (Abschn. 18j.1 Abs. 1 Satz 7 UStAE) */}
      <p>
        {imVorjahr
          ? `Bist du noch nicht zum One-Stop-Shop angemeldet, gilt eine neue Anmeldung ab dem nächsten Quartal; bis dahin meldest du die Steuer im Land des Kunden. Nur wenn du die Schwelle erst im Dezember ${jahr - 1} überschritten hast, wirkt sie bis zum 10. Januar ${jahr} noch zurück.`
          : laufend <= EU_SCHWELLE
            ? "Nächster Schritt: Melde dich beim BZSt zum One-Stop-Shop an, spätestens am 10. des Monats nach der Leistung. Dann gilt er schon für diese Rechnung."
            : "Die Frist für den One-Stop-Shop richtet sich nach der Rechnung, mit der du die Schwelle überschritten hast: Sie endet am 10. des Monats nach deren Leistung."}
      </p>
      <p>Bei Abbruch bleibt die Rechnung als Entwurf gespeichert.</p>
    </ConfirmDialog>
  );
}
