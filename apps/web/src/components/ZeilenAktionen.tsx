import { useRouter } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { ButtonTip } from "./ButtonTip.tsx";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Icon } from "./Icon.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "./MoreActionsMenu.tsx";
import { NewTabLink } from "./NewTabLink.tsx";
import { useTeilen } from "./Teilen.tsx";

export type ZeilenAktionenProps = {
  /** Eindeutiger Name des Belegs für `aria-label`, z. B. „Rechnung 2026-001“ oder „Entwurf, Muster GmbH“ */
  name: string;
  /** PDF-Endpunkt ohne `?download` (Inline-Ansicht zum Drucken); mit `?download` wird die Datei geladen */
  pdfUrl?: string;
  /** Pfade der Dateien, die „Teilen“ weitergibt (#4054); bei Entwürfen keine */
  teilen?: readonly string[] | undefined;
  /** Zusätzliche kontextabhängige Aktionen für das `⋯`-Menü (z. B. Öffnen, Duplizieren) */
  items: ActionMenuItem[];
  /** Sperrt alle Menüaktionen, solange eine Aktion läuft (z. B. Duplizieren) */
  busy?: boolean;
};

/**
 * Baut die Einträge für das `⋯`-Menü einer Belegzeile.
 * Auf schmalen Bildschirmen kommen „PDF herunterladen“ und „Drucken“ nach vorn ins Menü,
 * weil die beiden Direktknöpfe dort per CSS ausgeblendet sind. „Teilen“ steht in jeder Breite im Menü.
 */
export function baueZeilenMenue({
  pdfUrl,
  items,
  includePdf = false,
  busy = false,
  onTeilen,
}: {
  pdfUrl?: string;
  items: ActionMenuItem[];
  includePdf?: boolean;
  busy?: boolean;
  onTeilen?: (() => void) | undefined;
}): ActionMenuItem[] {
  const rest = busy ? items.map((item) => (item.href ? item : { ...item, disabled: true })) : items;
  const teilen: ActionMenuItem[] = onTeilen ? [{ key: "share", label: "Teilen", icon: "share", onSelect: onTeilen }] : [];
  const pdfItems: ActionMenuItem[] =
    includePdf && pdfUrl
      ? [
          { key: "pdf-download", label: "PDF herunterladen", icon: "download", href: `${pdfUrl}?download` },
          ...teilen,
          { key: "pdf-print", label: "Drucken", icon: "printer", href: pdfUrl, newTab: true },
        ]
      : teilen;
  if (pdfItems.length === 0) return rest;
  if (rest.length === 0) return pdfItems;
  return [...pdfItems, { ...rest[0]!, trenner: true }, ...rest.slice(1)];
}

/**
 * Kompakte Schnellaktionen rechts in einer Beleglisten-Zeile (#3468):
 * Herunterladen, Drucken (neues Tab mit Inline-PDF) und `⋯`-Menü.
 * Steht als Geschwisterelement neben dem `<Link className="table-row">` in `.doc-wrap`,
 * damit keine interaktiven Elemente in einem `<a>` verschachtelt werden.
 */
export function ZeilenAktionen({ name, pdfUrl, teilen, items, busy = false }: ZeilenAktionenProps) {
  const { teilen: onTeilen, dialog } = useTeilen(teilen);
  const menueItems = baueZeilenMenue({ pdfUrl, items, includePdf: false, busy, onTeilen });
  const schmalMenueItems = baueZeilenMenue({ pdfUrl, items, includePdf: true, busy, onTeilen });

  return (
    <div className="zeilen-aktionen">
      {pdfUrl && (
        <>
          <a href={`${pdfUrl}?download`} className="btn btn-icon btn-ghost zeilen-aktionen-direkt" aria-label={`PDF herunterladen: ${name}`}>
            <Icon name="download" size={16} />
            <ButtonTip>PDF herunterladen</ButtonTip>
          </a>
          <NewTabLink href={pdfUrl} className="btn btn-icon btn-ghost zeilen-aktionen-direkt" aria-label={`Drucken: ${name}`}>
            <Icon name="printer" size={16} />
            <ButtonTip>Drucken</ButtonTip>
          </NewTabLink>
        </>
      )}
      <div className="zeilen-aktionen-menue-desktop">
        <MoreActionsMenu label={`Weitere Aktionen: ${name}`} items={menueItems} ghost schwebend />
      </div>
      <div className="zeilen-aktionen-menue-mobil">
        <MoreActionsMenu label={`Aktionen: ${name}`} items={schmalMenueItems} ghost schwebend />
      </div>
      {dialog}
    </div>
  );
}

/** „Entwurf löschen“ im Menü einer Belegzeile: rot und durch eine Linie abgesetzt am Ende, öffnet erst die Rückfrage (DESIGN.md, Menüknopf) */
export function entwurfLoeschenPunkt(onSelect: () => void): ActionMenuItem {
  return { key: "delete", label: "Entwurf löschen", icon: "trash", danger: true, trenner: true, onSelect };
}

type Entwurf = { id: string; kunde?: string };

/**
 * „Entwurf löschen“ aus einer Belegliste: `fragen` merkt sich den Entwurf für die Rückfrage, nach dem Bestätigen löscht
 * `entfernen` ihn und die Liste lädt neu. Fehler meldet die Seite über `run` (useAction).
 */
export function useEntwurfLoeschen(entfernen: (id: string) => Promise<unknown>, run: (arbeit: () => Promise<unknown>) => Promise<boolean>) {
  const router = useRouter();
  const [entwurf, fragen] = useState<Entwurf | null>(null);
  const bestaetigen = () => {
    if (!entwurf) return;
    void run(async () => {
      await entfernen(entwurf.id);
      await router.invalidate();
    });
  };
  return { entwurf, fragen, bestaetigen, schliessen: () => fragen(null) };
}

/** Rückfrage vor dem Löschen eines Entwurfs aus der Liste, mit dem Text des Editors als `children` */
export function EntwurfLoeschenDialog({ loeschen, children }: { loeschen: ReturnType<typeof useEntwurfLoeschen>; children: ReactNode }) {
  return (
    <ConfirmDialog
      open={loeschen.entwurf !== null}
      title="Entwurf löschen?"
      confirmLabel="Entwurf löschen"
      danger
      onConfirm={loeschen.bestaetigen}
      onClose={loeschen.schliessen}
    >
      {children}
    </ConfirmDialog>
  );
}
