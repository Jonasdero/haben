import type { ReactNode } from "react";
import { formatDateTime } from "../lib/format.ts";
import { Status, type StatusEmphasis, type StatusTone } from "./Status.tsx";
import { TrimmedList } from "./TrimmedList.tsx";

/** Status rechts an der Kante: kurzes Wort, der Zeitpunkt als Auskunft */
export interface HistoryStatus {
  label: string;
  tone: StatusTone;
  emphasis?: StatusEmphasis;
  /** Zeitpunkt oder Tag des Eintrags, schon formatiert */
  detail: string;
}

export interface HistoryEntry {
  id: string;
  /** Art oder Betreff, links; auch ein Knopf, der den vollen Inhalt im Dialog zeigt */
  title: ReactNode;
  /** Kurze Angaben unter dem Titel („Ticket …“, „Kz 83 …“), mit Komma aneinander; Leeres fällt weg */
  facts?: readonly (string | false | null | undefined)[];
  /** Fehlercode und Meldung eines Fehlschlags: eine eigene Zeile unter den Angaben; ohne Code nur die Meldung */
  error?: { code?: number; message: string };
  /** Übermittlungsprotokoll als PDF: immer am Ende der Zeile mit den Angaben */
  protocolHref?: string;
  status: HistoryStatus;
}

/**
 * Ergebnis eines Versuchs bei ELSTER oder dem BZSt: Erfolg ruhig mit „OK“, Fehler dringend mit „Fehler“. Den Code nennt
 * die Zeile darunter, nicht das Wort (DESIGN.md, Verlauf).
 */
export function outcomeStatus(ok: boolean, at: Date | string): HistoryStatus {
  const detail = formatDateTime(at);
  return ok ? { label: "OK", tone: "ok", detail } : { label: "Fehler", tone: "danger", emphasis: "urgent", detail };
}

/** Fehlercode und Meldung eines fehlgeschlagenen Versuchs, sonst nichts */
export const outcomeError = (entry: { ok: boolean; code: number; message: string }): HistoryEntry["error"] =>
  entry.ok ? undefined : { code: entry.code, message: entry.message };

/** Die Angaben unter dem Titel als ein Text; null, wenn keine da ist */
export function factsText(facts: HistoryEntry["facts"]): string | null {
  const text = (facts ?? []).filter((f): f is string => typeof f === "string" && f !== "").join(", ");
  return text === "" ? null : text;
}

/**
 * Verlauf von Abgaben und Nachrichten (DESIGN.md, Verlauf): je Eintrag eine Zeile, Art oder Betreff links, der Status
 * rechts an der Kante mit dem Zeitpunkt als Auskunft, am Handy das Wort am Ende. Darunter Angaben, Protokoll und ein
 * Fehler. Lange Verläufe kürzt `TrimmedList`. `label` benennt die Liste, wenn keine Überschrift darüber steht.
 */
export function HistoryList({
  entries,
  label,
  noun = "Einträge",
  title = "Verlauf",
}: {
  entries: readonly HistoryEntry[];
  label?: string;
  noun?: string;
  title?: string;
}) {
  return (
    <div className="verlauf-liste" role={label ? "group" : undefined} aria-label={label}>
      <TrimmedList items={entries} noun={noun} title={title} renderItem={(entry) => <HistoryRow key={entry.id} entry={entry} />} />
    </div>
  );
}

function HistoryRow({ entry }: { entry: HistoryEntry }) {
  const facts = factsText(entry.facts);
  const { status } = entry;
  // Die Leerzeichen zwischen den Teilen trennen sie für Screenreader und beim Kopieren; im Flex-Container sind sie unsichtbar
  return (
    <div className="history-row verlauf-zeile">
      <div className="verlauf-betreff">
        <div>{entry.title}</div>{" "}
        {(facts || entry.protocolHref) && (
          <span className="small muted verlauf-angaben">
            {facts}{" "}
            {entry.protocolHref && (
              <a href={entry.protocolHref} target="_blank" rel="noreferrer">
                Protokoll
              </a>
            )}
          </span>
        )}{" "}
        {entry.error && (
          <span className="small verlauf-fehler">
            {/* Klartext zuerst, der Code dahinter (DESIGN.md, Verlauf); „Fehler“ sagt schon das Wort rechts */}
            {entry.error.message} {entry.error.code !== undefined && <span className="muted">Code {entry.error.code}</span>}
          </span>
        )}
      </div>{" "}
      <Status tone={status.tone} emphasis={status.emphasis} detail={status.detail} edge>
        {status.label}
      </Status>
    </div>
  );
}
