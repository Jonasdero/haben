import { unterschreitungText, type Unterschreitung } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useAction } from "../lib/use-action.ts";
import { daysUntil, formatLongDate, relativeDays } from "../lib/format.ts";
import type { SettingsArea } from "../lib/settings-areas.ts";
import { useBescheidAbhaken } from "../routes/_app/-uebersicht-abhaken.ts";
import { TrimmedList } from "./TrimmedList.tsx";

export interface Todo {
  /** Nur bei Einträgen aus Listen nötig; sonst ist der Titel eindeutig */
  id?: string;
  title: string;
  detail: string;
  action: string;
  tone: "info" | "warn" | "neutral";
  to:
    | "/umsatzsteuer/$zeitraum"
    | "/einstellungen"
    | "/einrichtung"
    | "/rechnungen"
    | "/bank"
    | "/anlagen"
    | "/rechnungen/mahnwesen"
    | "/finanzamt"
    | "/kontakte/$id"
    | "/auswertungen/liquiditaet"
    | "/fristen";
  /** Bereich der Einstellungen, wenn to „/einstellungen“ ist */
  bereich?: SettingsArea;
  /** Der Kontakt, wenn to „/kontakte/$id“ ist */
  kontakt?: string;
  /** Pfad einer Seite, den der Server liefert (Link einer Frist); geht vor `to` */
  href?: string;
  /** Datum (JJJJ-MM-TT), bis zu dem es zu erledigen ist: Eine Frist in den nächsten zwei Wochen oder schon vorbei geht vor, die frühere zuerst */
  frist?: string;
  /** Bescheid aus dem Postfach, der sich hier direkt als geprüft abhaken lässt (#1819); die ID ist die des Dokuments */
  erledigen?: { id: string };
}

/** Die Liquiditätsvorschau sieht den Kontostand unter dem Mindestbestand (#1381); der Tag zählt wie eine Frist */
export function mindestbestandAufgaben(w: Unterschreitung | null): Todo[] {
  if (!w) return [];
  const { titel, detail } = unterschreitungText(w);
  return [
    {
      title: titel,
      detail,
      frist: w.datum,
      action: "Ansehen",
      tone: "warn",
      to: "/auswertungen/liquiditaet",
    },
  ];
}

/**
 * Überfällige Fristen wie auf der Seite Fristen (#2103), ohne die Voranmeldung des Zeitraums, die eine eigene Aufgabe hat:
 * eine mit ihrem Titel und direkt zu ihrer Seite, mehrere als ein Eintrag mit Zahl und der ältesten, der zu den Fristen
 * führt (DESIGN.md › Kennzahlen). `weitere`, wenn die Voranmeldung des Zeitraums selbst überfällig ist.
 */
export function fristAufgaben(fristen: { id: string; titel: string; datum: string; link: string }[], weitere: boolean): Todo[] {
  const aelteste = [...fristen].sort((a, b) => a.datum.localeCompare(b.datum))[0];
  if (!aelteste) return [];
  const gemeinsam = { id: "fristen-ueberfaellig", frist: aelteste.datum, tone: "warn", to: "/fristen" } as const;
  if (fristen.length === 1)
    return [
      {
        ...gemeinsam,
        title: aelteste.titel,
        detail: `Überfällig ${relativeDays(daysUntil(aelteste.datum))} (${formatLongDate(aelteste.datum)})`,
        action: "Öffnen",
        href: aelteste.link,
      },
    ];
  return [
    {
      ...gemeinsam,
      title: `${fristen.length} ${weitere ? "weitere " : ""}Fristen überfällig`,
      detail: `Die älteste seit ${formatLongDate(aelteste.datum)}: ${aelteste.titel}`,
      action: "Ansehen",
    },
  ];
}

const DOT = { info: "var(--info-ink)", warn: "var(--warn-dot)", neutral: "var(--muted)" };

const RANG = { warn: 0, info: 1, neutral: 2 };
/** Eine Frist gilt als nah, wenn sie in so vielen Tagen endet oder schon vorbei ist */
export const FRIST_NAH_TAGE = 14;
const nah = (todo: Todo) => !!todo.frist && daysUntil(todo.frist) <= FRIST_NAH_TAGE;

/** Wie dringend: erst nahe Fristen, die früheste zuerst, dann Warnungen vor Hinweisen vor Anstehendem; sonst bleibt die Reihenfolge der Seite */
export const ordneAufgaben = (todos: Todo[]) =>
  [...todos].sort((a, b) => Number(!nah(a)) - Number(!nah(b)) || (nah(a) ? a.frist!.localeCompare(b.frist!) : 0) || RANG[a.tone] - RANG[b.tone]);

function Eintrag({ todo, zeitraum, onErledigen }: { todo: Todo; zeitraum: string; onErledigen: (id: string) => Promise<void> }) {
  const { busy, notice, run } = useAction();
  const inhalt = (
    <>
      <span className="todo-dot" style={{ background: DOT[todo.tone] }} />
      <span className="todo-body">
        <span className="todo-title">{todo.title}</span>
        <span className="small muted">{todo.detail}</span>
      </span>
      <span className="todo-action">{todo.action}</span>
    </>
  );
  const link = todo.href ? (
    // Ein Pfad vom Server (Seite einer Frist) passt in keins der Ziele von `to`, deshalb ein einfacher Link wie auf der Seite Fristen
    <a href={todo.href} className="todo">
      {inhalt}
    </a>
  ) : todo.to === "/kontakte/$id" ? (
    <Link to="/kontakte/$id" params={{ id: todo.kontakt ?? "" }} className="todo">
      {inhalt}
    </Link>
  ) : (
    <Link to={todo.to} params={{ zeitraum }} search={todo.bereich ? { bereich: todo.bereich } : {}} className="todo">
      {inhalt}
    </Link>
  );
  const erledigen = todo.erledigen?.id ?? null;
  if (erledigen === null) return link;
  // Der Knopf steht neben dem Link, nicht darin: Ein Knopf im Link wäre kein gültiges Markup und würde beim Klick mitnavigieren.
  async function abhaken() {
    if (erledigen === null) return;
    await run(() => onErledigen(erledigen));
  }
  return (
    <div className="todo-zeile">
      {link}
      {notice ? (
        <span className="small" role="alert">
          {notice.text}
        </span>
      ) : (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={busy}
          onClick={() => void abhaken()}
          title="Bescheid als geprüft abhaken"
          aria-label={`${todo.title} als geprüft abhaken`}
        >
          {busy ? "…" : "Geprüft"}
        </button>
      )}
    </div>
  );
}

/**
 * „Zu erledigen“ (#1253): die Einträge nach Dringlichkeit (`ordneAufgaben`), lange Listen gekürzt wie jede Liste (`TrimmedList`,
 * #355); nichts entfällt
 */
export function UebersichtAufgaben({ geordnet, zeitraum }: { geordnet: Todo[]; zeitraum: string }) {
  // Der Hook holt die Server Function; in den Tests ist sie gemockt, damit die Komponente ohne Datenbank läuft
  const onErledigen = useBescheidAbhaken();
  return (
    <section className="card" aria-labelledby="todo-heading">
      <h2 id="todo-heading">Zu erledigen</h2>
      {geordnet.length === 0 && <p className="muted">Alles erledigt.</p>}
      <TrimmedList
        items={geordnet}
        noun="Aufgaben"
        title="Zu erledigen"
        renderItem={(todo) => <Eintrag key={todo.id ?? todo.title} todo={todo} zeitraum={zeitraum} onErledigen={onErledigen} />}
      />
    </section>
  );
}
