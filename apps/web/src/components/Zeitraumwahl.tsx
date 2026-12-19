import { MONTHS } from "@haben/core";
import { Link, type RegisteredRouter, type ValidateLinkOptions } from "@tanstack/react-router";
import type { MouseEvent, ReactNode } from "react";
import { useFokusUeberWechsel } from "../lib/use-fokus-ueber-wechsel.ts";
import { jahrText } from "../lib/jahre.ts";
import { Field } from "./Field.tsx";
import { Icon } from "./Icon.tsx";

/** Ziel eines Pfeils mit seinem Namen für Screenreader und Tooltip, etwa „Vorjahr 2025“ */
export type Schritt<TRouter extends RegisteredRouter = RegisteredRouter, TOptions = unknown> = {
  label: string;
  link: ValidateLinkOptions<TRouter, TOptions>;
};

export interface ZeitraumwahlProps<TRouter extends RegisteredRouter = RegisteredRouter, TZurueck = unknown, TVor = unknown> {
  /** Name der Gruppe, etwa „Jahr wählen“ */
  label: string;
  /** null am Ende der gültigen Jahre: Der Pfeil fehlt, sein Platz bleibt */
  zurueck: Schritt<TRouter, TZurueck> | null;
  vor: Schritt<TRouter, TVor> | null;
  /**
   * Nur auf Seiten, die beim Wechsel neu entstehen (Zeitraum im Pfad, etwa die Voranmeldung): Name, unter dem Auswahl
   * und Pfeil den Fokus über den Neuaufbau behalten (`useFokusUeberWechsel`)
   */
  fokus?: string | undefined;
  /** Die Auswahllisten: `JahrAuswahl`, davor `MonatAuswahl` oder `ZeitraumAuswahl`, oder nur `ZeitraumAuswahl` */
  children: ReactNode;
}

/**
 * Jahr oder Zeitraum, für den die ganze Seite gilt, rechts im Seitenkopf (DESIGN.md › Seitenkopf, #2112): Auswahlliste,
 * links und rechts davon Pfeile zum Blättern. Die Pfeile sind Links, damit Zurück, Neu laden und ein neuer Tab denselben
 * Stand zeigen; die Auswahl legt wie sie einen Schritt im Verlauf an.
 */
export function Zeitraumwahl<TRouter extends RegisteredRouter, TZurueck, TVor>(props: ZeitraumwahlProps<TRouter, TZurueck, TVor>): ReactNode;
export function Zeitraumwahl({ label, zurueck, vor, fokus, children }: ZeitraumwahlProps): ReactNode {
  const { ref, merken } = useFokusUeberWechsel<HTMLElement>(fokus);
  // Gemerkt wird nur, was die Seite wirklich wechselt: eine neue Wahl in der Auswahl oder ein einfacher Klick auf einen
  // Pfeil (auch Enter). Ein Klick in die Auswahl ohne neue Wahl oder ein Pfeil in einem neuen Tab ließe den Fokus sonst
  // liegen, und die nächste Seite gleichen Namens nähme ihn
  const pfeilKlick = (event: MouseEvent) => {
    const einfach = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
    if (einfach && event.target instanceof Element && event.target.closest("a")) merken();
  };
  return (
    <nav ref={ref} className="zeitraum-wahl" aria-label={label} onClickCapture={fokus ? pfeilKlick : undefined} onChangeCapture={fokus ? merken : undefined}>
      <Pfeil schritt={zurueck} icon="chevron-left" teil="zurueck" />
      {children}
      <Pfeil schritt={vor} icon="chevron-right" teil="vor" />
    </nav>
  );
}

function Pfeil({ schritt, icon, teil }: { schritt: Schritt | null; icon: "chevron-left" | "chevron-right"; teil: string }) {
  // Ohne Ziel fehlt der Pfeil; der leere Platz hält die Auswahl an ihrer Stelle, sonst spränge sie beim Blättern
  if (!schritt) return <span className="zeitraum-wahl-leer" aria-hidden="true" />;
  return (
    <Link {...schritt.link} className="btn btn-ghost btn-icon" aria-label={schritt.label} title={schritt.label} data-fokus={teil}>
      <Icon name={icon} size={16} />
    </Link>
  );
}

/**
 * Auswahlliste in `Zeitraumwahl`; optionen enthält den gezeigten Wert. Der Feldname bleibt für Screenreader, zu sehen
 * ist der Zeitraum im Titel der Seite. disabled etwa für das Jahr, solange ein freier Zeitraum gilt (BWA)
 */
export function ZeitraumAuswahl({
  label,
  wert,
  optionen,
  onWahl,
  disabled,
}: {
  label: string;
  wert: string;
  optionen: readonly { value: string; label: string }[];
  onWahl: (wert: string) => void;
  disabled?: boolean | undefined;
}) {
  return (
    <Field label={label} hideLabel>
      {(control) => (
        <select {...control} value={wert} onChange={(e) => onWahl(e.target.value)} disabled={disabled} data-fokus={label}>
          {optionen.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Auswahl des Jahres; jahre enthält das gezeigte. Mit `beginnMonat` heißen die Jahre wie das Wirtschaftsjahr („2025/26“, #2881) */
export function JahrAuswahl({
  jahr,
  jahre,
  onWahl,
  disabled,
  beginnMonat = 1,
}: {
  jahr: number;
  jahre: readonly number[];
  onWahl: (jahr: number) => void;
  disabled?: boolean | undefined;
  beginnMonat?: number;
}) {
  const optionen = jahre.map((j) => ({ value: String(j), label: jahrText(j, beginnMonat) }));
  return <ZeitraumAuswahl label="Jahr" wert={String(jahr)} optionen={optionen} onWahl={(j) => onWahl(Number(j))} disabled={disabled} />;
}

const MONATE = MONTHS.map((name, i) => ({ value: String(i + 1), label: name }));

/** Auswahl des Monats, 1 bis 12 */
export function MonatAuswahl({ monat, onWahl }: { monat: number; onWahl: (monat: number) => void }) {
  return <ZeitraumAuswahl label="Monat" wert={String(monat)} optionen={MONATE} onWahl={(m) => onWahl(Number(m))} />;
}
