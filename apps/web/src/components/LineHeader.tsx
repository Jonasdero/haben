import type { ReactNode } from "react";
import { ButtonTip } from "./ButtonTip.tsx";
import { Icon } from "./Icon.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "./MoreActionsMenu.tsx";

// Bausteine der Linie über einer Position (#355): Griff, Nummer, Zusatz und am Ende Menü und Mülleimer. Rechnung und
// Angebot und der Eingangsbeleg nutzen sie, der Dauerbeleg soll folgen; das Aussehen steht in DESIGN.md unter „Positionen“

/**
 * Nummer der Position wie die Spalte „Pos.“ auf dem Blatt (3, im Angebot 1a, gegliedert 2.1); vorgelesen nennt sie der Griff.
 * Mit `pos` steht „Pos.“ davor, gedämpft, damit die Zahl der Anker bleibt
 */
export function LineNumber({ nummer, pos = false }: { nummer: string | null; pos?: boolean }) {
  return (
    <span className="line-number" aria-hidden="true">
      {pos && nummer !== null && <span className="line-number-pos">Pos. </span>}
      {nummer}
    </span>
  );
}

/**
 * Linie über einer Position oder Überschrift: vorn der Griff (oder sein freier Platz) und die Nummer, dahinter ein Zusatz
 * wie „Optional“ oder „Preis ausgeblendet“, am Ende die Aktionen. Ohne `nummer` steht keine; `null` hält ihren Platz frei,
 * etwa an einer Überschrift ohne Positionen. `pos` schreibt „Pos.“ vor die Nummer einer Position, nicht vor die einer Gruppe
 */
export function LineHeader(props: { griff: ReactNode; nummer?: string | null; pos?: boolean; zusatz?: ReactNode; aktionen?: ReactNode }) {
  const { griff, nummer, pos, zusatz, aktionen } = props;
  return (
    <div className="line-header">
      {griff}
      {nummer !== undefined && <LineNumber nummer={nummer} pos={pos} />}
      {zusatz}
      {aktionen}
    </div>
  );
}

/**
 * Mit dem Mülleimer verschwindet der Knopf, der den Fokus hat. Ihn nimmt dann `danach`, sonst der nächste Knopf davor in
 * der Liste (⋯ oder Mülleimer einer Linie), sonst der danach (docs/barrierefreiheit.md: das nächste sinnvolle Element)
 */
function fokusNachEntfernen(knopf: HTMLElement, danach?: () => HTMLElement | null | undefined): () => void {
  const zeile = knopf.closest(".line-row, .position-row");
  // Rechnung und Angebot (.positionen-beleg-rahmen), Eingangsbeleg (.positionen)
  const liste = knopf.closest(".positionen-beleg-rahmen, .positionen") ?? document;
  const knoepfe = [...liste.querySelectorAll<HTMLElement>(".line-header button, .line-row > .btn-danger")].filter((b) => b !== knopf && !zeile?.contains(b));
  const davor = knoepfe.filter((b) => b.compareDocumentPosition(knopf) & Node.DOCUMENT_POSITION_FOLLOWING);
  const kandidaten = [...davor.reverse(), ...knoepfe.filter((b) => !davor.includes(b))];
  return () => (danach?.() ?? kandidaten.find((b) => b.isConnected))?.focus();
}

/** Mülleimer am Ende einer Position, Überschrift oder Zwischensumme; `tip` zeigt beim Zeigen darauf, was er tut */
export function RemoveButton(props: { name: string; tip?: string; onClick: () => void; danach?: () => HTMLElement | null | undefined }) {
  const { name, tip, onClick, danach } = props;
  return (
    <button
      type="button"
      className="btn btn-ghost btn-icon btn-danger"
      aria-label={name}
      onClick={(event) => {
        const fokus = fokusNachEntfernen(event.currentTarget, danach);
        onClick();
        // Erst nach dem Zeichnen ist klar, welche Knöpfe bleiben
        requestAnimationFrame(fokus);
      }}
    >
      <Icon name="trash" size={16} />
      {tip && <ButtonTip>{tip}</ButtonTip>}
    </button>
  );
}

/**
 * Menü ⋯ und Mülleimer einer Position, in dieser Folge: So steht der Mülleimer in einer Flucht mit dem von Überschrift und
 * Zwischensumme. `art` und `nummer` benennen sie („Position 2“, Tipp am Mülleimer „Position entfernen“). Ohne `entfernen`
 * fehlt der Mülleimer (DESIGN.md, Gesperrte Knöpfe). Mit `platzHalten` bleibt dann sein Platz frei, damit das Menü in einer
 * Flucht mit dem der übrigen Positionen steht, etwa an einer Hauptposition mit Alternativen. An der einzigen Position rückt
 * ⋯ ans Ende, und die Linie reicht bis dorthin. Das Menü schwebt fest über der Seite und rückt am Fensterrand ein: Am Handy
 * wäre es sonst breiter als der Platz links von ⋯
 */
export function LineActions(props: { art: string; nummer: string; menue: ActionMenuItem[]; entfernen: (() => void) | null; platzHalten?: boolean }) {
  const { art, nummer, menue, entfernen, platzHalten = false } = props;
  return (
    <div className="line-actions">
      {menue.length > 0 && <MoreActionsMenu label={`Mehr zu ${art} ${nummer}`} items={menue} ghost schwebend />}
      {entfernen ? (
        <RemoveButton name={`${art} ${nummer} entfernen`} tip={`${art} entfernen`} onClick={entfernen} />
      ) : (
        platzHalten && <span className="btn-icon" aria-hidden="true" />
      )}
    </div>
  );
}
