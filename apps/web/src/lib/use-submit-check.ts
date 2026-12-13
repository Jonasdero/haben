import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { z } from "zod";
import { boundsError } from "./date-input.ts";
import { type Eingabe, fokusAufFehler, sichtbaresFeld, ungueltigeFelder } from "./felder-pruefen.ts";

/** Je Feld der Fehler als Satz, der sagt, was zu tun ist, oder null, wenn die Angabe stimmt */
export type FieldErrors<K extends string> = Record<K, string | null>;

/**
 * Prüfung beim Absenden statt gesperrtem Knopf (DESIGN.md, Gesperrte Knöpfe): Die Fehler rechnet das Formular bei jedem
 * Rendern aus, zu sehen sind sie erst nach dem ersten Druck auf den Knopf und verschwinden dann, sobald die Angabe stimmt.
 * `check` steht zuerst im onSubmit: false heißt abbrechen; dann bekommt das erste Feld mit `aria-invalid` den Fokus, und der
 * Screenreader liest dabei dessen Fehler über `aria-describedby`. Geht die Prüfung durch, verschwinden die Fehler wieder,
 * damit ein Formular, das sich nach dem Buchen leert, nicht sofort „fehlt“ meldet. Ein Feld, das selbst einen Fehler meldet
 * (`feldMitEigenemFehler`), hält das Absenden ebenso auf. Mit `feldregeln` prüft `check` dazu die Regeln an den Feldern
 * (`required`, `type`, `min`, …, `ungueltigeFelder`), in derselben Runde wie `errors`: So braucht das Formular kein
 * `nachPruefung`, und ein Feld ohne `Field` mit `required` zeigt seinen Fehler aus `errors`. `form` gehört an das `<form>`,
 * das `noValidate` trägt, oder, wo es kein Formular gibt (Zuordnung im Bankabgleich), an das Element um die Felder.
 */
export function useSubmitCheck<K extends string>(errors: FieldErrors<K>, { feldregeln = false }: { feldregeln?: boolean } = {}) {
  const [shown, setShown] = useState<Zeigen<K>>(false);
  const scope = useRef<HTMLElement | null>(null);
  return {
    // Als Funktion passt der Ref an jedes Element, ein Objekt-Ref nur an genau einen Elementtyp
    form: (element: HTMLElement | null) => {
      scope.current = element;
    },
    error: (key: K): string | undefined => (zeigt(shown, key) ? (errors[key] ?? undefined) : undefined),
    /**
     * `ohne` lässt Schlüssel aus, die diese Aktion nicht braucht (Entwurf speichern ohne Kunden): Ihr Fehler hält nicht an und
     * erscheint nicht, bis eine Aktion ihn braucht
     */
    check(ohne: readonly K[] = []): boolean {
      const offen = (Object.entries(errors) as [K, string | null][]).some(([key, e]) => e !== null && !ohne.includes(key));
      // Sofort rendern, damit die Felder aria-invalid tragen, bevor der Fokus sie sucht. Über push, nicht als Rückgabewert:
      // flushSync gibt ihn im Build für den Browser nicht zurück.
      const ungueltig: Eingabe[] = [];
      flushSync(() => {
        const bereich = scope.current;
        if (bereich) ungueltig.push(...(feldregeln ? ungueltigeFelder(bereich) : [feldMitEigenemFehler(bereich)].filter((f) => f !== undefined)));
        if (offen || ungueltig.length > 0) setShown({ ohne });
      });
      if (!offen && ungueltig.length === 0) {
        setShown(false);
        return true;
      }
      const erstes = ungueltig[0];
      const ziel = scope.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? (erstes ? sichtbaresFeld(erstes) : undefined);
      if (ziel) fokusAufFehler(ziel);
      return false;
    },
    /**
     * Nur `nur` prüfen, etwa eine Position vor einer Aktion an ihr: Ihre Fehler erscheinen, was schon zu sehen war, bleibt.
     * Den Fokus setzt der Aufrufer, denn das erste Feld mit Fehler im Formular kann zu einer anderen Zeile gehören.
     */
    checkNur(nur: readonly K[]): boolean {
      if (nur.every((key) => errors[key] === null)) return true;
      flushSync(() => setShown((bisher) => mitZeigen(bisher, nur)));
      return false;
    },
  };
}

/**
 * Welche Fehler zu sehen sind: `false` noch keine; nach `check` alle außer `ohne`; nach `checkNur` vor dem ersten `check` nur
 * `nur`. Als Liste der gezeigten Schlüssel, nicht der ausgelassenen: Eine später angefügte Zeile meldet sonst sofort (#2110).
 */
export type Zeigen<K extends string> = false | { ohne: readonly K[] } | { nur: readonly K[] };

export function zeigt<K extends string>(shown: Zeigen<K>, key: K): boolean {
  if (shown === false) return false;
  return "nur" in shown ? shown.nur.includes(key) : !shown.ohne.includes(key);
}

/** `shown` nach einer Prüfung nur von `nur`: Was schon zu sehen war, bleibt, dazu `nur` */
export function mitZeigen<K extends string>(bisher: Zeigen<K>, nur: readonly K[]): Zeigen<K> {
  if (bisher === false) return { nur };
  if ("nur" in bisher) return { nur: [...bisher.nur, ...nur.filter((key) => !bisher.nur.includes(key))] };
  return { ohne: bisher.ohne.filter((key) => !nur.includes(key)) };
}

const monthFormat = new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" });
const monatName = (monat: string) => monthFormat.format(new Date(`${monat}-01T00:00:00Z`));

/**
 * Fehler eines Datumsfelds (JJJJ-MM-TT) mit Grenzen wie `min` und `max`; die prüft der Browser mit `noValidate` nicht mehr.
 * Leer gilt als fehlend.
 */
export function datumFehler(value: string, min: string, max: string): string | null {
  return value === "" ? "Wähle das Datum." : boundsError(value, min, max);
}

/**
 * Das erste Feld in `scope`, das selbst einen Fehler meldet (`setCustomValidity`), etwa `DatumFeld` mit einem Text, der
 * kein Datum ist: Das Formular kennt den Text nicht, nur den letzten gültigen Wert. `checkValidity` löst an ihm `invalid`
 * aus, damit es seine Meldung auch zeigt, wenn es noch nicht verlassen wurde (Enter im Feld).
 */
export function feldMitEigenemFehler(scope: HTMLElement | null): HTMLInputElement | undefined {
  const feld = [...(scope?.querySelectorAll("input") ?? [])].find((f) => f.validity.customError);
  feld?.checkValidity();
  return feld;
}

/** Wie datumFehler für ein Monatsfeld (JJJJ-MM) */
export function monatFehler(value: string, min: string, max: string): string | null {
  if (value === "") return "Wähle den Monat.";
  if (value >= min && value <= max) return null;
  return min === max ? `Wähle ${monatName(min)}.` : `Wähle einen Monat von ${monatName(min)} bis ${monatName(max)}.`;
}

/** Fehler einer E-Mail-Adresse wie im Schema des Servers (z.email()); leer ist erlaubt */
export function emailFehler(value: string): string | null {
  const adresse = value.trim();
  return adresse === "" || z.email().safeParse(adresse).success ? null : "Trag eine gültige E-Mail-Adresse ein, etwa rechnung@firma.de.";
}
