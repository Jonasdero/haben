import type { FormEvent } from "react";
import { flushSync } from "react-dom";

/** Was der Browser an Regeln kennt: Eingabe, Auswahl, Textbereich */
export type Eingabe = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

// Punkte erst ab fünf Stellen: „2020“ als Jahr, „10.000“ als Betrag
const zahl = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 20, useGrouping: "min2" });

/** Was `eingabeFehler` von einem Feld liest; Eingabe, Auswahl und Textbereich bringen es mit */
export interface FeldRegeln {
  validity: Partial<ValidityState>;
  type: string;
  pattern?: string;
  min?: string;
  max?: string;
  step?: string;
  minLength?: number;
  maxLength?: number;
}

/**
 * Die Meldung am Feld für eine Regel, die sonst der Browser in seiner Blase meldete (`required`, `type="email"`, `pattern`,
 * `min`, `max`, `step`, `minLength`), im Stil der übrigen Meldungen: der Name über dem Feld und was fehlt oder nicht stimmt
 * (DESIGN.md, Gesperrte Knöpfe). null, wenn die Angabe stimmt oder das Feld seinen Fehler selbst zeigt (`setCustomValidity`,
 * etwa `DatumFeld` mit einem Text, der kein Datum ist).
 */
export function eingabeFehler(feld: FeldRegeln, name: string): string | null {
  const regel = feld.validity;
  if (regel.valid || regel.customError) return null;
  if (regel.valueMissing) return `${name} fehlt.`;
  const istZahl = feld.type === "number" || feld.type === "range";
  if (regel.badInput) return istZahl ? `${name} muss eine Zahl sein.` : `${name} ist ungültig.`;
  if (regel.tooShort) return `${name} muss mindestens ${zahl.format(feld.minLength ?? 0)} Zeichen lang sein.`;
  if (regel.tooLong) return `${name} darf höchstens ${zahl.format(feld.maxLength ?? 0)} Zeichen lang sein.`;
  const ziffern = /^\[0-9\]\{(\d+)\}$/.exec(feld.pattern ?? "");
  if (regel.patternMismatch && ziffern) return `${name} muss ${ziffern[1]} Ziffern haben.`;
  // Grenzen und Schritt als Zahl nur an Zahlenfeldern; ein Datum mit `max` prüfen `datumFehler` und `DatumFeld` selbst
  if (!istZahl) return `${name} ist ungültig.`;
  if (regel.rangeUnderflow)
    return Number(feld.min) === 0 ? `${name} darf nicht negativ sein.` : `${name} muss mindestens ${zahl.format(Number(feld.min))} sein.`;
  if (regel.rangeOverflow) return `${name} darf höchstens ${zahl.format(Number(feld.max))} sein.`;
  if (regel.stepMismatch) return schrittFehler(name, feld.step || "1");
  return `${name} ist ungültig.`;
}

/** `step="1"`: ganze Zahl, `step="0.01"`: zwei Nachkommastellen, sonst ein Vielfaches des Schritts */
function schrittFehler(name: string, schritt: string): string {
  const stellen = (schritt.split(".")[1] ?? "").length;
  if (Number(schritt) === 1) return `${name} muss eine ganze Zahl sein.`;
  if (stellen > 0 && Number(schritt) === 10 ** -stellen) return `${name} darf höchstens ${stellen} Nachkommastellen haben.`;
  return `${name} muss ein Vielfaches von ${zahl.format(Number(schritt))} sein.`;
}

/**
 * Die Meldung nach `input`, `change` oder `focusout` im Bereich eines Felds: Vor der ersten Meldung bleibt es still, danach
 * prüft jedes Ereignis das Eingabefeld neu, das sie ausgelöst hat (`gemeldet`, aus `invalid`). Ein Knopf daneben (Menü von
 * `PlaceholderField`) oder ein zweites Eingabefeld (Suche im Auswahlblatt) lässt sie so stehen, solange das Feld leer ist,
 * und ein Wert aus Kalender oder Blatt nimmt sie weg.
 */
export function fehlerNachEreignis(bisher: string | null, gemeldet: FeldRegeln | null, name: string): string | null {
  if (bisher === null || gemeldet === null) return bisher;
  return eingabeFehler(gemeldet, name);
}

/** Ereignis an einem Feld, das beim Prüfen stimmt: `Field` nimmt dann eine stehende Meldung weg */
export const FELD_GUELTIG = "feld-gueltig";

/**
 * Lässt jedes Feld im Bereich seine Regeln prüfen, die mit `noValidate` nicht mehr der Browser prüft: Ein ungültiges löst
 * `invalid` aus, `Field` zeigt daraufhin seine Meldung aus `eingabeFehler`, ein gültiges `FELD_GUELTIG`. In `flushSync` aufrufen, damit `aria-invalid`
 * steht, bevor der Fokus es sucht. Die ungültigen Felder in der Reihenfolge des Formulars.
 */
export function ungueltigeFelder(bereich: HTMLElement): Eingabe[] {
  const felder = [...bereich.querySelectorAll<Eingabe>("input, select, textarea")].filter((feld) => feld.willValidate);
  return felder.filter((feld) => {
    if (feld.checkValidity()) {
      feld.dispatchEvent(new Event(FELD_GUELTIG));
      return false;
    }
    return true;
  });
}

/**
 * Fokus auf das Feld, das die Meldung zeigt; der Screenreader liest sie dabei über `aria-describedby`. `FieldGroup` trägt
 * `aria-invalid` am `fieldset`, das keinen Fokus nimmt: dann die Eingabe darin, die selbst als ungültig markiert ist, sonst
 * die erste; der Screenreader nennt die Gruppe mit.
 */
export function fokusAufFehler(feld: HTMLElement) {
  const ziel =
    feld.tagName === "FIELDSET"
      ? (feld.querySelector<HTMLElement>('[aria-invalid="true"]') ??
        feld.querySelector<HTMLElement>("input:not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled)") ??
        feld)
      : feld;
  ziel.focus();
  // Klappt ein EinklappAbschnitt gerade erst auf, nimmt ein Feld darin den Fokus erst im nächsten Bild an
  if (document.activeElement !== ziel) requestAnimationFrame(() => ziel.focus());
}

/**
 * Das Feld, das zum ungültigen gehört und den Fokus nimmt: es selbst oder, hängt die Regel an einem versteckten (FilePicker,
 * Combobox), das sichtbare mit `aria-invalid` in seinem `Field`
 */
export function sichtbaresFeld(feld: Eingabe): HTMLElement {
  if (feld.getAttribute("aria-invalid") === "true") return feld;
  return feld.closest(".field")?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? feld;
}

/**
 * Prüft beim Absenden die Regeln an den Feldern (`ungueltigeFelder`), sofort gerendert, und setzt den Fokus aufs erste Feld
 * mit Fehler. true, wenn alles stimmt. Formulare mit `useSubmitCheck` brauchen das nicht: `check` prüft dieselben Regeln mit.
 */
export function felderPruefen(bereich: HTMLElement): boolean {
  // Über push, nicht als Rückgabewert von flushSync: Den gibt es im Build für den Browser nicht zurück
  const ungueltig: Eingabe[] = [];
  flushSync(() => {
    ungueltig.push(...ungueltigeFelder(bereich));
  });
  const erstes = ungueltig[0];
  if (!erstes) return true;
  fokusAufFehler(sichtbaresFeld(erstes));
  return false;
}

/**
 * Für `onSubmit` eines Formulars mit `noValidate` ohne `useSubmitCheck`: erst `felderPruefen`, dann der eigentliche Handler,
 * nur wenn alles stimmt. So kommt die Meldung ans Feld statt in die Blase des Browsers (in seiner Sprache, nicht am Feld, am
 * Handy schlecht lesbar). Ohne Handler schickt der Browser das Formular danach selbst ab (`method="get"` mit `action`).
 */
export function nachPruefung(absenden?: (event: FormEvent<HTMLFormElement>) => unknown) {
  return (event: FormEvent<HTMLFormElement>) => {
    if (felderPruefen(event.currentTarget)) return absenden?.(event);
    event.preventDefault();
    return undefined;
  };
}
